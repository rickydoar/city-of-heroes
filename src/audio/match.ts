// Tolerant name resolution: exact -> alias -> keyword rules -> prefix -> generic fallback.
import { DEFS, getDef, SoundDef } from './library';
import { POWER_IDS } from './ids';

export interface Match { name: string; how: 'exact' | 'alias' | 'keyword' | 'prefix' | 'fallback' }

export function tokenize(s: string): string[] {
  return s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])/).filter((t) => t && !/^\d+$/.test(t));
}

const ALIASES: Record<string, string> = {
  thunder: 'weather.thunder', thunderclap: 'strength.clap', collapse: 'destruction.collapse', whoosh: 'whoosh.medium', swoosh: 'whoosh.medium',
  charge: 'power.charge', chargeup: 'power.charge', 'beam.loop': 'power.beam', beam: 'power.beam', explosion: 'explosion.medium', explode: 'explosion.medium', boom: 'explosion.medium',
  impact: 'impact.medium', hit: 'impact.medium', punch: 'melee.punch', kick: 'melee.kick', throw: 'melee.throw', grab: 'melee.grab', swing: 'melee.swing',
  jump: 'move.jump', land: 'move.land', landing: 'move.land', dodge: 'move.dodge', dash: 'speed.dash', footstep: 'step.concrete', step: 'step.concrete',
  glass: 'destruction.glass', shatter: 'destruction.glass', debris: 'destruction.debris', rubble: 'destruction.debris', crumble: 'destruction.crumble',
  roar: 'monster.medium.roar', 'monster.roar': 'monster.medium.roar', growl: 'monster.medium.growl', levelup: 'ui.levelup', 'level.up': 'ui.levelup',
  'power.chosen': 'ui.powerup', 'power.select': 'ui.powerup', 'power.unlock': 'ui.powerup', powerup: 'player.buff', 'power.up': 'player.buff', 'ui.power': 'ui.powerup',
  wind: 'amb.wind', rain: 'amb.rain', 'ground.slam': 'strength.slam', groundslam: 'strength.slam', slam: 'strength.slam', stomp: 'strength.slam', rumble: 'earth.quake',
  alert: 'ui.warning', pickup: 'ui.reward', sprint: 'whoosh.medium', takeoff: 'flight.takeoff', liftoff: 'flight.takeoff', flamethrower: 'fire.loop', aoe: 'force.burst',
  click: 'ui.click', hover: 'ui.hover', splash: 'world.splash', teleport: 'power.teleport', zap: 'lightning.zap', laser: 'energy.laser',
  shockwave: 'impact.shockwave', sonicboom: 'flight.sonicboom', 'sonic.boom': 'flight.sonicboom', earthquake: 'earth.quake', quake: 'earth.quake',
  'base.melee': 'melee.punch', 'base.throw': 'melee.throw', heal: 'player.heal', shield: 'player.shield', buff: 'player.buff',
};

const table = (m: Record<string, string>) => { const o = new Map<string, string>(); for (const [k, v] of Object.entries(m)) for (const w of v.split(' ')) o.set(w, k); return o; };

const FAMILY = table({
  strength: 'strength strong superstrength might mighty hulk titan muscle brawn brute haymaker thunderclap colossus juggernaut',
  flight: 'flight fly flying soar soaring aerial aero wind gust tornado cyclone hurricane air wings wing jet aviation sky',
  speed: 'speed speedster superspeed haste velocity blitz flurry rush quick fast sonic tachyon time chrono slowmo bullet',
  earth: 'earth rock rocks stone boulder quake earthquake seismic tectonic ground sand mud geo terra landslide stalagmite fissure fault tremor mountain',
  telekinesis: 'telekinesis telekinetic repulse repulsion levitate levitation tk psychic psy psionic psi mind mental kinesis tele',
  gravity: 'gravity grav gravitational singularity vortex well blackhole implosion implode antigrav weightless orbit orbital crush repulsion zero',
  shadow: 'shadow shadows drain siphon lifesteal dark darkness void umbral night nightmare abyss abyssal necrotic necro fear dread gloom black phantom wraith smoke eclipse nether',
  energy: 'energy laser lasers plasma photon photonic light hardlight kineticblast repulsor prism prismatic star cosmic astral arcane cannon ray optic quantum',
  fire: 'fire flamethrower firestorm flame flames flaming fiery inferno burn burning blaze pyro ember magma lava molten combustion incendiary heat napalm phoenix meteor hellfire scorch ignite ignition fireball',
  ice: 'ice icy icicle icicles crystal cold frost frozen freeze freezing cryo glacier glacial chill blizzard snow arctic rime permafrost hail frigid winter absolutezero',
  lightning: 'lightning electric electrical electricity electro shock static thunderbolt volt voltage tesla storm arc chainlightning emp galvanic spark overload thunderstrike fulgurite',
  radiation: 'radiation radioactive rad gamma nuclear nuke atomic isotope fallout geiger irradiate irradiated toxic meltdown uranium cherenkov contamination irradiated ionizing fission fusion',
  physical: 'physical blunt',
  kinetic: 'kinetic concussive concussion',
  force: 'force forcefield',
});
// words that only weakly imply a family (used if nothing stronger matched)
const WEAK_FAMILY = table({ flight: 'air sky sonic', speed: 'fast quick rush time bullet sonic dash blink', earth: 'ground mountain', gravity: 'well orbit orbital crush zero lift', shadow: 'black smoke blink', energy: 'light star ray cannon blast bolt orb pulse beam', fire: 'heat', strength: 'might brute', lightning: 'arc storm overload', radiation: 'toxic' });
for (const k of WEAK_FAMILY.keys()) FAMILY.delete(k);

const ACTION = table({
  ultimate: 'ultimate ult ulti capstone cataclysm apocalypse armageddon supernova omega maximum nuke doomsday judgment cataclysmic wrath',
  loop: 'loop looping sustain sustained channel channeling channelled aura hum drone ambient ambience hold holding idle travel continuous beam stream spray breath field zone tornado vortex whirlwind orbiting trail ongoing persist',
  charge: 'charge charging chargeup windup wind buildup build riser prepare gather inhale telegraph prime aiming channelup',
  burst: 'burst explode explosion exploding explosive nova blast aoe detonate detonation shockwave wave eruption erupt bomb slam quake earthquake heavy big large massive huge mega',
  impact: 'impact hit hits strike smack collide collision land landed contact damage dmg proc tick pop crack shatter splash splat touch bonk',
  cast: 'cast shoot shot launch throw toss hurl release activate use start swing attack bolt projectile missile fire_ spawn summon conjure create apply trigger',
});

// family-specific extras keyed by keyword
const EXTRA: Record<string, Map<string, string>> = {
  strength: table({ slam: 'slam pound stomp smash quake ground', clap: 'clap thunderclap', leap: 'leap jump bound vault', lift: 'lift grab pick pickup carry heave raise', throw: 'throw hurl toss', rip: 'rip tear slab uproot' }),
  flight: table({ takeoff: 'takeoff launch liftoff ascend boost', sonicboom: 'sonicboom mach barrier supersonic boom', dive: 'dive diving plunge descend bomb', gust: 'gust wind push blast', hover: 'hover hovering float' }),
  speed: table({ dash: 'dash blink rush sprint boost dodge evade', flurry: 'flurry barrage hundred rapid multi combo punches', slowmo: 'slowmo slow slowdown bullettime dilation stop', speedup: 'speedup resume unslow accelerate', zip: 'zip zippy pass by afterimage' }),
  earth: table({ quake: 'quake earthquake tremor seismic upheaval fissure', spike: 'spike spikes pillar stalagmite impale erupt', wall: 'wall rampart barrier raise bulwark', crumble: 'crumble shatter break' }),
  telekinesis: table({ grab: 'grab lift levitate catch grip seize pickup', throw: 'throw hurl toss fling launch', push: 'push repulse shove wave repel knockback' }),
  gravity: table({ implode: 'implode implosion collapse compress', well: 'well singularity vortex blackhole hole', crush: 'crush press heavy increase slam', lift: 'lift reverse antigrav float zero weightless repulse' }),
  shadow: table({ teleport: 'teleport step blink portal phase shift vanish meld', drain: 'drain siphon leech lifesteal absorb', fear: 'fear terrify terror dread horror scream' }),
  energy: table({ beam: 'beam ray lance', laser: 'laser lasers rapid minigun repeater', shield: 'shield barrier bubble ward dome', blast: 'blast cannon charged snipe railgun' }),
  fire: table({ ignite: 'ignite ignition kindle light', burn: 'burn burning dot blaze ground patch', explode: 'explode explosion detonate detonation' }),
  ice: table({ shatter: 'shatter break smash brittle', freeze: 'freeze encase prison entomb chill root solidify', spike: 'spike spikes lance spear shard icicle' }),
  lightning: table({ zap: 'zap jolt static spark', strike: 'strike smite thunderbolt sky calldown judgement', chain: 'chain arc arcs fork', shock: 'shock electrocute stun shocked paralysis' }),
  radiation: table({ geiger: 'geiger counter tick', pulse: 'pulse wave emp irradiate', meltdown: 'meltdown nuke detonate' }),
};

const SYNERGIES: Record<string, string> = {
  meteordive: 'strength+flight', magmafists: 'strength+fire', titanform: 'strength+earth', stormrider: 'flight+lightning', blizzardfront: 'flight+ice',
  livinglightning: 'speed+lightning', firetornado: 'speed+fire', phantomrush: 'speed+shadow', volcano: 'earth+fire', tectonicupheaval: 'earth+gravity',
  gammacolossus: 'strength+radiation', starfall: 'flight+energy', orbitalbarrage: 'telekinesis+energy', glacierlancevolley: 'telekinesis+ice',
  teslapuppets: 'telekinesis+lightning', boulderstorm: 'telekinesis+earth', eventhorizon: 'gravity+energy', gammasingularity: 'gravity+radiation',
  orbitbreaker: 'gravity+flight', voidmaw: 'shadow+gravity', nightfall: 'shadow+flight', frozennight: 'shadow+ice', eclipse: 'energy+shadow',
  lightspeedlance: 'energy+speed', thermalshock: 'fire+ice', phoenixwings: 'fire+flight', infernoorbit: 'fire+telekinesis', superconductor: 'ice+lightning',
  permafrost: 'ice+earth', absolutezerodash: 'ice+speed', ionstorm: 'lightning+energy', fulguritefield: 'lightning+earth', meltdown: 'radiation+fire',
  falloutshroud: 'radiation+shadow', isotopeswarm: 'radiation+telekinesis', balllightningwell: 'lightning+gravity',
  supernovaimpact: 'strength+flight+fire', cosmiccollapse: 'telekinesis+gravity+energy', primalcataclysm: 'fire+ice+lightning',
};

type Rule = [string, string | ((h: (w: string) => boolean, size: number) => string)];
const sz = (s: number, ...names: string[]) => names[Math.max(0, Math.min(names.length - 1, s))];

const UI_RULES: Rule[] = [
  ['levelup lvl level ding', 'ui.levelup'],
  ['offer offered offers choices', 'ui.poweroffer'],
  ['powerup unlock unlocked acquire acquired choose chosen granted awaken awakened attune', 'ui.powerup'],
  ['power powers', (h) => (h('hover') ? 'ui.hover' : h('select pick confirm choose') ? 'ui.powerup' : 'ui.poweroffer')],
  ['victory win won triumph', 'ui.victory'],
  ['fail failed failure lose lost defeat', 'ui.quest.fail'],
  ['complete completed completion success succeed accomplished cleared done finish finished', 'ui.quest.complete'],
  ['discover discovered discovery found landmark district', 'ui.discover'],
  ['talent talents skill learn learned upgrade spend purchase buy perk node', 'ui.talent'],
  ['respec refund reset', 'ui.back'],
  ['start started begin accepted accept new', (h) => (h('quest mission challenge event objective task contract') ? 'ui.quest.start' : 'ui.confirm')],
  ['objective progress update updated checkpoint waypoint', 'ui.objective'],
  ['quest mission challenge', 'ui.quest.start'],
  ['reward loot coin coins cash money achievement bonus pickup collect', 'ui.reward'],
  ['xp exp experience points score', 'ui.xp'],
  ['error denied deny invalid insufficient cant cannot locked nope wrong empty unavailable noenergy enough insufficient mana', 'ui.error'],
  ['warning warn alert danger caution', 'ui.warning'],
  ['ready recharged refreshed available', 'ui.ready'],
  ['cooldown', 'ui.error'],
  ['notify notification toast message info ping chime popup hint tip', 'ui.notify'],
  ['hover over focus rollover highlight', 'ui.hover'],
  ['drag', 'ui.drag'],
  ['drop equip slot assign place swap unequip', 'ui.drop'],
  ['confirm accept ok okay yes apply save submit', 'ui.confirm'],
  ['back cancel close exit dismiss return resume unpause', (h) => (h('close exit dismiss') ? 'ui.close' : 'ui.back')],
  ['pause paused', 'ui.pause'],
  ['map', 'ui.map'],
  ['open show menu inventory panel', 'ui.open'],
  ['tab switch page navigate scroll', 'ui.tab'],
  ['countdown tick timer count beep', 'ui.countdown'],
  ['click press select button tap toggle', 'ui.click'],
];

const VOICE = table({
  roar: 'roar aggro alert spot spotted taunt enrage enraged scream yell battlecry howl bellow warcry awaken intro phase appear',
  growl: 'growl idle snarl grunt breathe breath hiss grumble ambient chatter purr moan groan',
  attack: 'attack swing strike lunge leap pounce melee cast shoot',
  hurt: 'hurt pain hit damage damaged flinch stagger wounded ouch yelp injured',
  death: 'death die dies dead dying killed kill defeat defeated ko expire',
});

const SIZE = table({ '0': 'small tiny light minor mini weak soft little quick short low micro', '1': 'medium mid med normal', '2': 'large big heavy hard strong major long high', '3': 'huge massive giant colossal enormous epic mega gigantic catastrophic nuke nuclear max' });

const SURFACE = table({ concrete: 'concrete stone brick asphalt cement wall building pavement', metal: 'metal steel iron car vehicle clang clank armor tin', wood: 'wood wooden crate plank tree', glass: 'glass window crystal', dirt: 'dirt grass sand mud soil ground earth foliage', flesh: 'flesh body meat gore squish', water: 'water splash' });

const MONSTER_WORDS = 'monster monsters enemy enemies creature mob mutant beast kaiju zombie ghoul brute crawler alien demon critter npc foe minion hound spawnling';

function has(set: Set<string>, words: string) { for (const w of words.split(' ')) if (set.has(w)) return true; return false; }

const cache = new Map<string, Match>();

export function resolve(raw: string, wantLoop = false): Match {
  const key = (wantLoop ? '@' : '') + raw;
  let m = cache.get(key);
  if (!m) {
    m = resolveUncached(String(raw ?? ''), wantLoop);
    if (cache.size > 2000) cache.clear();
    cache.set(key, m);
  }
  return m;
}

function kw(name: string): Match { return { name, how: 'keyword' }; }

function resolveUncached(raw: string, wantLoop: boolean): Match {
  const lower = raw.trim().toLowerCase();
  const exact = getDef(lower) ?? getDef(raw);
  if (exact && exact.cat !== 'music') return { name: exact.name, how: 'exact' };
  const toks = tokenize(raw);
  const dotted = toks.join('.');
  if (DEFS.has(dotted) && !dotted.startsWith('mus.')) return { name: dotted, how: 'exact' };
  if (ALIASES[lower] || ALIASES[dotted]) return { name: ALIASES[lower] ?? ALIASES[dotted], how: 'alias' };

  const set = new Set(toks);
  const h = (w: string) => has(set, w);
  const joined = toks.join('');
  let size = -1;
  for (const t of toks) { const s = SIZE.get(t); if (s !== undefined) size = Math.max(size, +s); }
  const S = (d = 1) => (size < 0 ? d : size);

  const r = ((): string | null => {
    // ----- synergies -----
    const isSyn = h('syn syn synergy synergies combo fusion');
    const fams = [...new Set(toks.filter((t) => (POWER_IDS as readonly string[]).includes(t)))];
    for (const [k, v] of Object.entries(SYNERGIES)) {
      if (joined.includes(k) && (isSyn || !['meltdown', 'eclipse', 'permafrost', 'volcano', 'nightfall', 'starfall', 'eventhorizon'].includes(k))) {
        const ids = v.split('+');
        if (wantLoop || h('loop sustain channel aura')) return `${ids[0]}.loop`;
        if (h('impact hit') && !k.includes('impact')) return `${ids[ids.length - 1]}.burst`;
        return `synergy.${v}`;
      }
    }
    if (fams.length >= 2 && raw.includes('+')) return wantLoop ? `${fams[0]}.loop` : `synergy.${fams.slice(0, 3).join('+')}`;
    if (isSyn && !h('melee punch kick')) {
      if (fams.length >= 2) return wantLoop ? `${fams[0]}.loop` : `synergy.${fams.slice(0, 3).join('+')}`;
      if (h('syn synergy synergies')) return wantLoop ? `${fams[0] ?? 'energy'}.loop` : `synergy.${fams[0] ?? 'energy'}+${fams[0] === 'energy' ? 'fire' : 'energy'}`;
    }

    // ----- UI -----
    const uiCtx = h('ui hud menu interface gui sfxui button');
    if (joined.includes('levelup') || joined.includes('lvlup')) return 'ui.levelup';
    if (!uiCtx && h('power') && h('chosen choose select selected unlock unlocked acquired gained granted offered offer pick picked')) return h('offered offer') ? 'ui.poweroffer' : 'ui.powerup';
    if (h('victory') || (h('boss') && h('defeated victory'))) return h('victory') ? 'ui.victory' : 'boss.death';
    if (joined.includes('gameover')) return 'player.death';
    if (uiCtx || h('quest mission challenge objective achievement notify notification toast talent respec hover click')) {
      if (h('boss') && h('warning warn alert incoming spawn spawned appear')) return 'boss.warning';
      for (const [w, out] of UI_RULES) if (h(w)) return typeof out === 'string' ? out : out(h, S());
      if (uiCtx) return 'ui.click';
    }

    // ----- origin -----
    if (h('origin intro accident cutscene cinematic reactor')) {
      if (h('geiger counter tick radiation')) return wantLoop || h('loop') ? 'origin.geiger' : 'radiation.geiger';
      if (h('alarm klaxon siren warning alert')) return 'world.alarm';
      if (h('awaken wake waking rise heartbeat transform transformation aftermath')) return 'origin.awaken';
      if (h('meltdown charge build buildup overload riser countdown critical surge')) return 'origin.meltdown';
      if (h('blast explosion explode boom burst accident flash')) return 'origin.blast';
      if (h('hum drone machine')) return 'world.hum';
      if (h('rumble quake shake')) return 'earth.quake';
    }

    // ----- ambience -----
    if (h('amb ambience ambient ambiance atmosphere background bg env environment') && !toks.some((t) => (POWER_IDS as readonly string[]).includes(t))) {
      const A: [string, string][] = [['foghorn', 'amb.foghorn'], ['gull seagull seagulls gulls', 'amb.gull'], ['bird birds birdsong', 'amb.bird'], ['siren police', 'amb.siren'], ['horn honk', 'amb.horn'], ['bell cablecar', 'amb.cablecar'],
        ['rain storm', 'amb.rain'], ['wind breeze sky altitude', 'amb.wind'], ['bay ocean sea water waves harbor harbour shore beach coast waterfront', 'amb.bay'], ['park forest nature garden', 'amb.park'], ['night crickets', 'amb.night'], ['crowd people market', 'amb.crowd'], ['tension drone ominous dark danger', 'amb.tension'], ['fire burning', 'fire.burn']];
      for (const [w, n] of A) if (h(w)) return n;
      return 'amb.city';
    }

    // ----- bosses & monsters -----
    const isBoss = h('boss kaiju behemoth leviathan worldboss miniboss');
    const isMon = h(MONSTER_WORDS);
    let voice: string | undefined;
    for (const t of toks) { const v = VOICE.get(t); if (v && (!voice || v === 'death' || v === 'hurt')) voice = v; }
    if (isBoss) {
      if (h('warning warn incoming announce spawn spawned appear arriving approach')) return h('roar') ? 'boss.roar' : 'boss.warning';
      if (h('step footstep walk footfall')) return 'step.giant';
      if (h('beam breath laser ray')) return 'boss.beam';
      if (h('charge charging windup telegraph prepare inhale gather')) return 'boss.charge';
      if (h('slam stomp smash pound quake shockwave impact land crash')) return 'boss.slam';
      if (voice) return `boss.${voice}`;
      if (h('screech shriek')) return 'boss.roar';
      if (!toks.some((t) => FAMILY.has(t))) return 'boss.roar';
    }
    if (h('civilian civ pedestrian crowd bystander people human person')) {
      if (h('cheer cheers hooray celebrate applause yay thanks')) return 'civilian.cheer';
      if (h('murmur chatter crowd ambience talk') && !h('scream panic')) return 'amb.crowd';
      return 'civilian.scream';
    }
    if (isMon) {
      if (h('spit spew lob shoot projectile glob vomit launch')) return 'monster.spit';
      if (h('splat acid goo slime splash burst explode pop')) return h('explode explosion burst') ? 'explosion.small' : 'monster.splat';
      if (h('claw claws slash scratch swipe rake')) return 'monster.claw';
      if (h('bite chomp snap jaws')) return 'monster.bite';
      if (h('wing wings flap flutter')) return 'monster.wings';
      if (h('step footstep stomp walk footfall')) return 'step.giant';
      if (h('slam smash pound quake')) return 'impact.heavy';
      if (h('spawn spawned emerge summon burrow')) return 'monster.spawn';
      if (h('screech shriek shrieks squeal')) return 'monster.screech';
      const fam = toks.map((t) => FAMILY.get(t)).find(Boolean);
      if (fam && !voice) { /* fall through to family */ }
      else {
        let b = 'medium';
        if (h('fly flying flyer flier winged bat bird wasp drone aerial moth gargoyle')) b = 'flyer';
        else if (size === 0 || h('crawler critter swarm swarmer imp rat spider skitterling minion runt spawnling dog hound')) b = 'small';
        else if (size >= 2 || h('brute tank hulk ogre golem elite behemoth juggernaut charger crusher')) b = 'large';
        return `monster.${b}.${voice ?? 'growl'}`;
      }
    }

    // ----- player -----
    if (h('player hero self')) {
      if (h('death die dead died')) return 'player.death';
      if (h('respawn revive revived')) return 'player.respawn';
      if (h('hurt pain damage damaged ouch injured')) return 'player.hurt';
      if (h('heartbeat lowhealth pulse')) return 'player.heartbeat';
    }

    // ----- specific named phenomena -----
    if (joined.includes('sonicboom') || h('mach supersonic')) return 'flight.sonicboom';
    if (joined.includes('thunderclap')) return 'strength.clap';
    if (h('slam pound stomp') && toks.every((t) => SIZE.has(t) || has(new Set([t]), 'ground slam pound stomp attack super hero player'))) return 'strength.slam';
    if (h('thunder') && !h('cast loop')) return h('distant far rumble roll') ? 'weather.thunder.distant' : 'weather.thunder';

    // ----- families -----
    let fam: string | undefined;
    let famTok = '';
    for (const t of toks) if ((POWER_IDS as readonly string[]).includes(t)) { fam = t; famTok = t; break; }
    if (!fam) for (const t of toks) { const f = FAMILY.get(t); if (f && !(['physical', 'kinetic', 'force'].includes(f) && toks.some((x) => FAMILY.has(x) && !['physical', 'kinetic', 'force'].includes(FAMILY.get(x)!)))) { fam = f; famTok = t; break; } }
    // 'fire' as a verb after another noun: 'gun.fire', 'cannon fire'
    if (fam === 'fire' && famTok === 'fire' && toks[0] !== 'fire' && h('gun cannon turret weapon rifle shoot missile rocket blaster')) fam = undefined;
    if (!fam && !h('explosion explode impact hit whoosh step footstep land landing debris collapse glass punch kick throw melee jump dodge')) {
      for (const t of toks) { const f = WEAK_FAMILY.get(t); if (f) { if (t === 'beam' || t === 'blast' || t === 'bolt' || t === 'pulse' || t === 'dash' || t === 'blink' || t === 'lift' || t === 'ground' || t === 'fast' || t === 'quick') continue; fam = f; famTok = t; break; } }
    }
    // destruction words beat weak earth/physical matches
    if (fam && (fam === 'earth' || fam === 'physical') && h('building collapse debris rubble destruction destroy destroyed concrete') && toks[0] !== 'earth') fam = undefined;

    if (fam) {
      const rest = toks.filter((t) => t !== famTok || toks.indexOf(t) !== toks.lastIndexOf(t));
      const acts = new Set(rest.map((t) => ACTION.get(t)).filter(Boolean) as string[]);
      if (wantLoop) {
        const ex = rest.map((t) => EXTRA[fam!]?.get(t)).find((e) => e && DEFS.get(`${fam}.${e}`)?.loop);
        return ex ? `${fam}.${ex}` : `${fam}.loop`;
      }
      if (acts.has('ultimate')) return `${fam}.ultimate`;
      if (h('loop looping sustain sustained channel channeling aura')) {
        const ex = rest.map((t) => EXTRA[fam!]?.get(t)).find((e) => e && DEFS.get(`${fam}.${e}`)?.loop);
        return ex ? `${fam}.${ex}` : `${fam}.loop`;
      }
      const exMap = EXTRA[fam];
      if (exMap) {
        // the family word itself can name an extra ('earthquake', 'implosion', 'meltdown')
        const cand = [...rest, ...(famTok !== fam ? [famTok] : [])];
        for (const t of cand) {
          const ex = exMap.get(t);
          if (!ex) continue;
          const d = DEFS.get(`${fam}.${ex}`)!;
          if (acts.has('charge') && !h('charged')) break;
          if (acts.has('impact') && (d.cat === 'cast' || d.cat === 'whoosh' || d.cat === 'move' || d.loop) && !ACTION.get(t)) return `${fam}.impact`;
          if (acts.has('impact') && d.loop) return `${fam}.impact`;
          return d.name;
        }
      }
      if (acts.has('charge')) return `${fam}.charge`;
      if (acts.has('loop')) return `${fam}.loop`;
      if (h('punch kick melee jab')) return `${fam}.impact`;
      if (fam === 'force' && h('push shove repel knockback')) return 'telekinesis.push';
      if (h('flamethrower') || (famTok === 'meteor' && acts.has('impact'))) return famTok === 'meteor' ? 'fire.burst' : 'fire.loop';
      if (acts.has('burst')) return `${fam}.burst`;
      if (acts.has('impact')) return `${fam}.impact`;
      if (h('shield barrier ward armor bubble dome protect')) return fam === 'energy' ? 'energy.shield' : `${fam}.cast`;
      if (h('heal regen mend')) return 'player.heal';
      if (h('teleport blink warp portal recall')) return fam === 'speed' ? 'speed.dash' : fam === 'shadow' ? 'shadow.teleport' : 'power.teleport';
      if (h('dash rush leap jump boost sprint lunge')) return fam === 'speed' ? 'speed.dash' : fam === 'strength' ? 'strength.leap' : `${fam}.cast`;
      if (h('transform transformation form mode ascend overdrive rage empower')) return `${fam}.burst`;
      if (h('rain storm barrage volley cataclysm tempest prison eruption maelstrom tsunami') || (toks.length === 1 && h('meteor inferno blizzard singularity supernova'))) return `${fam}.burst`;
      return `${fam}.cast`;
    }

    // ----- destruction & explosions -----
    if (h('collapse collapsing topple toppling demolish demolition') || (h('building tower structure') && h('destroy destroyed destruction fall down break'))) return S(2) <= 1 || h('partial part floor section chunk') ? 'destruction.collapse.small' : 'destruction.collapse';
    if (h('glass window windows pane shatter shattering shards') && !h('crack')) return S() >= 2 ? 'destruction.glass.large' : h('hit impact') ? 'impact.glass' : 'destruction.glass';
    if (h('car vehicle truck bus taxi van') && h('explode explosion destroyed destroy destruction boom blast')) return 'destruction.vehicle';
    if (h('explosion explode exploding explosive boom blast detonate detonation kaboom bomb grenade dynamite firework bang nuke')) {
      if (h('distant far')) return 'explosion.distant';
      if (h('debris')) return 'explosion.debris';
      return sz(S(), 'explosion.small', 'explosion.medium', 'explosion.large', 'explosion.huge');
    }
    if (h('shockwave shockwaves tremor')) return 'impact.shockwave';
    if (h('debris rubble pebbles gravel scatter fragments chunks')) return S() === 0 ? 'destruction.debris.light' : 'destruction.debris';
    if (h('crumble crumbling')) return 'destruction.crumble';
    if (h('crack cracking fracture crunch')) return h('glass') ? 'impact.glass' : 'destruction.crack';
    if (h('destroy destroyed destruction break breaking broken wreck splinter snap crumple bust') && !h('shield')) {
      if (h('tree')) return 'destruction.tree';
      if (h('wood wooden crate splinter fence bench plank')) return 'destruction.wood';
      if (h('metal steel car pole lamppost sign crumple')) return 'destruction.metal';
      if (h('wall concrete brick building part chunk')) return 'destruction.crumble';
      if (h('ground crater asphalt road street')) return 'destruction.ground';
      return 'destruction.prop';
    }
    if (h('crater')) return 'destruction.ground';
    if (h('tree') && h('fall falling falls timber')) return 'destruction.tree';
    if (h('splinter')) return 'destruction.wood';
    if (h('crumple wreck crash carcrash')) return 'destruction.metal';

    // ----- movement -----
    if (h('step steps footstep footsteps footfall walk walking run running stride')) {
      if (S() >= 2 || h('stomp')) return 'step.giant';
      for (const [w, s] of [['grass foliage leaves', 'grass'], ['dirt sand gravel mud soil', 'dirt'], ['metal steel grate', 'metal'], ['wood wooden pier dock boardwalk', 'wood'], ['water puddle wet splash', 'water']]) if (h(w)) return `step.${s}`;
      return 'step.concrete';
    }
    if (h('land landing landed touchdown')) return h('hero superhero super meteor') || S(0) >= 3 ? 'move.land.hero' : S(0) === 2 ? 'move.land.heavy' : 'move.land';
    if (h('jump leap hop vault mantle climb')) return h('super') || S() >= 2 ? 'strength.leap' : 'move.jump';
    if (h('dodge roll evade sidestep')) return 'move.dodge';
    if (h('dash rush lunge')) return 'speed.dash';
    if (h('teleport blink warp portal phase')) return 'power.teleport';

    // ----- melee -----
    const heavy = S() >= 2 || h('super power charged uppercut haymaker');
    if (h('finisher ko knockout')) return 'melee.finisher';
    if (h('crit critical weakpoint weakness effective')) return 'melee.crit';
    if (h('resist resisted immune deflect ineffective')) return 'melee.resist';
    if (h('hitmarker marker')) return 'melee.hitmarker';
    if (h('block blocked parry guard')) return 'melee.block';
    if (h('swing swish miss swipe slash')) return heavy || h('kick') ? 'melee.swing.heavy' : 'melee.swing';
    if (h('kick roundhouse knee')) return heavy ? 'melee.kick.heavy' : 'melee.kick';
    if (h('punch jab hook uppercut haymaker smack slap biff melee fist beat combo attack')) return heavy ? 'melee.punch.heavy' : 'melee.punch';
    if (h('grab pickup pick lift carry catch hold')) return heavy || h('car vehicle') ? 'strength.lift' : 'melee.grab';
    if (h('throw toss hurl fling lob chuck')) return heavy || h('car vehicle') ? 'melee.throw.heavy' : 'melee.throw';

    // ----- whoosh -----
    if (h('flyby passby bypass pass')) return 'whoosh.flyby';
    if (h('whoosh woosh whooshes swoosh swish swosh whiff fwoosh air zoom')) return sz(S(), 'whoosh.small', 'whoosh.medium', 'whoosh.large');

    // ----- generic impacts -----
    if (h('impact hit thud thump collide collision bonk bump slam stomp pound smash strike damage dmg clang clank knock drop')) {
      if (h('slam stomp pound smash quake')) return S(2) >= 3 ? 'impact.huge' : S(2) >= 2 ? 'strength.slam' : 'impact.heavy';
      for (const t of toks) { const s = SURFACE.get(t); if (s) return `impact.${s}`; }
      return sz(S(), 'impact.light', 'impact.medium', 'impact.heavy', 'impact.huge');
    }

    // ----- generic powers -----
    if (h('ultimate ult capstone supernova cataclysm')) return 'energy.ultimate';
    if (h('charge charging chargeup windup buildup gather')) return 'power.charge';
    if (h('riser rise swell build')) return 'power.riser';
    if (h('beam ray')) return 'power.beam';
    if (h('bolt orb projectile missile rocket shoot shot launch fire cannon turret arrow dart spit')) return h('spit') ? 'monster.spit' : 'power.projectile';
    if (h('heal healing regen regenerate restore recover')) return 'player.heal';
    if (h('shield barrier ward bubble protect armor invulnerable')) return 'player.shield';
    if (h('buff empower powerup enrage rage overcharge boost')) return 'player.buff';
    if (h('transform transformation morph form')) return 'player.transform';
    if (h('heartbeat lowhealth')) return 'player.heartbeat';
    if (h('respawn revive')) return 'player.respawn';
    if (h('hurt pain ouch')) return 'player.hurt';

    // ----- bare creature / world -----
    if (h('screech shriek')) return 'monster.screech';
    if (h('scream panic yell')) return 'civilian.scream';
    if (h('cheer cheers applause celebrate')) return 'civilian.cheer';
    if (voice && !h('cast')) return `monster.${sz(S(), 'small', 'medium', 'large')}.${voice}`;
    if (h('claw claws scratch')) return 'monster.claw';
    if (h('bite chomp')) return 'monster.bite';
    if (h('splat squish goo slime acid')) return 'monster.splat';
    if (h('flap wings')) return 'monster.wings';
    if (h('spawn emerge summon')) return 'monster.spawn';

    if (h('car') && h('alarm')) return 'world.caralarm';
    if (joined.includes('caralarm')) return 'world.caralarm';
    const W: [string, string][] = [
      ['foghorn fog', 'amb.foghorn'], ['gull gulls seagull seagulls', 'amb.gull'], ['bird birds chirp birdsong', 'amb.bird'], ['sealion sealions seal seals barking', 'amb.sealion'],
      ['cablecar tram trolley bell chime', 'amb.cablecar'], ['buoy', 'amb.buoy'], ['dog bark', 'amb.dog'], ['ship boat ferry', 'amb.shiphorn'],
      ['siren police ambulance', wantLoop || h('loop') ? 'world.siren' : 'amb.siren'], ['alarm klaxon', 'world.alarm'], ['horn honk honking', 'amb.horn'],
      ['engine motor rev truck drive', 'world.engine'], ['skid brake tires tire drift', 'world.skid'], ['splash water plop', 'world.splash'],
      ['steam hiss gas vent hydrant spray', 'world.steam'], ['spark sparks fizz short circuit', 'world.sparks'], ['hum machine machinery generator buzz', 'world.hum'],
      ['door gate hatch', 'world.door'], ['helicopter heli chopper rotor', 'world.helicopter'], ['rain rainfall', 'amb.rain'],
      ['waves ocean sea bay shore surf harbor', 'amb.bay'], ['wind breeze', 'amb.wind'], ['city traffic street urban', 'amb.city'], ['night crickets', 'amb.night'],
      ['park forest nature leaves', 'amb.park'], ['drone ominous tension', 'amb.tension'], ['crowd murmur', 'amb.crowd'],
      ['cast spell ability magic power activate', 'energy.cast'], ['aura loop sustain channel', 'power.beam'], ['burst nova pulse wave aoe push repel knockback gust', 'force.burst'], ['sprint run boost', 'whoosh.medium'], ['takeoff liftoff', 'flight.takeoff'], ['fall falling drop', 'impact.medium'],
      ['clang clank metal', 'impact.metal'], ['wood', 'impact.wood'], ['rumble shake', 'earth.quake'],
    ];
    for (const [w, n] of W) if (h(w)) return n;
    for (const [w, out] of UI_RULES) if (h(w)) return typeof out === 'string' ? out : out(h, S());
    return null;
  })();
  if (r && getDef(r)) return kw(r);

  // ----- substring / prefix fallback -----
  for (const [k, f] of FAMILY) if (k.length >= 4 && joined.includes(k)) return { name: `${f}.${wantLoop ? 'loop' : /impact|hit/.test(joined) ? 'impact' : /explo|blast|burst/.test(joined) ? 'burst' : 'cast'}`, how: 'prefix' };
  const SUB: [RegExp, string][] = [[/explo|boom|blast/, 'explosion.medium'], [/collaps/, 'destruction.collapse'], [/whoosh|swoosh|swish/, 'whoosh.medium'], [/impact|hit|smash|crash|thud/, 'impact.medium'], [/punch/, 'melee.punch'], [/roar|growl/, 'monster.medium.roar'], [/step/, 'step.concrete'], [/glass|shatter/, 'destruction.glass'], [/charge/, 'power.charge'], [/click|button/, 'ui.click'], [/debris|rubble/, 'destruction.debris']];
  for (const [re, n] of SUB) if (re.test(joined)) return { name: n, how: 'prefix' };
  if (toks[0]) for (const d of DEFS.values()) if (d.cat !== 'music' && d.name.startsWith(toks[0] + '.')) return { name: d.name, how: 'prefix' };

  return { name: wantLoop || h('loop') ? 'power.beam' : 'impact.medium', how: 'fallback' };
}

export function resolveDef(name: string, loop = false): { def: SoundDef; match: Match } {
  const match = resolve(name, loop);
  return { def: getDef(match.name)!, match };
}
