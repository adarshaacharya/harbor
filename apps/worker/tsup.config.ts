import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  // Workspace packages ship TypeScript source, so bundle them; every npm package stays external.
  noExternal: [/^@harbor\//],
  external: [/^(?!@harbor\/|\.|\/)/],
  clean: true,
})
