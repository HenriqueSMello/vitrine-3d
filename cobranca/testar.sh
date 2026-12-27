#!/bin/bash
# Teste de ponta a ponta com a Stripe de verdade, em MODO DE TESTE (não cobra ninguém). Uso: ./testar.sh
set -euo pipefail
cd "$(dirname "$0")"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' || { echo "Precisa do Node 22.13 ou mais novo."; exit 1; }
[ -d node_modules ] || npm ci
NOVA=
if [ ! -f .env ]; then
  printf 'Cole a chave SECRETA de teste (sk_test_ ou rk_test_). Ela não aparece na tela: '
  read -rs CHAVE; echo
  case "$CHAVE" in sk_test_*|rk_test_*) ;; *) echo "Isso não é uma chave secreta de teste. Nada foi salvo."; exit 1;; esac
  (umask 077; printf 'STRIPE_SECRET_KEY=%s\nCOBRANCA_URL=http://localhost:3004\nPORTA=3004\nCOBRANCA_DB=./cobranca.db\n' "$CHAVE" > .env)
  NOVA=1
fi
STRIPE_API_KEY=$(sed -n 's/^STRIPE_SECRET_KEY=//p' .env); export STRIPE_API_KEY
case "$STRIPE_API_KEY" in *_test_*) ;; *) echo "O .env não tem chave de teste. Parei."; exit 1;; esac
STRIPE_CLI=(stripe); command -v stripe >/dev/null || STRIPE_CLI=(npx -y @stripe/cli)
if ! npm run --silent catalogo; then
  if [ -n "$NOVA" ]; then rm -f .env; echo "A Stripe recusou ou não respondeu. A chave não ficou salva: rode de novo."
  else echo "Não consegui criar o catálogo. Se trocou a chave, apague cobranca/.env e rode de novo."; fi
  exit 1
fi
STRIPE_WEBHOOK_SECRET=$("${STRIPE_CLI[@]}" listen --print-secret); export STRIPE_WEBHOOK_SECRET
EVENTOS=$(node -e 'import("./eventos.mjs").then((m)=>console.log(m.EVENTOS.join(",")))')
PORTA=$(sed -n 's/^PORTA=//p' .env); PORTA=${PORTA:-3004}; export PORTA

encerrar() { local f; for f in $(pgrep -P "$1" 2>/dev/null); do encerrar "$f"; done; kill "$1" 2>/dev/null || true; }
OUVINTE=; SERVIDOR=
limpar() { trap - EXIT INT TERM; [ -z "$OUVINTE" ] || encerrar "$OUVINTE"; [ -z "$SERVIDOR" ] || encerrar "$SERVIDOR"; }
trap limpar EXIT; trap 'exit 130' INT; trap 'exit 143' TERM

"${STRIPE_CLI[@]}" listen --events "$EVENTOS" --forward-to "localhost:$PORTA/webhook" & OUVINTE=$!
node --env-file=.env servidor.mjs & SERVIDOR=$!
echo; echo "Abra http://localhost:$PORTA e pague com 4242 4242 4242 4242, validade futura e qualquer CVC."
echo "Em outro terminal: npm run situacao. Para parar: Control+C."
while kill -0 "$OUVINTE" 2>/dev/null && kill -0 "$SERVIDOR" 2>/dev/null; do sleep 1; done
echo "O servidor ou o ouvinte da Stripe parou. Veja o erro acima: sem os dois, o pagamento não é confirmado."
exit 1
