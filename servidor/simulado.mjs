#!/usr/bin/env node
// MODO SIMULADO: o painel do lojista inteiro, sem internet e sem credenciais, com um Mercado Livre falso.
//   cd servidor && npm ci && npm run simulado      (abre em http://localhost:3005/lojista.html?convite=...)
// Os dados ficam em servidor/dados-simulado/ (fora do git) e são recriados a cada vez.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarConvite } from './admin.mjs';
import { lerConfig } from './config.mjs';
import { abrirMlFalso, anuncioFalso, fotoFalsa } from './ml-falso.mjs';
import { montar } from './servidor.mjs';

const porta = Number(process.env.PORTA || 3005), site = `http://localhost:${porta}`;
const dados = join(fileURLToPath(new URL('.', import.meta.url)), 'dados-simulado');
rmSync(dados, { recursive: true, force: true });

const vendedor = { id: '700100200', apelido: 'LOJA.SIMULADA', itens: [] };
const ml = await abrirMlFalso({ redirectUri: `${site}/api/ml/retorno`, usuarios: [vendedor, { id: '999', apelido: 'OUTRA', itens: [] }] });
const angulos = [await fotoFalsa(), await fotoFalsa(), await fotoFalsa({ deitado: false }), await fotoFalsa({ deitado: false }), await fotoFalsa({ fundo: '#d9c7a0' })];
for (let i = 1; i <= 25; i++) {
  const id = `MLB${4000000000 + i}`;
  vendedor.itens.push(anuncioFalso({ id, vendedor: vendedor.id, titulo: `Tênis Simulado ${i}`, preco: 199.9 + i * 10, estoque: i % 7, fotos: angulos.map((b, k) => ml.foto(`${id}-${k}.jpg`, b)) }));
}
vendedor.itens.push(anuncioFalso({ id: 'MLB4999999999', vendedor: vendedor.id, titulo: 'Tênis com só 2 fotos', fotos: angulos.slice(0, 2).map((b, k) => ml.foto(`poucas-${k}.jpg`, b)) }));

const config = lerConfig({
  ML_SIMULADO: 'sim', ML_CLIENT_ID: '1234567890', ML_CLIENT_SECRET: 'segredo-de-teste', ML_REDIRECT_URI: `${site}/api/ml/retorno`,
  VITRINE_URL: site, VITRINE_CHAVE: '0'.repeat(64), VITRINE_DADOS: dados, PORTA: String(porta),
  ML_AUTH_URL: ml.authUrl, ML_API_URL: ml.url, ML_FOTOS_HOSTS: '127.0.0.1',
});
const { db, servidor } = montar(config);
const convite = criarConvite(db, { loja: 'loja-simulada', nome: 'Loja Simulada' });
servidor.listen(porta, '127.0.0.1', () => {
  console.log(`MODO SIMULADO (Mercado Livre falso em ${ml.url}).`);
  console.log(`Abra: ${site}/lojista.html?convite=${convite}`);
  console.log(`Depois de importar, a loja fica em ${site}/loja-simulada/. Control+C para parar.`);
});
