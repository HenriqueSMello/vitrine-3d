#!/usr/bin/env bash
# Envia o site para a VPS. Por padrão só SIMULA; nada é gravado sem --publicar.
#   deploy/deploy.sh              simula (igual a --dry-run)
#   deploy/deploy.sh --publicar   envia de verdade
# Não mexe no Caddy. Não apaga nada no servidor (ver README.md).
set -euo pipefail

DESTINO="${DESTINO:-jarvis-vps:/var/www/vitrine-3d/}"

# Lista de permissão: só isto sai daqui. Arquivo novo do site precisa entrar aqui.
PASTAS=(vendor img models3d lojas)
ARQUIVOS=(dims.js foot3d.js gen3d.js loja.js swipe.js index.html provador.html privacidade.html guia-de-fotos.html 404.html lojista.html)
# Ficam de fora de propósito.
FORA=(README.md AGENTS.md CHECKPOINT.md KIT-DE-VENDA.md PESQUISA-CONCORRENTES.md tools testes deploy servidor)

# Caminhos do próprio site: nunca podem ser nome de loja. A lista se repete em loja.js e, duas vezes,
# em vitrine-3d.caddy; o script confere se são todas iguais.
RESERVADOS=(img vendor models models3d lojas deploy tools api admin privacidade vitrine-3d)

publicar=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) publicar=0 ;;
    --publicar) publicar=1 ;;
    *) echo "Opção desconhecida: $arg (use --dry-run ou --publicar)" >&2; exit 2 ;;
  esac
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."

falhas=0
problema() { echo "PROBLEMA: $*" >&2; falhas=1; }

for item in "${PASTAS[@]}" "${ARQUIVOS[@]}"; do
  [ -e "$item" ] || problema "falta $item"
done

# O que existe na raiz e não está em nenhuma lista: página ou script esquecido bloqueia, o resto só avisa.
for item in *; do
  case " ${PASTAS[*]} ${ARQUIVOS[*]} ${FORA[*]} " in
    *" $item "*) ;;
    *) case "$item" in *.js|*.html) problema "$item não está em ARQUIVOS nem em FORA"; continue ;; esac
       echo "AVISO: $item não está na lista de permissão e NÃO será enviado." >&2 ;;
  esac
done

ordenar() { tr -s ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' '; }
esperado=$(echo "${RESERVADOS[*]}" | ordenar)
conferir() { [ "$2" = "$esperado" ] || problema "nomes reservados de $1 diferem dos de deploy.sh: [$2] x [$esperado]"; }
conferir loja.js "$(sed -n 's/^export const RESERVADOS = \[\(.*\)\];.*/\1/p' loja.js | tr -d "'\"," | ordenar)"
caddy=deploy/vitrine-3d.caddy
conferir "$caddy (@loja_sem_barra)" "$(sed -n '/@loja_sem_barra {$/,/}$/s/.*not path //p' "$caddy" | tr -d '/' | ordenar)"
conferir "$caddy (@loja)" "$(sed -n '/@loja {$/,/}$/s/.*not path //p' "$caddy" | sed 's|/\*||g' | tr -d '/' | ordenar)"

for pasta in lojas/*/; do
  loja=$(basename "$pasta")
  case "$loja" in *-tmp) continue ;; esac
  [[ "$loja" =~ ^[a-z0-9-]+$ ]] || problema "lojas/$loja: use só letras minúsculas sem acento, números e hífen"
  case " ${RESERVADOS[*]} " in *" $loja "*) problema "lojas/$loja: nome reservado pelo site" ;; esac
  [ -f "$pasta/loja.json" ] || problema "lojas/$loja: falta loja.json"
done

# A CSP só libera o próprio domínio: uma URL de CDN esquecida quebraria a página.
if grep -nE 'cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com|unpkg\.com' "${ARQUIVOS[@]}"; then
  problema "ainda há recursos de CDN (linhas acima); troque pelos arquivos de vendor/"
fi
if grep -nE '\[(NOME DA EMPRESA|E-MAIL DE CONTATO)\]' privacidade.html; then
  problema "privacidade.html ainda tem campos a preencher (linhas acima)"
fi

if [ "$falhas" = 1 ]; then
  if [ "$publicar" = 1 ]; then echo "Nada foi enviado. Corrija os problemas acima." >&2; exit 1; fi
  echo "(simulação: continuando apesar dos problemas; com --publicar eles bloqueiam o envio)" >&2
fi

opcoes=(-rtvz --exclude='.*' --exclude='*.md' --exclude='*-tmp' --exclude='*.onnx*'
  # licença não resolvida para uso comercial (TRELLIS e oclusor antigo); o site não usa nenhum deles
  --exclude='nb550.glb' --exclude='nb550_foot.glb' --exclude='occluder.glb')
if [ "$publicar" = 1 ]; then echo "== ENVIANDO para $DESTINO"; else opcoes+=(--dry-run); echo "== SIMULAÇÃO para $DESTINO"; fi

# Pastas primeiro, páginas por último: o HTML novo nunca aponta para arquivo que ainda não chegou.
rsync "${opcoes[@]}" "${PASTAS[@]}" "$DESTINO"
rsync "${opcoes[@]}" "${ARQUIVOS[@]}" "$DESTINO"

if [ "$publicar" = 1 ]; then echo "== Enviado."; else echo "== Simulação concluída: nada foi gravado. Use --publicar para enviar."; fi
