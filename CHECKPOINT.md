# CHECKPOINT: Vitrine 3D

Atualizado em **01/01/2027** pelo Claude (vendedor decidido; antes, PR 9, integração com o Mercado Livre). Ordem de leitura: `~/dev/HANDOFF.md`, depois este arquivo.

**Branch de base:** `main`. Mesclar publica no GitHub Pages: https://henriquesmello.github.io/vitrine-3d/. O repositório é **público**: nada de segredo nem dado de cliente.

## Feito
- Catálogo por loja, ficha, provador pela câmera e pedido pelo WhatsApp.
- O provador avisa que a prova é visual e a numeração se confirma com a loja.
- PR 3, publicado em 24/12: ficha por teclado, plano B quando o modelo 3D falha, comando `tools/loja.mjs` para criar e validar lojas, 15 testes no navegador.
- PR 5: `guia-de-fotos.html`, para o lojista fotografar sozinho (celular e A4), e avisos de foto no `tools/loja.mjs validar`.
- `tools/importar.mjs`: traz as fotos da loja pelo link do catálogo ou por uma pasta, mostra numeradas para escolher e tira o fundo no próprio Mac, de graça.
- Corrigido em 24/12: ao rolar até as cores, o modelo 3D nunca carregava.
- **PR 9 (QA reprovou em 30/12; correções feitas, aguardando novo QA de outro agente): integração com o Mercado Livre.** `servidor/` (Node, roda na VPS) entrega o site, junta os catálogos importados (fora do git, em `VITRINE_DADOS`) e tem a API; `lojista.html` é o painel. O lojista entra pelo convite, conecta a conta (OAuth com `state` e PKCE S256), vê só os próprios anúncios, escolhe a foto de cada ângulo e importa título, preço, estoque, link e fotos (fundo branco retirado no servidor, em WebP). Tokens cifrados e renovados sozinhos. Testado com um Mercado Livre falso (`npm run simulado` em `servidor/`). Ficha mostra "Esgotado no momento" e o link do anúncio. Correções do QA: porta padrão **3006** (a anterior já estava em uso na VPS), conferência que prova que quem responde é a Vitrine, foto corrompida com aviso em português, limite de pedidos por sessão ou IP, teste do `state` vencido e marcador `<usuario>` no lugar do caminho pessoal.

## O que fazer, e como
1. **Loja piloto com fotos próprias.** Envie o `guia-de-fotos.html` ao lojista; anote onde ele teve dúvida e ajuste o guia. Depois, `node tools/loja.mjs criar <id> "<Nome>"`, `node tools/importar.mjs buscar <link ou pasta>`, escolher, `usar`, `validar` sem erro. Depende das fotos.
2. **Upload de fotos pelo próprio lojista (prioridade do Henrique, 30/12).** Tela em que o lojista sobe as fotos que tirou dos produtos. Sem caixa de confirmação: quem responde pelas fotos é o lojista (decisão do Henrique, 30/12). Passa pelo fluxo de personas. **Caminho pronto pelo PR 9:** uma rota nova em `servidor/servidor.mjs`, com a mesma sessão (hoje só por login do Mercado Livre; quem não tem plataforma vai precisar de outro login, por convite), gravando com `tratarFoto` (`servidor/fotos.mjs`) e no mesmo `loja.json` (`servidor/catalogo.mjs`). O site não muda.
3. **Mercado Livre, depois do QA do PR 9:** publicar o servidor na VPS (ver "Depende do Henrique") e testar com uma conta real. Faltam: variações de cor de um anúncio viram cores na Vitrine; importar a descrição (`/items/$ID/description`); WhatsApp e cores da loja editáveis no painel; atualizar preço e estoque sozinho (hoje, só importando de novo); backup de `VITRINE_DADOS`.
4. **Endereço próprio.** Só depois de o Henrique comprar o domínio. `deploy/` já tem o roteiro.

## Depende do Henrique
- **Mercado Livre (PR 9):** (1) cadastrar o aplicativo em https://developers.mercadolivre.com.br/devcenter com a URL de retorno **exatamente** `https://srv2212175.hstgr.cloud/vitrine-3d/api/ml/retorno`, escopos de leitura e `offline_access`, PKCE ligado; (2) pôr App ID, Secret Key e `VITRINE_CHAVE` no `servidor/.env` da VPS; (3) publicar pelo Mac: serviço `vitrine-3d-servidor` e trecho do Caddy, conferindo a rifa depois. Passo a passo em `servidor/README.md`. (4) Criar o convite de cada loja com `npm run convite`.
- Testar a câmera em iPhone e Android com pés reais: é o que destrava a venda.
- Fotos: o Henrique disse em 30/12 que as atuais vêm da plataforma do fornecedor, com acesso dado a ele, e que a permissão está ok. Tirar o `noindex` é mudança à parte, por PR.
- Empresa e e-mail em `privacidade.html`: decididos em 31/12, **HM Software (MEI)** e **digitalsolutionsnazario@gmail.com**; falta o CNPJ e pôr os dois na página (uma IA pode fazer a parte do e-mail). WhatsApp da loja de demonstração.

## Comandos
```bash
python3 -m http.server 8000
npm install --no-save --no-package-lock playwright@1.63.0 && npx playwright install chromium
node --test testes/site.test.mjs
node --test testes/importar.test.mjs   # sem internet e sem navegador
(cd servidor && npm ci) && node --test testes/mercadolivre.test.mjs testes/painel.test.mjs   # Mercado Livre falso
cd servidor && npm run simulado        # painel inteiro sem credenciais, em http://localhost:3006
```

## Armadilhas
- O importador olha até 200 endereços por vez, por no máximo 10 minutos, e guarda até 60 fotos.
- Importar pelo link só funciona se as fotos estiverem no HTML da página. Site que monta tudo depois de abrir não traz nada: peça a pasta de fotos à loja.
- Foto importada só entra com a loja autorizando (`--autorizado`). O repositório é público: o que não foi escolhido fica em `importacoes/`, fora do git.
- O recorte leva junto caixa ou saquinho que apareça na foto. Olhe cada um.
- Caminhos sempre relativos: o site roda em `/vitrine-3d/` e em `/<loja>/`.
- O `model-viewer` precisa do `loading="eager"`. Sem ele, o modelo não carrega fora da tela.
- Texto de cliente entra por `esc()`.
- Fotos `_lat` e `_med`: a largura da imagem inteira vira o comprimento do tênis. Sobra em volta encolhe o modelo (150 px de sobra: de 29 para 21 cm).
- Página nova precisa entrar em `ARQUIVOS` do `deploy/deploy.sh`, em `ARQUIVOS` do `servidor/servidor.mjs` e no teste do `noindex`.
- Mercado Livre: a URL de retorno precisa ser idêntica no portal, em `ML_REDIRECT_URI` e em `VITRINE_URL`. O multiget `/items?ids=` foi descontinuado: use `/items/bulk?ids=`. O refresh token é de uso único: nunca renove duas vezes ao mesmo tempo (há trava e teste).
- Servidor da Vitrine: porta **3006**. Antes de subir, `sudo ss -ltnp | grep :3006` sem saída; depois, a conferência procura "Painel do lojista" na resposta (um 200 sozinho não prova que é a Vitrine). Repositório público: não escreva aqui quais serviços usam as outras portas.
- `deploy/vitrine-3d-servidor.service` tem o marcador `<usuario>`, trocado por `sed` na instalação (ver `servidor/README.md`). Não use `%h`: num serviço do sistema ele vira a pasta do root, mesmo com `User=`.
- Mensagem do `sharp` sai em inglês: todo erro de foto que chega ao lojista passa por `ErroDaFoto` (`servidor/fotos.mjs`) ou vira texto em português em `importarAnuncio`.
- Catálogo importado é dado de cliente: fica em `VITRINE_DADOS` na VPS, nunca no repositório. O GitHub Pages só tem a demo.

## Como trabalhar aqui (mesma lógica do Claude)

1. `git fetch --all --prune && git pull --ff-only`; leia `~/dev/HANDOFF.md`, este arquivo e o `AGENTS.md` ou `CLAUDE.md` do projeto. Confira os PRs abertos.
2. Pegue o primeiro item de "O que fazer". Crie uma branch a partir da branch de base indicada acima.
3. Passe pelas personas: PO (critérios), Arquiteto, Designer se tiver tela, DBA se mexer em dados, Dev.
4. Teste de verdade: suíte e, se tiver tela, navegador em 390 px e computador, olhando as capturas.
5. Commit e push a cada etapa que funcione. Abra o PR cedo, em rascunho, com "Personas" e "Como continuar".
6. O QA é sempre outro agente, que não escreveu o código. REPROVADO volta para o Dev. Só com APROVADO, mescle.
7. Ao concluir, atualize este arquivo no mesmo PR: tire o item da fila, some em "Feito". Atualize também a tabela do `HANDOFF.md`.

**Só o Henrique:** gastar dinheiro, criar ou digitar credenciais, apagar dados, falar com clientes.
