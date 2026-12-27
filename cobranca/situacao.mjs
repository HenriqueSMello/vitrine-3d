// Mostra quem pagou, quem tem acesso e o que precisa de atenção.
import { abrirBanco, acessoLiberado } from './banco.mjs';

const db = abrirBanco(process.env.COBRANCA_DB);
console.log('PEDIDOS');
console.table(db.prepare(`SELECT p.loja, p.item, p.quantidade, p.situacao, a.status, a.cancela_no_fim, p.criado
  FROM pedidos p LEFT JOIN assinaturas a ON a.id = p.assinatura ORDER BY p.criado DESC`).all()
  .map(({ status, cancela_no_fim, ...p }) => ({ ...p, assinatura: status ?? '-', acesso: status ? (acessoLiberado(status) ? 'sim' : 'não') : '-', cancela: cancela_no_fim ? 'sim' : '' })));
console.log('AVISOS (falha de cobrança, reembolso, contestação, suspeita de fraude)');
console.table(db.prepare('SELECT tipo, objeto, assinatura, criado FROM avisos ORDER BY criado DESC').all().map((a) => ({ ...a })));
