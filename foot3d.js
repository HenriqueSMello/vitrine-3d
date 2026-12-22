// Vitrine 3D — modelo de tênis para calçar no pé (provador.html), gerado no navegador a partir das fotos.
//
// Entradas (fundo transparente): <base>lat (bico à esquerda), <base>med (bico à direita),
//   <base>topL / <base>topR (vistas de cima do pé esquerdo/direito, bico para cima).
// 1) A silhueta lateral dá a altura em cada ponto do comprimento; a largura vem de uma forma
//    paramétrica própria (contorno em planta + seção), dimensionada por dims.js e alinhada pela lingueta.
// 2) A malha é uma sequência de seções do bico ao calcanhar, com abertura para o tornozelo, forro e palmilha.
// 3) As fotos são projetadas sobre a malha e assadas numa textura única: laterais nas paredes; a foto de
//    cima (com a câmera estimada pela silhueta) no bico, cadarço e lingueta.
// Resultado: THREE.Group de um pé ESQUERDO, no referencial do rastreador (bico em +Y, sola em −Z).

export const COMPRIMENTO_REF = 0.2934;   // comprimento externo padrão (BR 41), metros

// espaço (x: bico −, y: cima, z: lado externo, metros) → referencial do rastreador.
//   X = −K·z + T0    Y = −K·x + T1    Z = K·y + T2     (escala uniforme + rotação própria + translação)
// Constantes fixas; nenhum arquivo de modelo é lido em execução.
const K = 4.5959594, T = [-0.026, 0.066, -0.304];

const NS = 129, NW = 26, NI = 27, NR = 2 * NW + NI;   // seções; pontos por parede; pontos do interior; anel
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const pausa = () => new Promise((r) => setTimeout(r));   // devolve o controle à tela entre as etapas

async function pixels(src) {
  const im = new Image(); im.crossOrigin = 'anonymous'; im.src = src;
  try { await im.decode(); } catch { throw new Error('Imagem não encontrada: ' + src); }
  const k = Math.min(1, 900 / Math.max(im.naturalWidth, im.naturalHeight));   // limite de memória
  const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data; c.width = 0;
  return { d, w, h };
}

// maior trecho opaco de cada linha (vert=false) ou coluna (vert=true): ignora riscos e sobras do recorte
function trechos({ d, w, h }, vert) {
  const n = vert ? w : h, m = vert ? h : w, a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0, ini = -1; a[i] = b[i] = -1;
    for (let j = 0; j <= m; j++) {
      const on = j < m && d[(vert ? j * w + i : i * w + j) * 4 + 3] > 150;
      if (on && ini < 0) ini = j;
      if (!on && ini >= 0) { if (j - ini > best) { best = j - ini; a[i] = ini; b[i] = j; } ini = -1; }
    }
    if (best < 6) a[i] = b[i] = -1;
  }
  let i0 = 0, i1 = n - 1;
  while (i0 < n && a[i0] < 0) i0++;
  while (i1 > i0 && a[i1] < 0) i1--;
  if (i1 - i0 < 40) throw new Error('Foto sem recorte utilizável');
  for (let i = i0 + 1; i < i1; i++) if (a[i] < 0) { a[i] = a[i - 1]; b[i] = b[i - 1]; }
  return { a, b, i0, i1: i1 + 1 };
}

// perfil lateral: topo e sola (px) em função de u = 0 (bico) → 1 (calcanhar)
function perfil(img, espelha) {
  const t = trechos(img, true), n = 512, topo = new Float32Array(n), base = new Float32Array(n);
  const med = (arr, i) => {   // mediana de 5: tira pontas de cadarço e serrilhado
    const v = []; for (let k = -2; k <= 2; k++) v.push(arr[clamp(i + k, t.i0, t.i1 - 1)]);
    return v.sort((p, q) => p - q)[2];
  };
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1), c = Math.round(mix(t.i0, t.i1 - 1, espelha ? 1 - u : u));
    topo[i] = med(t.a, c); base[i] = med(t.b, c);
  }
  const suave = (v) => v.map((_, i) => { let s = 0, k = 0; for (let j = -3; j <= 3; j++) if (v[i + j] !== undefined) { s += v[i + j]; k++; } return s / k; });
  // cadarço: mediana larga tira os degraus entre os laços (só no peito do pé, antes da lingueta)
  const liso = topo.map((v, i) => { const u = i / (n - 1); if (u < 0.2 || u > 0.55) return v; return [...topo.slice(i - 14, i + 15)].sort((p, q) => p - q)[14]; });
  // sola: passa por cima dos vãos entre as travas, para o contorno não ondular
  const cheia = base.map((_, i) => { let k = 0; for (let j = Math.max(i - 6, 0); j <= Math.min(i + 6, n - 1); j++) k = Math.max(k, base[j]); return k; });
  return { img, topo: suave(suave(liso)), base: suave(suave(cheia)), x0: t.i0, x1: t.i1 - 1, espelha, chao: Math.max(...base) };
}
const em = (arr, u) => { const p = clamp(u, 0, 1) * (arr.length - 1), i = Math.min(p | 0, arr.length - 2); return mix(arr[i], arr[i + 1], p - i); };

// ---- forma paramétrica ----
// Meia-largura do solado em planta (m), do bico (t=0) ao calcanhar (t=1), lado externo e interno.
// Proporções genéricas de tênis casual: antepé mais cheio por fora, cintura do lado interno.
const X_LINGUETA = 0.62;
const PLANTA_T = [0, 0.03, 0.08, 0.15, 0.24, 0.33, 0.45, 0.58, 0.7, 0.82, 0.91, 0.965, 1];
const PLANTA = [
  [0, 0.0200, 0.0345, 0.0460, 0.0535, 0.0570, 0.0550, 0.0495, 0.0455, 0.0435, 0.0375, 0.0265, 0],
  [0, 0.0230, 0.0385, 0.0490, 0.0540, 0.0535, 0.0480, 0.0435, 0.0435, 0.0435, 0.0375, 0.0265, 0]];
const ANTEPE = 0.111, CALCANHAR = 0.087;            // larguras totais da planta acima em t≈0,33 e t≈0,82
// largura no topo da seção (fração da planta): estreita no bico/cadarço, larga no colarinho
const TOPO_T = [0, 0.15, 0.35, 0.6, 0.63, 0.69, 0.8, 0.92, 1], TOPO = [0.45, 0.42, 0.40, 0.44, 0.50, 0.80, 0.86, 0.74, 0.6];
function curva(ts, vs, t) {                         // Hermite cúbica (tangentes de Catmull-Rom)
  let i = 0; while (i < ts.length - 2 && t > ts[i + 1]) i++;
  const h = ts[i + 1] - ts[i], q = clamp((t - ts[i]) / h, 0, 1), d = (k) => (k <= 0 || k >= ts.length - 1 ? (vs[clamp(k + 1, 0, ts.length - 1)] - vs[clamp(k - 1, 0, ts.length - 1)]) / (k <= 0 ? ts[1] - ts[0] : ts[k] - ts[k - 1]) : (vs[k + 1] - vs[k - 1]) / (ts[k + 1] - ts[k - 1])) * h;
  const q2 = q * q, q3 = q2 * q;
  return (2 * q3 - 3 * q2 + 1) * vs[i] + (q3 - 2 * q2 + q) * d(i) + (3 * q2 - 2 * q3) * vs[i + 1] + (q3 - q2) * d(i + 1);
}
function planta(lado, t) {                          // pontas em arco de elipse
  if (t < 0.12) return curva(PLANTA_T, PLANTA[lado], 0.12) * Math.sqrt(Math.max(1 - ((0.12 - t) / 0.12) ** 2, 0));
  if (t > 0.85) return curva(PLANTA_T, PLANTA[lado], 0.85) * Math.sqrt(Math.max(1 - ((t - 0.85) / 0.15) ** 2, 0));
  return curva(PLANTA_T, PLANTA[lado], t);
}
/** meia-largura em (t, v): v = 0 sola → 1 topo; vs = fração da altura ocupada pelo solado */
function secao(lado, t, v, vs, dim) {
  const O = planta(lado, t) * mix(dim[0], dim[1], smooth(0.35, 0.8, t));
  if (v <= vs) return O * (v < 0.03 ? 0.97 : 1);
  const q = (v - vs) / (1 - vs), topo = curva(TOPO_T, TOPO, t), aberto = smooth(0.6, 0.72, t);
  const p = mix(mix(2.3, 1.7, smooth(0.25, 0.5, t)), 2.2, aberto);         // cúpula no bico, rampa no cadarço, parede no colarinho
  return O * mix(topo, 0.965, Math.pow(Math.max(1 - Math.pow(q, p), 0), 1 / mix(1.9, 1.3, smooth(0.25, 0.5, t))));
}

function malha(lat, L, dim) {
  const esc = L / (lat.x1 - lat.x0), P = new Float32Array(NS * NR * 3), U = new Float32Array(NS * NR), Vv = new Float32Array(NS * NR), A = new Float32Array(NS);
  const alt = (u) => (lat.chao - em(lat.topo, u)) * esc, sola = (u) => (lat.chao - em(lat.base, u)) * esc;
  // ponta da lingueta (pico no meio) e fim da abertura (aba do calcanhar)
  let ut = 0.6, hm = 0; for (let u = 0.45; u < 0.75; u += 0.004) if (alt(u) > hm) { hm = alt(u); ut = u; }
  let hc = 0; for (let u = 0.85; u < 1; u += 0.004) hc = Math.max(hc, alt(u));
  let uc = 0.99; while (uc > 0.9 && alt(uc) < hc * 0.93) uc -= 0.002;
  const du = 1 / (L * 1000), ua = ut + 3 * du, ub = uc - 5 * du;   // 1 mm em u
  const uMax = 0.978, uk = ub - 30 * du;
  const pl = [], comp = new Float32Array(41);
  for (let i = 0; i < NS; i++) {
    const u = (1 - Math.cos(i / (NS - 1) * Math.PI)) / 2, x = (u - 0.5) * L, h = alt(u), b = Math.min(sola(u), h - 0.004);
    const t = u < ut ? u / ut * X_LINGUETA : 1 - (1 - u) / (1 - ut) * (1 - X_LINGUETA), vs = clamp(0.027 / (h - b), 0.12, 0.6);
    const W = (lado, v) => secao(lado, t, v, vs, dim);
    const o = [0, 0];
    const poe = (j, y, z, v) => { const k = i * NR + j; P[k * 3] = x; P[k * 3 + 1] = y; P[k * 3 + 2] = z; U[k] = u;
      // no calcanhar a textura vem da coluna uMax: converte a altura real para a escala dela
      Vv[k] = u > uMax ? (y - sola(uMax)) / (alt(uMax) - sola(uMax)) : v; };
    for (let lado = 0; lado < 2; lado++) {
      const sg = lado ? -1 : 1;                                    // parede com pontos igualmente espaçados
      for (let k = 0; k <= 40; k++) {
        const v = k / 40; pl[k] = [mix(b, h, v), W(lado, v)];
        comp[k] = k ? comp[k - 1] + Math.hypot(pl[k][0] - pl[k - 1][0], pl[k][1] - pl[k - 1][1]) : 0;
      }
      for (let j = 0, k = 0; j < NW; j++) {
        const c = j / (NW - 1) * comp[40]; while (k < 39 && comp[k + 1] < c) k++;
        const f = clamp((c - comp[k]) / (comp[k + 1] - comp[k] || 1), 0, 1), v = (k + f) / 40;
        poe(lado ? NR - 1 - j : j, mix(pl[k][0], pl[k + 1][0], f), sg * mix(pl[k][1], pl[k + 1][1], f), v);
      }
      o[lado] = pl[40][1];
    }
    // interior: reto (peito do pé fechado) → aberto (borda, forro, palmilha)
    const ab = smooth(ua, ua + 9 * du, u) * (1 - smooth(ub - 2 * du, ub, u)), piso = b + 0.022;
    const fim = u > uk ? Math.sqrt(Math.max(1 - ((u - uk) / (ub - uk)) ** 2, 0)) : 1;                     // fundo da abertura arredondado
    A[i] = ab;
    for (let j = 0; j < NI; j++) {
      const q = (j + 1) / (NI + 1), z0 = mix(o[0], -o[1], q), y0 = h + 0.0015 * Math.sin(q * Math.PI);
      const lado = q < 0.5 ? 0 : 1, sg = lado ? -1 : 1, r = lado ? (1 - q) * 2 : q * 2;    // 0 borda → 1 centro
      let y, z;
      if (r < 0.12) { const a = r / 0.12; z = mix(o[lado], (o[lado] - 0.006) * fim, a); y = h + 0.0015 * Math.sin(a * Math.PI); }
      else if (r < 0.75) { const a = (r - 0.12) / 0.63; y = mix(h, piso, a); z = Math.max(mix(o[lado], W(lado, clamp((y - b) / (h - b), 0, 1)), smooth(0, 0.25, a)) - 0.006, 0.001) * fim; }
      else { const a = (r - 0.75) / 0.25; y = piso; z = Math.max(W(lado, clamp((piso - b) / (h - b), 0, 1)) - 0.006, 0.001) * (1 - a) * fim; }
      poe(NW + j, mix(y0, y, ab), mix(z0, sg * z, ab), 1);
    }
  }
  const F = [];
  for (let i = 0; i < NS - 1; i++) for (let j = 0; j < NR - 1; j++) {
    const a = i * NR + j, b = a + 1, c = a + NR, d = b + NR;
    F.push(a, c, b, b, c, d);
  }
  return { P, U, Vv, A, N: normais(P, F), F, L };
}

function normais(P, F) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < F.length; t += 3) {
    const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const k of [a, b, c]) { N[k] += x; N[k + 1] += y; N[k + 2] += z; }
  }
  for (let k = 0; k < N.length; k += 3) { const l = Math.hypot(N[k], N[k + 1], N[k + 2]) || 1; N[k] /= l; N[k + 1] /= l; N[k + 2] /= l; }
  return N;
}

// ---- câmera da foto de cima ----
// A foto é tirada de cima e da frente. Projeção em perspectiva: inclinação `th` (0 = a pino) e distância `D`.
function projeta(th, D) {
  const S = Math.sin(th), C = Math.cos(th);
  return (x, y, z) => { const Y = y - 0.05, p = D - (-S * x + C * Y); return [-z / p, (C * x + S * Y) / p, p]; };   // [direita, baixo, prof.]
}
function limites(m, pj, n) {
  const l = new Float32Array(n).fill(1e9), r = new Float32Array(n).fill(-1e9), q = [];
  let y0 = 1e9, y1 = -1e9;
  for (let k = 0; k < m.P.length; k += 3) { const p = pj(m.P[k], m.P[k + 1], m.P[k + 2]); q.push(p); if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  for (const p of q) { const i = Math.min(((p[1] - y0) / (y1 - y0) * n) | 0, n - 1); if (p[0] < l[i]) l[i] = p[0]; if (p[0] > r[i]) r[i] = p[0]; }
  return { l, r, y0, y1 };
}
// contorno da foto de cima por linha; compara com a do outro pé (espelhada) para descartar sobras do recorte
function contornoTopo(A, B) {
  const a = trechos(A, false), n = 200, ha = a.i1 - a.i0, l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { const y = a.i0 + ((i + 0.5) / n * ha | 0); l[i] = a.a[y]; r[i] = a.b[y]; }
  // linhas bem mais largas que no outro pé e que saltam para fora das vizinhas são sobra do recorte
  try {
    const b = trechos(B, false), hb = b.i1 - b.i0, bom = [], tol = ha * 0.035;
    for (let i = 0; i < n; i++) { const y = b.i0 + ((i + 0.5) / n * hb | 0); bom.push(r[i] - l[i] < (b.b[y] - b.a[y]) * ha / hb * 1.1); }
    if (bom.filter(Boolean).length > n * 0.5) for (let i = 0; i < n; i++) if (!bom[i]) {
      let p = i, q = i; while (p >= 0 && !bom[p]) p--; while (q < n && !bom[q]) q++;
      if (p < 0) p = q; if (q >= n) q = p;
      const f = q > p ? (i - p) / (q - p) : 0, li = mix(l[p], l[q], f), ri = mix(r[p], r[q], f);
      if (l[i] < li - tol) l[i] = li; if (r[i] > ri + tol) r[i] = ri;
    }
  } catch {}   // sem a foto do outro pé: usa o contorno como veio
  return { l, r, y0: a.i0, y1: a.i1, n };
}
function ajustaCamera(m, c) {
  const n = 40, H = c.y1 - c.y0, L = [], R = [];
  for (let i = 0; i < n; i++) { const k = ((i + 0.5) / n * c.n) | 0; L.push(c.l[k] / H); R.push(c.r[k] / H); }
  const cs = [];
  for (let g = 40; g <= 65; g += 2.5) for (const D of [0.45, 0.65, 1, 2]) {
    const th = g * Math.PI / 180, q = limites(m, projeta(th, D), n), e = 1 / (q.y1 - q.y0);
    let sw = 0, sm = 0, dc = 0, k = 0;
    for (let i = 2; i < n - 2; i++) if (q.r[i] > q.l[i]) { sw += R[i] - L[i]; sm += (q.r[i] - q.l[i]) * e; dc += (R[i] + L[i]) / 2 - (q.r[i] + q.l[i]) / 2 * e; k++; }
    dc /= k; const fw = sw / sm; let er = 0;
    for (let i = 2; i < n - 2; i++) if (q.r[i] > q.l[i]) er += Math.abs(q.l[i] * e * fw + dc - L[i]) + Math.abs(q.r[i] * e * fw + dc - R[i]);
    cs.push({ er: er / k + 0.15 * Math.abs(Math.log(fw)), g, D, th, fw, dc, e, y0: q.y0, H });
  }
  cs.sort((p, q) => p.er - q.er);
  return cs.filter((q) => q.er < cs[0].er + 0.03);   // as mais plausíveis; o desempate é pela cor (alinhaCor)
}
// Entre as câmeras plausíveis, escolhe a que faz a foto de cima coincidir em cor com as laterais nas faces
// que as duas enxergam. `cv` corrige a distribuição ao longo do comprimento (o que a perspectiva não explica).
function alinhaCor(m, lat, med, topo, c, cams) {
  const A = [], o = [0, 0, 0];
  for (let i = 12; i < NS * 0.68; i++) for (let j = 5; j < NR - 5; j++) {
    if (j >= NW && j < NW + NI) continue;
    const k = i * NR + j, nz = Math.abs(m.N[k * 3 + 2]), ny = m.N[k * 3 + 1];
    if (nz > 0.93 || nz < 0.35 || ny < 0.3) continue;
    if (leLado(j < NW ? lat : med, m.U[k], m.Vv[k], o)) A.push(m.P[k * 3], m.P[k * 3 + 1], m.P[k * 3 + 2], o[0], o[1], o[2]);
  }
  let melhor = { ...cams[0], cv: 0 }, bs = 1e9; if (A.length < 600) return melhor;
  for (const cam of cams) {
    const pj = projeta(cam.th, cam.D), Q = [];
    for (let i = 0; i < A.length; i += 6) Q.push(pj(A[i], A[i + 1], A[i + 2]));
    for (let q = -6; q <= 6; q++) {
      const cv = q * 0.04, cc = { ...cam, cv }; let k = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;     // correlação: ignora exposição
      for (let i = 0; i < A.length; i += 6) {
        const w = noTopo(Q[i / 6], cc, c);
        if (w[2] > 0 || !le(topo, w[0], w[1], o)) continue;
        for (let e = 0; e < 3; e++) { const p = A[i + 3 + e], r = o[e]; sa += p; sb += r; aa += p * p; bb += r * r; ab += p * r; k++; }
      }
      const r = (k * ab - sa * sb) / Math.sqrt((k * aa - sa * sa) * (k * bb - sb * sb) || 1);
      const sc = k > A.length / 4 ? 1 - r + cam.er * 1.5 + 0.4 * Math.abs(cv) : 1e9;
      if (sc < bs) { bs = sc; melhor = { ...cc, cor: sc }; }
    }
  }
  return melhor;
}
// ponto projetado → [px, py, quanto passou do contorno]
function noTopo(P, cam, c) {
  let Y = clamp((P[1] - cam.y0) * cam.e, 0, 1); Y += cam.cv * Y * (1 - Y);
  const X = (P[0] * cam.e * cam.fw + cam.dc) * cam.H, li = clamp(Y * c.n, 0, c.n - 1) | 0;
  return [clamp(X, c.l[li] + 4, c.r[li] - 4), c.y0 + clamp(Y, 0.004, 0.996) * cam.H, Math.max(c.l[li] + 4 - X, X - c.r[li] + 4, 0)];
}
// z-buffer (baixa resolução) da malha vista pela câmera de cima: o que ela não vê não recebe essa foto
function profundidade(m, pj, cam, n = 260) {
  const w = Math.ceil(n * 0.9), z = new Float32Array(w * n).fill(1e9), nv = m.P.length / 3, X = new Float32Array(nv), Y = new Float32Array(nv), D = new Float32Array(nv);
  const at = (p) => [(p[0] * cam.e + 0.45) * n, (p[1] - cam.y0) * cam.e * n];
  for (let k = 0; k < nv; k++) { const p = pj(m.P[k * 3], m.P[k * 3 + 1], m.P[k * 3 + 2]), q = at(p); X[k] = q[0]; Y[k] = q[1]; D[k] = p[2]; }
  for (let t = 0; t < m.F.length; t += 3) {
    const a = m.F[t], b = m.F[t + 1], c = m.F[t + 2], ar = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]);
    if (Math.abs(ar) < 1e-6) continue;
    const x0 = Math.max(Math.floor(Math.min(X[a], X[b], X[c])), 0), x1 = Math.min(Math.ceil(Math.max(X[a], X[b], X[c])), w - 1);
    const y0 = Math.max(Math.floor(Math.min(Y[a], Y[b], Y[c])), 0), y1 = Math.min(Math.ceil(Math.max(Y[a], Y[b], Y[c])), n - 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const u = ((X[b] - x) * (Y[c] - y) - (X[c] - x) * (Y[b] - y)) / ar, v = ((X[c] - x) * (Y[a] - y) - (X[a] - x) * (Y[c] - y)) / ar, r = 1 - u - v;
      if (u < -0.01 || v < -0.01 || r < -0.01) continue;
      const d = u * D[a] + v * D[b] + r * D[c], i = y * w + x; if (d < z[i]) z[i] = d;
    }
  }
  return (p) => { const q = at(p), x = clamp(Math.round(q[0]), 0, w - 1), y = clamp(Math.round(q[1]), 0, n - 1); return p[2] < z[y * w + x] + 0.007; };
}

// leitura bilinear; escreve em o[0..2]. Pixels transparentes não contam
function le({ d, w, h }, x, y, o) {
  x = clamp(x, 0, w - 1.001); y = clamp(y, 0, h - 1.001);
  const i = x | 0, j = y | 0, fx = x - i, fy = y - j; let r = 0, g = 0, b = 0, s = 0;
  for (let k = 0; k < 4; k++) {
    const q = ((j + (k >> 1)) * w + i + (k & 1)) * 4, p = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy) * d[q + 3];
    r += d[q] * p; g += d[q + 1] * p; b += d[q + 2] * p; s += p;
  }
  if (s > 0) { o[0] = r / s; o[1] = g / s; o[2] = b / s; }
  return s > 60;
}
function leLado(f, u, v, o) {   // perfil + (u, v) da malha → cor da foto lateral/medial
  u = clamp(u, 0.008, 0.978);           // nas pontas a foto lateral é rasante: estica a última faixa boa
  const x = mix(f.x0, f.x1, f.espelha ? 1 - u : u), t = em(f.topo, u), b = em(f.base, u);
  const y = mix(b - 2.5, t + 3, clamp(v, 0, 1)), dir = v < 0.5 ? -3 : 3;
  for (let k = 0; k < 8; k++) if (le(f.img, x, y + k * dir, o)) return true;   // vão entre travas: usa a cor logo acima
  return false;
}

// ---- textura única ----
const TW = 768, TH = 1024;                      // anel × comprimento
const FAIXA = [0, 0.37, 0.63, 1];               // parede externa | interior/peito do pé | parede interna
const uDe = (j) => (j <= NW - 1 ? j / (NW - 1) * FAIXA[1] : j >= NW + NI ? mix(FAIXA[2], 1, (j - NW - NI) / (NW - 1)) : mix(FAIXA[1], FAIXA[2], (j - NW + 1) / (NI + 1)));
async function assa(m, lat, med, topo, c, cam) {
  const cv = document.createElement('canvas'); cv.width = TW; cv.height = TH;
  const cx = cv.getContext('2d'), im = cx.createImageData(TW, TH), px = im.data;
  const pj = projeta(cam.th, cam.D), visivel = profundidade(m, pj, cam), S = Math.sin(cam.th), C = Math.cos(cam.th);
  const jt = new Float32Array(TW); for (let x = 0, j = 0; x < TW; x++) { const u = (x + 0.5) / TW; while (j < NR - 2 && uDe(j + 1) < u) j++; jt[x] = j + clamp((u - uDe(j)) / (uDe(j + 1) - uDe(j)), 0, 1); }
  const a = [0, 0, 0], b = [0, 0, 0], v = new Float32Array(8), g = [1, 1, 1];
  // cor média da borda do colarinho, para o forro não herdar listras da foto lateral
  const forro = [0, 0, 0]; let fn = 0;
  for (let u = 0.7; u < 0.95; u += 0.01) for (const f of [lat, med]) if (leLado(f, u, 0.97, a)) { for (let e = 0; e < 3; e++) forro[e] += a[e]; fn++; }
  for (let e = 0; e < 3; e++) forro[e] = fn ? forro[e] / fn : 90;
  // calcula um texel: cor lateral em `a`, cor de cima em `b`; devolve o peso da foto de cima
  const texel = (x, y) => {
    const s = clamp((y + 0.5) / TH, 0, 1) * (NS - 1), i = Math.min(s | 0, NS - 2), f = s - i, j = Math.min(jt[x] | 0, NR - 2), q = jt[x] - j;
    const k = i * NR + j, p = [(1 - f) * (1 - q), (1 - f) * q, f * (1 - q), f * q], id = [k, k + 1, k + NR, k + NR + 1];
    v.fill(0);
    for (let n = 0; n < 4; n++) { const h = id[n], w = p[n]; for (let e = 0; e < 3; e++) { v[e] += m.P[h * 3 + e] * w; v[3 + e] += m.N[h * 3 + e] * w; } v[6] += m.U[h] * w; v[7] += m.Vv[h] * w; }
    const dentro = jt[x] > NW - 1 && jt[x] < NW + NI, ab = dentro ? mix(m.A[i], m.A[i + 1], f) : 0, qi = dentro ? (jt[x] - NW + 1) / (NI + 1) : 0;
    // laterais; no topo mistura os dois lados para não haver emenda no meio
    const lz = v[5] / (Math.hypot(v[3], v[4], v[5]) || 1);
    const ladoZ = dentro ? smooth(0.35, 0.65, qi) : v[6] > 0.9 || v[6] < 0.08 ? 1 - smooth(-0.5, 0.5, lz) : j >= NW ? 1 : 0;
    if (ladoZ < 1) leLado(lat, v[6], v[7], a);
    if (ladoZ > 0) { leLado(med, v[6], v[7], b); for (let e = 0; e < 3; e++) a[e] = ladoZ < 1 ? mix(a[e], b[e], ladoZ) : b[e]; }
    if (ab > 0) {                             // forro: cor da borda do colarinho, escurecendo para dentro
      const r = 1 - Math.abs(qi * 2 - 1), som = mix(1, 0.42, smooth(0.08, 0.6, r)) ** ab, t = smooth(0.06, 0.2, r) * ab;
      for (let e = 0; e < 3; e++) a[e] = mix(a[e], forro[e], t) * som;
    }
    if (ab > 0.6) return 0;
    const l = Math.hypot(v[3], v[4], v[5]) || 1, nz = Math.abs(v[5]) / l, fr = (-v[3] * S + v[4] * C) / l;
    let w = smooth(0.2, 0.5, fr) * (1 - smooth(0.45, 0.64, nz)) * (1 - ab / 0.6);
    if (w < 0.01) return 0;
    const P = pj(v[0], v[1], v[2]); if (!visivel(P)) return 0;
    const t = noTopo(P, cam, c); w *= 1 - smooth(6, 22, t[2]);
    return w > 0.01 && le(topo, t[0], t[1], b) ? w : 0;
  };
  // equaliza a exposição da foto de cima com a das laterais, onde as duas se sobrepõem
  const so = [0, 0, 0], st = [0, 0, 0]; let sn = 0;
  for (let y = 60; y < TH * 0.6; y += 6) for (let x = 0; x < TW; x += 4) { const w = texel(x, y); if (w > 0.15 && w < 0.85) { for (let e = 0; e < 3; e++) { so[e] += a[e]; st[e] += b[e]; } sn++; } }
  if (sn > 200) { const r = [0, 1, 2].map((e) => (so[e] + sn * 8) / (st[e] + sn * 8)), md = clamp((r[0] + r[1] + r[2]) / 3, 0.85, 1.18); for (let e = 0; e < 3; e++) g[e] = clamp(r[e], md * 0.97, md * 1.03); }
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      const w = texel(x, y), o = (y * TW + x) * 4;
      for (let e = 0; e < 3; e++) px[o + e] = w ? mix(a[e], Math.min(b[e] * g[e], 255), w) : a[e];
      px[o + 3] = 255;
    }
    if (y % 128 === 127) await pausa();
  }
  cx.putImageData(im, 0, 0);
  return cv;
}

function geometria(THREE, m, espaco) {
  const n = NS * NR, pos = new Float32Array((n + 2 * NS) * 3), nor = new Float32Array(pos.length), uv = new Float32Array((n + 2 * NS) * 2), F = m.F.slice();
  pos.set(m.P); nor.set(m.N);
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < NR; j++) { const k = (i * NR + j) * 2; uv[k] = clamp(uDe(j), 0.002, 0.998); uv[k + 1] = i / (NS - 1); }
    for (let l = 0; l < 2; l++) {             // sola: tampa plana com a cor da borda do solado
      const k = n + i * 2 + l, o = i * NR + (l ? NR - 1 : 0);
      for (let e = 0; e < 3; e++) pos[k * 3 + e] = m.P[o * 3 + e];
      nor[k * 3 + 1] = -1; uv[k * 2] = 0.004; uv[k * 2 + 1] = i / (NS - 1);
    }
    if (i) { const a = n + i * 2 - 2; F.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  if (!espaco) for (const [v, s, t] of [[pos, K, T], [nor, 1, [0, 0, 0]]]) for (let k = 0; k < v.length; k += 3) {
    const x = v[k], y = v[k + 1], z = v[k + 2]; v[k] = -z * s + t[0]; v[k + 1] = -x * s + t[1]; v[k + 2] = y * s + t[2];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(F), 1));
  return g;
}

/**
 * Gera o tênis (pé esquerdo) a partir das fotos `<base>{lat,med,topL,topR}.webp`.
 * opções: THREE (r131), comprimento externo em metros, medidas = item de DIMS (dims.js),
 * espaco = true devolve em metros (x bico −, y cima, z lado externo) em vez do referencial do rastreador.
 * topL/topR são opcionais: sem elas, o topo usa as fotos laterais.
 */
export async function modeloPe(base, { THREE, comprimento = COMPRIMENTO_REF, medidas = {}, espaco = false } = {}) {
  const foto = (k) => pixels(`${base}${k}.webp`), talvez = (k) => foto(k).catch(() => null);
  const [lat, med, tl, tr] = await Promise.all([foto('lat'), foto('med'), talvez('topL'), talvez('topR')]);
  await pausa();
  // o solado passa do cabedal medido em laboratório: ~9 mm no antepé e no calcanhar
  const lar = (mm, ref) => (mm ? clamp((mm + 9) / 1000 / ref, 0.88, 1.12) : 1);
  const pl = perfil(lat, false), pm = perfil(med, true), m = malha(pl, comprimento, [lar(medidas.larguraAntepe, ANTEPE), lar(medidas.larguraCalcanhar, CALCANHAR)]);
  let topo = null, c = null, cam = null;
  try { if (tl) { topo = tl; c = contornoTopo(tl, tr); cam = alinhaCor(m, pl, pm, tl, c, ajustaCamera(m, c)); } } catch (e) { console.warn('foto de cima:', e); }
  if (!cam) { topo = lat; c = { l: [0], r: [0], n: 1, y0: 0, y1: 1 }; cam = { th: 0.9, D: 0.7, e: 1, fw: 1, dc: 99, y0: 0, H: 1, cv: 0 }; }
  await pausa();
  const tex = new THREE.CanvasTexture(await assa(m, pl, pm, topo, c, cam));
  tex.flipY = false; tex.encoding = THREE.sRGBEncoding;
  const G = new THREE.Group();
  G.add(new THREE.Mesh(geometria(THREE, m, espaco), new THREE.MeshStandardMaterial({ map: tex, metalness: 0, roughness: 0.75 })));
  G.userData.ajuste = { erro: cam.er, graus: cam.g, distancia: cam.D, largura: cam.fw, cv: cam.cv, cor: cam.cor };
  return G;
}

/**
 * Oclusor próprio (perna + pé dentro do tênis), no referencial do rastreador: só escreve profundidade, escondendo
 * a parte do tênis que fica atrás da perna. Elipses empilhadas, simétricas em relação ao eixo do pé.
 * Medidas anatômicas aproximadas (m): [y, centro x, meia-espessura x, meia-largura z].
 */
export function oclusorPe(THREE) {
  // na altura da gola fica uns 5 mm menor que a perna: se passar do forro, recorta a gola do calcanhar
  const E = [[0.028, 0.080, 0.028, 0.019], [0.045, 0.079, 0.039, 0.027], [0.065, 0.078, 0.039, 0.028], [0.085, 0.080, 0.037, 0.029],
    [0.105, 0.081, 0.037, 0.030], [0.130, 0.085, 0.038, 0.032], [0.170, 0.090, 0.041, 0.034], [0.230, 0.092, 0.046, 0.039], [0.320, 0.094, 0.054, 0.047]];
  const n = 28, P = [], F = [];
  for (const [y, cx, rx, rz] of E) for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, x = cx + rx * Math.cos(a), z = rz * Math.sin(a); P.push(-z * K + T[0], -x * K + T[1], y * K + T[2]); }
  for (let j = 0; j < E.length - 1; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; F.push(a, a + n, b, b, a + n, b + n); }
  for (const j of [0, E.length - 1]) for (let i = 1; i < n - 1; i++) F.push(j * n, j * n + i + (j ? 1 : 0), j * n + i + (j ? 0 : 1));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(F); g.computeVertexNormals();
  return new THREE.Mesh(g);
}
