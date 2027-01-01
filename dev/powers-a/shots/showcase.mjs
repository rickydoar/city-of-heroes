// Records the showcase reel. STILLS=1 saves one frame per scene instead.
import { recorder } from './record.mjs';

// [title, subtitle, loadout, setup, action, seconds, camera [dist, height, lookY, follow]]
const scenes = [
  ['Ground Slam', 'Super Strength', "{strength:['leap','slam','faultline','doubleHammer','haymaker','carToss','ironSkin','uppercut']}", "g.foes(3,8)", "s.cast('strength.slam',true)", 2.6, [17, 5, 1.5]],
  ['Thunderclap', 'Super Strength', "{strength:['clap','concussion','haymaker','carToss','ironSkin','leap','slam','uppercut','cleave','ripSlab']}", "g.foes(4,12,0.4)", "s.cast('strength.clap',true)", 2.2, [16, 4, 1.5, 0, 8]],
  ['Juggernaut Charge', 'Super Strength', "{strength:['charge','bulldozer','plow','ironSkin','leap','slam']}", "g.foes(3,16,0.1)", "s.cast('strength.charge',true)", 2.2, [16, 5, 1.5, 1]],
  ['Tear Up the Block', 'Super Strength capstone', "{strength:['carToss','ripSlab','blockToss']}", "g.foes(4,40,0.2); g.aim(40)", "s.grabOrThrow(); g.later=1.3", 3.6, [30, 9, 5, 0, 14]],
  ['Block Breaker', 'Super Strength capstone', "{strength:['leap','slam','blockBreaker']}", "g.foes(5,14,3)", "s.cast('strength.slam',true)", 3.6, [32, 12, 2]],
  ['Hypersonic Barrage', 'Flight capstone', "{flight:['ram','hypersonic']}", "g.foes(6,15,1.5)", "s.cast('flight.hypersonic',true)", 3.2, [34, 12, 5, 0, 8]],
  ['Cyclone', 'Flight', "{flight:['flyby','cyclone','ram','dive','evasion','clothesline']}", "g.foes(4,18,0.3); g.aim(18)", "s.cast('flight.cyclone',true)", 3.6, [28, 8, 8, 0, 18]],
  ['Skyfall Strike', 'Flight', "{flight:['dive','ram','flyby','evasion','rebound']}", "g.foes(4,25,0.3); g.aim(25)", "s.cast('flight.dive',true)", 2.6, [30, 10, 6, 0, 18]],
  ['Storm Rider', 'Flight + Electrical Blast', "{flight:6,lightning:6}", "g.foes(5,12,3); g.fly(14)", "s.cast('syn.stormRider',true)", 2.4, [36, 8, 10]],
  ['Supernova Impact', 'Super Strength + Flight + Fire', "{strength:10,flight:10,fire:10}", "g.foes(4,30,0.4); g.aim(30)", "s.cast('syn.supernova',true); g.run(1.5)", 3.4, [70, 22, 10, 0, 30]],
];

export default async (ctx) => {
  const { ev, shot } = ctx, stills = process.env.STILLS, only = process.env.ONLY;
  const r = stills ? null : recorder(ctx, 'show', 24);
  await ev(`{const g=__game,s=g.sim,d=s.ctx.render.sunDirection; g.a=Math.atan2(d.z,d.x)+1.1;
    const fa=g.a+1.9; g.f=g.V(Math.cos(fa),0,Math.sin(fa)); g.yaw=Math.atan2(-g.f.x,-g.f.z);
    g.at=(dist,side=0,y=0)=>g.V(g.f.x*dist-g.f.z*side,y,g.f.z*dist+g.f.x*side);
    g.aim=(dist)=>{s.camState.aimAt=g.at(dist);};
    g.foes=(n,dist,spread=1.2)=>{for(let i=0;i<n;i++){const a=(i/(n-1)-0.5)*2*spread, q=dist*(0.7+0.6*((i*0.618)%1)); s.spawnDummy(g.at(Math.cos(a)*q,Math.sin(a)*q),{hp:1e5});}};
    g.fly=(h)=>{s.rts.get('flight').state.powersA.s.flight.takeoff(); g.run(0.5); s.player.position.y=h; s.player.velocity.set(0,0,0);};
    g.cap=(t,u)=>{document.getElementById('cap').innerHTML='<small>'+u+'</small>'+t;};}`);
  for (const [i, [title, sub, load, setup, act, sec, [dist, h, ly, follow, ahead = 0]]] of scenes.entries()) {
    if (only && !only.split(',').includes(String(i))) continue;
    await ev(`{const g=__game,s=g.sim; s.resetWorld(); s.clearDummies(); s.cfg.respawn=false; g.later=0; g.t=0; s.loadout(${load},40);
      s.camState.yaw=g.yaw; s.camState.pitch=0; s.player.yaw=g.yaw; ${setup}; g.cap('${title}','${sub}');
      g.c=null; g.view=(u)=>{const a=g.a+u*0.25, c=${follow ? 's.player.position.clone()' : `g.at(${ahead})`}; g.c=c;
        s.camState.fixed={pos:g.V(g.c.x+Math.cos(a)*${dist},g.c.y+${h},g.c.z+Math.sin(a)*${dist}),look:g.V(g.c.x,g.c.y+${ly},g.c.z)};};
      g.view(0); g.run(0.1); ${act};}`);
    const each = `g.t+=1/24; if(g.later&&g.t>g.later){g.later=0;s.grabOrThrow();} g.view(u)`;
    if (stills) { await ev(`{const g=__game,s=g.sim; for(let i=0;i<${Math.round(sec * 14)};i++){const u=i/${sec * 24}; ${each}; g.run(1/24,1/24);}}`); await shot(`/tmp/shots/s${i}.jpg`); }
    else await r.run(sec, each);
  }
  r?.save(process.env.OUT ?? '/tmp/show.mp4');
};
