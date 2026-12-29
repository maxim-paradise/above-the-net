import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** Ask for the models together with the script, not after it. The finest one is for big screens only, see `quality` in main.js. What the lab needs can wait. */
const early = {
  name: 'early', enforce: 'post',
  transformIndexHtml: (_, { bundle }) => Object.keys(bundle ?? {}).filter((f) => f.endsWith('.bin') && !f.includes('nets')).map((f) => ({
    tag: 'link', injectTo: 'head', attrs: { rel: 'preload', as: 'fetch', crossorigin: '', href: './' + f, ...(f.includes('near') && { media: '(pointer: fine)' }) },
  })),
};

// `vite build` makes the web site: small page, cacheable assets.
// `vite build --mode single` puts models, light, fonts and code into one file that opens anywhere, even from disk.
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    assetsInclude: ['**/*.bin', '**/*.wasm'],
    publicDir: single ? false : 'public',
    plugins: [single ? viteSingleFile() : early],
    build: {
      target: 'es2022', outDir: single ? 'dist-single' : 'dist', reportCompressedSize: false,
      assetsInlineLimit: single ? 1e8 : 0, chunkSizeWarningLimit: 1e5,
    },
    server: { port: 5173 },
  };
});
