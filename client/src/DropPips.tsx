export function DropPips({ n, total = 3, wateringOff = false }: { n: number; total?: number; wateringOff?: boolean }) {
  return (
    <span className="pips" role="img" aria-label={n + " of " + total + " water drops" + (wateringOff ? ", watering disabled" : "")}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < n ? "on" : wateringOff ? "skull" : "off"}>{i >= n && wateringOff ? "☠️" : "💧"}</span>
      ))}
    </span>
  );
}
