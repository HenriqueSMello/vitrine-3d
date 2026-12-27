// Roda contra uma Stripe SIMULADA. Prova a nossa lógica, não a conta nem a API reais.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { criarStripe, VERSAO_API } from '../config.mjs';
import { abrirBanco, acessoLiberado, listarAvisos } from '../banco.mjs';
import { criarServidor } from '../servidor.mjs';
import { sincronizarCatalogo } from '../catalogo.mjs';
import { ITENS } from '../itens.mjs';

const SEGREDO = 'whsec_teste';
let falsa, app, stripe, db, url, m;
const abrir = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));

before(async () => {
  falsa = createServer(async (req, res) => {
    let corpo = ''; for await (const p of req) corpo += p;
    const u = new URL(req.url, 'http://x'); const dados = Object.fromEntries(new URLSearchParams(corpo));
    const chave = `${req.method} ${u.pathname}`;
    m.chamadas.push({ chave, dados, versao: req.headers['stripe-version'], busca: Object.fromEntries(u.searchParams) });
    const enviar = (c, o) => res.writeHead(c, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    const parte = u.pathname.split('/').pop();
    if (m.quebrada) return enviar(400, { error: { type: 'invalid_request_error', message: 'quebrada' } });
    if (chave === 'POST /v1/products') { m.produtos[dados.id] = { ...dados }; return enviar(200, m.produtos[dados.id]); }
    if (u.pathname.startsWith('/v1/products/')) {
      if (!m.produtos[parte]) return enviar(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'x' } });
      return enviar(200, Object.assign(m.produtos[parte], dados));
    }
    if (chave === 'GET /v1/prices') return enviar(200, { object: 'list', data: m.precos.filter((p) => p.lookup_key === u.searchParams.get('lookup_keys[0]')) });
    if (chave === 'POST /v1/prices') {
      m.precos = m.precos.filter((p) => p.lookup_key !== dados.lookup_key);
      const p = { id: `price_${m.chamadas.length}`, lookup_key: dados.lookup_key, currency: dados.currency, unit_amount: +dados.unit_amount, recurring: dados['recurring[interval]'] ? { interval: dados['recurring[interval]'] } : null };
      m.precos.push(p); return enviar(200, p);
    }
    if (chave === 'POST /v1/checkout/sessions') return enviar(200, { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });
    if (chave === 'GET /v1/invoice_payments') return enviar(200, { object: 'list', data: m.pagamentos });
    const o = m.objetos[parte];
    return o ? enviar(200, o) : enviar(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: chave } });
  });
  const porta = await abrir(falsa);
  stripe = criarStripe({ STRIPE_SECRET_KEY: 'sk_test_simulada' }, { host: '127.0.0.1', port: porta, protocol: 'http', maxNetworkRetries: 0, telemetry: false });
});
after(() => { falsa.close(); app?.close(); });
beforeEach(async () => {
  app?.close(); m = { chamadas: [], produtos: {}, precos: [], objetos: {}, pagamentos: [], quebrada: false };
  db = abrirBanco(':memory:'); app = criarServidor({ stripe, db, segredoWebhook: SEGREDO, url: 'http://site' });
  url = `http://127.0.0.1:${await abrir(app)}`;
});

const comprar = (dados) => fetch(`${url}/checkout`, { method: 'POST', body: new URLSearchParams(dados), redirect: 'manual' });
const avisar = (id, type, object, segredo = SEGREDO) => {
  const payload = JSON.stringify({ id, object: 'event', type, data: { object } });
  return fetch(`${url}/webhook`, { method: 'POST', body: payload, headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret: segredo }) } });
};
const sessao = (extra) => { m.objetos.cs_1 = { id: 'cs_1', payment_status: 'paid', customer: 'cus_1', subscription: null, metadata: { loja: 'Loja A', item: 'entrada', quantidade: '1' }, ...extra }; };
const assinatura = (status) => { m.objetos.sub_1 = { id: 'sub_1', customer: 'cus_1', status, cancel_at_period_end: false, cancel_at: null }; };
const pedido = () => db.prepare('SELECT * FROM pedidos').get();
const fatura = { id: 'in_1', parent: { subscription_details: { subscription: 'sub_1' } } };

test('catálogo: cria uma vez, não repete e troca o preço quando o valor muda', async () => {
  await sincronizarCatalogo(stripe);
  assert.equal(m.precos.length, 3);
  assert.equal(m.precos.find((p) => p.lookup_key === 'vitrine3d_entrada').recurring.interval, 'month');
  assert.equal(m.precos.find((p) => p.lookup_key === 'vitrine3d_implantacao').recurring, null);
  assert.ok((await sincronizarCatalogo(stripe)).every((l) => l.endsWith('sem mudança')));
  await sincronizarCatalogo(stripe, { entrada: { ...ITENS.entrada, valor: 13900 } });
  assert.equal(m.precos.find((p) => p.lookup_key === 'vitrine3d_entrada').unit_amount, 13900);
});

test('checkout: mensal abre assinatura e implantação abre pagamento único', async () => {
  await sincronizarCatalogo(stripe);
  const r = await comprar({ item: 'entrada', loja: ' Loja  A ', quantidade: '99' });
  assert.equal(r.status, 303); assert.equal(r.headers.get('location'), 'https://checkout.stripe.com/c/pay/cs_1');
  let { dados, versao } = m.chamadas.at(-1);
  assert.equal(versao, VERSAO_API); assert.equal(dados.mode, 'subscription'); assert.equal(dados['line_items[0][quantity]'], '1');
  assert.ok(!Object.keys(dados).some((k) => k.startsWith('payment_method_types')));
  assert.equal(pedido().loja, 'Loja A'); assert.equal(pedido().situacao, 'aberto');
  await comprar({ item: 'implantacao', loja: 'Loja B', quantidade: '10' });
  ({ dados } = m.chamadas.at(-1));
  assert.equal(dados.mode, 'payment'); assert.equal(dados['line_items[0][quantity]'], '10');
});

test('checkout: recusa dados inválidos sem chamar a Stripe', async () => {
  for (const d of [{ item: 'gratis', loja: 'A' }, { item: 'constructor', loja: 'A' }, { item: 'entrada', loja: '  ' }, { item: 'entrada', loja: 'x'.repeat(81) },
    ...['7', '31', '-8', '8.5', '1e1', ''].map((quantidade) => ({ item: 'implantacao', loja: 'A', quantidade }))]) {
    assert.equal((await comprar(d)).status, 400, JSON.stringify(d));
  }
  assert.equal(m.chamadas.length, 0);
});

test('checkout: Stripe fora do ar vira 500 sem vazar detalhe, e o excesso vira 429', async () => {
  m.quebrada = true;
  const r = await comprar({ item: 'entrada', loja: 'A' });
  assert.equal(r.status, 500); assert.ok(!(await r.text()).includes('quebrada'));
  let ultimo; for (let i = 0; i < 31; i++) ultimo = await comprar({ item: 'x' });
  assert.equal(ultimo.status, 429);
});

test('webhook: assinatura falsa é recusada e nada muda', async () => {
  sessao();
  assert.equal((await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' }, 'whsec_outro')).status, 400);
  assert.equal((await fetch(`${url}/webhook`, { method: 'POST', body: '{}' })).status, 400);
  assert.equal(pedido(), undefined);
});

test('webhook: pagamento confirmado grava pedido e assinatura, uma vez só', async () => {
  sessao({ subscription: 'sub_1' }); assinatura('active');
  assert.equal((await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' })).status, 200);
  assert.equal(pedido().situacao, 'pago'); assert.equal(pedido().assinatura, 'sub_1');
  const antes = m.chamadas.length;
  assert.equal((await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' })).status, 200);
  assert.equal(m.chamadas.length, antes);
});

test('webhook: Pix pendente só vira pago na confirmação, e falha não volta a "aguardando"', async () => {
  sessao({ payment_status: 'unpaid' });
  await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' }); assert.equal(pedido().situacao, 'aguardando');
  await avisar('evt_2', 'checkout.session.async_payment_failed', { id: 'cs_1' }); assert.equal(pedido().situacao, 'falhou');
  await avisar('evt_3', 'checkout.session.completed', { id: 'cs_1' }); assert.equal(pedido().situacao, 'falhou');
  sessao(); await avisar('evt_4', 'checkout.session.async_payment_succeeded', { id: 'cs_1' }); assert.equal(pedido().situacao, 'pago');
});

test('webhook: vale o estado atual da assinatura, não a cópia antiga do evento', async () => {
  assinatura('canceled');
  await avisar('evt_1', 'customer.subscription.updated', { id: 'sub_1', status: 'active' });
  const { status } = db.prepare('SELECT status FROM assinaturas').get();
  assert.equal(status, 'canceled'); assert.equal(acessoLiberado(status), false); assert.equal(acessoLiberado('past_due'), true);
});

test('webhook: falha de cobrança, reembolso e contestação viram aviso ligado à assinatura', async () => {
  assinatura('past_due'); m.objetos.in_1 = fatura; m.pagamentos = [{ id: 'inpay_1', invoice: 'in_1' }];
  await avisar('evt_1', 'invoice.payment_failed', fatura);
  await avisar('evt_2', 'charge.refunded', { id: 'ch_1', payment_intent: 'pi_1' });
  await avisar('evt_3', 'charge.dispute.created', { id: 'du_1', payment_intent: 'pi_1' });
  assert.deepEqual(db.prepare('SELECT objeto, assinatura FROM avisos ORDER BY evento').all().map((a) => `${a.objeto} ${a.assinatura}`), ['in_1 sub_1', 'ch_1 sub_1', 'du_1 sub_1']);
});

test('webhook: se a Stripe falhar no meio, responde 500 e a repetição funciona', async () => {
  sessao(); m.quebrada = true;
  assert.equal((await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' })).status, 500);
  m.quebrada = false;
  assert.equal((await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' })).status, 200);
  assert.equal(pedido().situacao, 'pago');
});

test('avisos mostram a loja, na assinatura e na implantação; sessão expirada fecha o pedido', async () => {
  assinatura('active'); m.objetos.in_1 = fatura; m.pagamentos = [{ id: 'inpay_1', invoice: 'in_1' }];
  sessao({ subscription: 'sub_1' }); await avisar('evt_1', 'checkout.session.completed', { id: 'cs_1' });
  await avisar('evt_2', 'charge.refunded', { id: 'ch_1', payment_intent: 'pi_1' });
  m.objetos.cs_2 = { ...m.objetos.cs_1, id: 'cs_2', subscription: null, payment_intent: 'pi_2', metadata: { loja: 'Loja B', item: 'implantacao', quantidade: '8' } };
  await avisar('evt_3', 'checkout.session.completed', { id: 'cs_2' });
  m.pagamentos = []; await avisar('evt_4', 'charge.refunded', { id: 'ch_2', payment_intent: 'pi_2' });
  assert.deepEqual(listarAvisos(db).map((a) => `${a.objeto} ${a.loja}`), ['ch_2 Loja B', 'ch_1 Loja A']);
  m.objetos.cs_3 = { ...m.objetos.cs_1, id: 'cs_3', subscription: null, status: 'expired', payment_status: 'unpaid' };
  await avisar('evt_5', 'checkout.session.expired', { id: 'cs_3' });
  assert.equal(db.prepare("SELECT situacao FROM pedidos WHERE sessao = 'cs_3'").get().situacao, 'expirado');
});

test('checkout: não cobra se o preço da página for diferente do da Stripe', async () => {
  await sincronizarCatalogo(stripe); m.precos.find((p) => p.lookup_key === 'vitrine3d_entrada').unit_amount = 1;
  assert.equal((await comprar({ item: 'entrada', loja: 'A' })).status, 500); assert.equal(pedido(), undefined);
});

test('configuração: chave de produção só com autorização explícita', () => {
  const chave = ['sk', 'live', 'x'].join('_');
  assert.throws(() => criarStripe({ STRIPE_SECRET_KEY: chave }), /produção/);
  assert.throws(() => criarStripe({}), /STRIPE_SECRET_KEY/);
  assert.ok(criarStripe({ STRIPE_SECRET_KEY: chave, COBRANCA_PRODUCAO: 'sim' }));
});
