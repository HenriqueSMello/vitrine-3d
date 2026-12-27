// O que se vende. Valores em centavos. São os preços PROPOSTOS no plano de venda: quem decide é o Henrique.
// Mudou um valor? Rode "npm run catalogo" de novo. Quem já assina continua no preço antigo.
export const ITENS = {
  entrada: { nome: 'Vitrine 3D: até 10 cores', valor: 12900, mensal: true },
  padrao: { nome: 'Vitrine 3D: até 30 cores', valor: 19900, mensal: true },
  implantacao: { nome: 'Vitrine 3D: implantação por cor', valor: 5000, mensal: false, min: 8, max: 30 },
};
export const chaveDoPreco = (item) => `vitrine3d_${item}`;
