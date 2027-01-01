import { getDef, renderFull } from './library';
import { setPack } from './samples';

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

self.onmessage = (e: MessageEvent) => {
  const { name, v, pack } = e.data;
  if (pack) { setPack(pack, e.data.ch, e.data.sr); return; }
  try {
    const d = getDef(name);
    if (!d) { post({ name, v, error: 'unknown' }); return; }
    const { r, mixed } = renderFull(d, v);
    post({ name, v, sr: r.sr, ch: r.ch, mixed }, r.ch.map((c) => c.buffer as ArrayBuffer));
  } catch (err) {
    post({ name, v, error: String(err) });
  }
};
