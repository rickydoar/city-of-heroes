// Stroke icons, 24x24.
const G: Record<string, string> = {
  fist: 'M7 11V7a1.5 1.5 0 013 0V6a1.5 1.5 0 013 0v.5a1.5 1.5 0 013 0V8a1.5 1.5 0 013 0v6a7 7 0 01-7 7h-1a6 6 0 01-6-6v-3a2 2 0 012-1zm3-4v4m3-4.5V11m3-3v3M5 13h6',
  quake: 'M2 17h6l2-4 3 7 2-5 2 2h5M12 3v7M8 6l4 4 4-4',
  clap: 'M9 5v14M15 5v14M5 8c-2 2-2 6 0 8M19 8c2 2 2 6 0 8M12 2v2M12 20v2',
  charge: 'M3 7h7M2 12h9M3 17h7M13 5l8 7-8 7',
  rage: 'M12 2c1 5 6 7 6 13a6 6 0 01-12 0c0-3 2-4 2-7 2 1 3 3 3 5 1-3 0-7 1-11z',
  jump: 'M4 20c2-12 8-16 14-12M14 6l4 2-2 4M3 20h5',
  shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  throw: 'M15 4l5 2-1 5-5-2zM3 20c2-6 6-9 10-10M4 14l3-3',
  wing: 'M3 18C5 9 12 4 21 4c-1 4-4 6-7 7 2 0 4 0 5 1-2 3-5 4-8 4 1 1 2 1 3 2-3 2-7 2-11 0z',
  dive: 'M12 3v14M6 12l6 6 6-6M4 21h16',
  boom: 'M12 9a3 3 0 100 6 3 3 0 000-6zM6 6a8.5 8.5 0 000 12M18 6a8.5 8.5 0 010 12M3 3a13 13 0 000 18M21 3a13 13 0 010 18',
  bolt: 'M13 2L5 14h6l-1 8 9-13h-6z',
  tornado: 'M3 4h18M5 8h14M7 12h10M10 16h6M11 20h3',
  spike: 'M2 20h20M5 20l3-10 3 10M9 20l4-17 4 17M15 20l3-8 2 8',
  star: 'M12 2l3 7 7 .5-5.500 4.500 2 7.500-6.500-4-6.500 4 2-7.500L2 9.500 9 9z',
  meteor: 'M9 11a4.500 4.500 0 100 9 4.500 4.500 0 000-9zM10 10l9-8M13 13l9-8M14 17l7-6',
  mountain: 'M2 20l7-13 4 6 3-4 6 11zM7 11l2 2 2-2',
  snow: 'M12 2v20M3.500 7l17 10M3.500 17l17-10M9 4l3 3 3-3M9 20l3-3 3 3',
  rad: 'M12 10a2 2 0 100 4 2 2 0 000-4zM10 8.500L7 3.500a10 10 0 0110 0l-3 5M8 13l-6 1a10 10 0 005 7l3-5M16 13l6 1a10 10 0 01-5 7l-3-5',
  burst: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.500 3.500M15.500 15.500L19 19M19 5l-3.500 3.500M8.500 15.500L5 19',
  crown: 'M3 8l5 4 4-7 4 7 5-4-2 11H5z',
};
export const icon = (k: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${(G[k] ?? G.burst).replace(/(\.\d)00/g, '$1')}"/></svg>`;
