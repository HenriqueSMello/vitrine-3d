// Importador de fotos, sem internet e sem navegador: node --test testes/importar.test.mjs
import assert from 'node:assert/strict';
import { copyFileSync, renameSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { createServer as createTcp } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { acharFotos, buscarFotos, conferirEndereco, ehInterno, lerEscolha, lerFoto, pedir, usarFotos } from '../tools/importar.mjs';

const FOTO = fileURLToPath(new URL('../img/dunk_lat.webp', import.meta.url));
const publico = async () => [{ address: '93.184.216.34' }];
async function pasta(t) { const p = await mkdtemp(join(tmpdir(), 'importar-')); t.after(() => rm(p, { recursive: true, force: true })); return p; }

test('recusa endereço interno, inclusive depois de redirecionar', async (t) => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '100.85.15.11', '172.20.0.1', '192.168.0.1', '169.254.169.254', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '2002:7f00:1::']) assert.ok(ehInterno(ip), ip);
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111']) assert.ok(!ehInterno(ip), ip);
  for (const u of ['http://localhost:8000/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/']) await assert.rejects(conferirEndereco(u), /endereço interno/, u);
  await assert.rejects(conferirEndereco('file:///etc/passwd'), /http/);
  await assert.rejects(conferirEndereco('https://a:b@loja.com/'), /usuário e senha/);
  await assert.rejects(conferirEndereco('https://loja.com/', async () => [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]), /endereço interno/);
  const pedidos = [];
  const buscar = async (u) => { pedidos.push(String(u)); return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/segredo' } }); };
  await assert.rejects(buscarFotos('https://loja.com/', { destino: await pasta(t), buscar, resolver: publico }), /endereço interno/);
  assert.deepEqual(pedidos, ['https://loja.com/']);
});

test('conecta só no IP conferido, sem consultar o DNS de novo', async (t) => {
  const servidor = createServer((q, s) => { s.writeHead(200, { 'content-encoding': 'GZIP' }); s.end(gzipSync(`oi ${q.headers.host}`)); });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  t.after(() => servidor.close());
  const u = new URL(`http://loja.invalid:${servidor.address().port}/`);
  const r = await pedir(u, { ips: [{ address: '127.0.0.1', family: 4 }], signal: AbortSignal.timeout(5000) });
  let corpo = ''; for await (const p of r.body) corpo += p;
  assert.equal(corpo, `oi ${u.host}`);
  // Primeira consulta pública, as seguintes internas: o pedido leva o IP da primeira
  let consultas = 0; const usados = [];
  const resolver = async () => [{ address: consultas++ ? '127.0.0.1' : '93.184.216.34', family: 4 }];
  const buscar = async (_, { ips }) => { usados.push(ips[0].address); return new Response('<img src="/a.jpg">'); };
  await assert.rejects(buscarFotos('https://loja.com/', { destino: await pasta(t), buscar, resolver }), /não achei fotos/);
  assert.deepEqual(usados, ['93.184.216.34']);
});

test('página feita para travar: 8 MB lidos em poucos segundos', () => {
  const MB8 = 8 * 1024 * 1024;
  for (const p of ['<script ', '<meta ', '<img ', '<a ', '<', 'http://a', 'http://', '<script type="application/ld+json">', '<img src="', '<img srcset=", ', '&#0', '<a href=x>']) {
    for (const fim of ['', '>', '.jpg', '</script>', '"></script>']) {
      const inicio = performance.now();
      acharFotos(p.repeat(MB8 / p.length) + fim, 'https://x.com/');
      const s = (performance.now() - inicio) / 1000;
      assert.ok(s < 10, `${p}…${fim} levou ${s.toFixed(1)} s`);
    }
  }
});

test('para depois de 200 tentativas ou quando o tempo acaba', async (t) => {
  const destino = await pasta(t), html = Array.from({ length: 5000 }, (_, i) => `<img src="/${i}.jpg">`).join('');
  let pedidos = 0;
  const buscar = async (u) => { pedidos++; return new Response(u.pathname === '/' ? html : 'x'); };
  await assert.rejects(buscarFotos('https://loja.com/', { destino, buscar, resolver: publico }), /olhei 200 de 5000 arquivo\(s\) e nenhum serviu[\s\S]*0\.jpg: não é JPEG/);
  assert.equal(pedidos, 201);
  pedidos = 0;
  const lento = async (u, { signal }) => { if (u.pathname === '/') return buscar(u); pedidos++; return new Promise((_, falha) => signal.addEventListener('abort', () => falha(signal.reason))); };
  await assert.rejects(buscarFotos('https://loja.com/', { destino, buscar: lento, resolver: publico, tempo: 300 }), /não achei fotos/);
  assert.equal(pedidos, 2);
});

test('site que pinga dados é cortado e resposta 101 não prende o comando', async (t) => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc'), coleta = setInterval(gc, 40);
  const servidor = createTcp((c) => {
    c.on('error', () => {});
    c.once('data', (d) => {
      if (/ \/101\.jpg/.test(d)) return c.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n');
      if (/ \/muda\.jpg/.test(d)) return c.end();
      const html = '<img src="/101.jpg"><img src="/muda.jpg"><img src="/lenta.jpg">';
      if (/ \/ /.test(d)) return c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${html.length}\r\nConnection: close\r\n\r\n${html}`);
      c.write('HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n');
      const pinga = setInterval(() => c.write('x'), 50); c.on('close', () => clearInterval(pinga));
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  t.after(() => { clearInterval(coleta); servidor.close(); });
  const buscar = (u, o) => pedir(new URL(`http://loja.invalid:${servidor.address().port}${u.pathname}`), { ...o, ips: [{ address: '127.0.0.1', family: 4 }] });
  const inicio = performance.now();
  await assert.rejects(buscarFotos('http://loja.com/', { destino: await pasta(t), buscar, resolver: publico, porPedido: 600 }),
    /101\.jpg: o site respondeu 101[\s\S]*muda\.jpg: [\s\S]*lenta\.jpg: o site demorou demais/);
  assert.ok(performance.now() - inicio < 5000);
});

test('acha as fotos do produto na página, na ordem e sem repetir', () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Product","image":["https://cdn.x/p/1.jpg?w=100",{"url":"/p/2.png"}]}]}</script>
    <script type="application/ld+json">{quebrado</script>
    <meta property="og:image" content="https://cdn.x/p/1.jpg?w=1200&amp;h=2">
    <img src="data:image/gif;base64,R0" data-src="p/3.webp"><img src="/logo.svg"><img srcset="/p/4.jpg 300w, /p/4g.jpg 1200w" src="/p/4.jpg">
    <a href='/p/5.jpeg'>ampliar</a><a href="/contato">x</a><script>var g={"u":"https:\\/\\/cdn.x\\/p\\/6.jpg"}</script>`;
  assert.deepEqual(acharFotos(html, 'https://loja.com/t/azul'), ['https://cdn.x/p/1.jpg?w=100', 'https://loja.com/p/2.png', 'https://loja.com/t/p/3.webp',
    'https://loja.com/p/4g.jpg', 'https://loja.com/p/5.jpeg', 'https://cdn.x/p/6.jpg']);
});

test('buscar pelo link: guarda só foto de verdade e monta a página de escolha sem executar texto do site', async (t) => {
  const boa = await readFile(FOTO), destino = await pasta(t);
  const respostas = { '/t"><script>x': '<img src="/a.jpg"><img src="/falsa.jpg"><img src="/some.jpg">', '/a.jpg': boa, '/falsa.jpg': '<html>não é foto' };
  const buscar = async (u) => { const c = respostas[decodeURIComponent(u.pathname)]; return c === undefined ? new Response('', { status: 404 }) : new Response(c); };
  const r = await buscarFotos('https://loja.com/t"><script>x', { destino, buscar, resolver: publico });
  assert.equal(r.fotos.length, 1);
  assert.deepEqual([r.fotos[0].arquivo, r.fotos[0].largura, r.fotos[0].altura], ['01.webp', 785, 336]);
  assert.match(r.ignoradas.join(), /falsa\.jpg: não é JPEG.*some\.jpg: o site respondeu 404/);
  assert.doesNotMatch(await readFile(join(r.pasta, 'escolher.html'), 'utf8'), /<script/);
  await assert.rejects(buscarFotos('https://loja.com/a', { destino, buscar: async () => new Response('<p>sem fotos'), resolver: publico }), /não achei fotos/);
  assert.equal((await readdir(destino)).length, 1, 'busca vazia não deixa pasta para trás');
});

test('buscar em uma pasta enviada pela loja', async (t) => {
  const de = await pasta(t), destino = await pasta(t);
  for (const n of ['10.webp', '2.webp']) await copyFile(FOTO, join(de, n));
  await writeFile(join(de, 'leia.txt'), 'x');
  const r = await buscarFotos(de, { destino });
  assert.deepEqual(r.fotos.map((f) => f.origem.split('/').pop()), ['2.webp', '10.webp']);
  assert.equal(r.ignoradas.length, 1);
  await assert.rejects(buscarFotos(join(de, 'nada'), { destino }), /não é um link nem uma pasta/);
});

test('lê o tamanho de JPEG e PNG e não trava com arquivo quebrado', () => {
  const jpg = Buffer.from('ffd8ffe000040000ffc00011080190025803', 'hex');
  assert.deepEqual(lerFoto(jpg), { tipo: 'jpg', altura: 400, largura: 600 });
  for (const b of [Buffer.alloc(0), Buffer.from('ffd8ffe00000000000000000', 'hex'), Buffer.from('ffd8', 'hex')]) assert.equal(lerFoto(b), null);
});

test('usar: exige autorização e escolha completa, não substitui sem pedir e não grava pela metade', async (t) => {
  const de = await pasta(t), raiz = await pasta(t), destino = await pasta(t);
  for (let i = 1; i <= 4; i++) await copyFile(FOTO, join(de, `${i}.webp`));
  const { pasta: p, fotos } = await buscarFotos(de, { destino });
  const tudo = ['lat=1', 'med=2', '03=3', '04=4', '--autorizado'];
  const copiar = (e, s) => copyFileSync(e, s);
  assert.throws(() => usarFotos(p, 'azul', tudo.slice(0, 4), { raiz, recortar: copiar }), /--autorizado/);
  assert.throws(() => usarFotos(p, '../fora', tudo, { raiz, recortar: copiar }), /não serve como vid/);
  assert.throws(() => lerEscolha(['lat=1'], fotos), /falta escolher: med, 03, 04/);
  assert.throws(() => lerEscolha(['lat=9'], fotos), /não existe a foto 9/);
  assert.throws(() => lerEscolha(['lat=1', 'med=1'], fotos), /duas vezes/);
  assert.throws(() => lerEscolha(['constructor=1'], fotos), /não serve/);
  await mkdir(join(raiz, 'img'));
  const falhaNa4 = (e, s) => { if (e.includes('04.')) throw new Error('sem tênis'); copiar(e, s); };
  assert.throws(() => usarFotos(p, 'azul', tudo, { raiz, recortar: falhaNa4 }), /foto 4 \(04\): sem tênis/);
  assert.deepEqual(await readdir(join(raiz, 'img')), []);
  assert.deepEqual(usarFotos(p, 'azul', tudo, { raiz, recortar: copiar }).avisos, []);
  assert.deepEqual((await readdir(join(raiz, 'img'))).sort(), ['azul_03.webp', 'azul_04.webp', 'azul_lat.webp', 'azul_med.webp']);
  assert.throws(() => usarFotos(p, 'azul', tudo, { raiz, recortar: copiar }), /--trocar/);
  assert.equal(usarFotos(p, 'azul', [...tudo, '--trocar'], { raiz, recortar: copiar }).gravadas.length, 4);
  assert.throws(() => usarFotos(p, 'azul', [...tudo, '--trocr'], { raiz, recortar: copiar }), /não conheço a opção --trocr/);
  // Falha no meio da troca: voltam as quatro antigas e não sobra nada
  const antigas = ['lat', 'med', '03', '04'].map((k) => join(raiz, 'img', `azul_${k}.webp`));
  for (const a of antigas) await writeFile(a, `antiga ${a}`);
  let trocas = 0;
  const mover = (de, para) => { if (++trocas === 6) throw new Error('disco cheio'); renameSync(de, para); };
  assert.throws(() => usarFotos(p, 'azul', [...tudo, '--trocar'], { raiz, recortar: copiar, mover }), /disco cheio/);
  for (const a of antigas) assert.equal(await readFile(a, 'utf8'), `antiga ${a}`);
  assert.equal((await readdir(join(raiz, 'img'))).length, 4);
});
