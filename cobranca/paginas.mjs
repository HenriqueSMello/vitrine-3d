import { ITENS } from './itens.mjs';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const base = (titulo, corpo) => `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(titulo)}</title>
<style>
:root{--bg:#fbfbfd;--ink:#1d1d1f;--mute:#6e6e73;--line:#d2d2d7;--cor:#0071e3}
*{box-sizing:border-box;margin:0}
body{font:17px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:560px;margin:0 auto;padding:40px 22px 64px}
h1{font-size:34px;line-height:1.1;letter-spacing:-.03em}h2{font-size:22px;margin:44px 0 4px}
p{color:var(--mute);margin-top:8px}label{display:block;margin-top:18px;font-weight:600}
input[type=text],input[type=number]{width:100%;font:inherit;padding:12px 14px;margin-top:6px;border:1px solid var(--line);border-radius:12px;background:#fff}
fieldset{border:0;padding:0;margin-top:18px}legend{font-weight:600;padding:0}
.plano{display:flex;gap:12px;align-items:center;font-weight:400;margin-top:10px;padding:16px;border:1px solid var(--line);border-radius:14px;background:#fff;cursor:pointer}
.plano:has(:checked){border-color:var(--cor);box-shadow:0 0 0 1px var(--cor)}.plano b{margin-left:auto;white-space:nowrap}
button{width:100%;margin-top:22px;padding:14px;font:inherit;font-weight:600;color:#fff;background:var(--cor);border:0;border-radius:14px;cursor:pointer}
:focus-visible{outline:3px solid #0071e366;outline-offset:2px}.erro{color:#b3261e}a{color:var(--cor)}
</style></head><body><main>${corpo}</main></body></html>`;

const campoLoja = (sufixo) => `<label for="loja-${sufixo}">Nome da loja</label>
<input type="text" id="loja-${sufixo}" name="loja" required maxlength="80" autocomplete="organization">`;

export function paginaPlanos() {
  const planos = Object.entries(ITENS).filter(([, d]) => d.mensal);
  const i = ITENS.implantacao;
  return base('Assinar a Vitrine 3D', `<h1>Assinar a Vitrine 3D</h1>
<p>Você paga na página segura da Stripe. Os dados do cartão não passam por aqui.</p>
<form method="post" action="/checkout">${campoLoja('plano')}
<fieldset><legend>Plano mensal</legend>${planos.map(([k, d], n) => `<label class="plano"><input type="radio" name="item" value="${k}"${n ? '' : ' checked'}> ${esc(d.nome.split(': ')[1])} <b>${reais(d.valor)}/mês</b></label>`).join('')}</fieldset>
<button>Assinar</button></form>
<h2>Implantação</h2><p>Pagamento único de ${reais(i.valor)} por cor, a partir de ${i.min} cores.</p>
<form method="post" action="/checkout"><input type="hidden" name="item" value="implantacao">${campoLoja('implantacao')}
<label for="quantidade">Quantidade de cores</label><input type="number" id="quantidade" name="quantidade" min="${i.min}" max="${i.max}" value="${i.min}" required>
<button>Pagar implantação</button></form>`);
}
export const paginaRetorno = () => base('Pedido enviado', `<h1>Pedido enviado</h1>
<p>Assim que o pagamento for confirmado, entramos em contato para seguir com a sua vitrine. No Pix, a confirmação pode levar alguns minutos.</p>`);
export const paginaErro = (texto) => base('Não deu certo', `<h1>Não deu certo</h1><p class="erro">${esc(texto)}</p><p><a href="/">Voltar aos planos</a></p>`);
