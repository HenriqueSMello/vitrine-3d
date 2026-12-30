// Configuração do servidor, toda por variável de ambiente (.env fora do git; modelo em .env.exemplo).
// O client secret do Mercado Livre só existe aqui, no servidor: nunca vai para o site.
import { resolve } from 'node:path';

const PADRAO = {
  authUrl: 'https://auth.mercadolivre.com.br/authorization',
  apiUrl: 'https://api.mercadolibre.com',
  hostsFotos: 'mlstatic.com',
};

/** Hosts locais só valem no modo simulado e nos testes. */
const ehLocal = (u) => ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);

/** Lê e confere a configuração. Lança um erro que diz o que falta, sem nunca mostrar o valor dos segredos. */
export function lerConfig(env = process.env) {
  const falta = [];
  const pega = (n) => { const v = String(env[n] ?? '').trim(); if (!v) falta.push(n); return v; };
  const c = {
    clientId: pega('ML_CLIENT_ID'),
    clientSecret: pega('ML_CLIENT_SECRET'),
    redirectUri: pega('ML_REDIRECT_URI'),
    url: pega('VITRINE_URL').replace(/\/+$/, ''),
    chave: pega('VITRINE_CHAVE'),
    dados: resolve(String(env.VITRINE_DADOS || './dados')),
    porta: Number(env.PORTA || 3006),
    host: String(env.HOST || '127.0.0.1'),
    authUrl: String(env.ML_AUTH_URL || PADRAO.authUrl),
    apiUrl: String(env.ML_API_URL || PADRAO.apiUrl).replace(/\/+$/, ''),
    hostsFotos: String(env.ML_FOTOS_HOSTS || PADRAO.hostsFotos).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    pkce: String(env.ML_PKCE || 'sim') !== 'nao',
    simulado: env.ML_SIMULADO === 'sim',
  };
  if (falta.length) throw new Error(`Faltam no .env: ${falta.join(', ')}. Veja servidor/.env.exemplo.`);
  if (!/^[0-9a-f]{64}$/i.test(c.chave)) throw new Error('VITRINE_CHAVE precisa ter 64 caracteres hexadecimais. Gere com: openssl rand -hex 32');
  if (!/^\d+$/.test(c.clientId)) throw new Error('ML_CLIENT_ID é o número do aplicativo (APP ID) no portal do Mercado Livre.');
  if (!Number.isInteger(c.porta) || c.porta < 1 || c.porta > 65535) throw new Error('PORTA inválida.');

  let site, retorno;
  try { site = new URL(c.url); retorno = new URL(c.redirectUri); } catch { throw new Error('VITRINE_URL e ML_REDIRECT_URI precisam ser endereços completos, com https://'); }
  for (const [nome, u] of [['VITRINE_URL', site], ['ML_REDIRECT_URI', retorno], ['ML_AUTH_URL', new URL(c.authUrl)], ['ML_API_URL', new URL(c.apiUrl)]]) {
    if (u.protocol !== 'https:' && !(c.simulado && u.protocol === 'http:' && ehLocal(u))) throw new Error(`${nome} precisa usar https:// (http só no modo simulado, em localhost).`);
  }
  // O site só funciona na raiz do domínio ou em /vitrine-3d/ (ver urlLoja em loja.js).
  c.base = site.pathname.replace(/\/+$/, '');
  if (!['', '/vitrine-3d'].includes(c.base)) throw new Error('VITRINE_URL precisa terminar no domínio ou em /vitrine-3d (ex.: https://srv2212175.hstgr.cloud/vitrine-3d).');
  if (retorno.origin !== site.origin || retorno.pathname !== `${c.base}/api/ml/retorno` || retorno.search) {
    throw new Error(`ML_REDIRECT_URI precisa ser exatamente ${site.origin}${c.base}/api/ml/retorno (a mesma cadastrada no Mercado Livre).`);
  }
  c.seguro = site.protocol === 'https:';
  return c;
}
