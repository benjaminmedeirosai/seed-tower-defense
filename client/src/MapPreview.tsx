import { COLS, ROWS, gateTiles, isBarnTile, type MatchMap } from "./game";

export function MapPreview({ map }: { map: MatchMap }) {
  return <svg className="mapPreview" viewBox={`0 0 ${COLS * 8} ${ROWS * 8}`} role="img" aria-label={`${map.name} map preview`}>
    {Array.from(map.terrain, (soil, i) => <rect key={i} x={(i % COLS) * 8} y={Math.floor(i / COLS) * 8} width="7" height="7" rx="1"
      fill={isBarnTile(Math.floor(i / COLS), i % COLS) ? "#b66247" : soil === "f" ? "#66482b" : soil === "a" ? "#a39463" : "#415b2a"} />)}
    {gateTiles(map.gate).map(({ r, c }) => <path key={`${r},${c}`} d={`M${c * 8 + 2} ${r * 8 + 1}v5m3-5v5m-4-2h5`} stroke="#f2dfb0" strokeWidth="1.5" />)}
  </svg>;
}
