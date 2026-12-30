// Painel do lojista num Chromium de verdade, com o Mercado Livre falso: conectar, escolher, importar e abrir a loja.
// Precisa do Playwright (ver README) e do servidor instalado (cd servidor && npm ci).
//   node --test testes/painel.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { ambiente } from './ml-ambiente.mjs';
import { abrirServidor } from './servidor.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const CAPTURAS = process.env.CAPTURAS;   // pasta para salvar as capturas de tela, se quiser olhar
let nav;
before(async () => { nav = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); });
after(() => nav?.close());

async function pagina(t, { largura = 390, altura = 844 } = {}) {
  const ctx = await nav.newContext({ viewport: { width: largura, height: altura }, isMobile: largura < 600, hasTouch: largura < 600, locale: 'pt-BR', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  const p = await ctx.newPage();
  p.erros = []; p.faltando = []; p.csp = [];
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) p.csp.push(m.text()); });
  // 401 em api/eu é a resposta esperada de quem ainda não entrou
  p.on('response', (r) => { if (r.status() >= 400 && !(r.status() === 401 && r.url().endsWith('/api/eu'))) p.faltando.push(`${r.status()} ${r.url()}`); });
  return p;
}
const foto = async (p, nome) => { if (CAPTURAS) await p.screenshot({ path: `${CAPTURAS}/${nome}.png`, fullPage: true }); };

for (const [modo, base] of [['raiz do domínio', ''], ['/vitrine-3d/', '/vitrine-3d']]) {
  test(`painel (${modo}): conecta, importa e a loja abre com o tênis`, async (t) => {
    const e = await ambiente(t, { base, itens: 3 });
    const p = await pagina(t);
    await p.goto(`${e.site}/lojista.html?convite=${e.codigo}`);
    await p.getByRole('link', { name: 'Conectar com o Mercado Livre' }).click();
    await p.waitForSelector('#painel:not([hidden]) .anuncio');
    assert.equal(new URL(p.url()).search, '', 'tira o convite do endereço');
    assert.equal(await p.locator('#apelido').textContent(), 'LOJA.TESTE');
    assert.equal(await p.locator('.anuncio').count(), 3);
    assert.ok(!(await p.locator('#anuncios').textContent()).includes('Outro'), 'só os anúncios da conta');
    await p.evaluate(() => document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }));
    await p.waitForFunction(() => [...document.querySelectorAll('.miniatura')].every((i) => i.complete && i.naturalWidth > 0));
    // Marca os dois primeiros; no primeiro, usa a 5ª foto como "pé esquerdo de cima"
    const primeiro = p.locator('.anuncio').nth(0);
    await primeiro.getByRole('checkbox').check();
    await primeiro.locator('select[data-k="topL"]').selectOption('5');
    await p.locator('.anuncio').nth(1).getByRole('checkbox').check();
    assert.equal(await p.locator('#escolhidos').textContent(), '2 anúncio(s) marcado(s)');
    await foto(p, `painel-escolha${base.replace('/', '-')}`);
    await p.getByRole('button', { name: 'Importar para a Vitrine' }).click();
    await p.waitForSelector('#resultado .aviso.ok');
    assert.match(await p.locator('#resultado').textContent(), /2 anúncio\(s\) na Vitrine/);
    assert.match(await p.locator('#resultado').textContent(), /o fundo não é branco/);
    await p.waitForSelector('.anuncio .selo:text("já na Vitrine")');
    assert.equal(await p.locator('.selo:text("já na Vitrine")').count(), 2);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sem rolagem lateral');
    await foto(p, `painel-resultado${base.replace('/', '-')}`);
    assert.deepEqual(p.erros, []); assert.deepEqual(p.faltando, []); assert.deepEqual(p.csp, []);

    // A loja importada abre no site, com os dois tênis, a ficha e o link do anúncio
    const href = await p.locator('#resultado a').getAttribute('href');
    const loja = await pagina(t);
    await loja.goto(new URL(href, p.url()).href);
    await loja.waitForSelector('.card');
    assert.equal(await loja.locator('.card').count(), 2);
    assert.match(await loja.title(), /Loja Teste/);
    await loja.evaluate(() => document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }));
    await loja.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
    await loja.locator('.card').first().click();
    await loja.waitForSelector('#sheet.on:not(.closing)');
    assert.match(await loja.locator('#pName').textContent(), /Tênis Teste 1/);
    assert.equal(await loja.locator('#mlLink').getAttribute('href'), 'https://produto.mercadolivre.com.br/MLB-1001-tenis-_JM');
    assert.ok(await loja.locator('#mlNote').isVisible());
    assert.ok(await loja.locator('#stockNote').isVisible(), 'estoque 0 aparece como esgotado');
    // O modelo 3D é gerado no navegador a partir das fotos importadas
    await loja.waitForFunction(() => /Realidade aumentada|Aponte/.test(document.querySelector('#arNote').textContent), null, { timeout: 60000 });
    assert.match(await loja.evaluate(() => document.querySelector('#mv').src), /^blob:/);
    await foto(loja, `loja-importada${base.replace('/', '-')}`);
    assert.deepEqual(loja.erros, []); assert.deepEqual(loja.faltando, []); assert.deepEqual(loja.csp, []);
  });
}

test('painel: sair, erro na volta do login e a mesma tela no computador', async (t) => {
  const e = await ambiente(t, { itens: 1 });
  const p = await pagina(t, { largura: 1280, altura: 800 });
  await p.goto(`${e.site}/lojista.html?erro=estado`);
  assert.match(await p.locator('#mensagem').textContent(), /demorou demais/);
  assert.ok(await p.locator('#entrar').isVisible());
  await p.goto(`${e.site}/lojista.html?convite=${e.codigo}`);
  await p.getByRole('link', { name: 'Conectar com o Mercado Livre' }).click();
  await p.waitForSelector('.anuncio');
  await foto(p, 'painel-computador');
  await p.getByRole('button', { name: 'Sair' }).click();
  await p.waitForSelector('#entrar:not([hidden])');
  assert.equal((await p.request.get(`${e.site}/api/eu`)).status(), 401);
  assert.deepEqual(p.erros, []);
});

test('painel no GitHub Pages (sem servidor): avisa que só funciona no servidor da Vitrine', async (t) => {
  const srv = await abrirServidor(0);
  t.after(() => srv.fechar());
  const p = await pagina(t);
  await p.goto(`${srv.url}/vitrine-3d/lojista.html`);
  await p.waitForSelector('#semServidor:not([hidden])');
  assert.ok(!(await p.locator('#entrar').isVisible()));
  assert.deepEqual(p.erros, []);
});
