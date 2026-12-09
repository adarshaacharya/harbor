import { defineConfig } from 'tsup'

export default defineConfig({
  // doctor.ts is the read-only check run from the command line.
  entry: ['src/index.ts', 'src/doctor.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  // Workspace packages ship TypeScript source, so bundle them; every npm package stays external.
  noExternal: [/^@harbor\//],
  external: [/^(?!@harbor\/|\.|\/)/],
  clean: true,
})
