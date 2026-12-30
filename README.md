# Vitrine 3D

Catálogo de tênis para lojas, com visualização em realidade aumentada e provador no pé pela câmera do celular.
Um único site atende várias lojas: cada uma tem sua marca, seus produtos e seu WhatsApp num arquivo `loja.json`.

Site estático, em ES modules, sem etapa de build.

## Rodar local

```bash
python3 -m http.server 8000
```

- `http://localhost:8000/` abre a loja `demo`
- `http://localhost:8000/?loja=solado` abre `lojas/solado/loja.json`

A câmera só funciona em `localhost` ou em HTTPS. Para testar no celular é preciso um endereço HTTPS.

## Endereço de cada loja

Em produção: `https://vitrine3d.app/<loja>/`. O `loja.js` descobre a loja nesta ordem:

1. primeiro segmento do caminho, se for um id válido e não reservado;
2. `?loja=<id>` (uso local, com servidor simples);
3. `demo`.

O servidor precisa redirecionar `/<loja>` para `/<loja>/` e remover o prefixo: `/solado/img/x.webp` entrega `img/x.webp`.
Por isso **todos os caminhos do site são relativos**, sem barra inicial e sem `<base>`. Para criar links entre páginas,
use `urlLoja('provador.html', { p: 'nb550' })`, que funciona nos dois modos.

Ids reservados, que não podem ser nome de loja: `img`, `vendor`, `models`, `models3d`, `lojas`, `deploy`, `tools`, `api`,
`admin`, `privacidade`, `vitrine-3d` (constante `RESERVADOS` em `loja.js`; mantenha a configuração do servidor igual a ela).

## Criar uma loja

Atalho, com o Node 22 instalado: `node tools/loja.mjs criar solado "Solado Calçados"` cria o arquivo, e
`node tools/loja.mjs validar solado` lista, em português, tudo o que falta ou está errado (preço entre aspas, cor inválida,
foto que não existe, WhatsApp sem 55, id repetido). Sem id, `validar` confere todas as lojas.
Também avisa, lendo só o cabeçalho do arquivo, sobre foto pequena, sem transparência, virada ou que não é WebP. Ter transparência não
garante um bom recorte: pé trocado, foto espelhada, sobra em volta e restos de fundo só se conferem olhando. Passo a passo:

1. Escolha um id com letras minúsculas, números e hífen (ex.: `solado`) que não seja reservado.
2. Copie `lojas/demo/loja.json` para `lojas/solado/loja.json` e troque nome, cores, WhatsApp, rodapé e produtos.
3. Envie ao lojista o `guia-de-fotos.html` (abre no celular e imprime em A4), que mostra como tirar cada foto.
   Coloque as fotos de cada cor em `img/`, com fundo transparente e cortadas rente ao tênis (sobra encolhe o modelo 3D). A pasta é comum a todas as lojas: use o id da loja
   no começo do `vid` (ex.: `solado-runner-azul`) para não sobrescrever fotos de outra. São quatro obrigatórias por cor:
   `<vid>_lat.webp` (pé esquerdo, lado externo, bico para a esquerda), `<vid>_med.webp` (mesmo pé, lado interno, bico para a
   direita), `<vid>_03.webp` (par visto de trás) e `<vid>_04.webp` (par visto da frente e de cima).
   Para o provador ficar fiel no cadarço e no bico, inclua também `<vid>_topL.webp` e `<vid>_topR.webp` (pé esquerdo e
   direito vistos da frente e de cima, girados até o bico ficar para cima; a `topR` só é usada junto com a `topL`).
   Se a loja já tem fotos em um catálogo, traga pelo link ou por uma pasta e escolha pelo número:

   ```bash
   node tools/importar.mjs buscar https://loja.com.br/tenis-azul
   node tools/importar.mjs usar importacoes/<pasta> solado-runner-azul lat=1 med=2 03=3 04=4 --autorizado
   ```

   O segundo comando tira o fundo e só roda no Mac (macOS 14 ou mais novo, com o Swift da Apple e um Python com Pillow; `VITRINE_PYTHON` aponta qual). `--autorizado` quer dizer que a loja confirmou poder usar as fotos.
4. Rode `node tools/loja.mjs validar solado` até não haver erro e abra `?loja=solado`. No site, produto com dado
   obrigatório inválido é ignorado, com um aviso no console.
5. Para divulgar um tênis, acrescente `#<id do produto>` ao endereço da loja: abre direto na ficha dele.

## Importar do Mercado Livre

O lojista conecta a conta do Mercado Livre em `lojista.html` e escolhe os anúncios; a Vitrine traz título, preço,
estoque, link e fotos (com o fundo branco retirado) e monta a loja. Isso precisa do **servidor da Vitrine** na VPS
(`servidor/`), que guarda os tokens e os catálogos importados fora do git. No GitHub Pages o painel só mostra um aviso.
Como funciona, modo simulado e como publicar: `servidor/README.md`.

## Formato do `loja.json`

```json
{
  "nome": "Solado",
  "logo": "lojas/solado/logo.svg",
  "cores": { "principal": "#0a7d4f", "degrade": ["#0a7d4f", "#35c28a"] },
  "whatsapp": "",
  "parcelamento": "em até 3x sem juros",
  "rodape": "Solado Calçados",
  "produtos": [
    {
      "id": "runner",
      "name": "Runner One",
      "brand": "Marca",
      "tag": "Novidade",
      "price": 499.9,
      "desc": "Descrição curta.",
      "tint": ["#d6e0f6", "#eceef2", "#e4e9f5"],
      "variants": [
        {
          "vid": "solado-runner-azul",
          "nick": "Azul",
          "sku": "RUN-01",
          "colors": ["#1e2f5a", "#f4f4f2"],
          "modelo3d": { "espaco": "models3d/runner.glb", "pe": "models3d/runner_foot.glb" }
        }
      ]
    }
  ]
}
```

| Campo | Obrigatório | Observação |
|---|---|---|
| `nome` | sim | aparece no topo e no título da página |
| `logo` | não | caminho relativo dentro do site; sem ele aparece um ícone com as cores da loja |
| `cores.principal` | não | `#rrggbb`; prefira um tom que se leia sobre branco, pois também é usado em links |
| `cores.degrade` | não | duas ou mais cores para o título e o botão de provar; sem ele usa a principal |
| `whatsapp` | não | número brasileiro com `55` + DDD + número; vazio ou inválido mostra um aviso no lugar da compra |
| `parcelamento` | não | texto ao lado do preço; só preencha se a loja realmente oferecer a condição |
| `rodape` | não | texto do rodapé; sem ele aparece o nome da loja |
| `id`, `name`, `price`, `variants` | sim | por produto; `price` é número, em reais; `id` e `vid` aceitam letras, números, `_` e `-` |
| `brand`, `tag`, `desc`, `tint` | não | `brand` cria os filtros; `tint` são as três cores de fundo do topo |
| `nick`, `sku`, `colors` | não | por cor; vão na mensagem do WhatsApp (`nick`, `sku`) e nas bolinhas do cartão (`colors`) |
| `modelo3d.espaco` | não | GLB para "Ver no seu espaço", no tamanho BR 41; sem ele o modelo é gerado das fotos no navegador |
| `modelo3d.pe` | não | GLB preparado para o provador no pé; sem ele o tênis é gerado das fotos (`foot3d.js`) |
| `estoque` | não | por produto, inteiro; vem da importação do Mercado Livre. Com `0`, a ficha mostra "Esgotado no momento" |
| `link` | não | por produto; link `https` do anúncio no Mercado Livre (outros endereços são ignorados). A ficha mostra "Ver este anúncio no Mercado Livre" |

Na demo, `nick`, `sku` e `colors` também aparecem no nível do produto; o site usa os da primeira variante.

Medidas reais por modelo ficam em `dims.js`, pelo `id` do produto; ids sem medida usam as do New Balance 550.
A numeração exibida é fixa, de 36 a 43, e não há controle de estoque por tamanho: a loja confirma pelo WhatsApp.

Os textos vêm de clientes. Ao inserir com `innerHTML`, passe por `esc()`; cores, caminhos e ids já saem validados de `loja.js`.

## Arquivos

- `index.html`: catálogo e ficha do produto
- `loja.js`: descobre, carrega e valida a loja
- `lojas/<id>/loja.json`: dados de cada loja
- `provador.html`: provador no pé pela câmera
- `guia-de-fotos.html`: guia para o lojista; se `gen3d.js` ou `foot3d.js` mudarem o que exigem das fotos, atualize-o
- `foot3d.js`: gera das fotos o tênis do provador, e o oclusor da perna
- `swipe.js`: gestos (carrosséis e arrastar para fechar)
- `gen3d.js`: gera um GLB aproximado a partir das fotos laterais
- `dims.js`: medidas e escala por numeração
- `tools/loja.mjs`: cria e valida lojas
- `tools/importar.mjs`: traz fotos do catálogo ou de uma pasta; usa `tools/recortar.swift` (tira o fundo) e `tools/webp.py` (apara e grava em WebP)
- `testes/`: testes no navegador e lojas fictícias, que o site publicado não abre
- `tools/build_models.py`: recorte de fundo e preparo das imagens
- `lojista.html`: painel do lojista (conectar o Mercado Livre e importar anúncios); só funciona com o servidor
- `servidor/`: servidor da VPS (site + catálogos importados + Mercado Livre); ver `servidor/README.md`

## Testes

O site não tem etapa de build; só os testes usam o Playwright:

```bash
npm install --no-save --no-package-lock playwright@1.63.0 && npx playwright install chromium   # só na primeira vez
node --test testes/site.test.mjs
(cd servidor && npm ci) && node --test testes/mercadolivre.test.mjs testes/painel.test.mjs   # Mercado Livre falso, sem internet
```

Sobem um servidor próprio, que imita o GitHub Pages (`/vitrine-3d/`) e o endereço por loja (`/<loja>/`), e conferem catálogo,
ficha, WhatsApp, link direto, teclado, falhas de modelo, segunda loja, `loja.json` malicioso e provador.
A câmera é simulada: **o rastreamento do pé, o "Ver no seu espaço" e o Safari do iPhone precisam ser testados num celular.**

## Pendência: fotos

As fotos da demo vieram do catálogo de um fornecedor e **ainda não têm autorização para uso comercial**.
Enquanto isso, todas as páginas têm `<meta name="robots" content="noindex">`, que vale para todas as lojas.
Antes de vender: obter a autorização ou trocar as fotos (e os modelos 3D feitos a partir delas) e só então remover essa linha de `index.html` e `provador.html`.
