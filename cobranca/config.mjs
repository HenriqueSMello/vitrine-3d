import Stripe from 'stripe';

export const VERSAO_API = '2026-12-16.endive';

/** Cria o cliente da Stripe. Chave de produção só passa com COBRANCA_PRODUCAO=sim. */
export function criarStripe(env = process.env, opcoes = {}) {
  const chave = env.STRIPE_SECRET_KEY || '';
  if (!/^(sk|rk)_(test|live)_/.test(chave)) throw new Error('Defina STRIPE_SECRET_KEY no .env (sk_test_... ou rk_test_...).');
  if (chave.includes('_live_') && env.COBRANCA_PRODUCAO !== 'sim') {
    throw new Error('Chave de produção recusada: ela cobra de verdade. Para usar, defina COBRANCA_PRODUCAO=sim.');
  }
  return new Stripe(chave, { apiVersion: VERSAO_API, maxNetworkRetries: 2, ...opcoes });
}
