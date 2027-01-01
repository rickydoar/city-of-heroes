import { GLYPHS, THEMES } from './glyphs';

// Thin 24x24 line icons for interface chrome.
const P: Record<string, string> = {
  lock: 'M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 017 0V11',
  check: 'M5 12.5l4.5 4.5L19 7',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 12m-9 0a9 9 0 1018 0 9 9 0 10-18 0M12 7v5l3 2',
  search: 'M11 11m-6 0a6 6 0 1012 0 6 6 0 10-12 0M20 20l-4.5-4.5',
  key: 'M3 7h18v10H3zM7 11h.1M11 11h.1M15 11h.1M8 14h8',
  reset: 'M4 12a8 8 0 108-8H8M11 1L8 4l3 3',
  question: 'M9 9a3 3 0 115 2.2c-1.2.8-2 1.5-2 3M12 18v.1',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  locate: 'M12 12m-7 0a7 7 0 1014 0 7 7 0 10-14 0M12 2v5M12 17v5M2 12h5M17 12h5',
  chevron: 'M9 5l7 7-7 7',
};
export const icon = (name: string, cls = '') => P[name]
  ? `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square">${`<path d="${P[name]}"/>`}</svg>`
  : `<svg class="ic fill ${cls}" viewBox="0 0 512 512" fill="currentColor"><path d="${GLYPHS[name] ?? GLYPHS.burst}"/></svg>`;
export const hasIcon = (n: string) => n in P || n in GLYPHS;

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const WORDS: [RegExp, string][] = [
  [/meteor|comet/, 'meteor'], [/tornado|cyclone|vortex|whirl/, 'tornado'], [/volcan|magma|lava/, 'volcano'], [/heal|mend|recover/, 'heal'], [/regenerat|second wind/, 'regen'],
  [/time|slow motion|rewind|cooldown/, 'time'], [/wall|barrier|bulwark/, 'wall'], [/spike|stalag/, 'spikes'], [/chain|ricochet|arc(s)? to/, 'chain'], [/clone|decoy|afterimage|twin|mirage|double/, 'clone'],
  [/reflect|return fire|catch/, 'reflect'], [/storm|tempest|thunder/, 'storm'], [/portal|teleport|blink|rift/, 'portal'], [/invisib|stealth|vanish|cloak/, 'cloak'],
  [/rage|fury|berserk|frenzy/, 'rage'], [/armou?r|plating|skin/, 'armor'], [/mark|reveal|sense/, 'mark'], [/pull|attract|drag|vacuum/, 'pull'], [/shatter|shard|fragment|shrapnel/, 'shards'],
  [/rain|hail|barrage|volley/, 'rain'], [/glide|soar|wings/, 'wings2'], [/dash|rush|lunge/, 'dash'], [/charge through|trample|ram\b|bull/, 'charge'], [/clap|shockwave|sonic|roar/, 'clap'],
  [/trap|snare|root|pin/, 'trap'], [/summon|minion|ally|allies/, 'summon'], [/drain|leech|siphon|lifesteal/, 'lifesteal'], [/counter|parry|retaliat|when (you are )?(hit|struck)/, 'counter'],
  [/transform|form\b|avatar|ascend/, 'transform'], [/stomp|slam|quake|crater|landing/, 'stomp'], [/kick/, 'kick'], [/leap|jump/, 'leap'], [/beam|ray|lance|laser/, 'beam'], [/nova|explo|burst|detonat|blast/, 'nova'], [/grab|seize|grip|grasp/, 'grab'],
];
/** Pick a fitting glyph for content that ships without an icon. */
export function glyphFor(name: string, desc: string, theme: string, kind?: string): string {
  const n = name.toLowerCase(), set = THEMES[theme] ?? THEMES.energy, hsh = hash(name);
  for (const [re, g] of WORDS) if (re.test(n)) return g;
  if (kind && ['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense'].includes(kind) && hsh % 3 === 0) return kind;
  if (hsh % 2) for (const [re, g] of WORDS) if (re.test(desc.toLowerCase())) return g;
  return set[hsh % set.length];
}
const BEASTS: [RegExp, string][] = [[/crab|crustac|lobster|shrimp|barnacle/, 'm_crab'], [/spider|arachn|widow/, 'm_spider'], [/hound|wolf|\bdog|stalker|jackal/, 'm_hound'], [/golem|colossus|construct|\brock|stone|crystal/, 'm_golem'], [/robot|mech|drone|sentinel/, 'm_robot'],
  [/leech|parasit|brain|\bmind|psych|squid|octo|tentacle|kraken/, 'm_leech'], [/worm|\beel|serpent|snake|lizard|reptil|croc|saur|raptor lizard/, 'm_worm'], [/shark|fish|angler/, 'm_fish'], [/wisp|wraith|ghost|shade|phantom|spectre|spirit/, 'm_ghost'], [/spit|ooze|slime|blob|acid|bile/, 'm_spitter'],
  [/siren|harpy|banshee/, 'm_siren'], [/seraph|angel|gargoyle|bat\b|wing/, 'm_seraph'], [/bird|\bcrow|raven|gull|hawk|raptor|avian|vulture/, 'm_bird'], [/\btree|\bvine|plant|\broot|thorn|bloom|spore|fung|myco|shroom/, 'm_plant'], [/\bbug|beetle|insect|wasp|mantis|\bmite|locust|hornet|ant\b/, 'm_bug'], [/\beye\b|watcher|\bseer/, 'm_eye'],
  [/zombie|ghoul|husk|shambler|infected|thrall/, 'm_zombie'], [/brut|ogre|hulk|troll|bruiser|\btank|gorilla|bear\b/, 'm_brute'], [/titan|leviathan|behemoth|kaiju/, 'm_titan'], [/warden|knight|guard/, 'm_warden']];
export function beastGlyph(text: string, boss: boolean, desc = '') {
  for (const t of [text.toLowerCase(), desc.toLowerCase()]) for (const [re, g] of BEASTS) if (re.test(t)) return g; return boss ? 'm_boss' : 'm_default'; }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Render an icon supplied by another module: inline SVG, bare path markup, URL, or a short glyph. */
export function anyIcon(src: string | undefined, fallback = 'burst'): string {
  const s = (src ?? '').trim();
  if (!s) return icon(fallback);
  if (s.startsWith('<svg')) {
    let out = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
    const head = out.slice(0, out.indexOf('>'));
    let add = ' class="ic"';
    if (!/viewBox/i.test(head)) add += ' viewBox="0 0 24 24"';
    if (!/fill=/.test(head)) add += ' fill="none"';
    if (!/stroke=/.test(head) && !/fill="(?!none)/.test(head)) add += ' stroke="currentColor"';
    if (!/stroke-width/.test(head)) add += ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
    return '<svg' + add + out.slice(4).replace(/^(<svg[^>]*?)\s(width|height)="[^"]*"/, '$1').replace(/^(<svg[^>]*?)\s(width|height)="[^"]*"/, '$1');
  }
  if (s.startsWith('<')) return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${s}</svg>`;
  if (/^(data:|https?:|blob:|\.{0,2}\/)/.test(s) || /\.(png|svg|webp|jpe?g)$/i.test(s)) return `<img class="ic" src="${esc(s)}" alt="" draggable="false">`;
  if (/^M\s?-?[\d.]/i.test(s) && s.length > 8) return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${esc(s)}"/></svg>`;
  if (hasIcon(s)) return icon(s);
  if ([...s].length <= 2) return `<span class="ic glyph">${esc(s)}</span>`;
  return icon(fallback);
}

/** One consistent emblem family for the twelve known powers. */
export const emblem = (d: { id: string; icon?: string }) => (GLYPHS[d.id] ? icon(d.id) : anyIcon(d.icon, 'burst'));
