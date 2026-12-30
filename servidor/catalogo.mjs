// Catálogo importado: grava lojas/<id>/loja.json e img/<vid>_<lado>.webp dentro de VITRINE_DADOS, fora do git.
// O site lê esses arquivos pelos mesmos caminhos das lojas do repositório (o servidor junta as duas pastas).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESERVADOS, regras } from '../loja.js';
import { validarLoja } from '../tools/loja.mjs';
import { ErroDaFoto, LADO, OBRIGATORIAS, baixarFoto, tratarFoto } from './fotos.mjs';

const NOMES = { lat: 'Lado de fora', med: 'Lado de dentro', '03': 'De trás', '04': 'De cima', topL: 'Pé esquerdo de cima', topR: 'Pé direito de cima' };

export const RAIZ_SITE = fileURLToPath(new URL('..', import.meta.url));

/** O id de uma loja nova não pode ser reservado nem já existir no repositório público. */
export function problemaDoIdDeLoja(id, raizSite = RAIZ_SITE) {
  if (typeof id !== 'string' || !regras.ID_LOJA.test(id) || id.length > 40) return 'use só letras minúsculas sem acento, números e hífen (até 40)';
  if (RESERVADOS.includes(id)) return `"${id}" é um nome reservado pelo site`;
  if (existsSync(join(raizSite, 'lojas', id))) return `"${id}" já é uma loja do repositório`;
  return null;
}

const gravar = (arq, dados) => {
  const tmp = `${arq}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, dados);
  renameSync(tmp, arq);
};

export function lerCatalogo(dados, loja) {
  const arq = join(dados, 'lojas', loja, 'loja.json');
  return existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : null;
}

function catalogoNovo(nome) {
  return { nome, logo: null, cores: { principal: '#0a7d4f', degrade: ['#0a7d4f', '#35c28a'] }, whatsapp: '', parcelamento: '', rodape: nome, produtos: [] };
}

/** "lat=1" etc. vindos da tela: números de 1 até a quantidade de fotos do anúncio, sem repetir. */
export function lerEscolha(escolha, quantas) {
  const e = escolha && typeof escolha === 'object' ? escolha : {};
  const r = {};
  const padrao = quantas >= 4 && !Object.keys(e).length;
  for (const [k, v] of Object.entries(padrao ? { lat: 1, med: 2, '03': 3, '04': 4 } : e)) {
    if (!Object.hasOwn(LADO, k)) throw new Error(`"${k}" não é um ângulo da Vitrine`);
    if (v === null || v === '' || v === 0) continue;
    if (!Number.isInteger(v) || v < 1 || v > quantas) throw new Error(`a foto ${v} não existe; o anúncio tem ${quantas}`);
    if (Object.values(r).includes(v)) throw new Error(`a foto ${v} foi escolhida para dois ângulos`);
    r[k] = v;
  }
  const falta = OBRIGATORIAS.filter((k) => !r[k]);
  if (falta.length) throw new Error(quantas < 4 ? `o anúncio tem ${quantas} foto(s); a Vitrine precisa de 4 (lado de fora, lado de dentro, de trás e de cima)` : `falta escolher a foto de: ${falta.join(', ')}`);
  return r;
}

/**
 * Importa um anúncio já conferido (resumirItem) para a loja. Baixa e trata todas as fotos antes de gravar:
 * se uma falhar, nada desse anúncio entra. Devolve { produto, avisos }.
 */
export async function importarAnuncio({ dados, loja, nome, anuncio, escolha, opcoesFoto }) {
  const vid = `${loja}-${anuncio.id.toLowerCase()}`, produtoId = anuncio.id.toLowerCase();
  if (!regras.ehId(vid)) throw new Error('id de anúncio inesperado');
  if (!anuncio.titulo) throw new Error('o anúncio está sem título');
  if (!(Number.isFinite(anuncio.preco) && anuncio.preco > 0)) throw new Error('o anúncio está sem preço');
  if (anuncio.moeda && anuncio.moeda !== 'BRL') throw new Error(`o preço está em ${anuncio.moeda}; a Vitrine mostra só reais`);
  const lados = lerEscolha(escolha, anuncio.fotos.length);
  const avisos = [], prontas = [];
  for (const [k, n] of Object.entries(lados)) {
    let b;
    try { b = await baixarFoto(anuncio.fotos[n - 1].url, opcoesFoto); }
    catch (e) { throw new Error(`${NOMES[k]} (foto ${n}): ${e.message}`); }
    let t;
    try { t = await tratarFoto(b, LADO[k]); }
    catch (e) {
      // O sharp fala inglês ("VipsJpeg: premature end of JPEG image"): o lojista recebe o que fazer, o log guarda o original.
      if (!(e instanceof ErroDaFoto)) console.error(`Foto ${n} de ${anuncio.id} não abriu:`, e.message);
      throw new Error(`${NOMES[k]} (foto ${n}): ${e instanceof ErroDaFoto ? e.message : 'o arquivo da foto parece danificado; troque a foto no anúncio do Mercado Livre'}`);
    }
    const { webp, avisos: a } = t;
    a.forEach((m) => avisos.push(`${NOMES[k]} (foto ${n}): ${m}`));
    prontas.push([`${vid}_${k}.webp`, webp]);
  }
  const img = join(dados, 'img');
  mkdirSync(img, { recursive: true });
  // Fotos de um ângulo que não foi escolhido desta vez (topL, topR) saem, para não misturar com as novas.
  for (const k of Object.keys(LADO)) if (!lados[k]) rmSync(join(img, `${vid}_${k}.webp`), { force: true });
  for (const [arq, b] of prontas) gravar(join(img, arq), b);

  const produto = {
    id: produtoId, name: anuncio.titulo, brand: anuncio.marca || 'Outros', tag: '', price: anuncio.preco, desc: '',
    ...(anuncio.estoque !== null && { estoque: anuncio.estoque }),
    ...(anuncio.link && { link: anuncio.link }),
    origem: { plataforma: 'mercadolivre', id: anuncio.id },
    variants: [{ vid, nick: anuncio.cor || 'Cor única', sku: anuncio.sku }],
  };
  const atual = lerCatalogo(dados, loja) ?? catalogoNovo(nome);
  const proximo = { ...atual, produtos: [...(Array.isArray(atual.produtos) ? atual.produtos : []).filter((p) => p?.id !== produtoId), produto] };
  const { erros, avisos: av } = validarLoja(proximo, { raiz: dados });
  const meus = erros.filter((m) => m.includes(anuncio.titulo) || m.includes(vid));
  if (meus.length) throw new Error(meus.join('; '));
  // Avisos de foto (pequena, em pé, sem transparência) vêm da mesma conferência do tools/loja.mjs, em palavras do lojista.
  const nomeDe = (k) => `${NOMES[k]} (foto ${lados[k]})`;
  for (const m of av.filter((x) => x.includes(vid))) {
    const f = m.match(new RegExp(`a foto img/${vid}_(\\w+)\\.webp (.+)$`));
    if (f && lados[f[1]]) avisos.push(`${nomeDe(f[1])}: ${f[2]}`);
  }
  if (!lados.topL || !lados.topR) avisos.push('sem as duas fotos de cima (pé esquerdo e direito): o tênis aparece no provador, mas menos fiel no cadarço e no bico');
  const pasta = join(dados, 'lojas', loja);
  mkdirSync(pasta, { recursive: true });
  gravar(join(pasta, 'loja.json'), JSON.stringify(proximo, null, 2) + '\n');
  return { produto, avisos };
}
