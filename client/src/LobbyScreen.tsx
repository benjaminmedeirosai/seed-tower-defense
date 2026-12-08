import { useEffect, useRef, useState, type ReactNode } from "react";
import { App } from "./App";
import { OverlaySheet } from "./OverlaySheet";
import { ScreenshotPreview, ScreenshotShare } from "./ScreenshotShare";
import { browserStorage } from "./game-storage";
import { BARN_HEALTH_OPTIONS, MATCH_SPEEDS, TIMEOUT_COUNTS, isPhoneViewport, readDeviceStats, type DeviceStats } from "./match-settings";
import { other } from "./game";
import { lobbyRoom, openLobby, sessionToken, type LobbyState } from "./lobby";

function savedName() {
  try {
    return localStorage.getItem("seed-tower-defense:player-name") ?? "";
  } catch {
    return "";
  }
}

export default function LobbyScreen({ onHub, onPhone, menuShell }: {
  onHub(): void;
  menuShell?(content: ReactNode): ReactNode;
  onPhone(device?: DeviceStats): void;
}) {
  const [room, setRoom] = useState(() => lobbyRoom(new URLSearchParams(location.search).get("lobby")));
  const [roomInput, setRoomInput] = useState(room);
  const [name, setName] = useState(savedName);
  const [player, setPlayer] = useState<string | null>(() => savedName() || null);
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
  if (match) {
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
        returnToLobby: () => session.current?.returnToLobby(id),
      }} />
    );
  }

  const isHost = state?.status === "online" && state.self === state.host;
  const content = (
        <div className="lobbyContent">
          <form className="lobby-room hubStageDetail" onSubmit={(event) => {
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
          {invite && !copied && <label>Invite link<input readOnly value={invite} onFocus={(event) => event.currentTarget.select()} /></label>}
          {!player ? (
            <form className="lobby-form" onSubmit={(event) => {
              event.preventDefault();
              const displayName = name.trim().slice(0, 24);
              if (!displayName) return;
              try { localStorage.setItem("seed-tower-defense:player-name", displayName); } catch { /* This visit still works. */ }
              setPlayer(displayName);
            }}>
              <label>Display name
                <input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} required autoComplete="nickname" />
              </label>
              <button type="submit" className="restartBtn" disabled={!name.trim()}>Enter lobby</button>
            </form>
          ) : state?.status === "online" ? (
            <>
              <p role="status">{state.message || (state.playing ? "A match is in progress." :
                isHost ? "You’re hosting. The match starts when both players are ready." : "Connected. The match starts when both players are ready.")}</p>
              <h2>Players online</h2>
              <p className="lobby-history-note">Two players per lobby. Keep the host’s lobby open and awake.</p>
              <ul className="lobby-roster">
                {state.members.map((entry) => (
                  <li key={entry.id}>
                    <span>{entry.name}{entry.id === state.self ? " (you)" : ""}{entry.id === state.host && <small> · Host</small>}</span>
                    {entry.id === state.self ? (
                      <button type="button" className="hubBack lobbyReady" aria-pressed={entry.ready} disabled={state.playing}
                        onClick={() => session.current?.setReady(!entry.ready)}>{entry.ready ? "Cancel ready" : "Ready"}</button>
                    ) : <span>{entry.ready ? "Ready" : "Not ready"}</span>}
                  </li>
                ))}
              </ul>
              {state.canChangeHost && !state.playing && (
                <button type="button" className="hubBack" onClick={() => session.current?.changeHost()}>Change host</button>
              )}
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
              {isHost && !state.playing ? (
                <fieldset className="match-options">
                  <legend>Match settings</legend>
                  <label>Game speed
                    <select value={state.settings.speed} onChange={(event) => {
                      const speed = MATCH_SPEEDS.find((value) => String(value) === event.target.value);
                      if (speed) session.current?.configure({ ...state.settings, speed });
                    }}>
                      {MATCH_SPEEDS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
                    </select>
                  </label>
                  <label>Timeouts per player
                    <select value={state.settings.timeouts} onChange={(event) => {
                      const timeouts = TIMEOUT_COUNTS.find((value) => String(value) === event.target.value);
                      if (timeouts !== undefined) session.current?.configure({ ...state.settings, timeouts });
                    }}>
                      {TIMEOUT_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}
                    </select>
                  </label>
                  <label className="match-health">Starting barn HP
                    <select value={state.settings.barnHealth} onChange={event => session.current?.configure({ ...state.settings, barnHealth: Number(event.target.value) })}>
                      {BARN_HEALTH_OPTIONS.map(hp => <option key={hp} value={hp}>{hp} HP</option>)}
                    </select>
                  </label>
                </fieldset>
              ) : <p>Speed {state.settings.speed}× · {state.settings.timeouts} timeouts per player · Barns {state.settings.barnHealth} HP</p>}
            </>
          ) : (
            <>
              <p role="status">{state?.message || "Finding the lobby…"}</p>
              {state?.status === "error" && <button type="button" className="hubBack" onClick={() => session.current?.retry()}>Try again</button>}
            </>
          )}

        </div>
  );
  return menuShell ? menuShell(content) : <div className="game"><OverlaySheet title="Multiplayer lobby" screen onClose={onHub} closeLabel="Back to main menu">{content}</OverlaySheet></div>;
}
