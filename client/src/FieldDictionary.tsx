import { useState, type ReactNode } from "react";
import {
  MATCH_MAPS, ANIMALS, ANIMAL_IDS, ATTACK_PERIOD, BARN_UPGRADE_IDS, FARMER_UPGRADE_IDS,
  IMMATURE_DRAIN, IMMATURE_HP, MATURE_AGE, MAX_UPGRADE_LEVEL, PLANTS, PLANT_IDS, REPAIR_HP_PER_UNIT,
  REPAIR_TICKS_PER_UNIT, STANDARD_GATE, WATER_BUY_PRICE,
  coordLabel, farmerDefenseDmg, farmerSpeedAt, fmtRate, rulesSummary, soilPowerApprox, upgDef, upgGainText, upgValueAt,
  plantAttackDamage, plantCoinInterval, plantMatureHp, plantThornDamage, type PlantId, type Side, type TerrainKind,
} from "./game";
import { MapPreview } from "./MapPreview";
import { Coin } from "./Coin";
import { DropPips } from "./DropPips";
import type { RuleRequest } from "./game-storage";
import { gameTime } from "./match-history";
import { OverlaySheet } from "./OverlaySheet";

const TABS = [
  ["overview", "Overview", "📖"],
  ["plants", "Plants", "🌱"],
  ["animals", "Animals", "🐾"],
  ["terrain", "Maps", "🗺️"],
  ["farmers", "Farmer", "🧑‍🌾"],
  ["upgrades", "Upgrades", "🔨"],
] as const;

function Entry({ icon, title, stats, children, terrain }: {
  icon: string;
  title: string;
  stats?: ReactNode[];
  children?: ReactNode;
  terrain?: TerrainKind;
}) {
  return (
    <article className={"fieldEntry" + (terrain ? " withTerrainPreview" : "")}>
      <span className="fieldIcon" aria-hidden="true">{icon}</span>
      <div className="fieldEntryBody">
        <h4>{title}</h4>
        {stats && <ul className="fieldStats">{stats.map((stat, index) => <li key={index}>{stat}</li>)}</ul>}
        {children && <p>{children}</p>}
      </div>
      {terrain && <span className={`tile a ${terrain} terrainPreview`} aria-hidden="true" />}
    </article>
  );
}

const SOILS = [
  ["fertile", "Fertile"],
  ["normal", "Grass"],
  ["arid", "Arid"],
] as const;

export function PlantReference({ species }: { species: PlantId }) {
  const plant = PLANTS[species];
  const range = 2 * plant.rangeR + 1;
  const effect = species === "coin" ? "Seconds per coin"
    : species === "bramble" ? "Thorn damage per bite" : "Damage per hit";

  return (
    <details className="fieldDetails fieldExpandable fieldPlantReference">
      <summary>
        <span className="fieldIcon" aria-hidden="true">{plant.icon}</span>
        <span>
          <strong>{plant.name}</strong>
          <span className="fieldReferenceDescription">{plant.desc}</span>
          <span className="fieldStats">
            <span><Coin /> {plant.cost}</span>
            {plant.rangeR > 0 && <span>{range}×{range}{plant.cutCorners ? ", no corners" : ""}</span>}
            <span>💧 1 drop / {plant.drain}s</span>
            <span>{plant.dmg > 0 ? `⚔️ Attack every ${ATTACK_PERIOD}s`
              : plant.thorns > 0 ? "Thorns when bitten" : "No attack"}</span>
          </span>
        </span>
      </summary>
      <table aria-label={`${plant.name} soil and water effects`}>
        <caption>{effect}</caption>
        <thead>
          <tr>
            <th scope="col">Water</th>
            {SOILS.map(([soil, label]) => (
              <th key={soil} scope="col">
                {label}<small>{plantMatureHp(species, soil)} max HP</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[3, 2, 1].map((drops) => (
            <tr key={drops}>
              <th scope="row"><DropPips n={drops} /></th>
              {SOILS.map(([soil]) => {
                const mult = soil;
                const value = species === "coin" ? plantCoinInterval({ drops }, mult)
                  : species === "bramble" ? plantThornDamage({ drops })
                    : plantAttackDamage({ species, drops }, mult);
                return <td key={soil} className={soil === "normal" && drops === 3 ? "fieldPlantBaseline" : undefined}>{fmtRate(value)}{species === "coin" ? "s" : ""}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {species === "coin" && <p className="fieldHint">Each payout gives 1 coin. Lower times mean faster income.</p>}
    </details>
  );
}

function UpgradePath({ id, level }: { id: string; level: number }) {
  const upgrade = upgDef(id);
  const name = upgrade.name.replace(/^\+/, "");
  const tiers = Array.from({ length: MAX_UPGRADE_LEVEL + 1 }, (_, tier) => tier);
  const metric = { pitchfork: "Damage", speed: "Tiles/sec", bucket: "Drops", tank: "Drops", pump: "Drops/min" }[id] ?? "Value";
  const description = {
    pitchfork: "Strengthens the farmer’s attacks while defending the barn.",
    speed: "Reduces travel time for planting, watering, and fence repairs.",
    bucket: "Carries more water per trip, reducing trips back to the barn.",
    pump: "Produces free water for the barn tank.",
    tank: "Stores more water at the barn, ready for bucket refills.",
  }[id];
  const valueAt = (tier: number) => fmtRate(id === "speed" ? farmerSpeedAt(tier) : parseFloat(upgValueAt(id, tier)));

  return (
    <article className="fieldDetails fieldUpgrade" aria-label={name}>
      <header className="fieldUpgradeHeading">
        <span className="fieldIcon" aria-hidden="true">{upgrade.icon}</span>
        <strong>{name}</strong>
        <span className="fieldUpgradeGain">{upgGainText(id)}</span>
      </header>
      <p className="fieldUpgradeDescription">{description}</p>
      <table className="upgradeCostTable fieldUpgradeTable" aria-label={`${name} upgrade path`}>
        <thead><tr>
          <th scope="col">Level</th>
          {tiers.map(tier => <th scope="col" key={tier} aria-current={tier === level ? "true" : undefined}>{tier + 1}</th>)}
        </tr></thead>
        <tbody><tr>
          <th scope="row">{metric}</th>
          {tiers.map(tier => <td key={tier} aria-current={tier === level ? "true" : undefined}>{valueAt(tier)}</td>)}
        </tr></tbody>
      </table>
    </article>
  );
}

function UpgradeList({ title, ids, side }: { title: string; ids: string[]; side: Side }) {
  return (
    <section className="fieldGroup" aria-label={title}>
      <h3>{title}</h3>
      {ids.map((id) => <UpgradePath key={id} id={id} level={side.upg[id as keyof Side["upg"]] ?? 0} />)}
    </section>
  );
}

export function FieldDictionary({ side, onClose, ruleRequests, embedded }: {
  side: Side;
  embedded?: boolean;
  onClose(): void;
  ruleRequests?: RuleRequest[];
}) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("overview");
  const requests = ruleRequests?.filter(({ kind }) => kind === "rule").slice(0, 6);
  const standardGate = STANDARD_GATE.cols.map((col) => coordLabel(STANDARD_GATE.row, col));
  return (
    <OverlaySheet embedded={embedded} title="Game Guide" onClose={onClose} bodyKey={tab} toolbar={
      <div className="dictTabs" role="tablist" aria-label="Game Guide categories">
        {TABS.map(([id, label, icon]) => (
          <button key={id} id={`dictionary-tab-${id}`} type="button" role="tab"
            aria-selected={tab === id} aria-controls="dictionary-content" aria-label={label}
            className={"dictTab" + (tab === id ? " active" : "")} onClick={() => setTab(id)}>
            <span className="dictTabIcon" aria-hidden="true">{icon}</span>
            {label}
          </button>
        ))}
      </div>
    }>
      <div className="fieldDictionary" role="tabpanel" id="dictionary-content" aria-labelledby={`dictionary-tab-${tab}`}>
        {tab === "overview" && <>
          <section className="fieldGroup" aria-label="How to play">
            <h3>Defend your barn. Bring theirs down.</h3>
            <p className="fieldHint">Build your farm while the other farmer builds theirs. Protect your barn and reduce the enemy barn to zero HP to win. The game runs in real time.</p>
            <Entry icon="🌱" title="Grow your garden">
              Tap an empty tile and choose a seed. Your farmer plants it, then keeps the garden watered. Growing plants become defenders or produce coins.
            </Entry>
            <Entry icon="🐾" title="Send animals">
              Tap your barn to choose an animal. Launch it freely or draw a route to guide its attack on the enemy garden and barn.
            </Entry>
            <Entry icon="🧑‍🌾" title="Keep the farm running">
              Spend coins on seeds, animals, and upgrades. Your pump supplies free water; buy extra drops or queue repairs when needed. Queue shows pending work.
            </Entry>
          </section>
          <p className="fieldHint">The other tabs explain the details. For hands-on practice, choose Tutorial from the main menu.</p>
        </>}
        {tab === "plants" && <>
          <section className="fieldGroup" aria-label="Mature plants">
            <h3>Mature plants</h3>
            {PLANT_IDS.map((id) => <PlantReference key={id} species={id} />)}
          </section>
          <section className="fieldGroup" aria-label="Growth and water">
            <h3>Growth &amp; water</h3>
            <Entry icon="🫘" title="Growing plants" stats={[`${IMMATURE_HP} HP`, `Matures in ${MATURE_AGE}s`, `💧 1 drop / ${IMMATURE_DRAIN}s`]}>
              Growing plants cannot attack. Their species is hidden from opponents until maturity.
            </Entry>
            <Entry icon="💧" title="Plant efficiency" stats={["3 drops · 100%", "2 drops · ≈80%", "1 drop · ≈60%"]}>
              These are rough output estimates; each plant’s table gives the exact values. At zero drops plants die, and at three drops they can heal.
            </Entry>
          </section>
        </>}
        {tab === "animals" && <>
          <section className="fieldGroup" aria-label="Animals">
            <h3>Animals</h3>
            <p className="fieldHint">Select your barn on the board to send an animal. After their drawn route ends, animals head toward the enemy barn using varied direct paths. Animals chew nearby plants first. They turn toward a shooter only if one clear step puts it in attack range, and finish their current fight before changing targets.</p>
            {ANIMAL_IDS.map((id) => {
              const animal = ANIMALS[id];
              return (
                <Entry key={id} icon={animal.icon} title={animal.name}
                  stats={[<><Coin /> {animal.cost}</>, `${animal.hp} HP`,
                    `${animal.plantDmg} ${animal.aoe ? "DMG / tile" : "DMG"}`,
                    `⚔️ ${animal.aoe ? "Slam" : "Attack"} every ${ATTACK_PERIOD}s`,
                    `🐾 1 step / ${animal.moveEvery}s`, `↱ ${animal.pathCap} tiles`]}>
                  {animal.desc}{id === "pig" ? " Each Bramble hit by a slam retaliates independently." : ""}
                </Entry>
              );
            })}
          </section>
          <section className="fieldGroup" aria-label="Animal routes">
            <h3>Animal routes</h3>
            <ul className="fieldSteps">
              <li><b>Draw</b> from a highlighted tile by your barn. Tap or drag one tile at a time, without diagonals.</li>
              <li><b>Follow</b> the arrows. Teammates wait for one another. Opposing animals can share a tile. Attacks from plants may draw animals off their routes.</li>
              <li><b>Finish</b> in the last arrow’s direction while it leads toward the enemy barn. Then they home in on the barn.</li>
            </ul>
            <p className="fieldHint">Tap an animal on the field to see its remaining route.</p>
          </section>
        </>}
        {tab === "terrain" && <>
          <section className="fieldGroup" aria-label="Maps"><h3>Maps</h3><p className="fieldHint">All maps use the standard 8 × 11 field and mirror the soil and fences between the two barns.</p>
            {MATCH_MAPS.map(map => <article className="dictionaryMap" key={map.id}><MapPreview map={map} /><div><h4>{map.name}</h4><p>{map.description}</p></div></article>)}
          </section>
          <section className="fieldGroup" aria-label="Soil">
            <h3>Soil</h3>
            <Entry icon="🌱" title="Fertile soil" terrain="fertile" stats={[`≈${Math.round(soilPowerApprox("fertile") * 100)}% of grass`]}>Dark tiles, arranged by the selected map.</Entry>
            <Entry icon="🌿" title="Grass" terrain="normal" stats={["Grass baseline"]}>The standard ground between soil bands.</Entry>
            <Entry icon="🏜️" title="Arid soil" terrain="arid" stats={[`≈${Math.round(soilPowerApprox("arid") * 100)}% of grass`]}>Pale tiles, arranged by the selected map.</Entry>
            <p className="fieldHint">Soil summaries are rounded comparisons with grass, not fixed multipliers. Each plant has its own health, damage, and payout timings; see its table for exact values. Growth, thirst, and thorn damage do not change with soil.</p>
            <Entry icon="🩸" title="Death scars">An animal’s death drops its tile one soil tier for the rest of the match.</Entry>
          </section>
          <section className="fieldGroup" aria-label="Obstacles">
            <h3>Obstacles</h3>
            <Entry icon="🚧" title="Picket gate" stats={[`${STANDARD_GATE.hp} HP / section`, `${standardGate[0]}–${standardGate.at(-1)} on standard field`]}>
              Standing sections block movement and planting. Animals chew through sections in their path. Select a damaged section to queue repairs. The selected map determines the fence layout in Campaign, Free Play, and multiplayer.
            </Entry>
          </section>
        </>}
        {tab === "farmers" && <>
          <p className="fieldHint">Field and barn jobs take farmer time. Player controls place orders or change settings.</p>
          <section className="fieldGroup" aria-label="In the field">
            <h3>In the field</h3>
            <Entry icon="🫘" title="Plant" stats={["1s beside the plot"]}>
              Order a seed on an empty tile. The farmer always carries seeds and plants from an adjacent square, chaining nearby jobs without returning to the barn. Growth starts afterward. On a contested tile, the first seed planted keeps the plot; other paid seeds are refunded.
            </Entry>
            <Entry icon="🪣" title="Water a plant" stats={["1s per drop beside the plant"]}>
              The farmer shares carried water among plants at one drop before optional top-ups, prioritizing earlier thirst deadlines. Nearby jobs share trips to reduce walking. Select one of your plants and choose Water to queue a specific visit. An empty bucket requires a return to the barn.
            </Entry>
            <Entry icon="🔨" title="Repair fence" stats={["+10 HP", <><Coin /> 1</>, "1s beside the fence"]}>
              Select a damaged standing section and choose Repair. Each click queues another unit. Either farmer can repair the shared fence; their own side pays when work completes. Full or destroyed sections are skipped without charge.
            </Entry>
          </section>
          <section className="fieldGroup" aria-label="At the barn">
            <h3>At the barn</h3>
            <Entry icon="🛢️" title="Fill bucket" stats={["1s per drop"]}>
              Whenever the farmer returns, he tops up available bucket space from the tank. Fighting takes priority. The base bucket holds two drops; upgrades add one each. He can leave with a partial bucket when the tank has less water.
            </Entry>
            <Entry icon="🔨" title="Repair barn" stats={[`+${REPAIR_HP_PER_UNIT} HP`, <><Coin /> 1</>, `${REPAIR_TICKS_PER_UNIT}s per unit`]}>
              The farmer repairs at the barn, restoring 1 HP per second. He pays when each unit starts and waits if he has no coin. Combat can interrupt repairs; restored health is kept and the coin remains spent.
            </Entry>
            <Entry icon="🛡️" title="Defend" stats={[`${farmerDefenseDmg(side)} pitchfork damage`, `⚔️ Every ${ATTACK_PERIOD}s`]}>
              The farmer automatically responds to threats near the barn. He attacks enemy plants in its defense ring and animals that have hit the barn. Fighting takes priority over filling his bucket.
            </Entry>
          </section>
          <section className="fieldGroup" aria-label="Player controls">
            <h3>Player controls</h3>
            <Entry icon="💧" title="Buy water" stats={[<><Coin /> {WATER_BUY_PRICE} / drop</>, "Instant tank purchase"]}>
              Click the bottom water button to add one drop to the tank when there is room. The pump supplies free water over time; buying water avoids that wait. The farmer still has to load and deliver it.
            </Entry>
            <Entry icon="🔨" title="Queue a barn repair" stats={["One unit per click"]}>
              Click the bottom hammer to request a repair. Repeated clicks queue more units, so you choose how much work to request. Use Queue to reorder or cancel waiting work.
            </Entry>
            <Entry icon="🔔" title="Call home" stats={["Travel time"]}>
              Ring the bell to interrupt the current job and bring the farmer back to the barn. His queued jobs stay in place.
            </Entry>
            <Entry icon="☠️" title="Stop watering" stats={["Toggle on a selected plant"]}>
              Use the skull button to stop watering a plant and let it die. Missing water drops become skulls. Toggle it again to resume watering.
            </Entry>
          </section>
          <section className="fieldGroup" aria-label="Barn rules">
            <h3>Barn rules</h3>
            <details className="fieldDetails">
              <summary>Active Barn Rules</summary>
              {side.rules.note.trim() && <p className="rulesNote">“{side.rules.note.trim()}”</p>}
              <ul className="fieldSteps">{rulesSummary(side.rules).map((line) => <li key={line}>{line}</li>)}</ul>
            </details>
            {requests && <details className="fieldDetails">
              <summary>Rule requests</summary>
              <p className="fieldHint">Ask the barn manager in chat to change a rule.</p>
              {requests.length === 0 && <p className="fieldHint">No requests yet.</p>}
              {requests.map((request) => (
                <div className="reqRow" key={request.id}>
                  <div className="reqText">{request.text}</div>
                  <div className="reqMeta">{request.status.replace("_", " ")} · {gameTime(request.tick)}</div>
                  {request.note && <div className="reqNote">{request.note}</div>}
                </div>
              ))}
            </details>}
          </section>
        </>}
        {tab === "upgrades" && <>
          <p className="fieldHint">Barn health is a starting match setting (200 HP by default), not an upgrade. Every upgrade costs 10 × n coins, where n is its current level. Starting stats are Level 1; Level 5 is the maximum. Upgrades take effect immediately when paid; no farmer work or installation time.</p>
          <table className="upgradeCostTable" aria-label="Shared upgrade costs">
            <caption>Cost per upgrade · applies to all five upgrades</caption>
            <thead><tr><th scope="col">New level</th>{[2,3,4,5].map(level => <th scope="col" key={level}>{level}</th>)}</tr></thead>
            <tbody><tr><th scope="row"><Coin /> Coins</th>{[10,20,30,40].map(cost => <td key={cost}>{cost}</td>)}</tr></tbody>
          </table>
          <UpgradeList title="Farmer upgrades" ids={FARMER_UPGRADE_IDS} side={side} />
          <UpgradeList title="Barn upgrades" ids={BARN_UPGRADE_IDS} side={side} />
        </>}
      </div>
    </OverlaySheet>
  );
}
