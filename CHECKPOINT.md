# CHECKPOINT: Vitrine 3D

Atualizado em **24/12/2026** pelo Claude. Ordem de leitura: `~/dev/HANDOFF.md`, depois este arquivo.

**Branch de base:** `main`. Mesclar publica no GitHub Pages: https://henriquesmello.github.io/vitrine-3d/. O repositório é **público**: nada de segredo nem dado de cliente.

## Feito
- Catálogo por loja, ficha, provador pela câmera e pedido pelo WhatsApp.
- PR 3: ficha por teclado, plano B quando o modelo 3D falha, comando `tools/loja.mjs` para criar e validar lojas, 15 testes no navegador.
- Corrigido em 24/12: ao rolar até as cores, o modelo 3D nunca carregava.

## O que fazer, e como
1. **Avisar na tela do provador que a prova não garante numeração.** Texto curto e fixo em `provador.html`, perto do tamanho. Critério: visível em 390 px sem cobrir o pé; teste no navegador.
2. **Guia de fotos para o lojista.** Uma página ou PDF com as 4 fotos obrigatórias e as 2 opcionais, tirado da seção "Criar uma loja" do README.
3. **Loja piloto com fotos próprias.** `node tools/loja.mjs criar <id> "<Nome>"`, fotos com fundo transparente, `validar` sem erro. Depende das fotos.
4. **Endereço próprio.** Só depois de o Henrique comprar o domínio. `deploy/` já tem o roteiro.

## Depende do Henrique
- Testar a câmera em iPhone e Android com pés reais: é o que destrava a venda.
- Fotos autorizadas. As atuais são de fornecedor; por isso o `noindex` **não pode sair**.
- Empresa e e-mail em `privacidade.html`; WhatsApp da loja de demonstração.

## Comandos
```bash
python3 -m http.server 8000
npm install --no-save --no-package-lock playwright@1.63.0 && npx playwright install chromium
node --test testes/site.test.mjs
```

## Armadilhas
- Caminhos sempre relativos: o site roda em `/vitrine-3d/` e em `/<loja>/`.
- O `model-viewer` precisa do `loading="eager"`. Sem ele, o modelo não carrega fora da tela.
- Texto de cliente entra por `esc()`.

## Como trabalhar aqui (mesma lógica do Claude)

1. `git fetch --all --prune && git pull --ff-only`; leia `~/dev/HANDOFF.md`, este arquivo e o `AGENTS.md` ou `CLAUDE.md` do projeto. Confira os PRs abertos.
2. Pegue o primeiro item de "O que fazer". Crie uma branch a partir da branch de base indicada acima.
3. Passe pelas personas: PO (critérios), Arquiteto, Designer se tiver tela, DBA se mexer em dados, Dev.
4. Teste de verdade: suíte e, se tiver tela, navegador em 390 px e computador, olhando as capturas.
5. Commit e push a cada etapa que funcione. Abra o PR cedo, em rascunho, com "Personas" e "Como continuar".
6. O QA é sempre outro agente, que não escreveu o código. REPROVADO volta para o Dev. Só com APROVADO, mescle.
7. Ao concluir, atualize este arquivo no mesmo PR: tire o item da fila, some em "Feito" e ajuste "Em andamento". Atualize também a tabela do `HANDOFF.md`.

**Só o Henrique:** gastar dinheiro, criar ou digitar credenciais, apagar dados, falar com clientes.
