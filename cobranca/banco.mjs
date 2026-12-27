import { DatabaseSync } from 'node:sqlite';

export function abrirBanco(caminho = './cobranca.db') {
  const db = new DatabaseSync(caminho);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pedidos (
      sessao TEXT PRIMARY KEY, loja TEXT NOT NULL, item TEXT NOT NULL, quantidade INTEGER NOT NULL,
      situacao TEXT NOT NULL DEFAULT 'aberto', cliente TEXT, assinatura TEXT, pagamento TEXT,
      criado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS pedidos_assinatura ON pedidos (assinatura);
    CREATE TABLE IF NOT EXISTS assinaturas (
      id TEXT PRIMARY KEY, cliente TEXT NOT NULL, status TEXT NOT NULL, cancela_no_fim INTEGER NOT NULL,
      atualizado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS avisos (
      evento TEXT PRIMARY KEY, tipo TEXT NOT NULL, objeto TEXT NOT NULL, assinatura TEXT, pagamento TEXT,
      criado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS eventos (id TEXT PRIMARY KEY, recebido TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  `);
  return db;
}

/** past_due continua liberado: a Stripe ainda está tentando cobrar de novo. */
export const acessoLiberado = (status) => ['active', 'trialing', 'past_due'].includes(status);

/** Avisos com o nome da loja, achada pela assinatura ou, na venda avulsa, pelo pagamento. */
export const listarAvisos = (db) => db.prepare(`SELECT (SELECT p.loja FROM pedidos p
    WHERE p.assinatura = a.assinatura OR p.pagamento = a.pagamento LIMIT 1) AS loja, a.tipo, a.objeto, a.criado
  FROM avisos a ORDER BY a.criado DESC, a.evento DESC`).all().map((a) => ({ ...a }));
