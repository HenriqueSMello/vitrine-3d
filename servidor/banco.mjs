// Banco do servidor (SQLite, fora do git, em VITRINE_DADOS). Tudo com o nome das colunas, para a volta
// a uma versão antiga não quebrar (ERROS-CONHECIDOS: "Coluna nova quebra a volta").
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function abrirBanco(caminho) {
  if (caminho !== ':memory:') mkdirSync(dirname(caminho), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(caminho);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    -- Convite de uma loja: só o resumo do código fica aqui. Usado uma vez, por quem conectar a conta primeiro.
    CREATE TABLE IF NOT EXISTS convites (
      codigo TEXT PRIMARY KEY, loja TEXT NOT NULL, nome TEXT NOT NULL,
      expira INTEGER NOT NULL, usado INTEGER, criado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    -- Loja importada: pertence a uma conta do Mercado Livre (usuario = user_id).
    CREATE TABLE IF NOT EXISTS lojas (
      id TEXT PRIMARY KEY, nome TEXT NOT NULL, usuario TEXT NOT NULL, criado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS lojas_usuario ON lojas (usuario);
    -- Tokens cifrados (cofre.mjs). expira em milissegundos desde 1970.
    CREATE TABLE IF NOT EXISTS contas (
      usuario TEXT PRIMARY KEY, apelido TEXT NOT NULL DEFAULT '', acesso TEXT NOT NULL, renovacao TEXT,
      expira INTEGER NOT NULL, atualizado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    -- Login em andamento: state e code_verifier do PKCE, válidos por 10 minutos e usados uma vez.
    CREATE TABLE IF NOT EXISTS pendentes (
      estado TEXT PRIMARY KEY, verificador TEXT NOT NULL, convite TEXT, criado INTEGER NOT NULL);
    -- Sessão do painel do lojista: só o resumo do cookie fica aqui.
    CREATE TABLE IF NOT EXISTS sessoes (
      id TEXT PRIMARY KEY, usuario TEXT NOT NULL, expira INTEGER NOT NULL);
  `);
  return db;
}
