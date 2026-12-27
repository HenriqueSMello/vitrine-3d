# Cobrança da Vitrine 3D (Stripe)

Serviço pequeno, separado do site estático, que vende os planos mensais e a implantação. O pagamento acontece na página hospedada da Stripe.

**Situação:** testado só contra uma Stripe simulada. Falta o teste com a conta real em modo de teste. Não está publicado.

## Testar no Mac

```bash
./testar.sh     # pede a chave de teste, cria o catálogo, liga os webhooks e abre http://localhost:3004
npm run situacao # em outro terminal: quem pagou, quem tem acesso e avisos
npm test        # testes automáticos, sem internet
```

Roteiro: assinar com `4242 4242 4242 4242`; recusar com `4000 0000 0000 0002`; pagar a implantação; cancelar a assinatura no painel e ver o acesso virar "não".

## Meios de pagamento

São ligados no painel, em Configurações > Formas de pagamento. O código não fixa nenhum.
- **Apple Pay e Google Pay:** na página hospedada não precisam de configuração extra. O botão só aparece em aparelho compatível com cartão na Carteira. No teste, use um cartão real: a Stripe não cobra.
- **Pix:** confirme no painel se está liberado para a conta. Na assinatura, usa o Pix Automático.

## Como funciona

| Arquivo | Papel |
|---|---|
| `itens.mjs` | O que se vende e por quanto. **Os preços são propostas** do plano de venda |
| `catalogo.mjs` | Cria produtos e preços na Stripe; pode repetir |
| `servidor.mjs` | Página de planos, `/checkout` e `/webhook` |
| `eventos.mjs` | Confirmação de pagamento, assinatura, falha, reembolso e contestação |
| `banco.mjs` | SQLite local |

A confirmação vem **só** do webhook, nunca da página de retorno. Os dados do cartão não passam por aqui.

## Segredos

O repositório é público. A chave fica só no `.env`, que o git ignora. Prefira uma chave restrita (`rk_`) com escrita em Produtos, Preços e Checkout Sessions, e leitura em Assinaturas, Faturas e Cobranças; se a Stripe responder 403, o erro diz qual permissão falta. O `testar.sh` usa também a Stripe CLI, que pode recusar chave restrita: nesse caso, use a `sk_test_` só para o teste. Chave de produção é recusada sem `COBRANCA_PRODUCAO=sim`.

## Antes de cobrar de verdade

1. Teste real aprovado e preços decididos pelo Henrique.
2. Contador (nota fiscal: este serviço **não** emite), empresa e e-mail em `privacidade.html`.
3. No painel: portal do cliente ligado, para o lojista cancelar e trocar o cartão, e e-mails de recibo.
4. Publicação: Node 22.13+ na VPS, serviço próprio, rota no Caddy e webhook de produção com os eventos de `EVENTOS`, em `eventos.mjs`.
