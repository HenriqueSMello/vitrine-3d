// Cliente da API do Mercado Livre, só com o que a Vitrine usa. Documentação conferida em 30/12/2026:
//   login:      https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao
//   anúncios:   https://developers.mercadolivre.com.br/pt_br/itens-e-buscas
// - Autorização em auth.mercadolivre.com.br, com state e PKCE (S256); troca e renovação em POST /oauth/token,
//   com o corpo em x-www-form-urlencoded. O access token vale 6 horas; o refresh token é de uso único (cada
//   renovação devolve outro) e só vem se o aplicativo tiver o escopo offline_access.
// - O token vai sempre no cabeçalho Authorization: Bearer, nunca na URL.
// - /users/$USER_ID/items/search pagina com offset e limit (até 100); acima de 1000 resultados só com
//   search_type=scan e scroll_id.
// - O multiget /items?ids= foi descontinuado (migração até 25/10/2026): usamos /items/bulk?ids=, até 20 por vez.
import { regras } from '../loja.js';

export const POR_PAGINA = 100, MAX_OFFSET = 1000, POR_LOTE = 20, MAX_ANUNCIOS = 5000;

export class ErroML extends Error {
  constructor(status, corpo, mensagem) {
    super(mensagem ?? explicar(status, corpo));
    this.status = status;
    this.codigo = typeof corpo?.error === 'string' ? corpo.error : '';
  }
}

/** Mensagem para o lojista. Nunca inclui token nem o corpo cru da resposta. */
function explicar(status, corpo) {
  const codigo = typeof corpo?.error === 'string' ? corpo.error : '';
  if (codigo === 'invalid_grant') return 'A autorização do Mercado Livre expirou ou já foi usada. Conecte a conta de novo.';
  if (codigo === 'invalid_client' || codigo === 'unauthorized_client' || codigo === 'unauthorized_application') return 'O Mercado Livre recusou o aplicativo da Vitrine. Avise o suporte da Vitrine.';
  if (status === 401) return 'O acesso ao Mercado Livre expirou. Conecte a conta de novo.';
  if (status === 403) return 'O Mercado Livre não autorizou esta consulta.';
  if (status === 404) return 'O Mercado Livre não encontrou o anúncio.';
  if (status === 429) return 'O Mercado Livre pediu para esperar: muitas consultas seguidas. Tente de novo em um minuto.';
  if (status >= 500) return 'O Mercado Livre está fora do ar agora. Tente de novo em alguns minutos.';
  return `O Mercado Livre respondeu com erro (${status}${codigo ? `, ${codigo}` : ''}).`;
}

export function criarMercadoLivre({ clientId, clientSecret, redirectUri, authUrl, apiUrl, pkce = true, buscar = fetch, tempo = 20000 }) {
  async function chamar(caminho, { token, form } = {}) {
    let r;
    try {
      r = await buscar(`${apiUrl}${caminho}`, {
        method: form ? 'POST' : 'GET',
        headers: { accept: 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(form && { 'content-type': 'application/x-www-form-urlencoded' }) },
        body: form ? new URLSearchParams(form).toString() : undefined,
        redirect: 'error', signal: AbortSignal.timeout(tempo),
      });
    } catch (e) {
      throw new ErroML(0, null, e.name === 'TimeoutError' ? 'O Mercado Livre demorou demais para responder. Tente de novo.' : 'Não foi possível falar com o Mercado Livre agora. Tente de novo.');
    }
    let corpo = null;
    try { corpo = await r.json(); } catch { /* sem corpo JSON: a mensagem sai pelo status */ }
    if (!r.ok) throw new ErroML(r.status, corpo);
    if (corpo === null) throw new ErroML(r.status, null, 'O Mercado Livre respondeu num formato inesperado.');
    return corpo;
  }

  /** Confere a resposta do /oauth/token antes de guardar qualquer coisa. */
  function lerToken(t) {
    if (typeof t?.access_token !== 'string' || !t.access_token || !(Number(t.expires_in) > 0) || t.user_id === undefined) {
      throw new ErroML(200, null, 'O Mercado Livre devolveu um token incompleto. Conecte a conta de novo.');
    }
    return {
      acesso: t.access_token,
      renovacao: typeof t.refresh_token === 'string' && t.refresh_token ? t.refresh_token : null,
      expira: Date.now() + Number(t.expires_in) * 1000,
      usuario: String(t.user_id),
      escopo: String(t.scope ?? ''),
    };
  }

  return {
    urlAutorizacao({ estado, desafio }) {
      const u = new URL(authUrl);
      u.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state: estado,
        ...(pkce && { code_challenge: desafio, code_challenge_method: 'S256' }),
      }).toString();
      return u.href;
    },
    async trocarCodigo(code, verificador) {
      return lerToken(await chamar('/oauth/token', { form: {
        grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri,
        ...(pkce && { code_verifier: verificador }),
      } }));
    },
    async renovar(renovacao) {
      return lerToken(await chamar('/oauth/token', { form: { grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: renovacao } }));
    },
    async eu(token) {
      const u = await chamar('/users/me', { token });
      if (u?.id === undefined) throw new ErroML(200, null, 'O Mercado Livre não informou a conta.');
      return { usuario: String(u.id), apelido: typeof u.nickname === 'string' ? u.nickname : '' };
    },
    /** Ids dos anúncios ativos do próprio usuário. Até 1000 por offset; acima disso, por scan. */
    async listarIds(token, usuario, { status = 'active' } = {}) {
      const base = `/users/${encodeURIComponent(usuario)}/items/search?status=${encodeURIComponent(status)}&limit=${POR_PAGINA}`;
      const ids = [], vistos = new Set();
      const juntar = (r) => { for (const id of Array.isArray(r?.results) ? r.results : []) if (typeof id === 'string' && /^[A-Z]{3}\d+$/.test(id) && !vistos.has(id)) { vistos.add(id); ids.push(id); } };
      const primeira = await chamar(`${base}&offset=0`, { token });
      const total = Number(primeira?.paging?.total) || 0;
      if (total <= MAX_OFFSET) {
        juntar(primeira);
        for (let offset = POR_PAGINA; offset < total && ids.length < MAX_ANUNCIOS; offset += POR_PAGINA) juntar(await chamar(`${base}&offset=${offset}`, { token }));
        return { ids, total };
      }
      // scan: o scroll_id dura 5 minutos e vem null (ou a lista vem vazia) no fim
      let r = await chamar(`${base}&search_type=scan`, { token });
      for (let voltas = 0; voltas < MAX_ANUNCIOS / POR_PAGINA + 1; voltas++) {
        const antes = ids.length;
        juntar(r);
        if (!r?.scroll_id || ids.length === antes || ids.length >= MAX_ANUNCIOS) break;
        r = await chamar(`${base}&search_type=scan&scroll_id=${encodeURIComponent(r.scroll_id)}`, { token });
      }
      return { ids: ids.slice(0, MAX_ANUNCIOS), total };
    },
    /** Detalhes de até 20 anúncios por chamada. Devolve só os que vieram com 200. */
    async buscarItens(token, ids) {
      const r = [];
      for (let i = 0; i < ids.length; i += POR_LOTE) {
        const lote = ids.slice(i, i + POR_LOTE);
        const resp = await chamar(`/items/bulk?ids=${lote.map(encodeURIComponent).join(',')}`, { token });
        for (const e of Array.isArray(resp) ? resp : []) {
          // Formato do multiget: [{ code, body }]. Aceita também o item direto, caso o /bulk mude.
          const item = e && typeof e === 'object' && 'code' in e ? (Number(e.code) === 200 ? e.body : null) : e;
          if (item && typeof item.id === 'string') r.push(item);
        }
      }
      return r;
    },
  };
}

/** O que a Vitrine aproveita de um anúncio. `seller_id` serve para conferir que é do próprio lojista. */
export function resumirItem(item) {
  const fotos = (Array.isArray(item.pictures) ? item.pictures : [])
    .map((p) => ({ url: typeof p?.secure_url === 'string' && p.secure_url ? p.secure_url : p?.url, tamanho: typeof p?.max_size === 'string' ? p.max_size : (p?.size ?? '') }))
    .filter((p) => typeof p.url === 'string' && /^https?:\/\//.test(p.url));
  const atributo = (id) => (Array.isArray(item.attributes) ? item.attributes : []).find((a) => a?.id === id)?.value_name;
  const link = regras.linkDoAnuncio(item.permalink);   // a mesma regra que o site usa
  return {
    id: item.id,
    vendedor: item.seller_id === undefined ? '' : String(item.seller_id),
    titulo: String(item.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    preco: Number(item.price),
    moeda: String(item.currency_id ?? ''),
    estoque: Number.isInteger(item.available_quantity) && item.available_quantity >= 0 ? item.available_quantity : null,
    link,
    status: String(item.status ?? ''),
    marca: typeof atributo('BRAND') === 'string' ? atributo('BRAND').trim().slice(0, 40) : '',
    cor: typeof atributo('COLOR') === 'string' ? atributo('COLOR').trim().slice(0, 40) : '',
    sku: String(item.seller_custom_field ?? atributo('SELLER_SKU') ?? '').trim().slice(0, 40),
    fotos,
  };
}
