// Integração com o Mercado Livre, de ponta a ponta, contra um Mercado Livre FALSO (servidor/ml-falso.mjs):
// sem internet e sem credenciais. Precisa de: cd servidor && npm ci
//   node --test testes/mercadolivre.test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { lerWebp, validarLoja } from '../tools/loja.mjs';
import { FOTOS, SEGREDO, abrirMlFalso, ambiente, anuncioFalso, criarConvite, entrar, lerConfig, montar, navegador, portaLivre, sharp } from './ml-ambiente.mjs';
const { baixarFoto, conferirLinkDeFoto, tratarFoto } = await import('../servidor/fotos.mjs');
const { criarCofre } = await import('../servidor/cofre.mjs');

test('configuração: exige as variáveis, https e a URL de retorno exata, sem mostrar segredos', () => {
  const ok = { ML_CLIENT_ID: '123', ML_CLIENT_SECRET: 'xyz-segredo', ML_REDIRECT_URI: 'https://v.exemplo.com/vitrine-3d/api/ml/retorno', VITRINE_URL: 'https://v.exemplo.com/vitrine-3d', VITRINE_CHAVE: 'f'.repeat(64) };
  assert.equal(lerConfig(ok).base, '/vitrine-3d');
  assert.equal(lerConfig({ ...ok, VITRINE_URL: 'https://v.exemplo.com', ML_REDIRECT_URI: 'https://v.exemplo.com/api/ml/retorno' }).base, '');
  assert.throws(() => lerConfig({}), /ML_CLIENT_ID, ML_CLIENT_SECRET, ML_REDIRECT_URI, VITRINE_URL, VITRINE_CHAVE/);
  assert.throws(() => lerConfig({ ...ok, ML_REDIRECT_URI: 'https://v.exemplo.com/outra' }), /exatamente https:\/\/v\.exemplo\.com\/vitrine-3d\/api\/ml\/retorno/);
  assert.throws(() => lerConfig({ ...ok, VITRINE_URL: 'http://v.exemplo.com/vitrine-3d', ML_REDIRECT_URI: 'http://v.exemplo.com/vitrine-3d/api/ml/retorno' }), /https/);
  assert.throws(() => lerConfig({ ...ok, VITRINE_URL: 'http://localhost:1/vitrine-3d', ML_REDIRECT_URI: 'http://localhost:1/vitrine-3d/api/ml/retorno' }), /https/, 'http em localhost só no modo simulado');
  assert.throws(() => lerConfig({ ...ok, VITRINE_URL: 'https://v.exemplo.com/loja' }), /vitrine-3d/);
  assert.throws(() => lerConfig({ ...ok, VITRINE_CHAVE: 'curta' }), /64 caracteres/);
  for (const ruim of [{}, { ...ok, VITRINE_CHAVE: 'x' }, { ...ok, ML_REDIRECT_URI: 'ftp://x' }]) {
    try { lerConfig(ruim); } catch (e) { assert.ok(!e.message.includes('xyz-segredo'), e.message); }
  }
});

test('login: state e PKCE S256, cookies seguros, token cifrado no banco e nada de segredo no navegador', async (t) => {
  const e = await ambiente(t);
  const { nav, url } = await entrar(e);
  assert.equal(url.pathname, '/lojista.html');
  assert.equal(url.search, '', 'voltou sem erro');
  const pedidoDeLogin = e.ml.chamadas.find((c) => c.startsWith('GET /authorization'));
  const qs = new URLSearchParams(pedidoDeLogin.split('?')[1]);
  assert.equal(qs.get('code_challenge_method'), 'S256');
  assert.ok(qs.get('state').length >= 43 && qs.get('code_challenge').length === 43);
  assert.ok(!pedidoDeLogin.includes(SEGREDO), 'o segredo não vai na URL de login');
  for (const c of nav.cookiesVistos.filter((c) => /^vitrine_(sessao|estado)=[^;]+/.test(c))) assert.match(c, /HttpOnly; SameSite=Lax/);
  const eu = await (await nav.json(`${e.site}/api/eu`)).json();
  assert.deepEqual(eu, { apelido: 'LOJA.TESTE', conectado: true, lojas: [{ id: 'loja-teste', nome: 'Loja Teste', produtos: 0 }] });
  // No banco, o token está cifrado e abre com a chave
  const conta = e.db.prepare('SELECT acesso, renovacao FROM contas WHERE usuario = ?').get('700100200');
  assert.ok(!conta.acesso.startsWith('APP_USR') && !conta.renovacao.startsWith('TG-'));
  assert.match(criarCofre('ab'.repeat(32)).abrir(conta.acesso), /^APP_USR-/);
  assert.equal(e.db.prepare('SELECT count(*) AS n FROM pendentes').get().n, 0, 'state usado uma vez e apagado');
  const lista = await (await nav.json(`${e.site}/api/ml/anuncios`)).text();
  for (const s of [SEGREDO, 'APP_USR', 'TG-']) assert.ok(!lista.includes(s) && !JSON.stringify(eu).includes(s), s);
});

test('login: state de outro navegador, repetido ou recusado não guarda nada', async (t) => {
  const e = await ambiente(t);
  // Ataque: a vítima abre o retorno com o code e o state de quem atacou
  const atacante = navegador(e.origem);
  const r1 = await atacante.pedir(`${e.site}/api/ml/conectar?convite=${e.codigo}`);
  const volta = (await fetch(r1.headers.get('location'), { redirect: 'manual' })).headers.get('location');
  const vitima = navegador(e.origem);
  const { url } = await vitima.ir(volta);
  assert.equal(new URL(url).searchParams.get('erro'), 'estado');
  assert.equal(e.db.prepare('SELECT count(*) AS n FROM contas').get().n, 0);
  assert.equal(e.db.prepare('SELECT count(*) AS n FROM lojas').get().n, 0);
  // O próprio atacante também não consegue usar o state de novo (uso único)
  const { url: url2 } = await atacante.ir(volta);
  assert.equal(new URL(url2).searchParams.get('erro'), 'estado');
  assert.equal((await vitima.json(`${e.site}/api/eu`)).status, 401);
  // O convite continua valendo para o lojista de verdade
  const { url: url3 } = await entrar(e);
  assert.equal(url3.search, '');
});

test('login: lojista que recusa no Mercado Livre volta com aviso', async (t) => {
  const porta = await portaLivre(), site = `http://localhost:${porta}`;
  const ml = await abrirMlFalso({ redirectUri: `${site}/api/ml/retorno`, usuarios: [{ id: '1', apelido: 'A', itens: [] }], negar: true });
  const dados = mkdtempSync(join(tmpdir(), 'vitrine-ml-'));
  const config = lerConfig({ ML_SIMULADO: 'sim', ML_CLIENT_ID: '1234567890', ML_CLIENT_SECRET: SEGREDO, ML_REDIRECT_URI: `${site}/api/ml/retorno`, VITRINE_URL: site, VITRINE_CHAVE: 'ab'.repeat(32), VITRINE_DADOS: dados, ML_AUTH_URL: ml.authUrl, ML_API_URL: ml.url, ML_FOTOS_HOSTS: '127.0.0.1' });
  const { db, servidor } = montar(config);
  await new Promise((ok) => servidor.listen(porta, '127.0.0.1', ok));
  t.after(() => { servidor.closeAllConnections(); servidor.close(); ml.fechar(); db.close(); rmSync(dados, { recursive: true, force: true }); });
  const codigo = criarConvite(db, { loja: 'loja-x', nome: 'X' });
  const { url } = await navegador(`http://localhost:${porta}`).ir(`${site}/api/ml/conectar?convite=${codigo}`);
  assert.equal(new URL(url).searchParams.get('erro'), 'negado');
  assert.equal(db.prepare('SELECT count(*) AS n FROM contas').get().n, 0);
});

test('convite: uso único, dono é quem conectou primeiro, e sem convite não se guarda token', async (t) => {
  const e = await ambiente(t);
  assert.equal((await entrar(e)).url.search, '');
  // Outra conta tenta o mesmo convite
  e.ml.aprovarComo(e.outro.id);
  assert.equal((await entrar(e)).url.searchParams.get('erro'), 'convite');
  // Sem convite e sem loja: recusa e não guarda o token
  assert.equal((await entrar(e, undefined, null)).url.searchParams.get('erro'), 'sem-loja');
  assert.equal(e.db.prepare('SELECT count(*) AS n FROM contas WHERE usuario = ?').get(e.outro.id).n, 0);
  // O dono entra de novo sem convite
  e.ml.aprovarComo(e.lojista.id);
  assert.equal((await entrar(e, undefined, null)).url.search, '');
  assert.equal((await navegador(e.origem).ir(`${e.site}/api/ml/conectar?convite=inventado`)).url.includes('erro=convite'), true);
  assert.throws(() => criarConvite(e.db, { loja: 'demo', nome: 'X' }), /repositório/);
  assert.throws(() => criarConvite(e.db, { loja: 'api', nome: 'X' }), /reservado/);
  assert.throws(() => criarConvite(e.db, { loja: 'loja-teste', nome: 'X' }), /já está ligada/);
});

test('anúncios: só os da própria conta, 20 por tela, pelo /items/bulk', async (t) => {
  const e = await ambiente(t, { itens: 45 });
  const { nav } = await entrar(e);
  const p1 = await (await nav.json(`${e.site}/api/ml/anuncios`)).json();
  assert.equal(p1.total, 45); assert.equal(p1.paginas, 3); assert.equal(p1.anuncios.length, 20);
  const a = p1.anuncios[0];
  assert.deepEqual({ ...a, fotos: a.fotos.length }, { id: 'MLB1001', titulo: 'Tênis Teste 1', preco: 301, moeda: 'BRL', estoque: 0, link: 'https://produto.mercadolivre.com.br/MLB-1001-tenis-_JM', status: 'active', marca: 'Marca Teste', cor: 'Azul', sku: 'SKU-MLB1001', fotos: 5, importado: false });
  const p3 = await (await nav.json(`${e.site}/api/ml/anuncios?pagina=3`)).json();
  assert.equal(p3.anuncios.length, 5);
  assert.ok(p3.anuncios.every((x) => !x.id.startsWith('MLB9')));
  assert.ok(e.ml.chamadas.some((c) => c.startsWith('GET /items/bulk?ids=')));
  assert.ok(!e.ml.chamadas.some((c) => c.startsWith('GET /items?ids=')), 'não usa o multiget descontinuado');
  assert.equal((await navegador(e.origem).json(`${e.site}/api/ml/anuncios`)).status, 401, 'sem sessão');
});

test('anúncios: acima de 1000 usa search_type=scan com scroll_id', async (t) => {
  const e = await ambiente(t, { itens: 0 });
  for (let i = 0; i < 1234; i++) e.lojista.itens.push(anuncioFalso({ id: `MLB${50000 + i}`, vendedor: e.lojista.id }));
  const { nav } = await entrar(e);
  const r = await (await nav.json(`${e.site}/api/ml/anuncios?pagina=62`)).json();
  assert.equal(r.total, 1234); assert.equal(r.paginas, 62); assert.equal(r.anuncios.length, 14);
  assert.equal(r.anuncios.at(-1).id, 'MLB51233');
  assert.ok(e.ml.chamadas.some((c) => c.includes('search_type=scan&scroll_id=')));
});

test('token vencido: renova uma vez só, mesmo com pedidos ao mesmo tempo, e pede login quando a renovação morre', async (t) => {
  const e = await ambiente(t, { atrasoRenovacao: 200 });
  const { nav } = await entrar(e);
  e.ml.expirarAcessos();
  e.db.prepare('UPDATE contas SET expira = 0').run();
  const rs = await Promise.all([1, 2, 3].map(() => nav.json(`${e.site}/api/ml/anuncios?atualizar=1`)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
  assert.equal(e.ml.chamadas.filter((c) => c === 'POST /oauth/token').length, 2, 'um login e uma renovação');
  // A renovação nova também funciona (o refresh token foi trocado e guardado)
  e.ml.expirarAcessos();
  e.db.prepare('UPDATE contas SET expira = 0').run();
  assert.equal((await nav.json(`${e.site}/api/ml/anuncios?atualizar=1`)).status, 200);
  // Token recusado antes da hora (401 do Mercado Livre): renova e tenta de novo
  e.ml.expirarAcessos();
  assert.equal((await nav.json(`${e.site}/api/ml/anuncios?atualizar=1`)).status, 200);
  // Renovação revogada: pede para conectar de novo e esquece os tokens
  e.ml.expirarAcessos(); e.ml.revogarRenovacoes();
  e.db.prepare('UPDATE contas SET expira = 0').run();
  const r = await nav.json(`${e.site}/api/ml/anuncios?atualizar=1`);
  assert.equal(r.status, 401);
  assert.match((await r.json()).erro, /Conecte a conta de novo/);
  assert.equal(e.db.prepare('SELECT count(*) AS n FROM contas').get().n, 0);
});

test('sem offline_access (sem refresh token): funciona por 6 h e depois pede login', async (t) => {
  const e = await ambiente(t, { comRenovacao: false });
  const { nav } = await entrar(e);
  assert.equal((await nav.json(`${e.site}/api/ml/anuncios`)).status, 200);
  e.db.prepare('UPDATE contas SET expira = 0').run();
  const r = await nav.json(`${e.site}/api/ml/anuncios?atualizar=1`);
  assert.equal(r.status, 401);
});

test('importar: dados vêm do Mercado Livre, fotos com fundo transparente, loja.json válido e servido pelo site', async (t) => {
  const e = await ambiente(t);
  const { nav } = await entrar(e);
  const r = await nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: [
    { id: 'MLB1001', fotos: { lat: 1, med: 2, '03': 3, '04': 4, topL: 5 }, preco: 1, titulo: '<script>' },
    { id: 'MLB1002' },
  ] });
  const corpo = await r.json();
  assert.equal(r.status, 200, JSON.stringify(corpo));
  assert.deepEqual(corpo.importados.map((i) => i.produto), ['mlb1001', 'mlb1002']);
  assert.deepEqual(corpo.erros, []);
  assert.ok(corpo.importados[0].avisos.some((m) => /^Pé esquerdo de cima \(foto 5\): o fundo não é branco/.test(m)), corpo.importados[0].avisos.join(' | '));
  assert.ok(corpo.importados[0].avisos.some((m) => /^Pé esquerdo de cima \(foto 5\): não tem transparência/.test(m)), 'conferência do tools/loja.mjs, em palavras do lojista');
  assert.ok(corpo.importados[1].avisos.some((m) => /sem as duas fotos de cima/.test(m)));
  assert.ok(corpo.importados.flatMap((i) => i.avisos).every((m) => !/img\/|produto \d/.test(m)), 'aviso sem caminho de arquivo');
  const loja = JSON.parse(readFileSync(join(e.dados, 'lojas/loja-teste/loja.json'), 'utf8'));
  assert.deepEqual(validarLoja(loja, { raiz: e.dados }).erros, []);
  const p = loja.produtos.find((x) => x.id === 'mlb1001');
  assert.deepEqual({ name: p.name, price: p.price, estoque: p.estoque, link: p.link, brand: p.brand, origem: p.origem, vid: p.variants[0].vid },
    { name: 'Tênis Teste 1', price: 301, estoque: 0, link: 'https://produto.mercadolivre.com.br/MLB-1001-tenis-_JM', brand: 'Marca Teste', origem: { plataforma: 'mercadolivre', id: 'MLB1001' }, vid: 'loja-teste-mlb1001' });
  // Foto principal: cantos transparentes, tênis opaco, corte rente (mais larga que alta)
  const lat = readFileSync(join(e.dados, 'img/loja-teste-mlb1001_lat.webp'));
  const info = lerWebp(lat);
  assert.ok(info.transparencia && info.largura > info.altura * 1.8, JSON.stringify(info));
  const { data, info: i2 } = await sharp(lat).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0, 'canto transparente');
  const meio = (Math.floor(i2.height / 2) * i2.width + Math.floor(i2.width / 2)) * 4;
  assert.equal(data[meio + 3], 255, 'tênis opaco');
  // O site entrega o catálogo e as fotos pelos mesmos caminhos das lojas do repositório
  for (const [caminho, tipo] of [['/loja-teste/', 'text/html'], ['/loja-teste/lojas/loja-teste/loja.json', 'application/json'], ['/vitrine-3d/lojas/loja-teste/loja.json', 'application/json'],
    ['/loja-teste/img/loja-teste-mlb1001_lat.webp', 'image/webp'], ['/img/loja-teste-mlb1002_04.webp', 'image/webp'], ['/img/aj1_lat.webp', 'image/webp']]) {
    const s = await fetch(`${e.origem}${caminho}`);
    assert.equal(s.status, 200, caminho); assert.ok(s.headers.get('content-type').startsWith(tipo), caminho);
  }
  assert.equal((await fetch(`${e.origem}/loja-teste`, { redirect: 'manual' })).headers.get('location'), '/loja-teste/');
  // Marcado como importado na lista
  const lista = await (await nav.json(`${e.site}/api/ml/anuncios`)).json();
  assert.deepEqual(lista.anuncios.filter((a) => a.importado).map((a) => a.id), ['MLB1001', 'MLB1002']);
  assert.equal((await (await nav.json(`${e.site}/api/eu`)).json()).lojas[0].produtos, 2);
  // Importar de novo troca o produto, sem duplicar, e apaga a foto de cima que saiu
  e.lojista.itens[0].price = 350;
  await nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: [{ id: 'MLB1001' }] });
  const de_novo = JSON.parse(readFileSync(join(e.dados, 'lojas/loja-teste/loja.json'), 'utf8'));
  assert.equal(de_novo.produtos.length, 2);
  assert.equal(de_novo.produtos.find((x) => x.id === 'mlb1001').price, 350);
  assert.ok(!existsSync(join(e.dados, 'img/loja-teste-mlb1001_topL.webp')));
});

test('importar: recusa anúncio de outra conta, com poucas fotos, escolha repetida, loja alheia e pedido de outro site', async (t) => {
  const e = await ambiente(t);
  e.lojista.itens.push(e.novo(e.lojista, 'MLB1999', 3), e.novo(e.lojista, 'MLB1998', 4, { currency_id: 'USD' }));
  e.lojista.itens.at(-1).currency_id = 'USD';
  const { nav } = await entrar(e);
  const r = await nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: [
    { id: 'MLB9001' }, { id: 'MLB1999' }, { id: 'MLB1001', fotos: { lat: 1, med: 1, '03': 3, '04': 4 } }, { id: 'MLB1002', fotos: { lat: 1, med: 2, '03': 3, '04': 9 } }, { id: 'MLB7777' }, { id: 'MLB1998' },
  ] });
  assert.equal(r.status, 422);
  const { erros } = await r.json();
  assert.deepEqual(erros.map((x) => x.id), ['MLB9001', 'MLB1999', 'MLB1001', 'MLB1002', 'MLB7777', 'MLB1998']);
  assert.match(erros[0].mensagem, /não é da sua conta/);
  assert.match(erros[1].mensagem, /precisa de 4/);
  assert.match(erros[2].mensagem, /dois ângulos/);
  assert.match(erros[3].mensagem, /não existe/);
  assert.match(erros[4].mensagem, /não encontrou/);
  assert.match(erros[5].mensagem, /USD/);
  assert.ok(!existsSync(join(e.dados, 'lojas/loja-teste/loja.json')));
  // Contra CSRF: sem a origem do site ou fora de JSON, recusa
  const semOrigem = await nav.pedir(`${e.site}/api/lojas/loja-teste/importar`, { method: 'POST', body: '{"anuncios":[{"id":"MLB1001"}]}', headers: { 'content-type': 'application/json' } });
  assert.equal(semOrigem.status, 403);
  const form = await nav.pedir(`${e.site}/api/lojas/loja-teste/importar`, { method: 'POST', body: 'anuncios=1', headers: { origin: e.origem, 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 415);
  // Loja de outra conta
  criarConvite(e.db, { loja: 'loja-outra', nome: 'Outra' });
  e.db.prepare('INSERT INTO lojas (id, nome, usuario) VALUES (?, ?, ?)').run('loja-outra2', 'Outra 2', e.outro.id);
  assert.equal((await nav.json(`${e.site}/api/lojas/loja-outra2/importar`, { anuncios: [{ id: 'MLB1001' }] })).status, 403);
  assert.equal((await nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: Array.from({ length: 21 }, (_, i) => ({ id: `MLB${i}` })) })).status, 400);
});

test('importar: duas importações ao mesmo tempo na mesma loja não perdem produto', async (t) => {
  const e = await ambiente(t, { itens: 4 });
  const { nav } = await entrar(e);
  const rs = await Promise.all(['MLB1001', 'MLB1002', 'MLB1003', 'MLB1004'].map((id) => nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: [{ id }] })));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200]);
  const loja = JSON.parse(readFileSync(join(e.dados, 'lojas/loja-teste/loja.json'), 'utf8'));
  assert.deepEqual(loja.produtos.map((p) => p.id).sort(), ['mlb1001', 'mlb1002', 'mlb1003', 'mlb1004']);
});

test('site: só a lista de permissão, loja do repositório vence a importada, cabeçalhos de segurança', async (t) => {
  const e = await ambiente(t);
  mkdirSync(join(e.dados, 'lojas/demo'), { recursive: true });
  writeFileSync(join(e.dados, 'lojas/demo/loja.json'), '{"nome":"FALSA"}');
  writeFileSync(join(e.dados, 'segredo.txt'), 'x');
  const demo = await (await fetch(`${e.origem}/lojas/demo/loja.json`)).json();
  assert.notEqual(demo.nome, 'FALSA');
  for (const c of ['/servidor/.env.exemplo', '/servidor/servidor.mjs', '/tools/importar.mjs', '/testes/servidor.mjs', '/.git/config', '/README.md', '/CHECKPOINT.md',
    '/segredo.txt', '/vitrine.db', '/lojas/../segredo.txt', '/img/..%2f..%2fservidor%2fconfig.mjs', '/%2e%2e/%2e%2e/etc/passwd', '/models3d/nb550.glb', '/demo/.gitignore']) {
    const r = await fetch(`${e.origem}${c}`);
    assert.equal(r.status, 404, c);
  }
  const pagina = await fetch(`${e.origem}/vitrine-3d/`);
  assert.equal(pagina.status, 200);
  assert.match(pagina.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(pagina.headers.get('x-content-type-options'), 'nosniff');
  assert.doesNotMatch(pagina.headers.get('content-security-policy'), /127\.0\.0\.1/);
  const painel = await fetch(`${e.origem}/lojista.html`);
  assert.match(painel.headers.get('content-security-policy'), /img-src 'self' blob: data: https:\/\/127\.0\.0\.1/);
  assert.equal((await fetch(`${e.origem}/index.html`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${e.origem}/api/nada`)).status, 404);
});

test('fotos: só do Mercado Livre, sem redirecionamento, com limite de tamanho, e o branco do tênis fica', async () => {
  const hosts = ['mlstatic.com'];
  assert.equal(conferirLinkDeFoto('https://http2.mlstatic.com/D_NQ_NP_1-O.jpg', hosts).hostname, 'http2.mlstatic.com');
  for (const u of ['http://http2.mlstatic.com/a.jpg', 'https://mlstatic.com.evil.com/a.jpg', 'https://evilmlstatic.com/a.jpg', 'https://a:b@http2.mlstatic.com/a.jpg', 'file:///etc/passwd', 'https://127.0.0.1/a.jpg']) {
    assert.throws(() => conferirLinkDeFoto(u, hosts), Error, u);
  }
  const buscarRedir = async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } });
  await assert.rejects(baixarFoto('https://http2.mlstatic.com/a.jpg', { hosts, buscar: buscarRedir }), /respondeu 302/);
  const grande = async () => new Response(new Uint8Array(1024), { headers: { 'content-length': String(30 * 1024 * 1024) } });
  await assert.rejects(baixarFoto('https://http2.mlstatic.com/a.jpg', { hosts, buscar: grande }), /passa de 20 MB/);
  const html = async () => new Response('<html>oi</html>');
  await assert.rejects(baixarFoto('https://http2.mlstatic.com/a.jpg', { hosts, buscar: html }), /não é JPEG/);
  const pequena = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  await assert.rejects(baixarFoto('https://http2.mlstatic.com/a.jpg', { hosts, buscar: async () => new Response(pequena) }), /pequena demais/);
  // A sola branca dentro do tênis não some: só sai o branco que encosta na borda
  const { webp } = await tratarFoto(FOTOS[0], 1400);
  const { data, info } = await sharp(webp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const sola = (Math.floor(info.height * 0.8) * info.width + Math.floor(info.width / 2)) * 4;
  assert.ok(data[sola] > 230 && data[sola + 3] === 255, 'sola branca opaca');
  await assert.rejects(tratarFoto(await sharp({ create: { width: 800, height: 800, channels: 3, background: '#fff' } }).jpeg().toBuffer(), 1000), /toda branca/);
});

test('banco: abre de novo sem perder nada (migração idempotente)', (t) => {
  const pasta = mkdtempSync(join(tmpdir(), 'vitrine-db-'));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  return import('../servidor/banco.mjs').then(({ abrirBanco }) => {
    const arq = join(pasta, 'v.db');
    const a = abrirBanco(arq); a.prepare('INSERT INTO lojas (id, nome, usuario) VALUES (?, ?, ?)').run('x', 'X', '1'); a.close();
    const b = abrirBanco(arq); assert.equal(b.prepare('SELECT count(*) AS n FROM lojas').get().n, 1);
    assert.equal(b.prepare('PRAGMA busy_timeout').get().timeout, 5000); b.close();
    assert.ok(new DatabaseSync(arq));
  });
});

test('login: state com mais de 10 minutos volta com erro=estado e não guarda nada', async (t) => {
  let relogio = Date.now();
  const e = await ambiente(t, { extras: { agora: () => relogio } });
  const nav = navegador(e.origem);
  const r1 = await nav.pedir(`${e.site}/api/ml/conectar?convite=${e.codigo}`);
  const volta = (await fetch(r1.headers.get('location'), { redirect: 'manual' })).headers.get('location');
  relogio += 10 * 60 * 1000 + 1000;   // 10 min e 1 s depois
  const { url } = await nav.ir(volta);
  assert.equal(new URL(url).searchParams.get('erro'), 'estado');
  for (const tabela of ['contas', 'sessoes', 'lojas', 'pendentes']) assert.equal(e.db.prepare(`SELECT count(*) AS n FROM ${tabela}`).get().n, 0, tabela);
  assert.equal(e.db.prepare('SELECT usado FROM convites').get().usado, null, 'o convite continua valendo');
  assert.ok(!nav.jar.has('vitrine_sessao') && !nav.jar.has('vitrine_estado'));
  assert.equal((await nav.json(`${e.site}/api/eu`)).status, 401);
  // Dentro dos 10 minutos, o mesmo caminho entra
  assert.equal((await entrar(e)).url.search, '');
});

test('limite por minuto: conta por sessão ou por IP, e um cliente não trava os outros', async (t) => {
  let relogio = Date.now();
  const e = await ambiente(t, { extras: { porMinuto: 5, agora: () => relogio } });
  const { nav: lojista } = await entrar(e);   // conectar e retorno contam para o IP local, sem sessão
  // Visitante (atrás do Caddy, pelo X-Forwarded-For) gasta o limite dele
  const visitante = navegador(e.origem);
  const doVisitante = { 'x-forwarded-for': '203.0.113.7' };
  const rs = [];
  for (let i = 0; i < 6; i++) rs.push((await visitante.pedir(`${e.site}/api/eu`, { headers: doVisitante })).status);
  assert.deepEqual(rs, [401, 401, 401, 401, 401, 429]);
  // Outro visitante e o lojista logado continuam
  assert.equal((await visitante.pedir(`${e.site}/api/eu`, { headers: { 'x-forwarded-for': '198.51.100.9' } })).status, 401);
  assert.equal((await lojista.json(`${e.site}/api/eu`, undefined)).status, 200);
  // Cookie de sessão inventado não abre uma conta nova no limite: conta pelo IP
  assert.equal((await visitante.pedir(`${e.site}/api/eu`, { headers: { ...doVisitante, cookie: 'vitrine_sessao=inventada' } })).status, 429);
  // O lojista também tem o limite dele, que não afeta o visitante novo
  for (let i = 0; i < 4; i++) await lojista.json(`${e.site}/api/eu`);
  assert.equal((await lojista.json(`${e.site}/api/eu`)).status, 429);
  assert.equal((await visitante.pedir(`${e.site}/api/eu`, { headers: { 'x-forwarded-for': '192.0.2.1' } })).status, 401);
  // No minuto seguinte, todos voltam
  relogio += 60 * 1000;
  assert.equal((await visitante.pedir(`${e.site}/api/eu`, { headers: doVisitante })).status, 401);
  assert.equal((await lojista.json(`${e.site}/api/eu`)).status, 200);
});

test('importar: foto corrompida volta em português, sem a mensagem do sharp, e nada entra', async (t) => {
  const e = await ambiente(t, { itens: 1 });
  const quebrada = FOTOS[0].subarray(0, Math.floor(FOTOS[0].length * 0.6));   // JPEG cortado: o cabeçalho passa, a imagem não abre
  await assert.rejects(sharp(quebrada).raw().toBuffer(), /JPEG|premature/i, 'o sharp de fato falha com esta foto');
  e.lojista.itens.push(anuncioFalso({ id: 'MLB1500', vendedor: e.lojista.id, fotos: [quebrada, ...FOTOS.slice(1, 4)].map((b, k) => e.ml.foto(`MLB1500-${k}.jpg`, b)) }));
  const { nav } = await entrar(e);
  const erroOriginal = console.error; const logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  t.after(() => { console.error = erroOriginal; });
  const r = await nav.json(`${e.site}/api/lojas/loja-teste/importar`, { anuncios: [{ id: 'MLB1500' }] });
  console.error = erroOriginal;
  assert.equal(r.status, 422);
  const { erros } = await r.json();
  assert.equal(erros.length, 1);
  assert.equal(erros[0].mensagem, 'Lado de fora (foto 1): o arquivo da foto parece danificado; troque a foto no anúncio do Mercado Livre');
  assert.doesNotMatch(erros[0].mensagem, /Vips|premature|JPEG image/);
  assert.ok(logs.some((l) => l.includes('MLB1500')), 'o erro original fica no log do servidor');
  assert.ok(!existsSync(join(e.dados, 'lojas/loja-teste/loja.json')));
  assert.ok(!existsSync(join(e.dados, 'img/loja-teste-mlb1500_lat.webp')));
});
