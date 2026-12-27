// Cria ou atualiza produtos e preços na Stripe. Pode rodar quantas vezes quiser.
import { pathToFileURL } from 'node:url';
import { criarStripe } from './config.mjs';
import { ITENS, chaveDoPreco } from './itens.mjs';

export async function sincronizarCatalogo(stripe, itens = ITENS) {
  const feitos = [];
  for (const [item, d] of Object.entries(itens)) {
    const chave = chaveDoPreco(item);
    try {
      const p = await stripe.products.retrieve(chave);
      if (p.name !== d.nome) await stripe.products.update(chave, { name: d.nome });
    } catch (e) {
      if (e.code !== 'resource_missing') throw e;
      await stripe.products.create({ id: chave, name: d.nome });
    }
    const { data: [atual] } = await stripe.prices.list({ lookup_keys: [chave], active: true, limit: 1 });
    const igual = atual && atual.unit_amount === d.valor && atual.currency === 'brl'
      && (atual.recurring?.interval === 'month') === d.mensal;
    if (igual) { feitos.push(`${item}: sem mudança`); continue; }
    await stripe.prices.create({
      product: chave, currency: 'brl', unit_amount: d.valor, lookup_key: chave, transfer_lookup_key: true,
      ...(d.mensal ? { recurring: { interval: 'month' } } : {}),
    });
    feitos.push(`${item}: preço criado`);
  }
  return feitos;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log((await sincronizarCatalogo(criarStripe())).join('\n'));
}
