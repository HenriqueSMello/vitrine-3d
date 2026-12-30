// Baixa as fotos dos anúncios e as prepara para a Vitrine: tira o fundo branco, corta rente ao tênis e grava em WebP
// com transparência, nos nomes que o site espera (img/<vid>_<lado>.webp).
// O Mercado Livre pede fundo branco na foto principal; nas outras, nem sempre. Foto sem fundo branco passa com aviso.
// Quem responde pelas fotos é o lojista (decisão do Henrique, 30/12/2026): não há caixa de confirmação.
import sharp from 'sharp';
import { lerFoto } from '../tools/importar.mjs';

const MB = 1024 * 1024;
export const MAX_FOTO = 20 * MB, LADO_MINIMO = 400;
export const LADO = { lat: 1400, med: 1400, '03': 1000, '04': 1000, topL: 1000, topR: 1000 };
export const OBRIGATORIAS = ['lat', 'med', '03', '04'];

/** Problema da foto já explicado em português, para o lojista. Qualquer outro erro do tratamento vem do sharp, em inglês. */
export class ErroDaFoto extends Error {}

/** Só baixa de hosts da lista (por padrão, *.mlstatic.com), sem seguir redirecionamento. */
export function conferirLinkDeFoto(url, hosts, { aceitarHttp = false } = {}) {
  let u;
  try { u = new URL(url); } catch { throw new Error('link de foto inválido'); }
  if (!(u.protocol === 'https:' || (aceitarHttp && u.protocol === 'http:'))) throw new Error('a foto precisa vir por https');
  if (u.username || u.password) throw new Error('link de foto com usuário e senha');
  const h = u.hostname.toLowerCase();
  if (!hosts.some((p) => h === p || h.endsWith(`.${p}`))) throw new Error(`a foto não vem do Mercado Livre (${h})`);
  return u;
}

export async function baixarFoto(url, { hosts, aceitarHttp = false, buscar = fetch, tempo = 20000, limite = MAX_FOTO } = {}) {
  const u = conferirLinkDeFoto(url, hosts, { aceitarHttp });
  let r;
  try { r = await buscar(u, { redirect: 'manual', signal: AbortSignal.timeout(tempo) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'a foto demorou demais para baixar' : 'não foi possível baixar a foto'); }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`o Mercado Livre respondeu ${r.status} ao baixar a foto`); }
  if (Number(r.headers.get('content-length')) > limite) { await r.body?.cancel(); throw new Error(`a foto passa de ${limite / MB} MB`); }
  const partes = []; let total = 0;
  for await (const p of r.body ?? []) {
    total += p.length;
    if (total > limite) throw new Error(`a foto passa de ${limite / MB} MB`);
    partes.push(p);
  }
  const b = Buffer.concat(partes), f = lerFoto(b);
  if (!f) throw new Error('o arquivo não é JPEG, PNG nem WebP');
  if (Math.max(f.largura, f.altura) < LADO_MINIMO) throw new Error(`a foto é pequena demais (${f.largura} x ${f.altura}); a Vitrine precisa de ${LADO_MINIMO} pixels ou mais`);
  return b;
}

/** Quase branco: claro e sem cor. */
const ehFundo = (d, i) => {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  const min = Math.min(r, g, b), max = Math.max(r, g, b);
  return d[i + 3] < 16 || (min >= 232 && max - min <= 20);
};

/**
 * Tira o fundo branco que encosta na borda (preenchimento a partir das bordas, então o branco do tênis fica),
 * corta rente e grava em WebP. Devolve { webp, avisos }.
 */
export async function tratarFoto(entrada, lado) {
  const { data, info } = await sharp(entrada, { limitInputPixels: 50e6 }).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info, n = w * h, fila = new Int32Array(n), visto = new Uint8Array(n);
  let ini = 0, fim = 0;
  const por = (p) => { if (!visto[p] && ehFundo(data, p * 4)) { visto[p] = 1; fila[fim++] = p; } };
  for (let x = 0; x < w; x++) { por(x); por((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { por(y * w); por(y * w + w - 1); }
  while (ini < fim) {
    const p = fila[ini++], x = p % w;
    if (x > 0) por(p - 1);
    if (x < w - 1) por(p + 1);
    if (p >= w) por(p - w);
    if (p < n - w) por(p + w);
  }
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let p = 0; p < n; p++) {
    if (visto[p]) { data[p * 4 + 3] = 0; continue; }
    const x = p % w, y = (p - x) / w;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const avisos = [];
  if (x1 < 0) throw new ErroDaFoto('a foto é toda branca: não sobrou tênis depois de tirar o fundo');
  if (fim / n < 0.05) avisos.push('o fundo não é branco; ele vai aparecer no modelo 3D. Prefira uma foto com fundo branco');
  // 2 pixels de folga: o recorte rente demais come a borda do tênis
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(w - 1, x1 + 2); y1 = Math.min(h - 1, y1 + 2);
  const webp = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
    .resize({ width: lado, height: lado, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 88, alphaQuality: 100, effort: 4 })
    .toBuffer();
  return { webp, avisos };
}
