import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export default defineConfig({
  plugins: [
    tailwindcss(),
    svelte(),
    {
      name: 'monstera-offline',
      apply: 'build',
      generateBundle(_, bundle) {
        // First visits load the app before the worker controls the page. Include
        // dynamic imports and local fonts in the install, even on a cold cache.
        const assets = Object.keys(bundle).filter(file => file.startsWith('assets/')).sort();
        const version = createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0, 12);
        const source = readFileSync('sw.js', 'utf8')
          .replace('__VERSION__', version)
          .replace('__ASSETS__', JSON.stringify(assets.map(file => '/' + file)));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://127.0.0.1:5808',
        changeOrigin: true,
      },
    },
  },
});
