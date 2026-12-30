#!/usr/bin/env node
// Convite para um lojista conectar a conta do Mercado Livre a uma loja nova. Roda na VPS, onde está o banco:
//   cd ~/vitrine-3d/servidor && npm run convite -- <id-da-loja> "Nome da Loja"
// Mostra um link de uso único, válido por 7 dias. Quem abrir e conectar primeiro vira o dono da loja.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { abrirBanco } from './banco.mjs';
import { problemaDoIdDeLoja } from './catalogo.mjs';
import { aleatorio, resumo } from './cofre.mjs';
import { lerConfig } from './config.mjs';

export function criarConvite(db, { loja, nome, dias = 7, agora = Date.now(), raizSite } = {}) {
  const ruim = problemaDoIdDeLoja(loja, raizSite);
  if (ruim) throw new Error(`id da loja: ${ruim}`);
  const n = String(nome ?? '').replace(/\s+/g, ' ').trim();
  if (!n || n.length > 60) throw new Error('informe o nome da loja, com até 60 letras');
  const dono = db.prepare('SELECT usuario FROM lojas WHERE id = ?').get(loja);
  if (dono) throw new Error(`a loja "${loja}" já está ligada a uma conta do Mercado Livre`);
  const codigo = aleatorio(24);
  db.prepare('INSERT INTO convites (codigo, loja, nome, expira) VALUES (?, ?, ?, ?)').run(resumo(codigo), loja, n, agora + dias * 24 * 3600 * 1000);
  return codigo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, loja, nome] = process.argv.slice(2);
  try {
    if (cmd !== 'convite' || !loja) throw new Error('uso: npm run convite -- <id-da-loja> "Nome da Loja"');
    const config = lerConfig();
    const codigo = criarConvite(abrirBanco(join(config.dados, 'vitrine.db')), { loja, nome });
    console.log(`Convite da loja "${loja}" (uso único, vale 7 dias). Envie ao lojista:\n${config.url}/lojista.html?convite=${codigo}`);
  } catch (e) { console.error(`Não deu certo: ${e.message}`); process.exitCode = 1; }
}
