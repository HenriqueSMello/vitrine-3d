// Mercado Livre FALSO, para os testes e o modo simulado: imita só o que a Vitrine usa, com as mesmas regras
// da documentação (state, PKCE S256, refresh token de uso único, limit até 100, offset até 1000, scan com
// scroll_id, /items/bulk até 20 ids e /items?ids= já descontinuado). Nunca fala com a internet.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import sharp from 'sharp';

const b64 = (b) => b.toString('base64url');
const s256 = (v) => b64(createHash('sha256').update(v).digest());

/** Foto de produto como as do Mercado Livre: fundo branco e o "tênis" (um formato escuro) no meio. */
export async function fotoFalsa({ largura = 1200, altura = 1200, fundo = '#ffffff', deitado = true } = {}) {
  const w = deitado ? Math.round(largura * 0.8) : Math.round(largura * 0.35), h = deitado ? Math.round(altura * 0.35) : Math.round(altura * 0.8);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${altura}"><rect width="100%" height="100%" fill="${fundo}"/>
    <rect x="${(largura - w) / 2}" y="${(altura - h) / 2}" width="${w}" height="${h}" rx="${h / 3}" fill="#1e2f5a"/>
    <rect x="${(largura - w) / 2 + w * 0.1}" y="${(altura - h) / 2 + h * 0.7}" width="${w * 0.8}" height="${h * 0.2}" fill="#f4f4f2"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
}

export async function abrirMlFalso({ clientId = '1234567890', clientSecret = 'segredo-de-teste', redirectUri, usuarios = [], negar = false, comRenovacao = true, atrasoRenovacao = 0 } = {}) {
  const codigos = new Map(), acessos = new Map(), renovacoes = new Map(), scrolls = new Map(), fotos = new Map();
  const chamadas = [];
  let aprovar = usuarios[0]?.id;
  const json = (res, status, corpo) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
  const usuario = (req) => {
    const m = String(req.headers.authorization ?? '').match(/^Bearer (\S+)$/);
    const a = m && acessos.get(m[1]);
    return a && a.expira > Date.now() ? usuarios.find((u) => u.id === a.usuario) : null;
  };
  const emitir = (id) => {
    const acesso = `APP_USR-${b64(randomBytes(12))}-${id}`, renovacao = comRenovacao ? `TG-${b64(randomBytes(12))}-${id}` : undefined;
    acessos.set(acesso, { usuario: id, expira: Date.now() + 21600 * 1000 });
    if (renovacao) renovacoes.set(renovacao, id);
    return { access_token: acesso, token_type: 'bearer', expires_in: 21600, scope: comRenovacao ? 'offline_access read' : 'read', user_id: Number(id), ...(renovacao && { refresh_token: renovacao }) };
  };

  const srv = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname, qs = url.searchParams;
    chamadas.push(`${req.method} ${p}${p.startsWith('/fotos/') ? '' : url.search}`);
    if (/[?&](access_token)=/.test(req.url)) return json(res, 400, { error: 'invalid_request', message: 'token na URL' });
    try {
      if (req.method === 'GET' && p === '/authorization') {
        if (qs.get('client_id') !== clientId || qs.get('redirect_uri') !== redirectUri || qs.get('response_type') !== 'code') return json(res, 400, { error: 'invalid_request' });
        if (qs.get('code_challenge_method') !== 'S256' || !qs.get('code_challenge')) return json(res, 400, { error: 'invalid_request', message: 'PKCE obrigatório' });
        const volta = new URL(redirectUri);
        if (negar) volta.search = new URLSearchParams({ error: 'access_denied', state: qs.get('state') ?? '' }).toString();
        else {
          const code = `TG-${b64(randomBytes(9))}`;
          codigos.set(code, { usuario: aprovar, desafio: qs.get('code_challenge'), redirect: qs.get('redirect_uri') });
          volta.search = new URLSearchParams({ code, state: qs.get('state') ?? '' }).toString();
        }
        return res.writeHead(302, { location: volta.href }).end();
      }
      if (req.method === 'POST' && p === '/oauth/token') {
        let corpo = ''; for await (const c of req) corpo += c;
        if (!/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] ?? '')) return json(res, 400, { error: 'invalid_request' });
        const f = new URLSearchParams(corpo);
        if (f.get('client_id') !== clientId || f.get('client_secret') !== clientSecret) return json(res, 401, { error: 'invalid_client' });
        if (f.get('grant_type') === 'authorization_code') {
          const c = codigos.get(f.get('code'));
          codigos.delete(f.get('code'));
          if (!c || c.redirect !== f.get('redirect_uri') || s256(f.get('code_verifier') ?? '') !== c.desafio) return json(res, 400, { error: 'invalid_grant', message: 'Error validating grant.' });
          return json(res, 200, emitir(c.usuario));
        }
        if (f.get('grant_type') === 'refresh_token') {
          await new Promise((ok) => setTimeout(ok, atrasoRenovacao));   // nos testes: garante pedidos ao mesmo tempo
          const id = renovacoes.get(f.get('refresh_token'));
          renovacoes.delete(f.get('refresh_token'));   // uso único
          if (!id) return json(res, 400, { error: 'invalid_grant', message: 'Error validating grant.' });
          return json(res, 200, emitir(id));
        }
        return json(res, 400, { error: 'unsupported_grant_type' });
      }
      if (req.method === 'GET' && p.startsWith('/fotos/')) {
        const f = fotos.get(p.slice(7));
        return f ? res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': f.length }).end(f) : json(res, 404, { error: 'not_found' });
      }
      const u = usuario(req);
      if (!u) return json(res, 401, { message: 'invalid access token', error: 'unauthorized', status: 401 });
      if (req.method === 'GET' && p === '/users/me') return json(res, 200, { id: Number(u.id), nickname: u.apelido, site_id: 'MLB' });
      const busca = p.match(/^\/users\/(\d+)\/items\/search$/);
      if (req.method === 'GET' && busca) {
        if (busca[1] !== u.id) return json(res, 403, { error: 'forbidden' });
        const ativos = u.itens.filter((i) => qs.get('status') ? i.status === qs.get('status') : true).map((i) => i.id);
        const limit = Number(qs.get('limit') ?? 50);
        if (!(limit >= 1 && limit <= 100)) return json(res, 400, { error: 'invalid_limit' });
        if (qs.get('search_type') === 'scan') {
          let pos = 0;
          if (qs.get('scroll_id')) { pos = scrolls.get(qs.get('scroll_id')); if (pos === undefined) return json(res, 400, { error: 'invalid_scroll_id' }); }
          const pedaco = ativos.slice(pos, pos + limit), scroll = pedaco.length ? b64(randomBytes(9)) : null;
          if (scroll) scrolls.set(scroll, pos + limit);
          return json(res, 200, { seller_id: u.id, results: pedaco, paging: { total: ativos.length, limit }, scroll_id: scroll });
        }
        const offset = Number(qs.get('offset') ?? 0);
        if (offset + limit > 1000) return json(res, 400, { error: 'invalid_offset', message: 'use search_type=scan' });
        return json(res, 200, { seller_id: u.id, results: ativos.slice(offset, offset + limit), paging: { total: ativos.length, offset, limit } });
      }
      if (req.method === 'GET' && p === '/items' && qs.has('ids')) return json(res, 410, { error: 'deprecated', message: 'use /items/bulk' });
      if (req.method === 'GET' && p === '/items/bulk') {
        const ids = (qs.get('ids') ?? '').split(',').filter(Boolean);
        if (!ids.length || ids.length > 20) return json(res, 400, { error: 'invalid_ids' });
        const todos = usuarios.flatMap((x) => x.itens);
        return json(res, 200, ids.map((id) => { const i = todos.find((x) => x.id === id); return i ? { code: 200, body: i } : { code: 404, body: { error: 'not_found' } }; }));
      }
      return json(res, 404, { error: 'not_found' });
    } catch (e) { json(res, 500, { error: 'falso', message: e.message }); }
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}`;

  return {
    url, chamadas,
    authUrl: `${url}/authorization`,
    /** Guarda uma foto servida em /fotos/<nome> e devolve o link. */
    foto(nome, bytes) { fotos.set(nome, bytes); return `${url}/fotos/${nome}`; },
    aprovarComo(id) { aprovar = id; },
    expirarAcessos() { for (const a of acessos.values()) a.expira = 0; },
    revogarRenovacoes() { renovacoes.clear(); },
    fechar() { srv.closeAllConnections(); srv.close(); },
  };
}

/** Anúncio no formato da API (só os campos que a Vitrine lê, e alguns que ela ignora). */
export function anuncioFalso({ id, vendedor, titulo, preco = 499.9, estoque = 3, fotos = [], status = 'active', marca = 'Marca Teste', cor = 'Azul' }) {
  return {
    id, site_id: 'MLB', title: titulo ?? `Tênis ${id}`, seller_id: Number(vendedor), price: preco, currency_id: 'BRL',
    available_quantity: estoque, status, condition: 'new', permalink: `https://produto.mercadolivre.com.br/${id.replace(/^MLB/, 'MLB-')}-tenis-_JM`,
    pictures: fotos.map((u, i) => ({ id: `${i}-${id}`, url: u.replace(/^https:/, 'http:'), secure_url: u, size: '500x500', max_size: '1200x1200' })),
    attributes: [{ id: 'BRAND', value_name: marca }, { id: 'COLOR', value_name: cor }],
    seller_custom_field: `SKU-${id}`,
  };
}
