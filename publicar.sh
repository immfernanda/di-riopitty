#!/usr/bin/env bash
# Envia a página para o site. Uso: CHAVE_SITE=... ./publicar.sh
set -euo pipefail
cd "$(dirname "$0")/site"
for a in index.html pitty.webp capa.jpg; do
  curl -sSf -X PUT -H "X-Chave: ${CHAVE_SITE:?defina CHAVE_SITE}" --data-binary "@$a" "https://diario-da-pitty.immfernanda.workers.dev/api/site/$a"
  echo " $a"
done
