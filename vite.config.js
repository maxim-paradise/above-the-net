import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `vite build` makes the web site: small page, cacheable assets.
// `vite build --mode single` puts models, light, fonts and code into one file that opens anywhere, even from disk.
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    assetsInclude: ['**/*.bin'],
    publicDir: single ? false : 'public',
    plugins: single ? [viteSingleFile()] : [],
    build: {
      target: 'es2022', outDir: single ? 'dist-single' : 'dist', reportCompressedSize: false,
      assetsInlineLimit: single ? 1e8 : 0, chunkSizeWarningLimit: 1e5,
    },
    server: { port: 5173 },
  };
});
