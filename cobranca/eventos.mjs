// Trata os avisos (webhooks) da Stripe. É daqui, e não da página de retorno, que sai a confirmação do pagamento.
// A Stripe repete eventos e pode entregá-los fora de ordem: por isso guardamos o id de cada um e buscamos
// o estado atual do objeto em vez de confiar na cópia que veio no evento.
const id = (x) => (typeof x === 'string' ? x : x?.id ?? null);

export const EVENTOS = [
  'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'invoice.paid', 'invoice.payment_failed',
  'charge.refunded', 'charge.dispute.created', 'radar.early_fraud_warning.created',
];

export function criarTratador(stripe, db) {
  const jaVeio = db.prepare('SELECT 1 FROM eventos WHERE id = ?');
  const marcar = db.prepare('INSERT OR IGNORE INTO eventos (id) VALUES (?)');
  const gravarPedido = db.prepare(`
    INSERT INTO pedidos (sessao, loja, item, quantidade, situacao, cliente, assinatura, pagamento) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (sessao) DO UPDATE SET cliente = excluded.cliente, assinatura = excluded.assinatura, pagamento = excluded.pagamento,
      situacao = CASE WHEN pedidos.situacao = 'falhou' AND excluded.situacao = 'aguardando' THEN 'falhou' ELSE excluded.situacao END`);
  const gravarAssinatura = db.prepare(`
    INSERT INTO assinaturas (id, cliente, status, cancela_no_fim) VALUES (?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET status = excluded.status, cancela_no_fim = excluded.cancela_no_fim, atualizado = CURRENT_TIMESTAMP`);
  const gravarAviso = db.prepare('INSERT OR IGNORE INTO avisos (evento, tipo, objeto, assinatura, pagamento) VALUES (?, ?, ?, ?, ?)');

  async function assinaturaAtual(assinatura) {
    if (!assinatura) return () => {};
    const s = await stripe.subscriptions.retrieve(assinatura);
    return () => gravarAssinatura.run(s.id, id(s.customer), s.status, s.cancel_at_period_end || s.cancel_at ? 1 : 0);
  }

  /** Cobrança -> pagamento -> fatura -> assinatura. Devolve null em venda avulsa. */
  async function assinaturaDoPagamento(pagamento) {
    if (!pagamento) return null;
    const { data: [p] } = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: pagamento }, limit: 1 });
    if (!p) return null;
    const fatura = await stripe.invoices.retrieve(id(p.invoice));
    return id(fatura.parent?.subscription_details?.subscription);
  }

  /** Faz as consultas à Stripe e devolve a gravação, para o banco mudar de uma vez só. */
  async function preparar(evento) {
    const o = evento.data.object;
    if (evento.type.startsWith('checkout.session.')) {
      const s = await stripe.checkout.sessions.retrieve(o.id);
      if (!s.metadata?.loja || !s.metadata?.item) return () => {};   // sessão de outro produto da mesma conta
      const situacao = s.payment_status !== 'unpaid' ? 'pago' : s.status === 'expired' ? 'expirado' : evento.type.endsWith('failed') ? 'falhou' : 'aguardando';
      const assinar = await assinaturaAtual(id(s.subscription));
      return () => {
        gravarPedido.run(s.id, s.metadata.loja, s.metadata.item, Number(s.metadata.quantidade) || 1, situacao, id(s.customer), id(s.subscription), id(s.payment_intent));
        assinar();
      };
    }
    if (evento.type.startsWith('customer.subscription.')) return assinaturaAtual(o.id);
    if (evento.type.startsWith('invoice.')) {
      const assinatura = id(o.parent?.subscription_details?.subscription);
      const assinar = await assinaturaAtual(assinatura);
      return () => {
        assinar();
        if (evento.type === 'invoice.payment_failed') gravarAviso.run(evento.id, evento.type, o.id, assinatura, null);
      };
    }
    const pagamento = id(o.payment_intent);
    const assinatura = await assinaturaDoPagamento(pagamento);
    return () => gravarAviso.run(evento.id, evento.type, o.id, assinatura, pagamento);
  }

  async function tratar(evento) {
    if (!EVENTOS.includes(evento.type) || jaVeio.get(evento.id)) return;
    const gravar = await preparar(evento);
    db.exec('BEGIN IMMEDIATE');
    try { gravar(); marcar.run(evento.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // Um por vez: dois eventos da mesma assinatura em paralelo poderiam gravar o estado velho por último.
  let fila = Promise.resolve();
  return (evento) => {
    const vez = fila.then(() => tratar(evento));
    fila = vez.catch(() => {});
    return vez;
  };
}
