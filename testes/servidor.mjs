// Servidor só para os testes. Imita os dois endereços reais do site:
//   /vitrine-3d/...   GitHub Pages (loja em ?loja=)
//   /<loja>/...       produção (o servidor remove o prefixo)
// As lojas de testes/lojas/ só existem aqui: não estão em lojas/ e o site publicado não as abre.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2' };

export async function abrirServidor(porta) {
  const srv = createServer(async (req, res) => {
    const caminho = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const m = caminho.match(/^\/(vitrine-3d|demo|ficticia|maliciosa)\/(.*)$/);
    const arq = m && (m[2] === '' ? 'index.html' : m[2]);
    const teste = arq?.match(/^lojas\/(ficticia|maliciosa)\/loja\.json$/);
    try {
      if (!arq) throw new Error('fora do site');
      let corpo = await readFile(join(RAIZ, teste ? 'testes' : '', arq));
      const cab = { 'Content-Type': TIPOS[extname(arq)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' };
      if (/\.(html|js|css|json)$/.test(arq)) { corpo = gzipSync(corpo, { level: 1 }); cab['Content-Encoding'] = 'gzip'; }
      res.writeHead(200, { ...cab, 'Content-Length': corpo.length }).end(corpo);
    } catch {
      res.writeHead(404, { 'Content-Type': TIPOS['.html'] }).end(await readFile(join(RAIZ, '404.html')));
    }
  });
  await new Promise((ok, falhou) => srv.once('error', falhou).listen(porta, '127.0.0.1', ok));
  return { url: `http://localhost:${srv.address().port}`, fechar: () => { srv.closeAllConnections(); srv.close(); } };
}
