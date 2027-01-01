// Usage: node dev/powers-g/test.mjs [entry=dev/powers-g/test-all.ts] [filter]
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../..', import.meta.url));
const server = await createServer({ root, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false }, resolve: { alias: { '@': root + 'src' } }, optimizeDeps: { noDiscovery: true } });
let code = 0;
try {
  const mod = await server.ssrLoadModule('/' + (process.argv[2] ?? 'dev/powers-g/test-all.ts'));
  const errs = await mod.default(process.argv[3]);
  for (const e of errs) console.log('FAIL', e);
  console.log(errs.length ? `${errs.length} failures` : 'ALL PASSED');
  code = errs.length ? 1 : 0;
} catch (e) { console.error(e); code = 1; }
await server.close();
process.exit(code);
