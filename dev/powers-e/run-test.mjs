// Bundles test.ts with Vite and runs it in Node.
import { build } from 'vite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const outDir = join(tmpdir(), 'powers-e-test-' + process.pid);
await build({
  configFile: false, logLevel: 'error', root: here('../..'),
  resolve: { alias: { '@': here('../../src') } },
  build: { ssr: here('./test.ts'), outDir, emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'test.mjs' } } },
  ssr: { noExternal: true },
});
await import(pathToFileURL(join(outDir, 'test.mjs')).href);
