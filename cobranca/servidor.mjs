import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { criarStripe } from './config.mjs';
import { ITENS, chaveDoPreco } from './itens.mjs';
import { abrirBanco } from './banco.mjs';
import { criarTratador } from './eventos.mjs';
import { paginaErro, paginaPlanos, paginaRetorno } from './paginas.mjs';

class ErroDoCliente extends Error { constructor(texto, codigo = 400) { super(texto); this.codigo = codigo; } }

async function lerCorpo(req, limite) {
  const partes = []; let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > limite) throw new ErroDoCliente('Pedido grande demais.', 413);
    partes.push(p);
  }
  return Buffer.concat(partes);
}

/** Valida o formulário. O preço nunca vem do navegador, só a chave do item. */
export function lerPedido(form) {
  const item = form.get('item') ?? '';
  if (!Object.hasOwn(ITENS, item)) throw new ErroDoCliente('Escolha um plano da lista.');
  const loja = (form.get('loja') ?? '').replace(/\s+/g, ' ').trim();
  if (!loja || loja.length > 80) throw new ErroDoCliente('Informe o nome da loja, com até 80 letras.');
  const d = ITENS[item];
  const texto = form.get('quantidade') ?? '';
  const quantidade = d.mensal ? 1 : /^\d{1,3}$/.test(texto) ? Number(texto) : NaN;
  if (!d.mensal && !(quantidade >= d.min && quantidade <= d.max)) throw new ErroDoCliente(`Informe de ${d.min} a ${d.max} cores.`);
  return { item, loja, quantidade };
}

export function criarServidor({ stripe, db, segredoWebhook, url, porMinuto = 30 }) {
  const tratar = criarTratador(stripe, db);
  const novoPedido = db.prepare('INSERT OR IGNORE INTO pedidos (sessao, loja, item, quantidade) VALUES (?, ?, ?, ?)');
  let janela = 0, usados = 0;

  async function abrirCheckout(req) {
    const minuto = Math.floor(Date.now() / 60000);
    if (minuto !== janela) { janela = minuto; usados = 0; }
    if (++usados > porMinuto) throw new ErroDoCliente('Muitos pedidos agora. Tente de novo em um minuto.', 429);
    const { item, loja, quantidade } = lerPedido(new URLSearchParams((await lerCorpo(req, 4096)).toString('utf8')));
    const { data: [preco] } = await stripe.prices.list({ lookup_keys: [chaveDoPreco(item)], active: true, limit: 1 });
    if (!preco) throw new Error(`Preço de "${item}" não existe na Stripe. Rode: npm run catalogo`);
    // A página mostra o valor de itens.mjs: nunca cobrar outro.
    if (preco.unit_amount !== ITENS[item].valor) throw new Error(`Preço de "${item}" mudou em itens.mjs. Rode: npm run catalogo`);
    const mensal = ITENS[item].mensal;
    // Sem payment_method_types: os meios (cartão, Apple Pay, Pix) são ligados no painel da Stripe.
    const s = await stripe.checkout.sessions.create({
      mode: mensal ? 'subscription' : 'payment',
      line_items: [{ price: preco.id, quantity: quantidade }],
      locale: 'pt-BR',
      metadata: { loja, item, quantidade: String(quantidade) },
      integration_identifier: 'vitrine3d_kqhwzrtm',
      ...(mensal ? {} : { customer_creation: 'always' }),
      success_url: `${url}/retorno`,
      cancel_url: `${url}/`,
    });
    novoPedido.run(s.id, loja, item, quantidade);
    return s.url;
  }

  return createServer(async (req, res) => {
    const html = (codigo, corpo) => res.writeHead(codigo, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // form-action precisa da Stripe: o navegador aplica a regra também ao redirecionamento do formulário.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com; base-uri 'none'; frame-ancestors 'none'",
    }).end(corpo);
    const rota = `${req.method} ${req.url.split('?')[0]}`;
    try {
      if (rota === 'GET /') return html(200, paginaPlanos());
      if (rota === 'GET /retorno') return html(200, paginaRetorno());
      if (rota === 'POST /checkout') {
        const destino = await abrirCheckout(req);
        return res.writeHead(303, { Location: destino, 'Cache-Control': 'no-store' }).end();
      }
      if (rota === 'POST /webhook') {
        const corpo = await lerCorpo(req, 1024 * 1024);
        let evento;
        try { evento = stripe.webhooks.constructEvent(corpo, req.headers['stripe-signature'] ?? '', segredoWebhook); }
        catch { return res.writeHead(400).end('assinatura inválida'); }
        await tratar(evento);   // se falhar, responde 500 e a Stripe tenta de novo
        return res.writeHead(200).end('ok');
      }
      return html(404, paginaErro('Página não encontrada.'));
    } catch (e) {
      if (e instanceof ErroDoCliente) return html(e.codigo, paginaErro(e.message));
      console.error(rota, e.type ?? e.name, e.code ?? '', e.requestId ?? '', e.message);
      return html(500, paginaErro('Não conseguimos abrir o pagamento agora. Tente de novo em instantes.'));
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { STRIPE_WEBHOOK_SECRET: segredoWebhook = '', COBRANCA_URL = 'http://localhost:3004', COBRANCA_DB, PORTA = '3004' } = process.env;
  if (!segredoWebhook.startsWith('whsec_')) throw new Error('Defina STRIPE_WEBHOOK_SECRET no .env. O comando "stripe listen" mostra o valor.');
  criarServidor({ stripe: criarStripe(), db: abrirBanco(COBRANCA_DB), segredoWebhook, url: COBRANCA_URL.replace(/\/$/, '') })
    .listen(Number(PORTA), '127.0.0.1', () => console.log(`Cobrança em ${COBRANCA_URL}`));
}
