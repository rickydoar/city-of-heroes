// Bundles a TypeScript tool with rolldown (shipped with Vite) and runs it in Node.
import { rolldown } from 'rolldown';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [tool, ...rest] = process.argv.slice(2);
const input = fileURLToPath(new URL(`./${tool}.ts`, import.meta.url));
const file = join(tmpdir(), `audio-tool-${tool}-${process.pid}.mjs`);
const bundle = await rolldown({ input, platform: 'node', resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } }, logLevel: 'silent' });
await bundle.write({ file, format: 'esm' });
globalThis.__audioTool = {
  args: rest,
  write(path, data) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); },
  pcm(path, sr, ch) {
    const b = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', String(ch), '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
    const all = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    return Array.from({ length: ch }, (_, c) => Float32Array.from({ length: all.length / ch }, (_, i) => all[i * ch + c]));
  },
  fail() { process.exitCode = 1; },
};
await import(pathToFileURL(file).href);
