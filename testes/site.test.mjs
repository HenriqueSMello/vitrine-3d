// Testes do site num Chromium de verdade, em tela de celular. Como rodar: ver "Testes" no README.
// A câmera é simulada: o rastreamento do pé com câmera real NÃO é testado aqui.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { abrirServidor } from './servidor.mjs';
import { conferirFoto, lerWebp, validarLoja } from '../tools/loja.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');   // aceita instalação local ou NODE_PATH
let srv, nav, PAGES;
before(async () => {
  srv = await abrirServidor(+process.env.PORTA || 0);
  PAGES = `${srv.url}/vitrine-3d/`;
  nav = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
});
after(async () => { await nav?.close(); srv?.fechar(); });

/** Abre uma página de celular e anota erros de JavaScript, arquivos que faltam e bytes baixados. */
async function pagina(t, endereco, { antes, ...opcoes } = {}) {
  const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', locale: 'pt-BR', ...opcoes });
  t.after(() => ctx.close());
  await ctx.route(/^https:\/\/wa\.me\//, (r) => r.fulfill({ body: 'whatsapp' }));
  const p = await ctx.newPage();
  p.erros = []; p.faltando = []; p.externos = []; p.bytes = 0;
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('response', (r) => { if (r.status() >= 400) p.faltando.push(r.url()); });
  p.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(srv.url)) p.externos.push(r.url()); });
  p.on('requestfinished', async (r) => { try { p.bytes += (await r.sizes()).responseBodySize; } catch {} });
  await antes?.(p, ctx);
  await p.goto(endereco);
  return p;
}
const limpa = (p) => { assert.deepEqual(p.erros, []); assert.deepEqual(p.faltando, []); assert.deepEqual(p.externos, []); };
const fichaAberta = (p) => p.waitForSelector('#sheet.on:not(.closing)');
const semNome = (p) => p.evaluate(() => [...document.querySelectorAll('button, a')]
  .filter((e) => e.checkVisibility() && !(e.getAttribute('aria-label') || e.innerText || '').trim()).map((e) => e.outerHTML.slice(0, 120)));

test('catálogo: abre no GitHub Pages, fotos carregam, tudo com noindex', async (t) => {
  const p = await pagina(t, PAGES);
  await p.waitForSelector('.card');
  assert.equal(await p.locator('.card').count(), 5);
  await p.evaluate(() => document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }));
  await p.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
  assert.equal(await p.locator('img:not([alt])').count(), 0);
  assert.deepEqual(await semNome(p), []);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rolagem lateral');
  limpa(p);
  for (const f of ['index.html', 'provador.html', 'privacidade.html', 'guia-de-fotos.html', '404.html', 'lojista.html']) {
    assert.match(await readFile(new URL(`../${f}`, import.meta.url), 'utf8'), /<meta name="robots" content="noindex">/, f);
  }
});

test('catálogo: visualizador 3D só é baixado ao abrir um tênis', async (t) => {
  const p = await pagina(t, PAGES);
  await p.waitForLoadState('networkidle');
  t.diagnostic(`primeira visita: ${Math.round(p.bytes / 1024)} KB`);
  assert.ok(p.bytes < 1_000_000, `${p.bytes} bytes`);
  assert.ok(!await p.evaluate(() => !!customElements.get('model-viewer')));
  await p.locator('.card').first().click();
  await p.waitForFunction(() => !!customElements.get('model-viewer'));
});

test('ficha: abre, troca de cor, monta o modelo 3D e fecha', async (t) => {
  const p = await pagina(t, PAGES);
  await p.locator('.card', { hasText: 'Dunk' }).click();
  await fichaAberta(p);
  assert.match(await p.innerText('#pName'), /Baroque Brown/);
  await p.locator('#vars button').nth(1).click();
  assert.match(await p.innerText('#pName'), /White Royal/);
  assert.match(await p.innerText('#pSku'), /HF5441-121/);
  assert.match(await p.locator('#phTrack img').first().getAttribute('src'), /dunk_b_lat/);
  assert.equal(await p.locator('#vars [aria-pressed=true]').count(), 1);
  assert.deepEqual(await semNome(p), []);
  await p.waitForFunction(() => /Realidade aumentada|Aponte/.test(document.querySelector('#arNote').textContent), null, { timeout: 60000 });
  assert.match(new URL(p.url()).hash, /^#dunk$/);
  await p.click('#close');
  await p.waitForSelector('#sheet', { state: 'hidden' });
  assert.equal(new URL(p.url()).hash, '');
  limpa(p);
});

test('sem WhatsApp cadastrado, a compra avisa em vez de abrir conversa', async (t) => {
  const p = await pagina(t, `${PAGES}#aj1`);
  await fichaAberta(p);
  assert.ok(await p.isVisible('#buyNote'));
  await p.click('#buyBtn');
  assert.match(await p.innerText('#toast'), /ainda não cadastrou/);
});

test('WhatsApp: exige tamanho e manda modelo, cor, SKU, tamanho e preço', async (t) => {
  const p = await pagina(t, `${PAGES}?loja=ficticia#runner-teste`);
  await fichaAberta(p);
  await p.click('#buyBtn');
  assert.match(await p.innerText('#toast'), /Escolha um tamanho/);
  await p.locator('#vars button').nth(1).click();
  await p.locator('#sizes button', { hasText: '39' }).click();
  const [zap] = await Promise.all([p.context().waitForEvent('page'), p.click('#buyBtn')]);
  await zap.waitForURL(/wa\.me/);
  const u = new URL(zap.url());
  assert.equal(u.pathname, '/5551900000000');
  assert.equal(u.searchParams.get('text'), 'Olá! Tenho interesse neste tênis:\nModelo: Runner Teste\nCor: Azul & branco\nSKU: TST-2\nTamanho: 39 (BR)\nPreço: R$ 123,45');
});

test('link direto: abre o tênis, troca com a página aberta e ignora id desconhecido', async (t) => {
  const p = await pagina(t, `${PAGES}#nb550`);
  await fichaAberta(p);
  assert.match(await p.innerText('#pName'), /550/);
  await p.evaluate(() => { location.hash = '#aj1'; });
  await p.waitForFunction(() => /Jordan/.test(document.querySelector('#pName').textContent));
  const q = await pagina(t, `${PAGES}#nao-existe`);
  await q.waitForSelector('.card');
  assert.ok(!await q.isVisible('#sheet'));
  limpa(p); limpa(q);
});

test('teclado: abre com Enter, prende o foco na ficha, Esc devolve o foco', async (t) => {
  const p = await pagina(t, PAGES, { isMobile: false, hasTouch: false, viewport: { width: 1200, height: 800 } });
  await p.waitForSelector('.card');
  const emFoco = () => p.evaluate(() => document.activeElement.getAttribute('href') ?? document.activeElement.id);
  let achou = false;
  for (let i = 0; i < 40 && !achou; i++) { await p.keyboard.press('Tab'); achou = await p.evaluate(() => !!document.activeElement.closest('.card')); }
  assert.ok(achou, 'Tab não chega aos cartões');
  const link = await emFoco();
  await p.keyboard.press('Enter');
  await fichaAberta(p);
  assert.equal(await emFoco(), 'panel');
  await p.waitForFunction(() => !!customElements.get('model-viewer'));
  for (let i = 0; i < 40; i++) {
    await p.keyboard.press('Tab');
    assert.ok(await p.evaluate(() => { const a = document.activeElement; return a === document.body || (!!a.closest('#panel') && a.id !== 'mv'); }), 'o foco saiu da ficha');
  }
  await p.keyboard.press('Escape');
  await p.waitForSelector('#sheet', { state: 'hidden' });
  assert.equal(await emFoco(), link);
  // reabrir enquanto a ficha ainda está fechando não pode travar a página
  for (const espera of [0, 80, 200, 300]) {
    await p.keyboard.press('Enter');
    await fichaAberta(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(espera);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(600);
    assert.ok(await p.isVisible('#panel'), `ficha sumiu ao reabrir após ${espera} ms`);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#sheet', { state: 'hidden' });
    assert.equal(await p.evaluate(() => document.querySelector('#site').inert), false);
  }
  limpa(p);
});

test('erro no modelo: GLB que falta cai para as fotos; sem fotos, avisa e a compra segue', async (t) => {
  const p = await pagina(t, `${PAGES}?loja=ficticia#casual-teste`);
  await p.waitForFunction(() => /Realidade aumentada|Aponte/.test(document.querySelector('#arNote').textContent), null, { timeout: 60000 });
  assert.match(await p.evaluate(() => document.querySelector('#mv').src), /^blob:/);
  assert.deepEqual(p.erros, []);
  const q = await pagina(t, `${PAGES}#dunk`, { antes: (_, ctx) => ctx.route(/dunk_med\.webp/, (r) => r.abort()) });
  await q.waitForFunction(() => /Não foi possível preparar/.test(document.querySelector('#arNote').textContent), null, { timeout: 30000 });
  await q.click('#arBtn');
  assert.match(await q.innerText('#toast'), /Não foi possível preparar/);
  assert.deepEqual(q.erros, []);
});

test('segunda loja: marca, cores, produtos e links trocam, nos dois endereços', async (t) => {
  for (const base of [`${PAGES}?loja=ficticia`, `${srv.url}/ficticia/`]) {
    const p = await pagina(t, base);
    await p.waitForSelector('.card');
    assert.equal(await p.title(), 'Aurora Teste');
    assert.match(await p.innerText('#brand'), /Aurora Teste/);
    assert.deepEqual(await p.locator('.card h3').allInnerTexts(), ['Runner Teste', 'Casual Teste']);   // o de preço inválido fica de fora
    assert.deepEqual(await p.locator('.chip').allInnerTexts(), ['Todos', 'Fictícia', 'Outra']);
    const css = (v) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);
    assert.equal(await css('--cor'), '#ffd400');
    assert.equal(await css('--cor-txt'), '#1d1d1f');   // texto escuro sobre amarelo
    assert.doesNotMatch(await p.innerText('body'), /Vitrine 3D|Jordan/);
    await p.locator('.chip', { hasText: 'Outra' }).click();
    assert.equal(await p.locator('.card').count(), 1);
    await p.click('#privacidade');
    await p.waitForURL(/privacidade/);
    await p.click('#voltar');
    await p.waitForSelector('.card');
    assert.equal(await p.title(), 'Aurora Teste');
    await p.locator('.card').first().click();
    await p.click('#footBtn');
    await p.waitForURL(/provador\.html/);
    await p.waitForFunction(() => /Runner Teste/.test(document.querySelector('#name').textContent));
    assert.match(await p.title(), /Aurora Teste/);
    limpa(p);
  }
});

test('loja.json malicioso não executa nada', async (t) => {
  for (const pg of ['index.html', 'provador.html']) {
    const p = await pagina(t, `${PAGES}${pg}?loja=maliciosa${pg === 'index.html' ? '#alvo' : '&p=alvo'}`);
    await p.waitForFunction(() => document.querySelector('.card, #car button'));
    if (pg === 'index.html') { await fichaAberta(p); await p.hover('#vars button'); }
    await p.waitForTimeout(1500);
    assert.equal(await p.evaluate(() => window.__xss), undefined);
    assert.equal(await p.locator('img[src="x"], [onerror], [onmouseover], [onload]').count(), 0);
    if (pg === 'index.html') assert.equal(await p.locator('.card').count(), 1);
    limpa(p);
  }
  const q = await pagina(t, `${PAGES}?loja=${encodeURIComponent('"><img src=x onerror=window.__xss=1>')}`);
  await q.waitForSelector('#aviso h1');
  assert.equal(await q.evaluate(() => window.__xss), undefined);
});

test('loja inexistente e página inexistente explicam o que houve', async (t) => {
  const p = await pagina(t, `${PAGES}?loja=nao-existe`);
  await p.waitForSelector('#aviso h1');
  assert.match(await p.innerText('#aviso'), /Loja não encontrada/);
  const q = await pagina(t, `${PAGES}qualquer/coisa`);
  await q.click('#inicio');
  await q.waitForSelector('.card');
  assert.equal(q.url(), PAGES);
});

const terminou = (p) => p.waitForFunction(() => document.querySelector('#loading.off') || document.querySelector('#loading button:not(#start)'), null, { timeout: 120000 });

test('provador com câmera (simulada): abre, troca de cor, tira foto e só usa o teclado', async (t) => {
  const p = await pagina(t, `${PAGES}provador.html?p=dunk&v=dunk_b&s=39`);
  await p.click('#start:not([disabled])');
  await terminou(p);
  assert.ok(await p.locator('#loading.off').count(), await p.innerText('#loading'));
  assert.match(await p.innerText('#name'), /White Royal · tam\. 39/);
  assert.match(await p.innerText('#name'), /Confirme a numeração com a loja/);
  assert.ok(await p.evaluate(() => document.querySelector('#name').getBoundingClientRect().bottom <= document.querySelector('#car').getBoundingClientRect().top), 'o aviso encosta nas bolinhas de cor');
  if (process.env.FOTO) await p.screenshot({ path: process.env.FOTO });
  assert.deepEqual(await semNome(p), []);
  await p.locator('#car button').nth(2).focus();
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /Ice Blue/.test(document.querySelector('#name').textContent));
  await p.waitForTimeout(500);
  await p.keyboard.press('Enter');
  await p.waitForSelector('#prev.on');
  await p.waitForFunction(() => document.querySelector('#prev img').naturalWidth > 0);
  await p.keyboard.press('Escape');
  assert.ok(!await p.isVisible('#prev'));
  limpa(p);
});

test('provador com câmera negada ou ausente: explica e deixa tentar de novo', async (t) => {
  for (const [nome, texto] of [['NotAllowedError', /não foi liberada/], ['NotFoundError', /Nenhuma câmera/], ['NotReadableError', /ocupada/]]) {
    const p = await pagina(t, `${PAGES}provador.html`, {
      antes: (_, ctx) => ctx.addInitScript((n) => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('teste', n)); }, nome),
    });
    await p.click('#start:not([disabled])');
    await terminou(p);
    assert.match(await p.innerText('#loading'), texto);
    assert.ok(await p.isVisible('#loading button'));
    await p.click('#loading a');
    await p.waitForSelector('.card');
  }
});

test('provador sem o modelo: GLB que falta cai para as fotos; sem rede de detecção, explica', async (t) => {
  const p = await pagina(t, `${PAGES}provador.html?loja=ficticia&p=casual-teste`);
  await p.click('#start:not([disabled])');
  await terminou(p);
  assert.ok(await p.locator('#loading.off').count());
  await p.waitForTimeout(4000);
  assert.doesNotMatch(await p.innerText('#toast'), /Não foi possível/);
  for (const falha of [(r) => r.abort(), (r) => r.fulfill({ status: 503 })]) {
    const q = await pagina(t, `${PAGES}provador.html`, { antes: async (_, ctx) => {
      await ctx.route(/NN_FOOT/, falha);
      await ctx.addInitScript(() => { const m = navigator.mediaDevices, g = m.getUserMedia.bind(m); m.getUserMedia = async (c) => (window.__video = await g(c)); });
    } });
    await q.click('#start:not([disabled])');
    await terminou(q);
    assert.match(await q.innerText('#loading'), /não terminou de baixar/);
    assert.ok(await q.evaluate(() => !window.__video || window.__video.getTracks().every((x) => x.readyState === 'ended')), 'câmera ficou ligada');
  }
});

test('validador: aponta cada erro do cadastro e aprova a demonstração', async () => {
  const ler = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
  assert.deepEqual(validarLoja(await ler('../lojas/demo/loja.json')).erros, []);
  const f = validarLoja(await ler('lojas/ficticia/loja.json')).erros.join('\n');
  assert.match(f, /Ignorado\), price: "99,90" está entre aspas/);
  assert.match(f, /nao-existe\.glb não existe/);
  assert.ok(validarLoja(await ler('lojas/maliciosa/loja.json')).erros.length >= 8);
  assert.match(validarLoja({ nome: 'X', whatsapp: '51 99999-0000', produtos: [] }).erros.join(), /55 \+ DDD/);
  assert.ok(validarLoja([]).erros.length);
});

test('guia de fotos: cabe em 320 px, tem as seis fotos desenhadas, funciona por teclado e imprime em A4', async (t) => {
  const p = await pagina(t, `${srv.url}/demo/guia-de-fotos.html`, { viewport: { width: 320, height: 640 } });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rolagem lateral');
  assert.equal(await p.locator('.foto').count(), 6);
  assert.equal(await p.locator('.foto svg[role=img][aria-label]').count(), 12);
  // desenho que aponta para uma peça inexistente some sem dar erro
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('use')].map((u) => u.getAttribute('href')).filter((h) => !document.querySelector(h))), []);
  assert.deepEqual(await semNome(p), []);
  await p.locator('.lista input').first().focus();
  await p.keyboard.press('Space');
  assert.ok(await p.locator('.lista input').first().isChecked());
  await p.evaluate(() => { window.print = () => { window.imprimiu = true; }; });
  await p.click('#imprimir');
  assert.ok(await p.evaluate(() => window.imprimiu));
  const pdf = (await p.pdf({ preferCSSPageSize: true })).toString('latin1');
  assert.match(pdf, /MediaBox ?\[0 0 59[45][.\d]* 84[12]/);
  assert.ok((pdf.match(/\/Type ?\/Page\b/g) || []).length <= 7);
  limpa(p);
});

test('validador: avisa sobre foto pequena, sem transparência, virada ou que não é WebP', async (t) => {
  assert.deepEqual(conferirFoto('lat', await readFile(new URL('../img/dunk_lat.webp', import.meta.url))), []);
  assert.deepEqual(lerWebp(await readFile(new URL('../img/dunk_lat.webp', import.meta.url))), { largura: 785, altura: 336, transparencia: true });
  // arquivos feitos pelo próprio navegador, para conferir a leitura contra um codificador real
  const p = await pagina(t, `${PAGES}privacidade.html`);
  const foto = async (w, h, fundo, q) => Buffer.from(await p.evaluate(([W, H, f, Q]) => {
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), x = c.getContext('2d');
    if (f) { x.fillStyle = '#ccc'; x.fillRect(0, 0, W, H); }
    x.fillStyle = '#a33'; x.fillRect(W / 4, H / 4, W / 2, H / 2);
    return c.toDataURL('image/webp', Q).split(',')[1];
  }, [w, h, fundo, q]), 'base64');
  for (const q of [0.8, 1]) {
    assert.deepEqual(conferirFoto('lat', await foto(1000, 450, false, q)), []);
    assert.deepEqual(lerWebp(await foto(1001, 453, true, q)), { largura: 1001, altura: 453, transparencia: false });
  }
  assert.match(conferirFoto('med', await foto(1000, 450, true, 0.8)).join(), /não tem transparência/);
  assert.match(conferirFoto('lat', await foto(300, 140, false, 0.8)).join(), /300 x 140 pixels/);
  assert.match(conferirFoto('lat', await foto(450, 1000, false, 0.8)).join(), /mais alta que larga/);
  assert.match(conferirFoto('topL', await foto(1000, 450, false, 0.8)).join(), /bico ficar para cima/);
  const inteira = await foto(1000, 450, false, 0.8);
  for (const ruim of [Buffer.from('foto.jpg renomeada'), Buffer.alloc(0), inteira.subarray(0, inteira.length - 20)]) assert.match(conferirFoto('lat', ruim).join(), /não é um WebP inteiro/);
});

test('validador: foto gigante ou pasta com nome de foto não derruba a conferência', async (t) => {
  const raiz = await mkdtemp(join(tmpdir(), 'vitrine-'));
  t.after(() => rm(raiz, { recursive: true }));
  await mkdir(join(raiz, 'img', 'x_med.webp'), { recursive: true });
  const boa = fileURLToPath(new URL('../img/dunk_lat.webp', import.meta.url));
  for (const k of ['lat', '03']) await copyFile(boa, join(raiz, 'img', `x_${k}.webp`));
  const g = await open(join(raiz, 'img', 'x_04.webp'), 'w');   // esparso: não ocupa 3 GiB no disco
  await g.truncate(3 * 2 ** 30);
  await g.close();
  const r = validarLoja({ nome: 'X', whatsapp: '5551999990000', produtos: [{ id: 'x', name: 'X', price: 1, variants: [{ vid: 'x', nick: 'X' }] }] }, { raiz });
  assert.equal(r.erros.length, 1, r.erros.join());
  assert.match(r.erros[0], /x_med\.webp \(é uma pasta/);
  assert.match(r.avisos.join(), /x_04\.webp não é um WebP inteiro/);
  assert.doesNotMatch(r.avisos.join(), /x_(lat|03)\.webp/);
});
