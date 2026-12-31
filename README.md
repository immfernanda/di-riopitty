# di-riopitty
Atualizações de como está a Pitty dia a dia

**Para ver:** https://diario-da-pitty.immfernanda.workers.dev

Esse link só mostra. Quem preenche usa outro link, com uma chave secreta que não fica neste repositório. O servidor confere a chave em toda gravação.

## Arquivos
* `site/index.html`: a página inteira, tanto para ver quanto para preencher
* `site/pitty.webp` e `site/capa.jpg`: o desenho dela com o polvo e a imagem que aparece ao mandar o link
* `worker.js`: o servidor, no Cloudflare Workers
* `esquema.sql`: as tabelas do banco (D1). As fotos e os vídeos ficam no KV, em partes de 8 MB
* `publicar.sh`: envia a página depois de uma mudança em `site/`
