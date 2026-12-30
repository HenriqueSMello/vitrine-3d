// Vitrine 3D — descobre qual loja abrir e carrega lojas/<id>/loja.json.
// O JSON é preenchido por clientes: tudo que sai daqui já foi validado (cores, caminhos, ids, número),
// mas os TEXTOS continuam sendo texto cru. Ao usar innerHTML, passe-os por esc().

// Em produção cada loja fica num caminho: https://vitrine3d.app/<loja>/. O servidor remove esse prefixo
// antes de procurar o arquivo; por isso todos os caminhos do site são relativos (sem "/" inicial).
// Primeiros segmentos que nunca são loja: pastas do site e nomes guardados para uso futuro.
// "vitrine-3d" é a pasta do site no GitHub Pages.
// Não crie lojas com estes ids ("demo" é uma loja normal).
export const RESERVADOS = ['img', 'vendor', 'models', 'models3d', 'lojas', 'deploy', 'tools', 'api', 'admin', 'privacidade', 'vitrine-3d'];
const ID_LOJA = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOJA_PADRAO = 'demo';
const COR_PADRAO = '#0071e3';

const ehTexto = (v) => typeof v === 'string' && v.trim() !== '';
const texto = (v, padrao = '') => (ehTexto(v) ? v.trim() : padrao);
const ehCor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const ehId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v);
const lista = (v) => (Array.isArray(v) ? v : []);
// só arquivos do próprio site: sem esquema (javascript:, https:), sem "/" inicial e sem ".."
const caminho = (v) => (typeof v === 'string' && /^[\w-][\w./-]*$/.test(v) && !v.includes('..') ? v : null);
// Link do anúncio na plataforma de origem (hoje, o Mercado Livre): só https e só os domínios dele.
const MERCADO = /^(?:[\w-]+\.)*(?:mercadolivre\.com\.br|mercadolibre\.com)$/i;
function linkDoAnuncio(v) {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'https:' && MERCADO.test(u.hostname) && !u.username && !u.password ? u.href : null; } catch { return null; }
}
const ehEstoque = (v) => Number.isInteger(v) && v >= 0;

/** Texto branco ou preto sobre a cor da loja: o que contrastar mais. */
export function corDoTexto(hex) {
  const [r, g, b] = [1, 3, 5].map((k) => { const c = parseInt(hex.slice(k, k + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1d1d1f' : '#fff';
}

/** Escapa texto para uso dentro de innerHTML, inclusive em atributos entre aspas. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function erro(codigo, mensagem, causa) {
  return Object.assign(new Error(mensagem, { cause: causa }), { codigo });
}
/** Regras de formato, usadas também por tools/loja.mjs para não divergirem do site. */
export const regras = { ID_LOJA, ehTexto, ehCor, ehId, caminho, lerWhatsapp, linkDoAnuncio, ehEstoque };

const inexistente = () => erro('inexistente', 'Não encontramos esta loja. Confira o endereço ou peça o link novamente a quem o enviou.');
const indisponivel = (causa) => console.error('Falha ao ler loja.json:', causa) || erro('indisponivel', 'Não foi possível abrir a loja agora. Verifique a sua conexão e tente de novo.', causa);

const idDoCaminho = (pathname) => {
  const seg = pathname.split('/')[1].toLowerCase();
  return ID_LOJA.test(seg) && !RESERVADOS.includes(seg) ? seg : null;
};

/** Primeiro segmento do caminho; senão ?loja=<id> (uso local, servidor simples); senão a demo. */
export function idDaLoja({ pathname, search } = location) {
  return idDoCaminho(pathname) || new URLSearchParams(search).get('loja')?.toLowerCase() || LOJA_PADRAO;
}

/**
 * Link para outra página da mesma loja, no modo em que o site está aberto:
 * /<loja>/provador.html?p=... em produção, provador.html?loja=<loja>&p=... no servidor local.
 */
export function urlLoja(pagina, params = {}, onde = location) {
  const id = idDaLoja(onde), noCaminho = idDoCaminho(onde.pathname);
  const q = new URLSearchParams(noCaminho ? params : { loja: id, ...params }).toString();
  return (noCaminho ? `/${id}/${pagina}` : pagina) + (q && `?${q}`);
}

function lerVariante(v) {
  if (!ehId(v?.vid)) return null;
  const cores = lista(v.colors).filter(ehCor);
  const espaco = caminho(v.modelo3d?.espaco), pe = caminho(v.modelo3d?.pe);
  return {
    vid: v.vid, nick: texto(v.nick, 'Cor única'), sku: texto(v.sku), colors: cores.length ? cores : ['#d2d2d7'],
    ...(espaco || pe ? { modelo3d: { ...(espaco && { espaco }), ...(pe && { pe }) } } : {}),
  };
}

function lerProduto(p) {
  const variants = lista(p?.variants).map(lerVariante).filter(Boolean);
  if (!ehId(p?.id) || !ehTexto(p.name) || !(Number.isFinite(p.price) && p.price > 0) || !variants.length) {
    console.warn('loja.json: produto ignorado (confira id, name, price e variants)', p);
    return null;
  }
  const tint = lista(p.tint).filter(ehCor);
  const { nick, sku, colors } = variants[0];
  return {
    id: p.id, name: p.name.trim(), brand: texto(p.brand, 'Outros'), tag: texto(p.tag), desc: texto(p.desc), price: p.price,
    tint: tint.length === 3 ? tint : ['#e3ece6', '#ecebe4', '#f4f1ea'], nick, sku, colors, variants,
    // Só nos catálogos importados: estoque e link do anúncio na plataforma (null quando não há).
    estoque: ehEstoque(p.estoque) ? p.estoque : null, link: linkDoAnuncio(p.link),
  };
}

// Exige o 55: sem ele o wa.me interpreta o DDD como código de outro país e abre a conversa errada.
function lerWhatsapp(v) {
  const n = String(v ?? '').replace(/\D/g, '');
  if (!n) return '';
  if (/^55\d{10,11}$/.test(n)) return n;
  console.warn('loja.json: whatsapp ignorado; use 55 + DDD + número');
  return '';
}

/**
 * Devolve { id, nome, logo, cores, whatsapp, produtos, parcelamento, rodape }.
 * Em falha lança Error com `codigo` ('inexistente' | 'indisponivel') e `message` pronta para o cliente.
 */
export async function carregarLoja() {
  const id = idDaLoja();
  if (!ID_LOJA.test(id)) throw inexistente();
  let d;
  try {
    const r = await fetch(new URL(`lojas/${id}/loja.json`, import.meta.url), { cache: 'no-cache' });
    if (r.status === 404) throw inexistente();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    d = await r.json();
    if (!d || typeof d !== 'object') throw new Error('loja.json não contém um objeto');
  } catch (e) {
    throw e.codigo ? e : indisponivel(e);
  }
  const principal = ehCor(d.cores?.principal) ? d.cores.principal : COR_PADRAO;
  const degrade = lista(d.cores?.degrade).filter(ehCor);
  return {
    id,
    nome: texto(d.nome, id),
    logo: caminho(d.logo),
    cores: { principal, degrade: degrade.length > 1 ? degrade : [principal, principal] },
    whatsapp: lerWhatsapp(d.whatsapp),
    parcelamento: texto(d.parcelamento),
    rodape: texto(d.rodape),
    produtos: lista(d.produtos).map(lerProduto).filter(Boolean),
  };
}
