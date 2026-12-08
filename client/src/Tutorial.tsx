import { useEffect, useId, useRef, useState } from "react";
import { PlantReference } from "./FieldDictionary";
import { PLANT_IDS, stageOf, type GameState } from "./game";

export const TUTORIAL_STEPS = [
  ["Take a look around", "Your barn is at the bottom; the other farmer’s barn is at the top. This is a safe practice field. Enemy AI is off."],
  ["Welcome to the farm", "Grow a garden to defend your barn, earn coins, and send animals across the field. In a regular match, bring the enemy barn to zero HP before yours falls."],
  ["Meet your plants", "Choose any seed in this tutorial. Each plant has a different job. Soil affects growth and mature strength; fertile ground is especially useful."],
  ["Choose a tile", "Click an empty tile on your half of the field, below the fence. The seed picker will open."],
  ["Plant any seed", "Choose a plant from the seed picker. The farmer always carries seeds and plants from beside your chosen tile. Nearby planting jobs can share a trip with watering. Coins pay for orders; your farmer does the work."],
  ["Your farmer is on the way", "Watch the farmer deliver your seed. Planting is a job, so it takes travel time. Keep the game playing to watch it happen."],
  ["A mystery seed", "Your seed is planted! Growing plants are fragile and cannot attack. Opponents cannot see which species you planted until it matures."],
  ["Watch for a sprout", "Let the plant grow. You can inspect it by clicking its tile. The next lesson appears when it sprouts."],
  ["The sprout stage", "The seed has sprouted. It still shares the same fragile growing profile as every other young plant. Your farmer keeps plants watered."],
  ["Watch for a bud", "Keep watching as your sprout becomes a bud. Growth depends on the ground beneath it."],
  ["The bud stage", "Now it is a bud, the last stage before maturity. Its species is still hidden from your opponent."],
  ["Wait for maturity", "Once mature, this plant will gain its own health and abilities. Keep the game playing."],
  ["Your plant is mature", "Its species is revealed! Coinflowers earn coins, Snappers and Pod Shooters attack, and Brambles punish bites with thorns. Water matters: output falls at two and one drops; a plant dies at zero."],
  ["Open your barn", "Click your barn at the bottom of the field to choose an animal. The other farmer already has a few plants for you to try attacking."],
  ["Pick an animal", "Choose an animal from the barn’s animal picker. Animals attack the other farmer’s garden and barn. Each has a different cost and strengths."],
  ["Free spawn or a route", "For a free spawn, press Launch without drawing: the animal finds its own way. For a route, click a highlighted barn-front tile, then click or drag through adjacent tiles and press Launch. The animal follows your route, then acts freely."],
  ["Try things out", "Plant more seeds, send animals, and try both launch styles. There is no timer on this lesson. When you’re ready, we’ll tour the stats and bottom buttons."],
  ["Coins at the top", "Click the coin counter to see income and spending. Your barn earns coins steadily; mature, watered Coinflowers add income. Purchases wait in the queue if you cannot afford them yet."],
  ["Water at the top", "Click the water counter to inspect the tank, refill rate, and demand. Your farmer carries drops from the barn in a bucket to water plants. Tank water and bucket water are separate."],
  ["Time, log, and speed", "The clock opens the match log, which records important events. Pause stops time, and the speed control changes how fast the simulation runs. Open panels pause solo play too."],
  ["The Queue button", "Open Queue at the bottom left. It shows purchases and farmer jobs, including planting, watering, repairs, and upgrades. You can reorder or cancel waiting work."],
  ["Barn and farmer upgrades", "Click the farmer readout beside Queue to open upgrades. Improve your water supply, bucket, movement speed, or pitchfork damage. Barn health is chosen before a match, not upgraded. Every upgrade costs 10 × (current level + 1) coins and takes effect immediately when paid."],
  ["Farmer actions", "These are manual actions: the bell calls your farmer home, the hammer queues one barn repair, and the water button buys one drop for your tank. Use them when you want to give a specific order."],
  ["A pig at your barn", "Practice setup: your farmer is home, automatic repair is off, and a pig has arrived beside your barn. Watch its slams damage the barn. We’ll stop the attack so you can practice repairs safely."],
  ["Queue a manual repair", "The pig is gone, but your barn is damaged. Click the bottom hammer once to queue one repair: 10 HP for 1 coin, taking 10 game seconds. Manual repair lets you choose exactly how many units to order."],
  ["Watch the repair", "Your farmer is repairing the barn. One click orders one repair unit; it does not repair everything automatically. Watch the barn’s HP rise. In a normal match, click again to queue more units, or manage them in Queue."],
  ["Turn on auto-repair", "Some damage remains. Turn on the looping hammer immediately to the right of Queue. Auto-repair keeps your farmer repairing while the barn needs it and he can do the work. Each repair still costs coins; turn it off when you want manual control."],
  ["Automatic repairs", "Watch your farmer keep repairing without more clicks. Manual repair orders a specific number of units; auto-repair is an ongoing setting. We’ll continue once the barn is fully repaired."],
  ["An empty water tank", "New practice setup: your plants have only one drop, your tank is empty, and your farmer is at the barn with an empty bucket. The pump produces water for free, but he has to wait until there is a drop to carry."],
  ["Buy a drop now", "Click the bottom water-drop button to buy one drop for 5 coins. This gets water into the tank immediately. Pump water is free; buying water spends coins to avoid the wait. The setup is paused while you choose."],
  ["Water reaches the garden", "Watch your farmer load one drop at the barn (1 second), then carry it to a thirsty plant. Buying water fills the tank; your farmer still has to deliver it. We’ll continue when a plant receives a drop."],
  ["Buy a Bucket upgrade", "That trip delivered only one drop before your farmer had to return. His base bucket holds two drops. Open upgrades using the farmer readout, then buy Bucket for 10 coins to raise its capacity to three. Next, we’ll fill it and compare the trip."],
  ["Fill a three-drop bucket", "We’ve reset both Coinflowers to one drop, brought your farmer home, and kept the Bucket upgrade you just bought. It now holds three drops instead of the base two. Click Buy water three times to put three drops in the tank (15 coins total). Time is paused so he can fill his whole bucket before leaving."],
  ["One trip, two Coinflowers", "Watch him fill his bucket for 3 seconds at the barn, then leave with three drops. He can add two to the first Coinflower, filling it to three, then give the last drop to the other without returning to the barn between them. That saves a refill trip."],
  ["More water, fewer return trips", "The same trip watered both Coinflowers: two drops to one, one to the other. Your practice bucket has one upgrade, raising its base capacity from two to three drops. Further Bucket upgrades can carry more water and serve more plants before returning, provided the tank has enough water. Tank adds storage; Pump supplies water faster."],
  ["Buy a Pump upgrade", "Open Barn and Farmer upgrades by clicking the farmer readout next to Queue. Buy the Pump upgrade at the displayed coin price. It raises the rate of free water production immediately when paid. No farmer work is needed."],
  ["Faster free water", "Your Pump is upgraded! The tank now refills faster for free. Pump improves supply, Tank holds more water, and Bucket carries more per trip. Buying individual drops remains a useful paid shortcut when the garden cannot wait."],
  ["You know the basics", "Keep practicing here, replay the tutorial from the main menu, or return to choose a campaign stage or Free Play opponent. The Game menu also holds the full Game Guide and Strategy library."],
] as const;

export const tutorialPauses = (step: number) => [1, 2, 6, 8, 10, 12, 24, 26, 28, 29, 31, 32, 34, 35, 36].includes(step);

export function Tutorial({ game, step, setStep, selection, drawing, seedOrdered, launched, onExit, onJump }: {
  game: GameState; step: number; setStep(step: number): void; selection: string; drawing: boolean;
  seedOrdered: boolean; launched: boolean; onExit(): void; onJump(step: number): void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [plantCompact, setPlantCompact] = useState(false);
  const plantReference = step === 2;
  const overhanging = plantReference && !plantCompact;
  const bodyId = useId();
  const collapseRef = useRef<HTMLButtonElement>(null);
  const wasCollapsed = useRef(collapsed);
  useEffect(() => {
    if (wasCollapsed.current === collapsed) return;
    wasCollapsed.current = collapsed;
    collapseRef.current?.focus({ preventScroll: true });
  }, [collapsed]);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstPlant = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 0) return;
    const timer = setTimeout(() => setStep(1), 2500);
    return () => clearTimeout(timer);
  }, [step, setStep]);
  useEffect(() => {
    if (!firstPlant.current) firstPlant.current = Object.keys(game.sides.P.plants)[0] ?? null;
    if (firstPlant.current && !game.sides.P.plants[firstPlant.current] && step >= 5 && step <= 12) {
      firstPlant.current = null;
      setStep(3);
      return;
    }
    const plant = firstPlant.current ? game.sides.P.plants[firstPlant.current] : undefined;
    const stage = plant ? stageOf(plant) : undefined;
    if (step === 15 && !drawing && !launched) { setStep(13); return; }
    if ((step === 3 && selection === "tile") || (step === 4 && seedOrdered) ||
      (step === 5 && plant) || (step === 7 && stage && stage !== "seed") ||
      (step === 9 && (stage === "bud" || stage === "mature")) || (step === 11 && stage === "mature") ||
      (step === 13 && selection === "animals") || (step === 14 && drawing) || (step === 15 && launched)) setStep(step + 1);
  }, [game, step, selection, drawing, seedOrdered, launched, setStep]);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [step]);
  const [title, body] = TUTORIAL_STEPS[step]!;
  const waiting = [0, 3, 4, 5, 7, 9, 11, 13, 14, 15, 23, 24, 25, 26, 27, 29, 30, 31, 32, 33, 35].includes(step);
  const collapseButton = <button type="button" className="tutorialCollapse" ref={collapseRef}
    aria-label={plantReference ? (plantCompact ? "Expand plant reference" : "Collapse plant reference") : (collapsed ? "Expand tutorial" : "Collapse tutorial")}
    aria-expanded={plantReference ? overhanging : !collapsed} aria-controls={bodyId}
    onClick={() => plantReference ? setPlantCompact(value => !value) : setCollapsed(value => !value)}>
    <span aria-hidden="true">{(plantReference ? plantCompact : collapsed) ? "⌄" : "⌃"}</span>
  </button>;
  return <div className={"tutorialSlot" + (collapsed && !plantReference ? " isCollapsed" : "") + (overhanging ? " hasOverhang" : "")}>
    <aside className={"tutorialGuide" + (collapsed && !plantReference ? " isCollapsed" : "")} aria-label="Guided tutorial" data-step={step}>
      <div className="tutorialHeading">
        <h2 tabIndex={-1} ref={heading} aria-live="polite">{title}</h2>
        <select className="tutorialChapters" aria-label="Tutorial chapter" value="" onChange={event => onJump(Number(event.target.value))}>
          <option value="" disabled>Chapters</option>
          {TUTORIAL_STEPS.map(([name], index) => <option key={index} value={index}>{index === step ? "• " : ""}{name}</option>)}
        </select>
        {collapsed && !plantReference && collapseButton}
        <button type="button" onClick={onExit}>Exit tutorial</button>
      </div>
      <div className="tutorialBody" id={bodyId} hidden={collapsed && !plantReference}>
        <p aria-live="polite">{body}</p>
        {step === 32 && <p role="status">Purchased: {game.tutorialScenario?.dropsBought ?? 0} / 3 drops · Tank: {Math.floor(game.sides.P.water)} · Bucket: 0 / 3</p>}
        {step === 2 && <div className="tutorialPlantList">{PLANT_IDS.map(id => <PlantReference key={id} species={id} />)}</div>}
      </div>
      {(!collapsed || plantReference) && <div className="tutorialActions">
        {!waiting && step > 1 && step !== 16 && <button type="button" onClick={() => setStep(({ 6: 2, 8: 6, 10: 8, 12: 10, 28: 22, 31: 28, 34: 31, 36: 34 } as Record<number, number>)[step] ?? step - 1)}>Previous</button>}
        {collapseButton}
        {!waiting && <button type="button" className="tutorialNext" onClick={() => step === TUTORIAL_STEPS.length - 1 ? onExit() : setStep(step + 1)}>{step === 16 ? "Ready to learn more" : step === TUTORIAL_STEPS.length - 1 ? "Finish tutorial" : "Next"}</button>}
      </div>}
    </aside>
  </div>;
}
