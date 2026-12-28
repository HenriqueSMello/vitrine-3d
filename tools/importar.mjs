#!/usr/bin/env node
// Traz as fotos de uma loja: do link do catálogo dela ou de uma pasta que ela enviou.
//   node tools/importar.mjs buscar https://loja.com.br/tenis-azul
//   node tools/importar.mjs buscar ~/Downloads/fotos-da-loja
//   node tools/importar.mjs usar importacoes/<pasta> <vid> lat=1 med=2 03=3 04=4 --autorizado
// "buscar" só precisa do Node 22. "usar" roda no Mac e precisa de um Python com Pillow (VITRINE_PYTHON aponta qual).
import { execFileSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { regras } from '../loja.js';
import { conferirFoto, lerWebp } from './loja.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const MB = 1024 * 1024, MAX_PAGINA = 8 * MB, MAX_FOTO = 20 * MB, MAX_FOTOS = 60, LADO_MINIMO = 400;
const LADO = { lat: 1400, med: 1400, '03': 1000, '04': 1000, topL: 1000, topR: 1000 };
const OBRIGATORIAS = ['lat', 'med', '03', '04'];

// O link vem de fora: nunca pode alcançar o próprio computador nem a rede privada (inclui 100.64/10, do Tailscale).
const internos = new BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]].forEach(([r, n]) => internos.addSubnet(r, n, 'ipv4'));

export function ehInterno(ip) {
  if (isIP(ip) === 4) return internos.check(ip, 'ipv4');
  // Em IPv6, só o espaço público (2000::/3), menos os túneis que embutem um IPv4 qualquer
  const publico = new BlockList(), tunel = new BlockList();
  publico.addSubnet('2000::', 3, 'ipv6');
  tunel.addSubnet('2002::', 16, 'ipv6'); tunel.addSubnet('2001::', 32, 'ipv6');
  return !publico.check(ip, 'ipv6') || tunel.check(ip, 'ipv6');
}

export async function conferirEndereco(url, resolver = lookup) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('o link precisa começar com http:// ou https://');
  if (u.username || u.password) throw new Error('o link não pode ter usuário e senha');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [{ address: host }] : await resolver(host, { all: true });
  if (!ips.length || ips.some((i) => ehInterno(i.address))) throw new Error(`${host} é um endereço interno, não o site de uma loja`);
  return u;
}

async function baixar(url, limite, { buscar = fetch, resolver } = {}) {
  for (let salto = 0, atual = url; salto < 6; salto++) {
    const u = await conferirEndereco(atual, resolver);
    const r = await buscar(u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; importador-de-catalogo)' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { await r.body?.cancel(); atual = new URL(r.headers.get('location'), u).href; continue; }
    if (!r.ok) { await r.body?.cancel(); throw new Error(`o site respondeu ${r.status}`); }
    const partes = []; let total = 0;
    for await (const p of r.body ?? []) {
      total += p.length;
      if (total > limite) throw new Error(`passou de ${limite / MB} MB`);
      partes.push(p);
    }
    return { dados: Buffer.concat(partes), url: u.href };
  }
  throw new Error('o site redireciona sem parar');
}

const texto = (s) => s.replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').replace(/\\u002f|\\\//gi, '/').replace(/\\u0026/gi, '&');
const atributo = (tag, nome) => { const m = tag.match(new RegExp(`\\s${nome}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? texto(m[1] ?? m[2] ?? m[3]).trim() : ''; };
/** Em srcset, a maior versão da mesma foto. */
const maior = (s) => s.split(/,\s+/).map((p) => p.trim().split(/\s+/)).map(([u, t]) => [u, parseFloat(t) || 0]).sort((x, y) => y[1] - x[1])[0]?.[0];

/** Endereços das fotos da página, sem repetição: primeiro as do produto (dados estruturados), depois as outras. */
export function acharFotos(html, base) {
  const achadas = [];
  const por = (v) => { if (typeof v === 'string' && v) achadas.push(v); else if (Array.isArray(v)) v.forEach(por); else if (v && typeof v === 'object') por(v.url ?? v.contentUrl); };
  const andar = (o, n = 0) => { if (!o || typeof o !== 'object' || n > 12) return; if (!Array.isArray(o) && o.image) por(o.image); Object.values(o).forEach((v) => andar(v, n + 1)); };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { andar(JSON.parse(m[1])); } catch { /* bloco malfeito: as outras fontes cobrem */ } }
  for (const [tag] of html.matchAll(/<meta\s[^>]*>/gi)) if (/^og:image(:secure_url|:url)?$/i.test(atributo(tag, 'property') || atributo(tag, 'name'))) por(atributo(tag, 'content'));
  for (const [tag] of html.matchAll(/<(?:img|source)\s[^>]*>/gi)) {
    const conjunto = atributo(tag, 'srcset') || atributo(tag, 'data-srcset');
    por(['data-zoom-image', 'data-zoom', 'data-large_image', 'data-large'].map((n) => atributo(tag, n)).find(Boolean)
      || (conjunto && maior(conjunto)) || atributo(tag, 'data-src') || atributo(tag, 'src'));
  }
  for (const [tag] of html.matchAll(/<a\s[^>]*>/gi)) { const h = atributo(tag, 'href'); if (/\.(jpe?g|png|webp)(\?|$)/i.test(h)) por(h); }
  for (const m of texto(html).matchAll(/https?:\/\/[^\s"'<>\\()]+?\.(?:jpe?g|png|webp)(?:\?[^\s"'<>\\()]*)?/gi)) por(m[0]);
  const vistas = new Set(), r = [];
  for (const v of achadas) {
    let u; try { u = new URL(texto(v), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || /\.(svg|gif|ico)$/i.test(u.pathname)) continue;
    u.hash = '';
    // O tamanho costuma vir depois do "?"; quando o caminho é uma foto, ele basta para saber que é a mesma
    const chave = /\.(jpe?g|png|webp|avif)$/i.test(u.pathname) ? u.host + u.pathname : u.href;
    if (!vistas.has(chave)) { vistas.add(chave); r.push(u.href); }
  }
  return r;
}

/** Tipo e tamanho pelos bytes, não pelo nome nem pelo que o site declara. null se não for JPEG, PNG ou WebP. */
export function lerFoto(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { tipo: 'png', largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) };
  const w = lerWebp(b);
  if (w) return { tipo: 'webp', largura: w.largura, altura: w.altura };
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { tipo: 'jpg', altura: b.readUInt16BE(i + 5), largura: b.readUInt16BE(i + 7) };
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
      const n = b.readUInt16BE(i + 2);
      if (n < 2) return null;
      i += 2 + n;
    }
  }
  return null;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function paginaDeEscolha(origem, fotos, pasta) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Escolher fotos</title>
<style>body{font:16px system-ui;margin:24px;background:#f5f5f7;color:#1d1d1f}ol{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}
li{background:#fff;border-radius:14px;padding:10px}img{width:100%;height:180px;object-fit:contain}b{font-size:22px}code{background:#fff;padding:2px 6px;border-radius:6px;overflow-wrap:anywhere}</style>
<h1>Escolha as fotos pelo número</h1><p>Origem: ${esc(origem)}</p>
<p><b>lat</b>: pé esquerdo, lado de fora, bico para a esquerda. <b>med</b>: o mesmo pé, lado de dentro, bico para a direita. <b>03</b>: o par visto de trás. <b>04</b>: o par visto da frente e de cima. <b>topL</b> e <b>topR</b> (opcionais): pé esquerdo e direito de cima, bico para cima.</p>
<p>Depois rode: <code>node tools/importar.mjs usar ${esc(pasta)} &lt;vid&gt; lat=1 med=2 03=3 04=4 --autorizado</code></p>
<ol>${fotos.map((f) => `<li><img src="${esc(f.arquivo)}" alt="Foto ${f.n}"><b>${f.n}</b> · ${f.largura} x ${f.altura}</li>`).join('')}</ol></html>\n`;
}

/** Baixa ou copia as fotos para uma pasta nova dentro de `destino` e devolve { pasta, fotos, ignoradas }. */
export async function buscarFotos(origem, { destino = join(RAIZ, 'importacoes'), ...rede } = {}) {
  let nome, itens, pegar;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(origem)) {
    const pagina = await baixar(origem, MAX_PAGINA, rede), u = new URL(pagina.url);
    nome = `${u.hostname}${u.pathname}`;
    itens = lerFoto(pagina.dados) ? [pagina.url] : acharFotos(pagina.dados.toString('utf8'), pagina.url);
    pegar = async (f) => (await baixar(f, MAX_FOTO, rede)).dados;
  } else {
    const p = resolve(origem);
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new Error(`"${origem}" não é um link nem uma pasta`);
    nome = basename(p);
    itens = readdirSync(p, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => join(p, e.name)).sort((x, y) => x.localeCompare(y, 'pt', { numeric: true }));
    pegar = async (f) => { if (statSync(f).size > MAX_FOTO) throw new Error('grande demais'); return readFileSync(f); };
  }
  const fotos = [], ignoradas = [];
  const slug = nome.normalize('NFD').replace(/[^a-z\d]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'fotos';
  mkdirSync(destino, { recursive: true });
  const pasta = mkdtempSync(join(destino, `${slug}-`));
  for (const item of itens) {
    if (fotos.length >= MAX_FOTOS) { ignoradas.push(`${itens.length - itens.indexOf(item)} foto(s): o limite é ${MAX_FOTOS} por vez`); break; }
    try {
      const b = await pegar(item), f = lerFoto(b);
      if (!f) throw new Error('não é JPEG, PNG nem WebP');
      if (Math.max(f.largura, f.altura) < LADO_MINIMO) throw new Error(`pequena demais (${f.largura} x ${f.altura})`);
      const n = fotos.length + 1, arquivo = `${String(n).padStart(2, '0')}.${f.tipo}`;
      writeFileSync(join(pasta, arquivo), b);
      fotos.push({ n, arquivo, largura: f.largura, altura: f.altura, origem: item });
    } catch (e) { ignoradas.push(`${item}: ${e.message}`); }
  }
  if (!fotos.length) {
    rmSync(pasta, { recursive: true });
    throw new Error('não achei fotos que sirvam. Se o site monta a página depois de abrir, peça as fotos à loja e use a pasta no lugar do link');
  }
  writeFileSync(join(pasta, 'fotos.json'), JSON.stringify({ origem, fotos }, null, 2) + '\n');
  writeFileSync(join(pasta, 'escolher.html'), paginaDeEscolha(origem, fotos, pasta));
  return { pasta, fotos, ignoradas };
}

/** Lê "lat=1 med=2" e devolve { lat: foto, ... }, ou lança um erro que diz o que corrigir. */
export function lerEscolha(args, fotos) {
  const r = {};
  for (const a of args) {
    const m = a.match(/^(\w+)=(\d+)$/);
    if (!m || !Object.hasOwn(LADO, m[1])) throw new Error(`"${a}" não serve; use ${Object.keys(LADO).join(', ')} seguido de = e do número da foto`);
    if (r[m[1]]) throw new Error(`"${m[1]}" apareceu duas vezes`);
    const f = fotos.find((x) => x.n === Number(m[2]));
    if (!f) throw new Error(`não existe a foto ${m[2]}; há de 1 a ${fotos.length}`);
    if (Object.values(r).includes(f)) throw new Error(`a foto ${f.n} foi escolhida duas vezes; cada ângulo precisa da sua`);
    r[m[1]] = f;
  }
  const falta = OBRIGATORIAS.filter((k) => !r[k]);
  if (falta.length) throw new Error(`falta escolher: ${falta.join(', ')}`);
  return r;
}

function recortarNoMac(entrada, saida, lado) {
  const png = `${saida}.png`, opcoes = { stdio: ['ignore', 'ignore', 'pipe'], timeout: 180000 };
  execFileSync('swift', [join(RAIZ, 'tools/recortar.swift'), entrada, png], opcoes);
  execFileSync(process.env.VITRINE_PYTHON || 'python3', [join(RAIZ, 'tools/webp.py'), png, saida, String(lado)], opcoes);
}

/** Recorta tudo antes de gravar: se uma foto falhar, img/ fica como estava. */
export function usarFotos(pasta, vid, args, { raiz = RAIZ, recortar = recortarNoMac } = {}) {
  const autorizado = args.includes('--autorizado'), trocar = args.includes('--trocar');
  if (!autorizado) throw new Error('confirme com a loja que ela pode usar as fotos e repita com --autorizado no fim');
  if (!regras.ehId(vid)) throw new Error(`"${vid ?? ''}" não serve como vid; use letras sem acento, números, _ e -`);
  const { fotos } = JSON.parse(readFileSync(join(pasta, 'fotos.json'), 'utf8'));
  const escolha = lerEscolha(args.filter((a) => !a.startsWith('--')), fotos);
  const alvo = (k) => join(raiz, 'img', `${vid}_${k}.webp`);
  const ja = Object.keys(escolha).filter((k) => existsSync(alvo(k)));
  if (ja.length && !trocar) throw new Error(`já existe foto de ${vid} (${ja.join(', ')}); para substituir, acrescente --trocar`);
  const temp = mkdtempSync(join(tmpdir(), 'vitrine-')), avisos = [], prontas = [];
  try {
    for (const [k, f] of Object.entries(escolha)) {
      const saida = join(temp, `${k}.webp`);
      try { recortar(join(pasta, basename(f.arquivo)), saida, LADO[k]); }
      catch (e) { throw new Error(`foto ${f.n} (${k}): ${String(e.stderr || e.message).trim().split('\n').pop()}`); }
      const b = readFileSync(saida);
      conferirFoto(k, b).forEach((m) => avisos.push(`foto ${f.n} (${k}) ${m}`));
      prontas.push([alvo(k), b]);
    }
    mkdirSync(join(raiz, 'img'), { recursive: true });
    for (const [arq, b] of prontas) { writeFileSync(`${arq}.novo`, b); renameSync(`${arq}.novo`, arq); }
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return { gravadas: prontas.map(([a]) => a), avisos };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b, ...resto] = process.argv.slice(2);
  try {
    if (cmd === 'buscar' && a) {
      const r = await buscarFotos(a);
      r.ignoradas.forEach((m) => console.log(`  ignorada  ${m}`));
      console.log(`\n${r.fotos.length} foto(s) em ${r.pasta}\nAbra para escolher: ${join(r.pasta, 'escolher.html')}`);
    } else if (cmd === 'usar' && a && b) {
      const r = usarFotos(a, b, resto);
      r.avisos.forEach((m) => console.log(`  aviso  ${m}`));
      console.log(`\nGravadas:\n${r.gravadas.map((g) => `  ${g}`).join('\n')}\nOlhe cada recorte antes de publicar: pé trocado e sombra só se percebem olhando.`);
    } else {
      console.error('Uso:\n  node tools/importar.mjs buscar <link do catálogo ou pasta>\n  node tools/importar.mjs usar <pasta> <vid> lat=1 med=2 03=3 04=4 [topL=5 topR=6] --autorizado [--trocar]');
      process.exitCode = 1;
    }
  } catch (e) { console.error(`Não deu certo: ${e.message}`); process.exitCode = 1; }
}
