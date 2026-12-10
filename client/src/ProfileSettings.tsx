import { useEffect, useState } from "react";
import { historyProfile, setDisplayName } from "./match-history";

export function ProfileSettings() {
  const [name, setName] = useState(() => historyProfile().name);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const refresh = () => setName(historyProfile().name);
    window.addEventListener("history-profile-changed", refresh);
    return () => window.removeEventListener("history-profile-changed", refresh);
  }, []);
  return <fieldset className="enemyColorSettings profileSettings">
    <legend>Player</legend>
    <form onSubmit={event => {
      event.preventDefault();
      const saved = setDisplayName(name);
      if (saved) { setName(saved); setMessage("Display name saved."); }
      else setMessage("Enter a display name.");
    }}>
      <label>Display name<input autoComplete="nickname" maxLength={24} required value={name}
        onChange={event => { setName(event.target.value); setMessage(""); }} /></label>
      <button type="submit" className="hubBack" disabled={!name.trim()}>Save name</button>
      {message && <p className="fieldHint" role="status">{message}</p>}
    </form>
    <p className="fieldHint">Used for your game history, leaderboards, and multiplayer name on this device.</p>
  </fieldset>;
}
