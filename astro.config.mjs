// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

export default defineConfig({
  site: process.env.PUBLIC_BASE_URL ?? 'https://dssp.coe-dsc.nl',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // Geen inline <style>: dan kan de CSP style-src 'self' blijven.
  build: { inlineStylesheets: 'never' },
  // CSRF-controle zit in src/middleware.ts (domein is pas bij runtime bekend).
  security: { checkOrigin: false },
  devToolbar: { enabled: false },
  // Geen prefetch, geen client-side router: openbare pagina's werken zonder JavaScript.
  prefetch: false,
  vite: {
    ssr: { external: ['@electric-sql/pglite', 'sharp', 'pg'] },
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  },
});
