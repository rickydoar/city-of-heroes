// Run inside the real engine:
// PAGE='/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&level=60&powers=strength' URL=http://127.0.0.1:5190 \
//   MODE=test|city|shots IDS=strength.slam@0.5,... node dev/powers-a/capture.mjs dev/powers-a/shots/engine.mjs 1280 720 '&quality=medium'
import { writeFileSync, mkdirSync } from 'node:fs';

export default async ({ ev }) => {
  await ev(`import('/dev/powers-a/engine-driver.ts').then(() => __a.ready())`);
  const ids = process.env.IDS ? process.env.IDS.split(',') : await ev('__a.ids()');
  if (process.env.MODE === 'shots') {
    const out = process.env.OUT ?? '/tmp/eng-shots'; mkdirSync(out, { recursive: true });
    await ev(`__game.render.setPreset('${process.env.PRESET ?? 'golden'}'); __game.render.aimSun(${process.env.SUN ?? 230});`);
    for (const spec of ids) {
      const [id, t] = spec.split('@'), t0 = Date.now();
      const img = await ev(`__a.shoot('${id}', ${t ?? 'undefined'}, ${process.env.PTS ?? 16})`);
      writeFileSync(`${out}/${spec.replace('@', '_')}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
      console.log(spec, Date.now() - t0, 'ms');
    }
  } else if (process.env.MODE === 'city') {
    await ev('__a.go(575.4, -455.1, 674.2, -470.6)');
    console.log(JSON.stringify(await ev('__a.cityChecks()'), null, 1));
  } else {
    if (await ev('!!__a.W.settle')) await ev('__a.go(1117, -104, 1047, -175)');
    console.log(JSON.stringify(await ev('__a.checks()')));
    for (const id of ids) console.log(JSON.stringify(await ev(`__a.exercise('${id}')`)));
  }
  console.log('engine errors:', JSON.stringify(await ev('__game.errors?.()')));
};
