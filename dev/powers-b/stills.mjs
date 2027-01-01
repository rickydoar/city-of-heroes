// node dev/powers-b/capture.mjs dev/powers-b/stills.mjs <out> ; SHOTS=name[:t],...
export default async ({ ev, shot }) => {
  const all = await ev(() => window.__game.shots);
  for (const spec of (process.env.SHOTS ?? Object.keys(all).join(',')).split(',')) {
    const [name, t] = spec.split(':');
    await ev((n, s) => { window.__game.scene(n, false); window.__game.advance(s, 20); }, name, +(t ?? all[name].still));
    await shot(spec.replace(':', '_'));
  }
};
