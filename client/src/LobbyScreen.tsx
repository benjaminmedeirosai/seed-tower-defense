import { useEffect, useRef, useState, type ReactNode } from "react";
import { MapPreview } from "./MapPreview";
import { App } from "./App";
import { OverlaySheet } from "./OverlaySheet";
import { ScreenshotPreview, ScreenshotShare } from "./ScreenshotShare";
import { browserStorage } from "./game-storage";
import { BARN_HEALTH_OPTIONS, MATCH_SPEEDS, isPhoneViewport, readDeviceStats, type DeviceStats } from "./match-settings";
import { MATCH_MAPS, MATCH_MAPS_BY_ID, other } from "./game";
import { lobbyRoom, openLobby, sessionToken, type LobbyState } from "./lobby";

function lastRoom() { try { return localStorage.getItem("seed-tower-defense:last-lobby"); } catch { return null; } }

function savedName() {
  try {
    return localStorage.getItem("seed-tower-defense:player-name") ?? "";
  } catch {
    return "";
  }
}

export default function LobbyScreen({ onHub, onPhone, menuShell }: {
  onHub(): void;
  menuShell?(content: ReactNode, status?: LobbyState["status"]): ReactNode;
  onPhone(device?: DeviceStats): void;
}) {
  const [room, setRoom] = useState(() => lobbyRoom(new URLSearchParams(location.search).get("lobby") ?? lastRoom()));
  const [enterMatch, setEnterMatch] = useState(false);
  const [roomInput, setRoomInput] = useState(room);
  const [name, setName] = useState(savedName);
  const [player, setPlayer] = useState<string>(() => savedName() || "Farmer");
  const [named, setNamed] = useState(() => !!savedName());
  const [state, setState] = useState<LobbyState>();
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  const session = useRef<ReturnType<typeof openLobby> | null>(null);

  const changeRoom = (next: string) => {
    if (next === room) return;
    const url = new URL(location.href);
    url.searchParams.set("lobby", next);
    history.replaceState(null, "", url);
    setEnterMatch(false);
    setState(undefined);
    setInvite("");
    setCopied(false);
    setRoomInput(next);
    setRoom(next);
  };

  useEffect(() => {
    if (!player) return;
    const lobby = openLobby(room, player, setState, (message) => setNotice({ message }), {
      token: sessionToken(), device: readDeviceStats(),
    });
    let resizeTimer: ReturnType<typeof setTimeout>;
    const updateDimensions = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => lobby.device(readDeviceStats()), 150);
    };
    window.addEventListener("resize", updateDimensions);
    session.current = lobby;
    return () => {
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", updateDimensions);
      session.current = null;
      lobby.close();
    };
  }, [player, room]);

  const match = state?.match;
  const otherDevice = match?.players[other(match.side)].device
    ?? state?.members.filter(({ id }) => id !== state.self).map(({ id }) => state.devices?.[id]).find(isPhoneViewport);
  useEffect(() => {
    onPhone(isPhoneViewport(otherDevice) ? otherDevice : undefined);
  }, [onPhone, otherDevice?.width, otherDevice?.height, otherDevice?.touch]);
  useEffect(() => () => onPhone(), [onPhone]);

  const copyInvite = async () => {
    const url = new URL(location.href);
    url.searchParams.set("lobby", room);
    setInvite(url.href);
    try {
      await navigator.clipboard.writeText(url.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const ownLobby = state?.self === state?.host;
  const sendScreenshot = (image: string) => session.current?.shareScreenshot(image) ?? Promise.resolve(false);
  if (match && enterMatch) {
    const { id } = match;
    return (
      <App key={id} api={browserStorage} online={{
        ...match, notice,
        screenshot: ownLobby ? state?.screenshot : undefined,
        host: ownLobby,
        sendScreenshot,
        reconnecting: state?.status === "connecting",
        control: (kind) => session.current?.control(id, kind),
        act: (action) => session.current?.action(id, action),
        returnToLobby: () => { setEnterMatch(false); session.current?.returnToLobby(id); },
      }} />
    );
  }

  const isHost = state?.status === "online" && state.self === state.host;
  const content = (
        <div className="lobbyContent">
          <div className="lobbyRoomColumn">
          <section className="lobbyHero hubStageDetail">
            <div className="lobbyHeading"><span className="lobbyEmblem" aria-hidden="true">👥</span><div><h2>Play together</h2><p>Two farmers. One field.</p></div><span className="lobbyConnection"><i className="connectionLight" data-status={state?.status ?? "offline"} />{state?.status === "online" ? "Connected" : player ? "Connecting" : "Offline"}</span></div>
          <form className="lobby-room" onSubmit={(event) => {
            event.preventDefault();
            changeRoom(lobbyRoom(roomInput));
          }}>
            <label>Lobby
              <input value={roomInput} onChange={(event) => setRoomInput(event.target.value.toLowerCase())}
                pattern="[a-z0-9][a-z0-9-]{0,31}" maxLength={32} required autoCapitalize="none" autoCorrect="off" />
            </label>
            <div className="lobby-actions">
              <button type="button" className="hubBack" onClick={copyInvite}>{copied ? "Copied" : "Copy invite"}</button>
              <button type="submit" className="hubBack" disabled={roomInput === room}>Join</button>
              <button type="button" className="hubBack" onClick={() => {
                const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
                const code = Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => alphabet[value % alphabet.length]).join("");
                changeRoom(code === room ? `${code.slice(0, 3)}${alphabet[(alphabet.indexOf(code.charAt(3)) + 1) % alphabet.length]}` : code);
              }}>New room</button>
            </div>
          </form>
          </section>
          {invite && !copied && <label>Invite link<input readOnly value={invite} onFocus={(event) => event.currentTarget.select()} /></label>}
          {named && state?.status === "online" && <div className="lobbyDiagnostics">
              {isHost && state.devices && (
                <details className="lobby-devices">
                  <summary>Player device stats</summary>
                  {state.members.map((player) => {
                    const device = state.devices?.[player.id];
                    return device && (
                      <section key={player.id} className="match-device-stats">
                        <h3>{player.name}{player.id === state.self ? " (you)" : ""}</h3>
                        <p>Viewport {device.width} × {device.height} CSS px</p>
                        <p>Screen {device.screenWidth} × {device.screenHeight} CSS px · {device.pixelRatio.toFixed(2)}× pixel ratio</p>
                        <p>{device.touch ? "Touch input" : "No touch input"}</p>
                      </section>
                    );
                  })}
                </details>
              )}
              {isHost && state.screenshot && (
                <details className="lobby-screenshot">
                  <summary>Screenshot from {state.screenshot.sender}</summary>
                  <ScreenshotPreview screenshot={state.screenshot} />
                </details>
              )}
              {!isHost && (
                <details className="lobby-screenshot">
                  <summary>Screenshot sharing</summary>
                  <ScreenshotShare send={sendScreenshot} />
                </details>
              )}
          </div>}
          </div>
          <div className="lobbyMatchColumn">
          {!named ? (
            <form className="lobby-form" onSubmit={(event) => {
              event.preventDefault();
              const displayName = name.trim().slice(0, 24);
              if (!displayName) return;
              try { localStorage.setItem("seed-tower-defense:player-name", displayName); } catch { /* This visit still works. */ }
              setNamed(true);
              setPlayer(displayName);
            }}>
              <label>Display name
                <input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} required autoComplete="nickname" />
              </label>
              <button type="submit" className="restartBtn" disabled={!name.trim()}>Enter lobby</button>
            </form>
          ) : state?.status === "online" ? (
            <>
              {match && <section className="lobbyRejoin hubStageDetail">
                <span className="lobbyEyebrow">YOUR MATCH</span><h2>{match.players[match.side].name} vs {match.players[other(match.side)].name}</h2>
                <p>{match.players[other(match.side)].connected ? "Your opponent is connected. Rejoin, then both press Play." : "Your match is paused. You can rejoin while your opponent reconnects."}</p>
                <button type="button" className="restartBtn" onClick={() => setEnterMatch(true)}>▶ Rejoin match</button>
              </section>}
              <section className="lobbyPlayers hubStageDetail">
              {state.message && <p className="lobbyStatusCopy" role="status">{state.message}</p>}
              <div className="lobbySectionHeading"><h2>Your field</h2><span>{state.members.length}/2 players</span></div>
              <ul className="lobby-roster">
                {state.members.map((entry) => (
                  <li key={entry.id}>
                    <span>{entry.name}{entry.id === state.self ? " (you)" : ""}{entry.id === state.host && <small> · Host</small>}</span>
                    {entry.id === state.self ? (
                      <button type="button" className="hubBack lobbyReady" aria-pressed={entry.ready} disabled={state.playing}
                        onClick={() => { setEnterMatch(!entry.ready); session.current?.setReady(!entry.ready); }}>{entry.ready ? "Cancel ready" : "Ready"}</button>
                    ) : <span>{entry.ready ? "Ready" : "Not ready"}</span>}
                  </li>
                ))}
                {state.members.length < 2 && <li className="lobbyEmptySeat"><span>🌱 Waiting for another farmer</span><button type="button" className="hubBack" onClick={copyInvite}>Invite friend</button></li>}
              </ul>
              <small className="lobbyFootnote">Either player can pause. Both press Play to resume.</small>
              {state.canChangeHost && !state.playing && (
                <button type="button" className="hubBack" onClick={() => session.current?.changeHost()}>Change host</button>
              )}
              </section>
              {isHost && !state.playing ? (
                <section className="match-options hubStageDetail" role="group" aria-labelledby="lobby-match-setup">
                  <h2 id="lobby-match-setup">Set up your match</h2>
                  <div className="matchSetupFields">
                  <label className="match-map">Map
                    <select value={state.settings.mapId} onChange={event => session.current?.configure({ ...state.settings, mapId: event.target.value })}>
                      {MATCH_MAPS.map(map => <option key={map.id} value={map.id}>{map.name} · {map.basics}</option>)}
                    </select>
                  </label>
                  <p className="match-map matchMapBasics">{MATCH_MAPS_BY_ID[state.settings.mapId]!.description}</p>
                  <label>Game speed
                    <select value={state.settings.speed} onChange={(event) => {
                      const speed = MATCH_SPEEDS.find((value) => String(value) === event.target.value);
                      if (speed) session.current?.configure({ ...state.settings, speed });
                    }}>
                      {MATCH_SPEEDS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
                    </select>
                  </label>
                  <label className="match-health">Starting barn HP
                    <select value={state.settings.barnHealth} onChange={event => session.current?.configure({ ...state.settings, barnHealth: Number(event.target.value) })}>
                      {BARN_HEALTH_OPTIONS.map(hp => <option key={hp} value={hp}>{hp} HP</option>)}
                    </select>
                  </label>
                  </div>
                  <div className="matchSetupPreview"><MapPreview map={MATCH_MAPS_BY_ID[state.settings.mapId]!} /></div>
                </section>
              ) : <section className="lobbyMatchSummary hubStageDetail" aria-label="Match setup"><div className="mapSummary"><MapPreview map={MATCH_MAPS_BY_ID[state.settings.mapId]!} /><div><h2>{MATCH_MAPS_BY_ID[state.settings.mapId]!.name}</h2><p>{MATCH_MAPS_BY_ID[state.settings.mapId]!.description}</p></div></div><p>Speed {state.settings.speed}× · Barns {state.settings.barnHealth} HP</p></section>}
            </>
          ) : (
            <section className="lobbyPlayers hubStageDetail">
              <p role="status">{state?.message || "Finding the lobby…"}</p>
              {state?.status === "error" && <button type="button" className="hubBack" onClick={() => session.current?.retry()}>Try again</button>}
            </section>
          )}
          </div>
        </div>
  );
  return menuShell ? menuShell(content, state?.status ?? (player ? "connecting" : undefined)) : <div className="game"><OverlaySheet title="Multiplayer lobby" screen onClose={onHub} closeLabel="Back to main menu">{content}</OverlaySheet></div>;
}
