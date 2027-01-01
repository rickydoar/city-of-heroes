import type { ActKind } from './activities';
import type { FamilyId } from './families';
import type { Line } from './overlay';

export const CAST = {
  okafor: { who: 'Dr. Ife Okafor', color: '#e9b872', radio: true },
  reyes: { who: 'Capt. Dana Reyes, SFPD', color: '#8fc0f0', radio: true },
  june: { who: 'June Park', color: '#c8b6f0', radio: true },
  voss: { who: 'Dr. Mara Voss', color: '#8fd0e8', radio: true },
} as const;
type Who = keyof typeof CAST;
export type Say = [Who, string];
export const lines = (s: Say[] = []): Line[] => s.map(([w, text]) => ({ ...CAST[w], text }));

export interface Place { name: string; lat: number; lon: number; /** regex for a matching world district, used if the point is unusable */ district?: string }
export interface Step { id: string; title: string; kind: ActKind; level: number; at: Place; family?: FamilyId; count?: number; scale?: number; limit?: number; text: string; brief: Say[]; done: Say[] }
export interface BossDef { kind: string; level: number; name: string; at: Place; radius: number; family: FamilyId; brief: Say[]; engage: Say[]; half: Say[]; done: Say[] }
export interface Chapter { title: string; summary: string; steps: Step[]; boss: BossDef }

const P = (name: string, lat: number, lon: number, district?: string): Place => ({ name, lat, lon, district });

/** `{boss}` in any line is replaced with the boss name from the live catalog. */
export const CHAPTERS: Chapter[] = [
  {
    title: 'Ground Zero', summary: 'The Lantern reactor aboard the R/V Meridian has blown. Animals along the waterfront are changing by the minute.',
    steps: [
      { id: '1a', title: 'First Response', kind: 'clear', level: 1, at: P('the Embarcadero', 37.7945, -122.3935, 'embarcadero'), family: 'beast', count: 1, text: 'Fight off the mutated strays',
        brief: [['okafor', "This is Ife Okafor. I ran containment on the Meridian. Clearly not well enough."], ['okafor', 'Whatever the blast carried is rewriting every animal it touched. There are people trapped just up the promenade.']],
        done: [['okafor', "You actually did it. Okay. Okay, we can work with this."]] },
      { id: '1b', title: 'Ferry Plaza Stand', kind: 'defend', level: 3, at: P('Ferry Plaza', 37.7958, -122.3945, 'embarcadero|financial'), family: 'insect', text: 'Guard the commuters until the ferry docks',
        brief: [['reyes', "Captain Reyes, SFPD. I don't know what you are, but Okafor vouches for you."], ['reyes', 'Last evacuation ferry is inbound to the Ferry Building. Keep those commuters breathing until it docks.']],
        done: [['reyes', "Ferry's away with everyone aboard. Drinks are on the department."]] },
      { id: '1c', title: 'Black Box', kind: 'recover', level: 5, at: P('the Financial District', 37.7935, -122.3990, 'financial'), family: 'beast', count: 4, text: "Recover the Meridian's sample canisters",
        brief: [['june', "It's June. I'm fine, I'm at the newsroom. Halcyon just scrubbed its entire website."], ['june', "The blast threw sample canisters all over downtown. Grab them before Halcyon's cleanup crew does."]],
        done: [['okafor', "These readings aren't from any reactor fuel. This is blood. Something alive was powering Lantern."]] },
      { id: '1d', title: 'Dens on the Waterfront', kind: 'nests', level: 7, at: P('South Beach', 37.7840, -122.3880, 'south beach|rincon'), family: 'beast', count: 3, text: 'Collapse the dens along South Beach',
        brief: [['reyes', 'Coyotes. Big ones. They came down out of the hills and dug in along South Beach.'], ['okafor', 'Collapse their dens and the pack leader will have to show itself.']],
        done: [['reyes', 'That got its attention. Every unit near Rincon Park is reporting the same howl.']] },
    ],
    boss: { kind: 'boss.10', level: 10, name: 'Mangy', at: P('Rincon Park', 37.7925, -122.3915, 'embarcadero|rincon'), radius: 90, family: 'beast',
      brief: [['reyes', "{boss}. Used to be a scrawny coyote stealing sandwiches off the piers. Now it's four meters of muscle."]],
      engage: [['okafor', "It hunts with its pack. Don't let them surround you!"]],
      half: [['reyes', "It's bleeding! Keep the pressure on!"]],
      done: [['reyes', 'The waterfront is ours again.'], ['okafor', 'I found a Halcyon tracking tag in its hide. They knew this could happen.'], ['okafor', 'Your readings are splitting in two. Whatever is in your blood is still changing.']] },
  },
  {
    title: 'Patient Record', summary: 'Halcyon Dynamics has gone dark, and a parasitic growth is spreading through SoMa from one of its clinics.',
    steps: [
      { id: '2a', title: 'Quarantine Line', kind: 'holdout', level: 11, at: P('Union Square', 37.7880, -122.4075, 'union square'), family: 'parasite', count: 3, text: 'Defend the quarantine relay in Union Square',
        brief: [['okafor', "I'm setting up a bio-scanner in Union Square to trace the spread. It needs a few minutes, and it will draw them in."]],
        done: [['okafor', 'Got it. The signal leads south, to a Halcyon wellness clinic in SoMa.']] },
      { id: '2b', title: 'Outbreak in SoMa', kind: 'nests', level: 13, at: P('SoMa', 37.7790, -122.4080, 'soma|south of market'), family: 'parasite', count: 3, text: 'Destroy the growths spreading through SoMa',
        brief: [['june', 'People went into that clinic for free checkups. The ones who came out… brought something with them.']],
        done: [['voss', 'This is Mara Voss. Stop tearing through my research. You have no idea what you are provoking.'], ['okafor', "Mara? We thought you died on the pier."]] },
      { id: '2c', title: 'Grant Avenue Rush', kind: 'rampage', level: 15, at: P('Chinatown', 37.7941, -122.4078, 'chinatown'), family: 'reptile', text: 'Stop the rampage through Chinatown',
        brief: [['reyes', 'Something huge is tearing up Grant Avenue. My barricades lasted nine seconds.']],
        done: [['reyes', 'Chinatown is secure. The herbalists on Stockton want to name a tea after you.']] },
      { id: '2d', title: 'Trial Subjects', kind: 'rescue', level: 17, at: P('North Beach', 37.8003, -122.4100, 'north beach'), family: 'parasite', count: 4, text: 'Rescue the clinic survivors in North Beach',
        brief: [['june', 'I found a list of clinic patients. Some of them are hiding in Washington Square and they are pinned down.']],
        done: [['june', 'They all say the same thing. Two volunteers were exposed together, and walked out as one.']] },
    ],
    boss: { kind: 'boss.20', level: 20, name: 'The Gemini', at: P('Yerba Buena Gardens', 37.7850, -122.4025, 'soma|south of market'), radius: 110, family: 'parasite',
      brief: [['okafor', '{boss} has surfaced in Yerba Buena Gardens. Two people, fused by the parasite.']],
      engage: [['okafor', "There's nothing left to separate. Watch for the bile!"]],
      half: [['voss', 'Do you feel it too? Another gift waking up in you? We are the same experiment.']],
      done: [['okafor', "It's over for them. I'm sorry it had to be this way."], ['june', 'I dug up a Halcyon ship manifest. The Meridian was dredging the ocean floor for months.']] },
  },
  {
    title: 'Under the Streets', summary: 'The infestation has moved into the Muni tunnels, and City Hall has gone silent.',
    steps: [
      { id: '3a', title: 'Tunnel Mouth', kind: 'purge', level: 21, at: P('Nob Hill', 37.7915, -122.4110, 'nob hill'), family: 'insect', text: 'Thin out the swarm pouring out on Nob Hill',
        brief: [['reyes', 'The whole Muni network is crawling. They are boiling up out of the cable car slots on Nob Hill.']],
        done: [['reyes', 'Swarm is broken. Crews are welding the grates shut.']] },
      { id: '3b', title: 'Silk Road', kind: 'hunt', level: 23, at: P('Hayes Valley', 37.7765, -122.4240, 'hayes'), family: 'insect', count: 1, text: 'Track the brood hunter to its lair',
        brief: [['okafor', 'One of the larger hunters is dragging victims back underground. Follow its trail.']],
        done: [['okafor', 'Egg casings everywhere, all from a single mother. A very large mother.']] },
      { id: '3c', title: 'Lab Lockdown', kind: 'recover', level: 25, at: P('Mission Bay', 37.7680, -122.3920, 'mission bay'), family: 'insect', count: 5, text: "Retrieve Halcyon's research drives from Mission Bay",
        brief: [['june', "Halcyon kept a genomics lab in Mission Bay. Their drives are scattered across the campus."]],
        done: [['june', 'Project Lantern, file one: "Specimen Zero." Recovered from the Pacific trench. Longer than a city block. Alive.']] },
      { id: '3d', title: 'Hold the Park', kind: 'defend', level: 27, at: P('Dolores Park', 37.7596, -122.4269, 'mission'), family: 'insect', count: 6, text: 'Protect the shelter camp in Dolores Park',
        brief: [['reyes', 'We moved three hundred people into a shelter camp in Dolores Park and the swarm followed the J-Church tracks down.']],
        done: [['okafor', 'The swarm is retreating toward Civic Center. She is calling them home.']] },
    ],
    boss: { kind: 'boss.30', level: 30, name: 'The Broodmother', at: P('Civic Center Plaza', 37.7795, -122.4175, 'civic'), radius: 140, family: 'insect',
      brief: [['reyes', '{boss} just came up through Civic Center Plaza. Her legs span the whole block.']],
      engage: [['okafor', 'A cellar spider, once. Mind the webs and keep moving!']],
      half: [['reyes', "She's cracking! Pour it on!"]],
      done: [['reyes', 'City Hall is back in business.'], ['voss', 'You keep cutting off symptoms. Specimen Zero is dreaming, and the whole bay dreams with it.']] },
  },
  {
    title: 'Red Tide', summary: 'The bay itself is turning. Things from the deep are hauling themselves onto the northern shore.',
    steps: [
      { id: '4a', title: 'Landfall', kind: 'nests', level: 31, at: P('Marina Green', 37.8060, -122.4390, 'marina'), family: 'marine', count: 4, text: 'Destroy the clutches on Marina Green',
        brief: [['okafor', 'Low tide uncovered thousands of eggs along Marina Green. In an hour they hatch.']],
        done: [['okafor', 'The mutagen in those eggs is identical to the blood in the reactor. It is leaking into the water.']] },
      { id: '4b', title: 'Mayday on the Bay', kind: 'rescue', level: 33, at: P('Fort Mason', 37.8060, -122.4310, 'marina'), family: 'marine', count: 5, text: 'Rescue the stranded crews at Fort Mason',
        brief: [['reyes', 'Coast Guard crews got dragged ashore at Fort Mason. I have no boats left to send.']],
        done: [['reyes', 'Crews are safe. One of them saw an arm thick as a Muni bus pull their cutter under.']] },
      { id: '4c', title: 'Overgrowth', kind: 'purge', level: 35, at: P('Alamo Square', 37.7764, -122.4347, 'haight|alamo|western addition'), family: 'fungal', text: 'Burn back the bloom in Alamo Square',
        brief: [['june', 'Fog carried spores inland overnight. Alamo Square looks like the floor of a rainforest now.']],
        done: [['june', 'The Painted Ladies are still standing. Mostly.']] },
      { id: '4d', title: 'Sonar Net', kind: 'holdout', level: 37, at: P('the Marina seawall', 37.8052, -122.4430, 'marina'), family: 'marine', count: 4, text: 'Protect the sonar relay while it maps the bay',
        brief: [['okafor', 'With this sonar relay I can find where Voss is keeping Specimen Zero. Guard it with everything you have.']],
        done: [['okafor', 'Found a Halcyon pen on the sea floor. It is empty. And something else is surfacing at Aquatic Park.']] },
    ],
    boss: { kind: 'boss.40', level: 40, name: 'Old Ironside', at: P('Aquatic Park', 37.8075, -122.4230, 'wharf|russian hill|marina'), radius: 170, family: 'marine',
      brief: [['reyes', 'Fishermen are calling it {boss}. Thirty meters of octopus, crusted in barnacles and old harpoons.']],
      engage: [['okafor', "Stay clear of those arms. It's soaked through, so electricity will hurt it!"]],
      half: [['reyes', "The tide's turning! Don't stop now!"]],
      done: [['reyes', 'The northern waterfront is clear.'], ['okafor', 'Voss left a second site in the files. A chimera program, out past the park.']] },
  },
  {
    title: 'The Chimera Files', summary: "Halcyon wasn't only studying mutations. In hidden labs on the west side, it was designing them.",
    steps: [
      { id: '5a', title: 'Loose in the Richmond', kind: 'rampage', level: 41, at: P('the Richmond', 37.7800, -122.4644, 'richmond'), family: 'reptile', scale: 1.2, text: 'Bring down the escaped chimera in the Richmond',
        brief: [['reyes', 'One of Halcyon\'s designer monsters broke out and is smashing its way down Clement Street.']],
        done: [['okafor', 'Serial number seven branded on its flank. There were at least nine.']] },
      { id: '5b', title: 'Glasshouse', kind: 'nests', level: 43, at: P('Golden Gate Park', 37.7699, -122.4661, 'golden gate park'), family: 'fungal', count: 4, text: 'Purge the engineered growths in Golden Gate Park',
        brief: [['june', 'Halcyon was growing feedstock for its chimeras inside the park. It has taken over the meadows.']],
        done: [['june', "I'm publishing all of it tonight. The whole world is going to know what Halcyon did."]] },
      { id: '5c', title: 'Fault Crystals', kind: 'clear', level: 45, at: P('the Sunset', 37.7530, -122.4940, 'sunset'), family: 'crystal', count: 3, text: 'Shatter the crystal-armored pack in the Sunset',
        brief: [['okafor', 'Chimera 6 seeded mineral growths under the Sunset. Living things wearing quartz like plate armor.']],
        done: [['okafor', 'Remarkable. Horrifying, but remarkable.']] },
      { id: '5d', title: 'Apex Trail', kind: 'hunt', level: 47, at: P('Glen Canyon', 37.7400, -122.4420, 'twin peaks|glen|diamond'), family: 'avian', count: 2, text: 'Hunt the chimeras roosting below Twin Peaks',
        brief: [['voss', 'Chimera 9 was my masterpiece. Lizard and bat. I let it go this morning. Do try to keep up.']],
        done: [['reyes', 'Smoke over Twin Peaks. The whole summit is burning.']] },
    ],
    boss: { kind: 'boss.50', level: 50, name: 'Chimera 9', at: P('Twin Peaks', 37.7544, -122.4477, 'twin peaks'), radius: 200, family: 'reptile',
      brief: [['okafor', '{boss} is roosting on the summit. Sixty meters of wingspan and a gut full of methane.']],
      engage: [['okafor', "When it sprays that gas, get clear. Wreck a wing joint and it can't fly!"]],
      half: [['voss', 'Impossible. Nothing should be able to hurt it.']],
      done: [['voss', '…It does not matter. Zero is awake. It is coming home to the place we woke it.'], ['okafor', 'Seismic stations just lit up under the Golden Gate.']] },
  },
  {
    title: 'Specimen Zero', summary: 'The creature whose blood powered the Lantern reactor is rising, and every mutation in the city answers its call.',
    steps: [
      { id: '6a', title: 'Shipyard Siege', kind: 'holdout', level: 51, at: P('Hunters Point', 37.7290, -122.3700, 'bayview|hunters'), family: 'marine', count: 3, scale: 1.1, text: "Hold Halcyon's dry dock while Okafor drains its data",
        brief: [['okafor', "Halcyon's dry dock at Hunters Point holds the original survey of Specimen Zero. I need its weaknesses."]],
        done: [['okafor', 'It calls to everything its blood has touched. That includes you. Be careful.']] },
      { id: '6b', title: 'Exodus', kind: 'defend', level: 53, at: P('Ocean Beach', 37.7590, -122.5090, 'sunset|ocean beach'), family: 'reptile', count: 6, scale: 1.2, text: 'Cover the evacuation along the Great Highway',
        brief: [['reyes', 'The western neighborhoods are evacuating down the Great Highway and the convoy has stalled.']],
        done: [['reyes', 'Last bus is through. That was ten thousand people.']] },
      { id: '6c', title: 'The Herald', kind: 'rampage', level: 55, at: P('Baker Beach', 37.7936, -122.4836, 'presidio'), family: 'crystal', scale: 1.4, text: "Stop Zero's herald before it reaches the bridge",
        brief: [['okafor', 'A vanguard creature is marching on the Golden Gate. If the bridge falls, the North Bay is cut off.']],
        done: [['reyes', 'Bridge is holding. You just saved a landmark.']] },
      { id: '6d', title: 'Last Light', kind: 'nests', level: 57, at: P('the Presidio', 37.7989, -122.4580, 'presidio'), family: 'parasite', count: 4, text: 'Destroy the growths anchoring Zero to the shore',
        brief: [['voss', 'I tried to command it. It never needed us.'], ['okafor', "Mara is sending us her research. All of it. Destroy those anchors and Zero will be exposed."]],
        done: [['okafor', 'This is it. Everything that happened on that pier ends at Crissy Field.'], ['june', 'The whole city is watching. No pressure.']] },
    ],
    boss: { kind: 'boss.60', level: 60, name: 'Progenitor', at: P('Crissy Field', 37.8040, -122.4650, 'presidio'), radius: 280, family: 'reptile',
      brief: [['okafor', 'That is {boss}. Seventy meters tall, older than the coastline. This is where all of it came from.']],
      engage: [['reyes', 'Every unit in San Francisco is behind you. Bring it down!']],
      half: [['okafor', "It's calling its brood to shield itself. Cut through them and finish this!"]],
      done: [['okafor', 'Seismic activity zero. Spore count falling. It is over.'], ['reyes', 'On behalf of a very tired city: thank you.'], ['june', 'So… what are they going to call you now?']] },
  },
];
