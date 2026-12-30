// Ambiente dos testes da integração com o Mercado Livre: Mercado Livre falso + servidor da Vitrine numa pasta temporária.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export let sharp;
try { sharp = createRequire(new URL('../servidor/package.json', import.meta.url))('sharp'); }
catch { throw new Error('Falta instalar o servidor: cd servidor && npm ci'); }
export const { criarConvite } = await import('../servidor/admin.mjs');
export const { lerConfig } = await import('../servidor/config.mjs');
export const { abrirMlFalso, anuncioFalso, fotoFalsa } = await import('../servidor/ml-falso.mjs');
export const { montar } = await import('../servidor/servidor.mjs');

export const SEGREDO = 'segredo-de-teste';
export const portaLivre = () => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
export const FOTOS = [await fotoFalsa(), await fotoFalsa(), await fotoFalsa({ deitado: false }), await fotoFalsa({ deitado: false }), await fotoFalsa({ fundo: '#d9c7a0' })];

/** Sobe o Mercado Livre falso e o servidor da Vitrine, com dados numa pasta temporária. */
export async function ambiente(t, { base = '', itens = 3, outros = 1, convite = true, comRenovacao = true, atrasoRenovacao = 0, extras = {} } = {}) {
  const porta = await portaLivre(), site = `http://localhost:${porta}${base}`;
  const dados = mkdtempSync(join(tmpdir(), 'vitrine-ml-'));
  const lojista = { id: '700100200', apelido: 'LOJA.TESTE', itens: [] }, outro = { id: '800900100', apelido: 'OUTRA.LOJA', itens: [] };
  const ml = await abrirMlFalso({ redirectUri: `${site}/api/ml/retorno`, usuarios: [lojista, outro], comRenovacao, atrasoRenovacao });
  const novo = (dono, id, n = 4, o = {}) => anuncioFalso({ id, vendedor: dono.id, fotos: FOTOS.slice(0, n).map((b, k) => ml.foto(`${id}-${k}.jpg`, b)), ...o });
  for (let i = 1; i <= itens; i++) lojista.itens.push(novo(lojista, `MLB${1000 + i}`, i === 1 ? 5 : 4, { titulo: `Tênis Teste ${i}`, preco: 300 + i, estoque: i - 1 }));
  for (let i = 1; i <= outros; i++) outro.itens.push(novo(outro, `MLB${9000 + i}`, 4, { titulo: `Tênis de Outro ${i}` }));
  const config = lerConfig({
    ML_SIMULADO: 'sim', ML_CLIENT_ID: '1234567890', ML_CLIENT_SECRET: SEGREDO, ML_REDIRECT_URI: `${site}/api/ml/retorno`,
    VITRINE_URL: site, VITRINE_CHAVE: 'ab'.repeat(32), VITRINE_DADOS: dados, ML_AUTH_URL: ml.authUrl, ML_API_URL: ml.url, ML_FOTOS_HOSTS: '127.0.0.1',
  });
  const { db, servidor } = montar(config, extras);
  await new Promise((ok) => servidor.listen(porta, '127.0.0.1', ok));
  t.after(() => { servidor.closeAllConnections(); servidor.close(); ml.fechar(); db.close(); rmSync(dados, { recursive: true, force: true }); });
  const codigo = convite ? criarConvite(db, { loja: 'loja-teste', nome: 'Loja Teste' }) : null;
  return { site, origem: `http://localhost:${porta}`, dados, db, ml, lojista, outro, codigo, novo, config };
}

/** Navegador mínimo: guarda cookies do site da Vitrine e segue redirecionamentos um a um. */
export function navegador(origem) {
  const jar = new Map(), cookiesVistos = [];
  async function pedir(url, opcoes = {}) {
    const u = new URL(url, origem), meu = u.origin === origem;
    const r = await fetch(u, { redirect: 'manual', ...opcoes, headers: { ...(meu && jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...opcoes.headers } });
    if (meu) for (const c of r.headers.getSetCookie()) {
      cookiesVistos.push(c);
      const [par] = c.split(';'), [k, ...v] = par.split('='), valor = v.join('=');
      if (/Max-Age=0\b/.test(c) || !valor) jar.delete(k); else jar.set(k, valor);
    }
    return r;
  }
  return {
    jar, cookiesVistos, pedir,
    async ir(url) {
      let atual = new URL(url, origem).href, r;
      for (let i = 0; i < 10; i++) { r = await pedir(atual); if (r.status !== 302) return { r, url: atual }; atual = new URL(r.headers.get('location'), atual).href; }
      throw new Error('redirecionamentos demais');
    },
    json: async (url, corpo, extra = {}) => pedir(url, corpo === undefined ? {} : { method: 'POST', body: JSON.stringify(corpo), headers: { origin: origem, 'content-type': 'application/json', ...extra } }),
  };
}
export async function entrar(e, nav = navegador(e.origem), convite = e.codigo) {
  const { url } = await nav.ir(`${e.site}/api/ml/conectar${convite ? `?convite=${convite}` : ''}`);
  return { nav, url: new URL(url) };
}

