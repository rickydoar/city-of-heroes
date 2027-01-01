// Headless Chrome driver over CDP. Usage: node capture.mjs script.mjs [w] [h] [query]
// CDP=<port> drives an already running browser instead.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const [script, w = '1280', h = '720', query = 'manual&q=high'] = process.argv.slice(2);
const port = process.env.CDP ?? 9300 + Math.floor(Math.random() * 500);
const chrome = process.env.CDP ? null : spawn(process.env.CHROME ?? 'google-chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync('/tmp/pa-')}`, `--window-size=${w},${h}`,
  '--ignore-gpu-blocklist', '--disable-gpu-watchdog', ...(process.env.GL === 'llvmpipe' ? ['--use-gl=angle', '--use-angle=gl-egl'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--no-sandbox', '--hide-scrollbars', '--mute-audio'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 100 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); }
  else if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
  else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)); };
const send = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text); return r.result?.result?.value; };
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${process.env.URL ?? 'http://127.0.0.1:5181'}${process.env.PAGE ?? "/dev/powers-a/index.html?"}${query}` });
for (let i = 0; i < 300; i++) { await sleep(300); if (await ev('!!window.__game').catch(() => false)) break; if (logs.some((l) => l.startsWith('EXC'))) break; }
const shot = async (file) => { await ev('__game.draw()'); const r = await send('Page.captureScreenshot', { format: file.endsWith('jpg') ? 'jpeg' : 'png', quality: file.endsWith('jpg') ? 92 : undefined }); writeFileSync(file, Buffer.from(r.result.data, 'base64')); };
const key = (type, code, k = code) => send('Input.dispatchKeyEvent', { type, code, key: k });
let code = 0;
try { await (await import(pathToFileURL(resolve(script)).href)).default({ ev, shot, send, key, sleep, logs, mkdirSync }); }
catch (e) { console.error(e); code = 1; }
console.log([...new Set(logs)].slice(0, 20).join('\n').slice(0, 6000));
chrome?.kill(); process.exit(code);
