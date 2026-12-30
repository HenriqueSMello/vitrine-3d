// Servidor da Vitrine 3D na VPS. Faz três coisas, no mesmo endereço (sem CORS e com cookie só deste site):
//  1. entrega o site estático do repositório (a mesma lista de permissão do deploy/deploy.sh);
//  2. junta a ele os catálogos importados, que ficam em VITRINE_DADOS, fora do git: lojas/<id>/loja.json e img/;
//  3. a API do painel do lojista: conectar a conta do Mercado Livre, listar os anúncios e importar.
// Rodar: cd servidor && npm ci && npm start (lê servidor/.env). Sem credenciais: npm run simulado.
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RESERVADOS, regras } from '../loja.js';
import { abrirBanco } from './banco.mjs';
import { RAIZ_SITE, importarAnuncio, lerCatalogo } from './catalogo.mjs';
import { aleatorio, criarCofre, iguais, resumo } from './cofre.mjs';
import { lerConfig } from './config.mjs';
import { ErroML, POR_LOTE, criarMercadoLivre, resumirItem } from './mercadolivre.mjs';

// Igual ao deploy/deploy.sh: só isto do repositório é servido.
const PASTAS = ['vendor', 'img', 'models3d', 'lojas'];
const ARQUIVOS = ['dims.js', 'foot3d.js', 'gen3d.js', 'loja.js', 'swipe.js', 'index.html', 'provador.html', 'privacidade.html', 'guia-de-fotos.html', '404.html', 'lojista.html'];
const FORA = /(^|\/)\.|\.md$|\.onnx|(^|\/)(nb550\.glb|nb550_foot\.glb|occluder\.glb)$|^lojas\/[^/]*-tmp\//;
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
// Mesma política do deploy/vitrine-3d.caddy. No painel, as miniaturas vêm direto do Mercado Livre.
const CSP = (img = '') => `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:${img}; media-src 'self' blob:; connect-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`;
const SESSAO = 7 * 24 * 3600 * 1000, LOGIN = 10 * 60 * 1000, CACHE_ANUNCIOS = 5 * 60 * 1000, POR_TELA = POR_LOTE;

class ErroDoCliente extends Error { constructor(texto, status = 400) { super(texto); this.status = status; } }

export function criarServidor({ config, db, ml, cofre, raizSite = RAIZ_SITE, agora = Date.now, porMinuto = 120 }) {
  const { dados, base } = config, site = new URL(config.url);
  const opcoesFoto = { hosts: config.hostsFotos, aceitarHttp: config.simulado };
  const imgPainel = config.hostsFotos.map((h) => ` https://${h} https://*.${h}${config.simulado ? ` http://${h}:*` : ''}`).join('');
  const cookieBase = `Path=${base || '/'}; HttpOnly; SameSite=Lax${config.seguro ? '; Secure' : ''}`;
  const renovando = new Map(), anuncios = new Map(), filas = new Map();
  let janela = 0, usados = new Map();

  const q = {
    pendente: db.prepare('INSERT INTO pendentes (estado, verificador, convite, criado) VALUES (?, ?, ?, ?)'),
    lerPendente: db.prepare('SELECT verificador, convite, criado FROM pendentes WHERE estado = ?'),
    apagarPendente: db.prepare('DELETE FROM pendentes WHERE estado = ?'),
    limpar: db.prepare('DELETE FROM pendentes WHERE criado < ?'),
    limparSessoes: db.prepare('DELETE FROM sessoes WHERE expira < ?'),
    convite: db.prepare('SELECT loja, nome, expira, usado FROM convites WHERE codigo = ?'),
    usarConvite: db.prepare('UPDATE convites SET usado = ? WHERE codigo = ? AND usado IS NULL'),
    loja: db.prepare('SELECT id, nome, usuario FROM lojas WHERE id = ?'),
    novaLoja: db.prepare('INSERT INTO lojas (id, nome, usuario) VALUES (?, ?, ?)'),
    lojasDe: db.prepare('SELECT id, nome FROM lojas WHERE usuario = ? ORDER BY id'),
    conta: db.prepare('SELECT apelido, acesso, renovacao, expira FROM contas WHERE usuario = ?'),
    salvarConta: db.prepare(`INSERT INTO contas (usuario, apelido, acesso, renovacao, expira) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (usuario) DO UPDATE SET apelido = excluded.apelido, acesso = excluded.acesso,
        renovacao = COALESCE(excluded.renovacao, contas.renovacao), expira = excluded.expira, atualizado = CURRENT_TIMESTAMP`),
    renovada: db.prepare('UPDATE contas SET acesso = ?, renovacao = ?, expira = ?, atualizado = CURRENT_TIMESTAMP WHERE usuario = ?'),
    esquecerConta: db.prepare('DELETE FROM contas WHERE usuario = ?'),
    sessao: db.prepare('SELECT usuario, expira FROM sessoes WHERE id = ?'),
    novaSessao: db.prepare('INSERT INTO sessoes (id, usuario, expira) VALUES (?, ?, ?)'),
    sair: db.prepare('DELETE FROM sessoes WHERE id = ?'),
  };

  // ---------- site estático + catálogos importados ----------
  const lojaExiste = (id) => [raizSite, dados].some((r) => existsSync(join(r, 'lojas', id, 'loja.json')));
  const arquivoDoSite = (rel) => {
    const top = rel.split('/')[0];
    if (FORA.test(rel) || !(ARQUIVOS.includes(rel) || (PASTAS.includes(top) && rel.includes('/')))) return null;
    // O repositório vem primeiro: um catálogo importado nunca troca uma loja ou foto do repositório.
    const raizes = top === 'lojas' || top === 'img' ? [raizSite, dados] : [raizSite];
    for (const r of raizes) {
      const arq = join(r, rel);
      try { if (statSync(arq).isFile()) return arq; } catch { /* tenta a próxima */ }
    }
    return null;
  };
  function cabecalhos(rel, extra = {}) {
    const cache = /^(img|models3d)\//.test(rel) ? 'public, max-age=2592000' : rel.startsWith('vendor/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return {
      'Content-Type': TIPOS[extname(rel).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(self), xr-spatial-tracking=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=(), geolocation=(), payment=(), usb=()',
      'Content-Security-Policy': CSP(rel === 'lojista.html' ? imgPainel : ''),
      ...(config.seguro && { 'Strict-Transport-Security': 'max-age=2592000' }), ...extra,
    };
  }
  function entregar(res, rel, arq, status = 200, cabeca = false) {
    res.writeHead(status, cabecalhos(rel, { 'Content-Length': statSync(arq).size, ...(status === 404 && { 'Cache-Control': 'no-store' }) }));
    if (cabeca) return res.end();
    createReadStream(arq).pipe(res);
  }
  const naoAchou = (res, cabeca) => entregar(res, '404.html', join(raizSite, '404.html'), 404, cabeca);

  // ---------- respostas e sessão ----------
  const json = (res, status, corpo, extra = {}) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }).end(JSON.stringify(corpo));
  const ir = (res, para, extra = {}) => res.writeHead(302, { Location: para, 'Cache-Control': 'no-store', ...extra }).end();
  const painel = (erro) => `${site.origin}${base}/lojista.html${erro ? `?erro=${erro}` : ''}`;
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter(([k, v]) => k && v).map(([k, ...v]) => [k, v.join('=')]));
  const cookie = (nome, valor, idade) => `${nome}=${valor}; Max-Age=${Math.floor(idade / 1000)}; ${cookieBase}`;

  function usuarioDaSessao(req) {
    const c = cookies(req).vitrine_sessao;
    if (!c) return null;
    const s = q.sessao.get(resumo(c));
    return s && s.expira > agora() ? s.usuario : null;
  }
  const exigirSessao = (req) => {
    const u = usuarioDaSessao(req);
    if (!u) throw new ErroDoCliente('Entre com a sua conta do Mercado Livre.', 401);
    return u;
  };

  async function lerJson(req, limite = 64 * 1024) {
    // Contra CSRF: só aceita POST do próprio site e em JSON (formulário de outro site não consegue mandar os dois).
    if (req.headers.origin !== site.origin) throw new ErroDoCliente('Pedido de outra origem recusado.', 403);
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new ErroDoCliente('Envie em JSON.', 415);
    const partes = []; let total = 0;
    for await (const p of req) { total += p.length; if (total > limite) throw new ErroDoCliente('Pedido grande demais.', 413); partes.push(p); }
    try { return JSON.parse(Buffer.concat(partes).toString('utf8')); } catch { throw new ErroDoCliente('JSON inválido.'); }
  }

  // ---------- tokens: renovação com uma só chamada por conta (o refresh token é de uso único) ----------
  function guardarToken(t, apelido) {
    q.salvarConta.run(t.usuario, apelido ?? '', cofre.fechar(t.acesso), t.renovacao ? cofre.fechar(t.renovacao) : null, t.expira);
  }
  function renovar(usuario) {
    if (!renovando.has(usuario)) {
      renovando.set(usuario, (async () => {
        const c = q.conta.get(usuario);
        if (!c?.renovacao) throw new ErroDoCliente('O acesso ao Mercado Livre expirou. Conecte a conta de novo.', 401);
        try {
          const t = await ml.renovar(cofre.abrir(c.renovacao));
          if (t.usuario !== usuario) throw new ErroML(200, null, 'O Mercado Livre devolveu o token de outra conta.');
          q.renovada.run(cofre.fechar(t.acesso), t.renovacao ? cofre.fechar(t.renovacao) : c.renovacao, t.expira, usuario);
          return t.acesso;
        } catch (e) {
          if (e.codigo === 'invalid_grant') { q.esquecerConta.run(usuario); throw new ErroDoCliente('A autorização do Mercado Livre expirou. Conecte a conta de novo.', 401); }
          throw e;
        }
      })().finally(() => renovando.delete(usuario)));
    }
    return renovando.get(usuario);
  }
  async function comToken(usuario, fazer) {
    const c = q.conta.get(usuario);
    if (!c) throw new ErroDoCliente('Conecte a conta do Mercado Livre de novo.', 401);
    const token = c.expira - agora() > 5 * 60 * 1000 ? cofre.abrir(c.acesso) : await renovar(usuario);
    try { return await fazer(token); }
    catch (e) {
      if (!(e instanceof ErroML && e.status === 401)) throw e;
      return fazer(await renovar(usuario));   // token recusado antes da hora: renova uma vez e tenta de novo
    }
  }

  // ---------- login no Mercado Livre ----------
  function conectar(req, res, url) {
    q.limpar.run(agora() - LOGIN); q.limparSessoes.run(agora());
    const codigo = url.searchParams.get('convite') || '';
    let convite = null;
    if (codigo) {
      convite = resumo(codigo);
      const c = q.convite.get(convite);
      if (!c || c.usado || c.expira < agora()) return ir(res, painel('convite'));
    }
    const estado = aleatorio(), verificador = aleatorio(48);   // 64 caracteres: o PKCE aceita de 43 a 128
    const desafio = resumo(verificador);   // base64url(SHA-256), como pede o S256
    q.pendente.run(estado, verificador, convite, agora());
    ir(res, ml.urlAutorizacao({ estado, desafio }), { 'Set-Cookie': cookie('vitrine_estado', estado, LOGIN) });
  }

  async function retorno(req, res, url) {
    const apagar = cookie('vitrine_estado', '', 0);
    const estado = url.searchParams.get('state') || '';
    const p = estado && q.lerPendente.get(estado);
    if (p) q.apagarPendente.run(estado);   // uso único, mesmo se der errado daqui para a frente
    if (url.searchParams.get('error')) return ir(res, painel('negado'), { 'Set-Cookie': apagar });
    // O state precisa ser o deste navegador: senão alguém poderia ligar a conta dele no painel de outra pessoa.
    if (!p || !iguais(estado, cookies(req).vitrine_estado) || agora() - p.criado > LOGIN) return ir(res, painel('estado'), { 'Set-Cookie': apagar });
    const code = url.searchParams.get('code') || '';
    if (!/^[\w-]{1,200}$/.test(code)) return ir(res, painel('estado'), { 'Set-Cookie': apagar });
    let t, eu;
    try {
      t = await ml.trocarCodigo(code, p.verificador);
      eu = await ml.eu(t.acesso);
      if (eu.usuario !== t.usuario) throw new ErroML(200, null, 'conta diferente');
    } catch (e) {
      console.error('Login do Mercado Livre falhou:', e.status ?? '', e.codigo || e.message);
      return ir(res, painel('ml'), { 'Set-Cookie': apagar });
    }
    if (p.convite) {
      const c = q.convite.get(p.convite), dono = c && q.loja.get(c.loja);
      if (!c || (c.usado && dono?.usuario !== eu.usuario) || c.expira < agora()) return ir(res, painel('convite'), { 'Set-Cookie': apagar });
      if (dono && dono.usuario !== eu.usuario) return ir(res, painel('outra-conta'), { 'Set-Cookie': apagar });
      if (!dono) q.novaLoja.run(c.loja, c.nome, eu.usuario);
      q.usarConvite.run(agora(), p.convite);
    } else if (!q.lojasDe.all(eu.usuario).length) {
      // Sem convite e sem loja: não guarda o token de quem não é cliente.
      return ir(res, painel('sem-loja'), { 'Set-Cookie': apagar });
    }
    guardarToken(t, eu.apelido);
    anuncios.delete(eu.usuario);
    const sessao = aleatorio();
    q.novaSessao.run(resumo(sessao), eu.usuario, agora() + SESSAO);
    res.setHeader('Set-Cookie', [apagar, cookie('vitrine_sessao', sessao, SESSAO)]);
    ir(res, painel());
  }

  // ---------- painel ----------
  function eu(req, res) {
    const usuario = exigirSessao(req), c = q.conta.get(usuario);
    const lojas = q.lojasDe.all(usuario).map(({ id, nome }) => ({ id, nome, produtos: (lerCatalogo(dados, id)?.produtos ?? []).length }));
    json(res, 200, { apelido: c?.apelido ?? '', conectado: !!c, lojas });
  }

  async function listar(req, res, url) {
    const usuario = exigirSessao(req);
    let lista = anuncios.get(usuario);
    if (!lista || url.searchParams.get('atualizar') === '1' || agora() - lista.quando > CACHE_ANUNCIOS) {
      lista = { ...(await comToken(usuario, (t) => ml.listarIds(t, usuario))), quando: agora() };
      anuncios.set(usuario, lista);
    }
    const paginas = Math.max(1, Math.ceil(lista.ids.length / POR_TELA));
    const pagina = Math.min(paginas, Math.max(1, Number.parseInt(url.searchParams.get('pagina'), 10) || 1));
    const ids = lista.ids.slice((pagina - 1) * POR_TELA, pagina * POR_TELA);
    const itens = ids.length ? await comToken(usuario, (t) => ml.buscarItens(t, ids)) : [];
    const importados = new Set(q.lojasDe.all(usuario).flatMap(({ id }) => (lerCatalogo(dados, id)?.produtos ?? []).map((p) => p?.origem?.id)));
    const meus = itens.map(resumirItem).filter((a) => a.vendedor === usuario)   // só anúncios da própria conta
      .map(({ vendedor, ...a }) => ({ ...a, importado: importados.has(a.id) }));
    json(res, 200, { total: lista.ids.length, totalNoMercadoLivre: lista.total, pagina, paginas, anuncios: meus });
  }

  async function importar(req, res, loja) {
    const usuario = exigirSessao(req);
    const corpo = await lerJson(req);
    const l = regras.ID_LOJA.test(loja) && q.loja.get(loja);
    if (!l || l.usuario !== usuario) throw new ErroDoCliente('Esta loja não é da sua conta.', 403);
    const pedidos = Array.isArray(corpo?.anuncios) ? corpo.anuncios : [];
    if (!pedidos.length || pedidos.length > POR_LOTE) throw new ErroDoCliente(`Escolha de 1 a ${POR_LOTE} anúncios por vez.`);
    if (pedidos.some((p) => typeof p?.id !== 'string' || !/^[A-Z]{3}\d{1,20}$/.test(p.id))) throw new ErroDoCliente('Anúncio inválido na lista.');
    // Título, preço, estoque e fotos vêm de novo do Mercado Livre: nada disso é aceito do navegador.
    const itens = new Map((await comToken(usuario, (t) => ml.buscarItens(t, [...new Set(pedidos.map((p) => p.id))]))).map((i) => [i.id, resumirItem(i)]));
    // Uma importação por loja de cada vez: duas ao mesmo tempo perderiam produtos no loja.json.
    const antes = filas.get(loja) ?? Promise.resolve();
    const vez = antes.catch(() => {}).then(async () => {
      const importados = [], erros = [];
      for (const p of pedidos) {
        const a = itens.get(p.id);
        if (!a) { erros.push({ id: p.id, mensagem: 'O Mercado Livre não encontrou este anúncio.' }); continue; }
        if (a.vendedor !== usuario) { erros.push({ id: p.id, mensagem: 'Este anúncio não é da sua conta.' }); continue; }
        try {
          const { produto, avisos } = await importarAnuncio({ dados, loja, nome: l.nome, anuncio: a, escolha: p.fotos, opcoesFoto });
          importados.push({ id: p.id, produto: produto.id, nome: produto.name, avisos });
        } catch (e) { erros.push({ id: p.id, mensagem: e.message }); }
      }
      return { importados, erros };
    });
    filas.set(loja, vez);
    vez.finally(() => { if (filas.get(loja) === vez) filas.delete(loja); }).catch(() => {});
    const r = await vez;
    json(res, r.importados.length ? 200 : 422, { ...r, endereco: `${site.origin}${base}/${base ? `?loja=${loja}` : `${loja}/`}` });
  }

  async function sair(req, res) {
    await lerJson(req, 1024);
    const c = cookies(req).vitrine_sessao;
    if (c) q.sair.run(resumo(c));
    json(res, 200, { ok: true }, { 'Set-Cookie': cookie('vitrine_sessao', '', 0) });
  }

  /**
   * Quem conta no limite por minuto: a conta da sessão válida ou, sem sessão, o IP. Atrás do Caddy (pedido de
   * 127.0.0.1) o IP é o último do X-Forwarded-For, o que o próprio Caddy acrescentou; de fora, o cabeçalho é ignorado.
   */
  function quemPede(req) {
    const u = usuarioDaSessao(req);
    if (u) return `conta:${u}`;
    const ip = String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const local = ip === '127.0.0.1' || ip === '::1';
    const encaminhado = local && String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean).at(-1);
    return `ip:${encaminhado || ip}`;
  }

  async function api(req, res, caminho, url) {
    const minuto = Math.floor(agora() / 60000);
    if (minuto !== janela) { janela = minuto; usados = new Map(); }
    const quem = quemPede(req), n = (usados.get(quem) ?? 0) + 1;
    usados.set(quem, n);
    if (n > porMinuto) throw new ErroDoCliente('Muitos pedidos agora. Tente de novo em um minuto.', 429);
    const m = req.method, imp = caminho.match(/^\/api\/lojas\/([^/]+)\/importar$/);
    if (m === 'GET' && caminho === '/api/ml/conectar') return conectar(req, res, url);
    if (m === 'GET' && caminho === '/api/ml/retorno') return retorno(req, res, url);
    if (m === 'GET' && caminho === '/api/eu') return eu(req, res);
    if (m === 'GET' && caminho === '/api/ml/anuncios') return listar(req, res, url);
    if (m === 'POST' && imp) return importar(req, res, imp[1]);
    if (m === 'POST' && caminho === '/api/sair') return sair(req, res);
    throw new ErroDoCliente('Endereço não encontrado.', 404);
  }

  return createServer(async (req, res) => {
    let url, caminho;
    try {
      url = new URL(req.url, site.origin);
      caminho = decodeURIComponent(url.pathname);
      if (caminho.includes('\0')) throw new Error();
    } catch { return res.writeHead(400).end(); }
    try {
      // /vitrine-3d/... é o modo do GitHub Pages (loja em ?loja=); /<loja>/... é o modo por caminho.
      if (caminho === '/vitrine-3d') return ir(res, `/vitrine-3d/${url.search}`);
      if (caminho.startsWith('/vitrine-3d/')) caminho = caminho.slice('/vitrine-3d'.length);
      if (caminho.startsWith('/api/')) return await api(req, res, caminho, url);
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      const cabeca = req.method === 'HEAD', seg = caminho.split('/')[1] ?? '';
      if (regras.ID_LOJA.test(seg) && !RESERVADOS.includes(seg) && lojaExiste(seg)) {
        if (caminho === `/${seg}`) return ir(res, `${url.pathname}/${url.search}`);
        caminho = caminho.slice(seg.length + 1);
      }
      const rel = caminho.slice(1) || 'index.html';
      if (posix.normalize(rel) !== rel || rel.split('/').includes('..')) return naoAchou(res, cabeca);
      const arq = arquivoDoSite(rel);
      return arq ? entregar(res, rel, arq, 200, cabeca) : naoAchou(res, cabeca);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof ErroDoCliente) return json(res, e.status, { erro: e.message });
      if (e instanceof ErroML) { console.error('Mercado Livre:', e.status, e.codigo); return json(res, e.status === 429 ? 429 : 502, { erro: e.message }); }
      console.error(e);
      json(res, 500, { erro: 'Erro inesperado no servidor. Tente de novo.' });
    }
  });
}

/** Monta tudo a partir da configuração. `buscar` troca o fetch (testes e modo simulado). */
export function montar(config, { buscar = fetch, ...opcoes } = {}) {
  mkdirSync(config.dados, { recursive: true, mode: 0o700 });
  const db = abrirBanco(join(config.dados, 'vitrine.db'));
  const ml = criarMercadoLivre({ ...config, buscar });
  return { db, servidor: criarServidor({ config, db, ml, cofre: criarCofre(config.chave), ...opcoes }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config;
  try { config = lerConfig(); } catch (e) { console.error(e.message); process.exit(1); }
  const { servidor } = montar(config);
  servidor.listen(config.porta, config.host, () => console.log(`Vitrine 3D em http://${config.host}:${config.porta} (público: ${config.url}). Dados em ${config.dados}.`));
}
