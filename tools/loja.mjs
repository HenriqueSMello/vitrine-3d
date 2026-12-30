#!/usr/bin/env node
// Cria e confere lojas. Não precisa instalar nada além do Node 22.
//   node tools/loja.mjs criar solado "Solado Calçados"
//   node tools/loja.mjs validar solado      (sem id, confere todas)
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RESERVADOS, regras } from '../loja.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const FOTOS = ['lat', 'med', '03', '04'], FOTOS_EXTRAS = ['topL', 'topR'];
const { ID_LOJA, ehTexto, ehCor, ehId, caminho, linkDoAnuncio, ehEstoque } = regras;
const ver = (v) => (v === undefined ? 'nada' : JSON.stringify(v));

function problemaDoId(id) {
  if (!ID_LOJA.test(id)) return `"${id}" não serve como id: use só letras minúsculas sem acento, números e hífen (ex.: loja-do-ze)`;
  if (RESERVADOS.includes(id)) return `"${id}" é um nome reservado pelo site; escolha outro`;
  return null;
}

// Lado maior mínimo, em pixels, de cada foto já recortada. As de lado viram a textura do modelo 3D.
const TAMANHO = { lat: 700, med: 700, '03': 400, '04': 400, topL: 500, topR: 500 };

/** `b` são os primeiros bytes e `tamanho`, o do arquivo todo. { largura, altura, transparencia }, ou null se não for um WebP inteiro. */
export function lerWebp(b, tamanho = b.length) {
  const txt = (i) => b.toString('latin1', i, i + 4);
  if (b.length < 30 || txt(0) !== 'RIFF' || txt(8) !== 'WEBP' || b.readUInt32LE(4) + 8 > tamanho) return null;
  const tipo = txt(12);
  if (tipo === 'VP8X') return { largura: b.readUIntLE(24, 3) + 1, altura: b.readUIntLE(27, 3) + 1, transparencia: !!(b[20] & 0x10) };
  if (tipo === 'VP8 ') return { largura: b.readUInt16LE(26) & 0x3fff, altura: b.readUInt16LE(28) & 0x3fff, transparencia: false };
  if (tipo === 'VP8L') { const n = b.readUInt32LE(21); return { largura: (n & 0x3fff) + 1, altura: ((n >>> 14) & 0x3fff) + 1, transparencia: !!((n >>> 28) & 1) }; }
  return null;
}

/** Problemas que dá para ver sem abrir a foto. Pé trocado, foto espelhada e recorte ruim só se conferem olhando. */
export function conferirFoto(tipo, bytes, tamanho) {
  const f = lerWebp(bytes, tamanho);
  if (!f) return ['não é um WebP inteiro; exporte de novo nesse formato (mudar só o nome do arquivo não converte)'];
  const r = [], deitada = f.largura > f.altura;
  if (!f.transparencia) r.push(`não tem transparência; retire o fundo${tipo === '03' || tipo === '04' ? '' : ', senão ele vira parte do tênis no 3D'}`);
  if (Math.max(f.largura, f.altura) < TAMANHO[tipo]) r.push(`tem ${f.largura} x ${f.altura} pixels e vai ficar borrada; use ${TAMANHO[tipo]} ou mais no lado maior`);
  if ((tipo === 'lat' || tipo === 'med') && !deitada) r.push('está mais alta que larga; o tênis precisa estar deitado, de lado, e o corte rente a ele');
  if ((tipo === 'topL' || tipo === 'topR') && deitada) r.push('está mais larga que alta; gire até o bico ficar para cima');
  return r;
}

function lerInicio(arq) {
  const fd = openSync(arq, 'r');
  try { const b = Buffer.alloc(30), n = readSync(fd, b, 0, 30, 0); return [b.subarray(0, n), fstatSync(fd).size]; }
  finally { closeSync(fd); }
}

/** Devolve { erros, avisos }. Erro: o site ignora o dado ou a loja não abre. Aviso: abre, mas convém revisar. */
export function validarLoja(d, { raiz = RAIZ } = {}) {
  const erros = [], avisos = [];
  const existe = (arq) => existsSync(join(raiz, arq));
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { erros: ['o arquivo precisa conter um objeto { ... }'], avisos };

  const arquivo = (onde, v) => {
    if (v === undefined || v === null || v === '') return;
    if (!caminho(v)) erros.push(`${onde}: ${ver(v)} não é aceito; use um caminho dentro do site, sem "/" no começo e sem endereço da internet`);
    else if (!existe(v)) erros.push(`${onde}: o arquivo ${v} não existe`);
  };
  const cores = (onde, v) => {
    if (v === undefined || v === null) return;
    if (!Array.isArray(v)) { erros.push(`${onde}: precisa ser uma lista, como ["#1e2f5a", "#ffffff"]`); return; }
    v.filter((c) => !ehCor(c)).forEach((c) => erros.push(`${onde}: ${ver(c)} não é uma cor; use # e seis dígitos, como #1e2f5a`));
  };

  if (!ehTexto(d.nome)) erros.push('nome: falta o nome da loja');
  arquivo('logo', d.logo);
  if (d.cores?.principal !== undefined && !ehCor(d.cores.principal)) erros.push(`cores.principal: ${ver(d.cores.principal)} não é uma cor; use # e seis dígitos, como #0a7d4f`);
  cores('cores.degrade', d.cores?.degrade);
  if (Array.isArray(d.cores?.degrade) && d.cores.degrade.length < 2) avisos.push('cores.degrade: precisa de duas cores ou mais; com menos, o site usa só a principal');
  const zap = String(d.whatsapp ?? '').replace(/\D/g, '');
  if (!zap && !ehTexto(d.whatsapp)) avisos.push('whatsapp: vazio; o cliente não vai conseguir pedir');
  else if (!/^55\d{10,11}$/.test(zap)) erros.push(`whatsapp: ${ver(d.whatsapp)} não é aceito; use 55 + DDD + número, como 5551999990000`);

  if (!Array.isArray(d.produtos)) { erros.push('produtos: falta a lista de produtos [ ... ]'); return { erros, avisos }; }
  if (!d.produtos.length) avisos.push('produtos: a lista está vazia');
  const ids = new Set(), vids = new Set();
  d.produtos.forEach((p, i) => {
    const onde = `produto ${i + 1}${ehTexto(p?.name) ? ` (${p.name.trim()})` : ''}`;
    if (!p || typeof p !== 'object') { erros.push(`${onde}: precisa ser um objeto { ... }`); return; }
    if (!ehId(p.id)) erros.push(`${onde}, id: ${ver(p.id)} não é aceito; use letras sem acento, números, _ e -`);
    else if (['catalogo', 'como'].includes(p.id)) erros.push(`${onde}, id: "${p.id}" é usado pela página; escolha outro`);
    else if (ids.has(p.id)) erros.push(`${onde}, id: "${p.id}" está repetido; o link direto abriria o outro tênis`);
    ids.add(p.id);
    if (!ehTexto(p.name)) erros.push(`${onde}, name: falta o nome do tênis`);
    if (typeof p.price === 'string') erros.push(`${onde}, price: ${ver(p.price)} está entre aspas; escreva só o número, com ponto nos centavos: 499.90`);
    else if (!(Number.isFinite(p.price) && p.price > 0)) erros.push(`${onde}, price: ${ver(p.price)} não é um preço; use um número maior que zero, como 499.90`);
    if (p.estoque !== undefined && p.estoque !== null && !ehEstoque(p.estoque)) erros.push(`${onde}, estoque: ${ver(p.estoque)} não é aceito; use um número inteiro, 0 ou mais`);
    if (p.link !== undefined && p.link !== null && p.link !== '' && !linkDoAnuncio(p.link)) erros.push(`${onde}, link: ${ver(p.link)} não é aceito; use o link https do anúncio no Mercado Livre`);
    if (p.tint !== undefined && (!Array.isArray(p.tint) || p.tint.length !== 3)) avisos.push(`${onde}, tint: precisa ter exatamente três cores; o site vai usar as padrão`);
    cores(`${onde}, tint`, p.tint);
    if (!Array.isArray(p.variants) || !p.variants.length) { erros.push(`${onde}, variants: cadastre ao menos uma cor`); return; }
    p.variants.forEach((v, j) => {
      const cor = `${onde}, cor ${j + 1}${ehTexto(v?.nick) ? ` (${v.nick.trim()})` : ''}`;
      if (!ehId(v?.vid)) { erros.push(`${cor}, vid: ${ver(v?.vid)} não é aceito; use letras sem acento, números, _ e -`); return; }
      if (vids.has(v.vid)) erros.push(`${cor}, vid: "${v.vid}" está repetido; cada cor precisa do seu`);
      vids.add(v.vid);
      if (!ehTexto(v.nick)) avisos.push(`${cor}, nick: sem nome; o cliente verá "Cor única"`);
      cores(`${cor}, colors`, v.colors);
      const faltam = (l) => l.map((k) => `img/${v.vid}_${k}.webp`).filter((a) => !existe(a));
      [...FOTOS, ...FOTOS_EXTRAS].forEach((k) => {
        const a = `img/${v.vid}_${k}.webp`;
        if (!existe(a)) return;
        try { conferirFoto(k, ...lerInicio(join(raiz, a))).forEach((m) => avisos.push(`${cor}: a foto ${a} ${m}`)); }
        catch (e) { erros.push(`${cor}: não foi possível ler a foto ${a} (${e.code === 'EISDIR' ? 'é uma pasta, não um arquivo' : e.message})`); }
      });
      faltam(FOTOS).forEach((a) => erros.push(`${cor}: falta a foto ${a}`));
      faltam(FOTOS_EXTRAS).forEach((a) => avisos.push(`${cor}: sem a foto ${a}; o provador fica menos fiel`));
      arquivo(`${cor}, modelo3d.espaco`, v.modelo3d?.espaco);
      arquivo(`${cor}, modelo3d.pe`, v.modelo3d?.pe);
    });
  });
  return { erros, avisos };
}

function validar(id) {
  const ruim = problemaDoId(id), arq = join(RAIZ, 'lojas', id, 'loja.json');
  let r;
  if (ruim) r = { erros: [ruim], avisos: [] };
  else if (!existsSync(arq)) r = { erros: [`não existe lojas/${id}/loja.json`], avisos: [] };
  else {
    try { r = validarLoja(JSON.parse(readFileSync(arq, 'utf8'))); }
    catch (e) { r = { erros: [`o JSON tem um erro de escrita (vírgula, aspas ou chave sobrando ou faltando): ${e.message}`], avisos: [] }; }
  }
  console.log(`\nLoja "${id}": ${r.erros.length ? `${r.erros.length} erro(s) para corrigir` : 'pronta, sem erros'}${r.avisos.length ? `, ${r.avisos.length} aviso(s)` : ''}`);
  r.erros.forEach((m) => console.log(`  ERRO   ${m}`));
  r.avisos.forEach((m) => console.log(`  aviso  ${m}`));
  return !r.erros.length;
}

function criar(id, nome) {
  const ruim = !id ? 'informe o id: node tools/loja.mjs criar <id> "Nome da loja"' : problemaDoId(id);
  if (ruim) { console.error(ruim); return false; }
  const pasta = join(RAIZ, 'lojas', id), arq = join(pasta, 'loja.json');
  if (existsSync(arq)) { console.error(`lojas/${id}/loja.json já existe; nada foi alterado`); return false; }
  const modelo = {
    nome: nome || id, logo: null, cores: { principal: '#0a7d4f', degrade: ['#0a7d4f', '#35c28a'] }, whatsapp: '', parcelamento: '', rodape: nome || id,
    produtos: [{ id: 'modelo-1', name: 'Nome do tênis', brand: 'Marca', tag: '', price: 1, desc: 'Descrição curta.',
      variants: [{ vid: `${id}-modelo-1-azul`, nick: 'Azul', sku: '', colors: ['#1e2f5a', '#f4f4f2'] }] }],
  };
  mkdirSync(pasta, { recursive: true });
  writeFileSync(arq, JSON.stringify(modelo, null, 2) + '\n');
  console.log(`Criado lojas/${id}/loja.json. Preencha o arquivo, ponha as fotos em img/ (como tirar: guia-de-fotos.html) e rode: node tools/loja.mjs validar ${id}`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, id, nome] = process.argv.slice(2);
  let ok;
  if (cmd === 'criar') ok = criar(id, nome);
  else if (cmd === 'validar') ok = (id ? [id] : readdirSync(join(RAIZ, 'lojas'))).map(validar).every(Boolean);
  else { console.error('Uso:\n  node tools/loja.mjs criar <id> "Nome da loja"\n  node tools/loja.mjs validar [id]'); ok = false; }
  process.exitCode = ok ? 0 : 1;
}
