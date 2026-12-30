# CHECKPOINT: Vitrine 3D

Atualizado em **28/12/2026** pelo Claude. Ordem de leitura: `~/dev/HANDOFF.md`, depois este arquivo.

**Branch de base:** `main`. Mesclar publica no GitHub Pages: https://henriquesmello.github.io/vitrine-3d/. O repositório é **público**: nada de segredo nem dado de cliente.

## Feito
- Catálogo por loja, ficha, provador pela câmera e pedido pelo WhatsApp.
- O provador avisa que a prova é visual e a numeração se confirma com a loja.
- PR 3, publicado em 24/12: ficha por teclado, plano B quando o modelo 3D falha, comando `tools/loja.mjs` para criar e validar lojas, 15 testes no navegador.
- PR 5: `guia-de-fotos.html`, para o lojista fotografar sozinho (celular e A4), e avisos de foto no `tools/loja.mjs validar`.
- `tools/importar.mjs`: traz as fotos da loja pelo link do catálogo ou por uma pasta, mostra numeradas para escolher e tira o fundo no próprio Mac, de graça.
- Corrigido em 24/12: ao rolar até as cores, o modelo 3D nunca carregava.

## O que fazer, e como
1. **Loja piloto com fotos próprias.** Envie o `guia-de-fotos.html` ao lojista; anote onde ele teve dúvida e ajuste o guia. Depois, `node tools/loja.mjs criar <id> "<Nome>"`, `node tools/importar.mjs buscar <link ou pasta>`, escolher, `usar`, `validar` sem erro. Depende das fotos.
2. **Upload de fotos pelo próprio lojista (prioridade do Henrique, 30/12).** Tela em que o lojista sobe as fotos que tirou dos produtos. Sem caixa de confirmação: quem responde pelas fotos é o lojista (decisão do Henrique, 30/12). Hoje a importação só roda por comando no Mac. Passa pelo fluxo de personas.
3. **Endereço próprio.** Só depois de o Henrique comprar o domínio. `deploy/` já tem o roteiro.

## Depende do Henrique
- Testar a câmera em iPhone e Android com pés reais: é o que destrava a venda.
- Fotos: o Henrique disse em 30/12 que as atuais vêm da plataforma do fornecedor, com acesso dado a ele, e que a permissão está ok. Tirar o `noindex` é mudança à parte, por PR.
- Empresa e e-mail em `privacidade.html`; WhatsApp da loja de demonstração.

## Integração com o Mercado Livre (em desenvolvimento, PR 9)
- **Integração com o Mercado Livre:** o lojista conecta a conta pelo login oficial (OAuth) e a Vitrine importa os anúncios dele (título, preço, estoque, fotos) pela API `/users/$USER_ID/items/search`. Exige cadastrar a Vitrine como aplicativo no portal de desenvolvedores do Mercado Livre, no nome do Henrique. Só os anúncios do próprio lojista. Pedido do Henrique em 30/12/2026: fazer agora (substituiu a anotação anterior, que deixava só como possibilidade). Lojista que vende em outra plataforma faz login nela para trazer as fotos; quem não tem plataforma fotografa e faz o upload.

## Comandos
```bash
python3 -m http.server 8000
npm install --no-save --no-package-lock playwright@1.63.0 && npx playwright install chromium
node --test testes/site.test.mjs
node --test testes/importar.test.mjs   # sem internet e sem navegador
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
- Página nova precisa entrar em `ARQUIVOS` do `deploy/deploy.sh` e no teste do `noindex`.

## Como trabalhar aqui (mesma lógica do Claude)

1. `git fetch --all --prune && git pull --ff-only`; leia `~/dev/HANDOFF.md`, este arquivo e o `AGENTS.md` ou `CLAUDE.md` do projeto. Confira os PRs abertos.
2. Pegue o primeiro item de "O que fazer". Crie uma branch a partir da branch de base indicada acima.
3. Passe pelas personas: PO (critérios), Arquiteto, Designer se tiver tela, DBA se mexer em dados, Dev.
4. Teste de verdade: suíte e, se tiver tela, navegador em 390 px e computador, olhando as capturas.
5. Commit e push a cada etapa que funcione. Abra o PR cedo, em rascunho, com "Personas" e "Como continuar".
6. O QA é sempre outro agente, que não escreveu o código. REPROVADO volta para o Dev. Só com APROVADO, mescle.
7. Ao concluir, atualize este arquivo no mesmo PR: tire o item da fila, some em "Feito". Atualize também a tabela do `HANDOFF.md`.

**Só o Henrique:** gastar dinheiro, criar ou digitar credenciais, apagar dados, falar com clientes.
