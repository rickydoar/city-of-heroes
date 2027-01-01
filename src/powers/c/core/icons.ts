const G: Record<string, string> = {
  fire: 'M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 3 3 5 1-3 2-6 1-10z',
  ice: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 3 3-3M9 20l3-3 3 3',
  bolt: 'M13 2L4 14h7l-1 8 10-13h-7z',
  fist: 'M6 11V7a1.5 1.5 0 0 1 3 0V6a1.5 1.5 0 0 1 3 0v0a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v6c0 4-2 7-6 7s-7-3-7-6v-2a2 2 0 0 1 4 0h4',
  wing: 'M3 20C5 10 11 4 21 3c-1 4-3 6-6 7 2 0 3 0 4 1-2 3-4 4-7 4 1 1 2 1 3 2-4 2-8 3-12 3z',
  shield: 'M12 2l8 3v6c0 5-3 9-8 11-5-2-8-6-8-11V5z',
  burst: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5L19 19M19 5l-3.5 3.5M8.5 15.5L5 19',
  ring: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  breath: 'M3 12h4M7 12l14-7M7 12l14 7M7 12h14M14 8.5c1 2 1 5 0 7',
  rain: 'M7 3l-3 7M13 3l-3 7M19 3l-3 7M9 13l-3 7M15 13l-3 7M21 13l-3 7',
  orb: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM8 11a4 4 0 0 1 4-4',
  cloud: 'M7 18a4 4 0 0 1-1-8 6 6 0 0 1 11.5-1A4.5 4.5 0 0 1 17 18z',
  storm: 'M7 14a4 4 0 0 1-1-8 6 6 0 0 1 11.5-1A4 4 0 0 1 18 14M12 11l-3 5h4l-2 6',
  dash: 'M3 8h8M1 12h8M3 16h8M13 5l8 7-8 7',
  heart: 'M12 20S3 14 3 8.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 9 1.5C21 14 12 20 12 20z',
  throw: 'M3 20C5 10 10 6 15 7M14 4l6 1 1 6-6-1z',
  wave: 'M2 15c3-6 5-6 7 0s4 6 7 0 4-6 6-2M2 20h20M6 8c2-3 4-3 6 0',
  vortex: 'M12 12a2 2 0 1 1 2 2 5 5 0 1 1 5-5 8 8 0 0 1-8 8 10 10 0 0 1-9-6',
  up: 'M12 21V4M5 11l7-7 7 7',
  tree: 'M12 2l6 8h-3l5 7h-5v5h-2v-5H6l5-7H6z',
  star: 'M12 2l3 7 7 .6-5.3 4.7L18.2 22 12 18l-6.2 4 1.5-7.7L2 9.6 9 9z',
  meteor: 'M9 11a4.5 4.5 0 1 0 4 4M8 11l9-9M13 16l9-9M12 12l8-8',
};
export function icon(name: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${G[name] ?? G.star}"/></svg>`;
}
