// Guarda os tokens do Mercado Livre cifrados (AES-256-GCM) no banco. A chave fica só no .env.
// Quem copiar o banco sem o .env não consegue usar os tokens.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function criarCofre(hex) {
  const chave = Buffer.from(hex, 'hex');
  if (chave.length !== 32) throw new Error('a chave do cofre precisa de 32 bytes');
  return {
    fechar(texto) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', chave, iv);
      const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
      return ['v1', iv, c.getAuthTag(), dados].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
    },
    abrir(selado) {
      const [v, iv, tag, dados] = String(selado).split('.');
      if (v !== 'v1' || !dados) throw new Error('token guardado em formato desconhecido');
      const d = createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(dados, 'base64url')), d.final()]).toString('utf8');
    },
  };
}

export const aleatorio = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const resumo = (texto) => createHash('sha256').update(String(texto)).digest('base64url');
/** Compara sem vazar pelo tempo quantos caracteres batem. */
export function iguais(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
