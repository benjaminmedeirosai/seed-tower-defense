import { freshVersus, applyMatchAction } from '../client/src/versus';
import { queueFenceRepair, gameTick, gateStandingAt, parseGame, serializeGame, cancelFarmerWork, farmerTaskId } from '../client/src/game';
let checks = 0;
function check(ok: boolean, label: string) { if (!ok) throw new Error(label); checks++; }
function setup() {
  const gs = freshVersus();
  gs.gateHp[0] = 400;
  for (const side of [gs.sides.P, gs.sides.E]) { side.coins = 10; side.autoRepair = false; }
  return gs;
}
{
  const gs = setup();
  for (const side of ['P','E'] as const) {
    const f = gs.sides[side].farmers[0]!; f.r = side === 'P' ? 6 : 4; f.c = 2;
    for (let i=0; i<3; i++) check(queueFenceRepair(gs,side,f.id,5,2), 'repeated clicks stack for either side');
    f.state = 'fence-repair';
  }
  gameTick(gs);
  check(gs.gateHp[0] === 420, 'both sides repair ten HP each in one work second');
  check(gs.sides.P.coinSpending?.repairs === 1 && gs.sides.E.coinSpending?.repairs === 1, 'each side pays its own coin');
  gameTick(gs); gameTick(gs);
  check(gs.gateHp[0] === 460, 'queued units finish consecutively without return travel');
  check(gs.sides.P.farmers[0]!.tasks.length === 0 && gs.sides.E.farmers[0]!.tasks.length === 0, 'queues drained');
}
{
  const gs = setup(); const f = gs.sides.P.farmers[0]!;
  queueFenceRepair(gs,'P',f.id,5,2);
  let restored = parseGame(serializeGame(gs))!;
  check(restored.sides.P.farmers[0]!.tasks[0]?.kind === 'fence-repair', 'queued target survives reload');
  for (let i=0;i<60 && restored.gateHp[0]===400;i++) {
    gameTick(restored);
    const farmer = restored.sides.P.farmers[0]!;
    check(!gateStandingAt(restored,farmer.r,farmer.c), 'farmer never stands on fence');
  }
  check(restored.gateHp[0]===410, 'farmer travels from barn and repairs');
  check(restored.sides.P.coinSpending?.repairs===1, 'travel does not charge extra');
}
{
  const gs = setup(); const f=gs.sides.P.farmers[0]!;
  f.r=6;f.c=2;gs.sides.P.coins=0; queueFenceRepair(gs,'P',f.id,5,2);f.state='fence-repair';
  gameTick(gs);check(gs.gateHp[0]===400 && f.tasks.length===1,'no money waits without healing');
  gs.sides.P.coins=1;gameTick(gs);check(gs.gateHp[0]===410,'available coin completes one second of work');
  gs.gateHp[0]=495;gs.sides.P.coins=10;
  queueFenceRepair(gs,'P',f.id,5,2);queueFenceRepair(gs,'P',f.id,5,2);f.state='fence-repair';
  gameTick(gs);gameTick(gs);
  check(gs.gateHp[0]===500 && gs.sides.P.coinSpending?.repairs===2,'clamps at max and skips excess units without charge');
  check(!queueFenceRepair(gs,'P',f.id,5,2),'full fence cannot be queued');
  gs.gateHp[0]=0;check(!queueFenceRepair(gs,'P',f.id,5,2),'destroyed fence cannot be rebuilt');
}
{
  const gs=setup();const f=gs.sides.P.farmers[0]!;
  queueFenceRepair(gs,'P',f.id,5,2);f.state='fence-repair';
  const id=farmerTaskId(f,f.tasks[0]!,0);
  check(cancelFarmerWork(gs,'P',id),'repair can be cancelled from Queue');
  check(f.tasks.length===0 && (gs.sides.P.coinSpending?.repairs ?? 0)===0,'cancelling unpaid work costs nothing');
  check(applyMatchAction(gs,'P',{kind:'repair-fence',farmerId:gs.sides.E.farmers[0]!.id,r:5,c:2})==='Invalid match action.','cannot command the other side farmer');
  check(applyMatchAction(gs,'E',{kind:'repair-fence',farmerId:gs.sides.E.farmers[0]!.id,r:5,c:2})==='Fence repair queued.','multiplayer supports both sides');
}
console.log(`Fence repair: ${checks} checks passed`);
