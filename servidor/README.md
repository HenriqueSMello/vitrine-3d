# Servidor da Vitrine 3D (Mercado Livre)

Serviço Node pequeno que roda na VPS. Num só endereço, ele:

1. entrega o site estático do repositório (mesma lista de permissão do `deploy/deploy.sh`, mais `lojista.html`);
2. junta a ele os **catálogos importados**, guardados em `VITRINE_DADOS`, **fora do git** (o repositório é público):
   `lojas/<id>/loja.json` e `img/<vid>_<lado>.webp`. O site lê esses arquivos pelos mesmos caminhos das lojas do
   repositório. Loja ou foto do repositório sempre vence a importada;
3. a API do **painel do lojista** (`lojista.html`): conectar a conta do Mercado Livre, listar os anúncios e importar.

O client secret e os tokens ficam só aqui. Os tokens vão para o banco cifrados (AES-256-GCM, chave `VITRINE_CHAVE`).

## Como funciona

1. Na VPS, o Henrique cria a loja e o convite: `npm run convite -- solado "Solado Calçados"`. Sai um link de uso único, válido por 7 dias.
2. O lojista abre o link, toca em **Conectar com o Mercado Livre** e entra no login oficial. A Vitrine pede `state` e PKCE (S256).
3. Na volta (`/api/ml/retorno`), o servidor confere o `state` com o cookie do mesmo navegador, troca o code pelo token, confere a conta em `/users/me` e liga a loja a essa conta. Quem conectou primeiro vira o dono.
4. O painel lista **só os anúncios ativos da própria conta** (`/users/$USER_ID/items/search`, com scan acima de 1000; detalhes por `/items/bulk`, 20 por vez).
5. O lojista marca os anúncios e diz qual foto mostra cada ângulo. Ao importar, título, preço, estoque, link e fotos vêm **de novo do Mercado Livre**. As fotos (só de `*.mlstatic.com`) perdem o fundo branco que encosta na borda, são cortadas rente e gravadas em WebP.
6. A loja abre em `<VITRINE_URL>/?loja=<id>` (em `/vitrine-3d`) ou `<VITRINE_URL>/<id>/` (na raiz de um domínio), com catálogo, 3D e provador.

O token dura 6 horas. Antes de vencer, o servidor renova pelo `refresh_token`, uma renovação por conta de cada vez, porque ele é de uso único. Se a renovação falhar, o painel pede para conectar de novo.

## Rodar sem credenciais (modo simulado)

```bash
cd servidor && npm ci
npm run simulado        # abre um Mercado Livre falso e mostra o link do painel em http://localhost:3006
```

Os testes usam o mesmo Mercado Livre falso (`ml-falso.mjs`), sem internet:

```bash
node --test testes/mercadolivre.test.mjs   # API: login, renovação, listagem, importação, segurança
node --test testes/painel.test.mjs         # navegador (Playwright): painel e loja importada
```

## Cadastrar o aplicativo no Mercado Livre (só o Henrique)

Em https://developers.mercadolivre.com.br/devcenter, com a conta dele:

- **URL de redirecionamento**, exatamente: `https://srv2212175.hstgr.cloud/vitrine-3d/api/ml/retorno` (sem barra no fim; com domínio próprio, troque aqui e no `.env`).
- **Escopos**: leitura e `offline_access` (sem ele não vem o refresh token, e o lojista precisaria entrar de novo a cada 6 horas). Escrita não é usada.
- **PKCE**: ligado.
- Copie o **App ID** e a **Secret Key** para o `.env` da VPS, nunca para chat ou commit.

## Publicar na VPS (pelo Mac do Henrique)

Uma vez:

```bash
ssh jarvis-vps
cd ~/vitrine-3d && git pull --ff-only && cd servidor && npm ci --omit=dev   # confira o caminho real com: systemctl cat vitrine-3d
node --version                                    # 22.13 ou mais novo
cp .env.exemplo .env && chmod 600 .env && nano .env   # App ID, Secret Key, openssl rand -hex 32 para VITRINE_CHAVE e troque <usuario>
mkdir -p ~/dados/vitrine-3d && chmod 700 ~/dados/vitrine-3d
sudo ss -ltnp | grep :3006                        # ANTES de subir: não pode sair nada (porta livre)
sed "s/<usuario>/$(id -un)/g" ../deploy/vitrine-3d-servidor.service | sudo tee /etc/systemd/system/vitrine-3d-servidor.service >/dev/null
grep -c '<usuario>' /etc/systemd/system/vitrine-3d-servidor.service   # 0 (nenhum marcador sobrou)
sudo systemctl daemon-reload && sudo systemctl enable --now vitrine-3d-servidor
systemctl is-active vitrine-3d-servidor           # active
curl -s http://127.0.0.1:3006/vitrine-3d/lojista.html | grep -c "Painel do lojista"   # 1 ou mais: quem responde é a Vitrine
```

Se o `ss` mostrar alguma coisa na 3006, **não suba**: escolha outra porta livre e troque em `PORTA` no `.env` e no
`reverse_proxy` do trecho do Caddy. Um `200` sozinho não prova nada: outro serviço na mesma porta também responde 200.

Caddy (o mesmo da rifa: **confira a rifa depois**): cole `deploy/vitrine-3d-servidor.caddy` dentro do bloco de
`srv2212175.hstgr.cloud`, no começo, e:

```bash
sudo cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.antes-vitrine-servidor
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
curl -sI https://srv2212175.hstgr.cloud/vitrine-3d/ | grep -ci content-security-policy   # 1 (2 = o bloco da rifa também põe CSP)
curl -s https://srv2212175.hstgr.cloud/vitrine-3d/lojista.html | grep -c "Painel do lojista"   # 1 ou mais: o Caddy chega na Vitrine
curl -sI https://srv2212175.hstgr.cloud/ | head -1                                         # a rifa continua 200
```

Por fim, `npm run convite -- <loja> "<Nome>"` e mande o link ao lojista.

Atualizações seguintes: `git pull --ff-only`, `npm ci --omit=dev` em `servidor/` e `sudo systemctl restart vitrine-3d-servidor`.
O `bin/deploy vitrine-3d` de hoje não faz o `npm ci` nem reinicia este serviço.

## Variáveis (`.env`, modelo em `.env.exemplo`)

| Variável | Para quê |
|---|---|
| `ML_CLIENT_ID`, `ML_CLIENT_SECRET` | App ID e Secret Key do aplicativo no Mercado Livre |
| `ML_REDIRECT_URI` | igual à cadastrada; precisa ser `VITRINE_URL` + `/api/ml/retorno` |
| `ML_PKCE` | `sim` (padrão). `nao` só se o Mercado Livre recusar o login por causa do PKCE |
| `VITRINE_URL` | endereço público, na raiz do domínio ou terminando em `/vitrine-3d` |
| `VITRINE_CHAVE` | 64 caracteres hexadecimais (`openssl rand -hex 32`); trocar a chave invalida os tokens guardados |
| `VITRINE_DADOS` | banco, catálogos e fotos importadas; entra no backup |
| `PORTA`, `HOST` | padrão `3006` em `127.0.0.1` (só o Caddy fala com ele). Confira antes que a porta está livre (`sudo ss -ltnp \| grep :3006`, sem saída) |

## Armadilhas

- A **URL de retorno** tem de ser idêntica nos três lugares: portal do Mercado Livre, `ML_REDIRECT_URI` e `VITRINE_URL`. Diferença de barra ou de `http`/`https` dá `invalid_grant` ou erro no login.
- O site só funciona na raiz de um domínio ou em `/vitrine-3d/` (por causa do `urlLoja` em `loja.js`).
- Dados de cliente ficam em `VITRINE_DADOS`: **nunca** copie para o repositório. Inclua essa pasta no backup diário da VPS.
- O multiget `/items?ids=` foi descontinuado pelo Mercado Livre (migração até 25/10/2026); o código usa `/items/bulk?ids=`.
- O recorte tira só o fundo **branco** que encosta na borda. Fundo de outra cor fica, com aviso no painel; a sola branca dentro do tênis fica.
- Um anúncio vira um produto com uma cor. Anúncio com variações de cor ainda não vira várias cores na Vitrine.
- A descrição do anúncio (`/items/$ID/description`) ainda não é importada.
