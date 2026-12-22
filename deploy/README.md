# Publicar a Vitrine 3D

Site estático em `/var/www/vitrine-3d`, servido pelo Caddy em `https://vitrine3d.app`. Cada loja fica em
`https://vitrine3d.app/<loja>/`; a raiz mostra a loja `demo`.

A VPS já tem **outro site em produção** no mesmo Caddy: o `/etc/caddy/Caddyfile` dele não é substituído, só ganha uma
linha de `import`.

- `vitrine-3d.caddy`: configuração do site (rotas das lojas, cache, segurança).
- `deploy.sh`: envia os arquivos. Sem opções, só simula. Não mexe no Caddy.

## Antes da primeira vez

1. Domínio `vitrine3d.app` registrado, com registros A de `vitrine3d.app` e `www` apontando para a VPS. Confira com
   `dig +short vitrine3d.app www.vitrine3d.app`. Sem isso o Caddy não consegue emitir os certificados, e os navegadores
   não abrem endereços `.app` sem HTTPS.
2. `loja.js` escolhendo a loja pelo primeiro segmento do caminho.
3. HTML apontando para `vendor/` com caminhos relativos (sem `/` inicial) e campos entre colchetes de
   `privacidade.html` preenchidos. O `deploy.sh` confere as URLs de CDN e os campos.

## Enviar os arquivos

```bash
ssh jarvis-vps 'sudo mkdir -p /var/www/vitrine-3d && sudo chown "$USER": /var/www/vitrine-3d'   # só na primeira vez
deploy/deploy.sh              # simula e lista o que seria enviado
deploy/deploy.sh --publicar   # envia
```

Só vai o que está na lista de permissão do script; página ou script novo na raiz precisa entrar nela. Pastas `lojas/*-tmp` e arquivos `.md` ou ocultos ficam de fora.

## Ligar no Caddy (só na primeira vez ou quando `vitrine-3d.caddy` mudar)

```bash
scp deploy/vitrine-3d.caddy jarvis-vps:/tmp/
ssh jarvis-vps
sudo cp -pn /etc/caddy/Caddyfile /etc/caddy/Caddyfile.antes-vitrine          # cópia de segurança
sudo install -D -m 644 /tmp/vitrine-3d.caddy /etc/caddy/sites/vitrine-3d.caddy
grep -q '^import sites/' /etc/caddy/Caddyfile || echo 'import sites/*.caddy' | sudo tee -a /etc/caddy/Caddyfile
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile                   # precisa terminar em "Valid configuration"
sudo systemctl reload caddy                                                  # só se o validate passou
```

Se o `validate` falhar, **não recarregue**: o Caddy continua com a configuração antiga até o reload.

Depois do reload, confira:

```bash
curl -I https://<endereço-do-site-que-já-existia>/         # 200
curl -I https://vitrine3d.app/                             # 200
curl -I https://vitrine3d.app/demo                         # 302 para /demo/
curl -I https://vitrine3d.app/demo/provador.html           # 200, Cache-Control: no-cache
curl -I https://vitrine3d.app/demo/img/aj1_lat.webp        # 200, image/webp, max-age=2592000
curl -I https://vitrine3d.app/nao-existe/                  # 404, com a página 404.html
curl -I https://vitrine3d.app/demo/.git/config             # 404
curl -I --path-as-is https://vitrine3d.app/demo/../../../../etc/passwd   # 404
curl -I https://www.vitrine3d.app/demo/                    # 301 para vitrine3d.app/demo/
sudo journalctl -u caddy -n 50                             # erros de certificado aparecem aqui
```

## Como adicionar uma loja

Não precisa mexer em DNS, certificado nem Caddy.

1. Escolha o nome do endereço: só `a-z`, `0-9` e hífen. Não pode ser `img`, `vendor`, `models`, `models3d`, `lojas`,
   `deploy`, `tools`, `api`, `admin`, `privacidade` nem `vitrine-3d` (o `deploy.sh` recusa).
   Essa lista se repete em `loja.js`, `deploy.sh` e `vitrine-3d.caddy`; o `deploy.sh` não publica se divergirem.
2. Crie `lojas/<loja>/loja.json`, partindo de `lojas/demo/loja.json`.
3. Coloque as fotos em `img/` e os modelos em `models3d/`, com nomes que ainda não existam.
4. Rode `deploy/deploy.sh`, confira a lista e depois `deploy/deploy.sh --publicar`.
5. Abra `https://vitrine3d.app/<loja>/`.

Para tirar uma loja do ar, apague também no servidor, porque o script **não apaga nada**:
`ssh jarvis-vps 'rm -r /var/www/vitrine-3d/lojas/<loja>'`. O endereço passa a responder 404.

## Voltar atrás

```bash
sudo mv /etc/caddy/sites/vitrine-3d.caddy /etc/caddy/sites/vitrine-3d.caddy.off
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

O `import sites/*.caddy` sem arquivos só gera um aviso. Para desfazer tudo, copie `Caddyfile.antes-vitrine` de volta
(se ninguém mudou o `Caddyfile` nesse meio-tempo), valide e recarregue. Para voltar uma versão do site, publique de
novo a partir do commit anterior.

## Depois de publicar

Teste em aparelhos reais, com o console aberto, em busca de avisos de `Content-Security-Policy`: provador no Safari
(iPhone) e no Chrome (Android), e “Ver no seu espaço” nos dois.
