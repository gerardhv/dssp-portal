/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

// getViteConfig laat Vitest .astro-pagina's renderen (Astro Container API) voor integratietests.
export default getViteConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
