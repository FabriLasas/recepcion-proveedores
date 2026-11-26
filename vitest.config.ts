import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['supabase/**/*.test.ts', 'app/src/app/core/**/*.test.ts'],
    // PGlite arranca un Postgres en WASM por cada base: damos margen.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
