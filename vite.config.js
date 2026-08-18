import { defineConfig } from 'vite';

export default defineConfig({
  // sem isso, o Vite pode tentar processar o .wasm como modulo em vez de
  // copiar ele como arquivo estatico -- o glue code do emcc espera
  // encontrar o .wasm ao lado do .js dele, servido puro.
  assetsInclude: ['**/*.wasm'],
});