import { ANIMALS, COLS, PLANTS, ROWS, coordLabel, gateTiles, isBarnTile, resolveWorldGrants, type MatchMap, type WorldDef } from "./game";

export function MapPreview({ map, headStart }: { map: MatchMap; headStart?: WorldDef }) {
  const grants = resolveWorldGrants(map, headStart);
  const units = [
    ...grants.enemyPlants.map(g => ({ ...g, ...PLANTS[g.species], side: "Enemy" })),
    ...grants.playerPlants.map(g => ({ ...g, ...PLANTS[g.species], side: "Player" })),
    ...grants.enemyAnimals.map(g => ({ ...g, ...ANIMALS[g.species], side: "Enemy" })),
  ];
  return <svg className="mapPreview" viewBox={`0 0 ${COLS * 8} ${ROWS * 8}`} role="img" aria-label={`${map.name} map preview${headStart ? " with starting units" : ""}`}>
    <desc>Enemy barn at the top; your barn at the bottom. {units.map(g => `${g.side} ${g.name} at ${coordLabel(g.r, g.c)}`).join(". ")}</desc>
    {Array.from(map.terrain, (soil, i) => <rect key={i} x={(i % COLS) * 8} y={Math.floor(i / COLS) * 8} width="7" height="7" rx="1"
      fill={isBarnTile(Math.floor(i / COLS), i % COLS) ? "#b66247" : soil === "f" ? "#66482b" : soil === "a" ? "#a39463" : "#415b2a"} />)}
    {gateTiles(map.gate).map(({ r, c }) => <path key={`${r},${c}`} d={`M${c * 8 + 2} ${r * 8 + 1}v5m3-5v5m-4-2h5`} stroke="#f2dfb0" strokeWidth="1.5" />)}
    {units.map(g => <g key={`${g.side}-${g.r}-${g.c}`} data-starting-unit={g.species} data-row={g.r} data-col={g.c}>
      <title>{g.side} {g.name} at {coordLabel(g.r, g.c)}</title>
      <rect x={g.c * 8} y={g.r * 8} width="7" height="7" rx="1" fill={g.side === "Enemy" ? "#372818" : "#203a32"} stroke={g.side === "Enemy" ? "#efbd70" : "#83d9bd"} strokeWidth="0.5" />
      <text x={g.c * 8 + 3.5} y={g.r * 8 + 5.8} textAnchor="middle" fontSize="6.5">{g.icon}</text>
    </g>)}
  </svg>;
}
