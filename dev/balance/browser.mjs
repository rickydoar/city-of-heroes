// Minimal headless Chrome driver over the DevTools protocol, plus a private Vite server.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serve `root` (another checkout may be given to measure a baseline with this harness). */
export async function serve(root = ROOT) {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'), logLevel: 'error', cacheDir: mkdtempSync(join(tmpdir(), 'bal-vite-')),
    server: { host: '127.0.0.1', port: 5300 + Math.floor(Math.random() * 500), hmr: false, watch: null, fs: { strict: false } },
  });
  await server.listen();
  const port = server.httpServer.address().port;
  return { url: `http://127.0.0.1:${port}`, close: async () => { await server.close(); rmSync(server.config.cacheDir, { recursive: true, force: true }); await sleep(400); } };
}

const CHROMES = [process.env.CHROME, '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];

const live = new Set();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { live.forEach((c) => c()); process.exit(1); });

export async function launch({ width = 320, height = 200 } = {}) {
  const bin = CHROMES.find((c) => c && existsSync(c)) ?? 'google-chrome';
  const dir = mkdtempSync(join(tmpdir(), 'bal-chrome-'));
  const port = 9400 + Math.floor(Math.random() * 2000);
  const gl = process.env.GL === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : process.platform === 'linux' ? ['--use-gl=angle', '--use-angle=gl-egl', '--enable-unsafe-swiftshader'] : [];
  const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, `--window-size=${width},${height}`, '--no-sandbox', '--mute-audio', '--ignore-gpu-blocklist', '--disable-gpu-watchdog', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disk-cache-size=1000000', ...gl], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 150 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ }
  }
  if (!target) { proc.kill(); throw new Error('Chrome did not start'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); }
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') { if (logs.length < 50) logs.push(d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 600)); }
    else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  };
  ws.onclose = () => { for (const r of pend.values()) r({ error: { message: 'browser closed' } }); };
  const send = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.error) throw new Error(r.error.message);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const open = async (url, timeout = 240) => {
    await send('Page.navigate', { url });
    for (let i = 0; i < timeout * 2; i++) {
      await sleep(500);
      if (await ev('!!window.__game').catch(() => false)) return;
      const label = await ev(`document.querySelector('#boot .label')?.textContent ?? ''`).catch(() => '');
      if (label.startsWith('Failed')) throw new Error(label + '\n' + logs.join('\n'));
    }
    throw new Error('game did not boot\n' + logs.join('\n'));
  };
  const close = () => { try { ws.close(); } catch { /* gone */ } proc.kill('SIGKILL'); live.delete(close); setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* busy */ } }, 300); };
  live.add(close);
  return { ev, send, open, close, logs };
}
