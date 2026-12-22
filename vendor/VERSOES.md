# Bibliotecas hospedadas localmente

Baixadas em 22/12/2026 e não modificadas (exceto `inter-5.3.2/inter.css`, escrito aqui). A versão fica no nome da
pasta porque `vendor/` é servida com cache de 1 ano: **para atualizar, crie uma pasta nova** e troque os caminhos no HTML.

| Pasta | Origem | Versão | Licença |
|---|---|---|---|
| `model-viewer-4.0.0/` | npm `@google/model-viewer`, `dist/` | 4.0.0 | Apache-2.0 |
| `three-0.131.3/` | npm `three`, `build/` e `examples/js/` | 0.131.3 | MIT |
| `webar-rocks-hand-4e168a652f7b/` | GitHub `WebAR-rocks/WebAR.rocks.hand` (era `@master`) | commit `4e168a652f7bee6e63e3cb6e6732df40ed709f8d`, de 15/11/2025 | MIT (cobre `dist/`, `helpers/` e `neuralNets/`) |
| `inter-5.3.2/` | npm `@fontsource-variable/inter`, `files/` | 5.3.2 | SIL OFL 1.1 |

Tudo veio de `cdn.jsdelivr.net`. O texto de cada licença está em `LICENSE`, dentro da pasta.

## Recursos externos que o model-viewer pode buscar

Só em casos que o site não usa hoje, e que a CSP de `deploy/vitrine-3d.caddy` bloqueia:

- GLB comprimido com Draco: `www.gstatic.com/draco/...`
- textura KTX2/Basis: `www.gstatic.com/basis-universal/...`
- textura animada Lottie: `cdn.jsdelivr.net/npm/three@0.149.0/...`

Para usar algum deles, hospede o decodificador aqui e defina antes de carregar o script
`self.ModelViewerElement = { dracoDecoderLocation, ktx2TranscoderLocation, lottieLoaderLocation }`; os decodificadores
também exigem `'wasm-unsafe-eval'` em `script-src`.

## SHA-256

Conferir: `cd vendor && grep -E '^[0-9a-f]{64}  ' VERSOES.md | shasum -a 256 -c`

```
3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345  inter-5.3.2/LICENSE
8bfb02595f5ea5b0869793008207c2b3cd9f8bebb4760c53f761c23c5d80b110  inter-5.3.2/inter-latin-ext-wght-normal.woff2
7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90  inter-5.3.2/inter-latin-wght-normal.woff2
c1af9a2f21d0a0e0ab60bb51b9fc4dd4b1fa94358b9746476b4d73628b9f0b40  inter-5.3.2/inter.css
cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30  model-viewer-4.0.0/LICENSE
774edda21e1be2a0934e460ca5943af1fe3f88da130a9f98bd6a9d611576cacf  model-viewer-4.0.0/model-viewer.min.js
1550be24b07a657a975ac10f81acac22fc8cb8c215cfebe191053662d153b8fe  three-0.131.3/GLTFLoader.js
7dddf7c5b8fd10ee654db8857d75d104b5557889aa5a91fc4ca545ea7c07062f  three-0.131.3/LICENSE
94fd17363598048cb3faf3b3d7d663e561e8bc929b0162716f33424af30695ad  three-0.131.3/RoomEnvironment.js
f5ddead0dc6a1a840fcb21a9076133511c19218368fc72a1225d3daac7790c6e  three-0.131.3/three.min.js
bbf1a9c23e75612ec0be19af7a8d71bbaa2deae803eeec7b8288e28d74352027  webar-rocks-hand-4e168a652f7b/LICENSE
f2811c98087643f2b2880addef0a3a025e1cee728ec3ec1d6f3e5131fe5b7ea4  webar-rocks-hand-4e168a652f7b/dist/WebARRocksHand.js
80db6a96c82536868a0f6107ebee66d15510f19c620b73fa3c0c9b169fa7c617  webar-rocks-hand-4e168a652f7b/helpers/HandTrackerThreeHelper.js
76aab1f06ad04710ff9352596232c27cc34a2657ea06165e557ad842f7c9654f  webar-rocks-hand-4e168a652f7b/helpers/landmarksStabilizers/OneEuroLMStabilizer.js
eb50931cb9863ba2b543fb3907b86a1dac74f47a5ed51b8d4567a3f780944416  webar-rocks-hand-4e168a652f7b/neuralNets/NN_FOOT_31.json
```
