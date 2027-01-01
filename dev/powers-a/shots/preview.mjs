import { recorder } from './record.mjs';

export default async (ctx) => {
  const { ev } = ctx, r = recorder(ctx, 'prev');
  await ev(`{const g=__game,s=g.sim; const d=s.ctx.render.sunDirection; g.a=Math.atan2(d.z,d.x)+0.9;
    g.cam=(r,h,da=0,ly=1.5)=>{const a=g.a+da; s.camState.fixed={pos:g.V(Math.cos(a)*r,h,Math.sin(a)*r),look:g.V(0,ly,0)};};
    s.loadout({strength:['leap','slam','haymaker','carToss','ironSkin','uppercut','cleave','ripSlab','fastball','charge','lastStand','craterMaker']},30);
    s.camState.aimAt=g.V(Math.cos(g.a+0.7)*20,0,Math.sin(g.a+0.7)*20);
    for(const p of s.props) if(p.kind==='car') p.position.multiplyScalar(1.3).setY(p.position.y);
    const o=g.V(Math.cos(g.a+0.7)*-3,0,Math.sin(g.a+0.7)*-3);
    g.cam(7,1.4); s.player.faceAim(); g.run(0.5);
    s.player.teleport(g.V(o.x,14,o.z)); s.player.onGround=false;}`);
  await ev(`__game.sim.cast('strength.slam',true)`);
  await r.run(0.75, 'g.cam(7+u*3,1.4+u*0.2,0,1.5+Math.min(5,s.player.position.y*0.35))', 0.35);
  await r.run(1.2, 'g.cam(10+u*4,1.6+u*1.5,u*0.1)', 0.5);
  await r.run(3.5, 'g.cam(14+u*2,3.1+u*2,0.1+u*0.35,1.5-u)');
  r.save(process.env.OUT ?? '/tmp/prev.mp4');
};
