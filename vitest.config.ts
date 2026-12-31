import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // El paquete `obsidian` solo trae tipos; en los tests se usa un vault en memoria.
    alias: { obsidian: fileURLToPath(new URL('./tests/obsidian-mock.ts', import.meta.url)) },
  },
  test: { include: ['tests/**/*.test.ts'] },
});
