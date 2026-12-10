import { issueSync } from "./issue-sync";
import { historySync } from "./history-sync";
import { storeRun, versusRun } from "./match-history";
import { isScreenshot, type SharedScreenshot } from "./screenshot";
import Peer, { type DataConnection } from "peerjs";
import { gameTick, MATCH_MAPS_BY_ID, TICK_MS, type GameState, type SideId } from "./game";
import { applyMatchAction, freshVersus, isObject, playerView, type MatchAction } from "./versus";

import { DEFAULT_MATCH_SETTINGS, BARN_HEALTH_OPTIONS, MATCH_SPEEDS, type DeviceStats, type MatchSettings } from "./match-settings";

// Match settings and snapshots must share the same protocol on both clients.
export const CHANNEL = "seed-tower-defense-v20";
export const FEEDBACK_LABEL = "seed-feedback-reader-v1";
export const feedbackHostId = (room: string) => `benjaminmedeirosai-${CHANNEL}-${room}`;
const SIDES = ["P", "E"] as const;
const HEARTBEAT_MS = 3000;
const CONNECTION_LOST_MS = 15_000;
const CONNECTION_TIMEOUT = 30_000;
const MAX_MEMBERS = 2;
const DEFAULT_ROOM = "main";

export type LobbyMember = { id: string; name: string; ready: boolean };

function isMember(value: unknown): value is LobbyMember {
  return isObject(value) && typeof value.id === "string"
    && typeof value.name === "string" && typeof value.ready === "boolean";
}
export type MatchPlayer = {
  name: string;
  device: DeviceStats;
  connected: boolean;
  wantsPlay: boolean;
};

export type MatchView = {
  id: string;
  side: SideId;
  game: GameState;
  settings: MatchSettings;
  players: Record<SideId, MatchPlayer>;
};
export type LobbyState = {
  status: "connecting" | "online" | "error";
  message: string;
  self: string;
  host: string;
  members: LobbyMember[];
  devices?: Record<string, DeviceStats>;
  canChangeHost?: boolean;
  screenshot?: SharedScreenshot;
  playing: boolean;
  settings: MatchSettings;
  match: MatchView | null;
};

type Seat = MatchPlayer & { peerId: string; token: string };
type Match = { id: string; game: GameState; settings: MatchSettings; seats: Record<SideId, Seat>; returned: Set<SideId> };
type Identity = { token: string; device: DeviceStats };
type HandOff = "claiming" | "joining";

function isDevice(value: unknown): value is DeviceStats {
  if (!isObject(value) || typeof value.touch !== "boolean") return false;
  const dimensions = [value.width, value.height, value.screenWidth, value.screenHeight];
  return dimensions.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 32768)
    && typeof value.pixelRatio === "number" && value.pixelRatio > 0 && value.pixelRatio <= 20;
}

function isSettings(value: unknown): value is MatchSettings {
  return isObject(value) && typeof value.mapId === "string" && Object.hasOwn(MATCH_MAPS_BY_ID, value.mapId) && MATCH_SPEEDS.some((speed) => speed === value.speed)
    && BARN_HEALTH_OPTIONS.some((health) => health === value.barnHealth);
}

function isPlayer(value: unknown): value is MatchPlayer {
  return isObject(value) && typeof value.name === "string" && isDevice(value.device)
    && typeof value.connected === "boolean" && typeof value.wantsPlay === "boolean";
}

export function sessionToken(): string {
  const key = "seed-tower-defense:lobby-session";
  const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
  try {
    const saved = sessionStorage.getItem(key) ?? localStorage.getItem(key);
    if (saved) { sessionStorage.setItem(key, saved); localStorage.setItem(key, saved); return saved; }
    sessionStorage.setItem(key, token);
    localStorage.setItem(key, token);
  } catch { /* Use an in-memory token when storage is unavailable. */ }
  return token;
}

export function lobbyRoom(value: string | null): string {
  return value && /^[a-z0-9][a-z0-9-]{0,31}$/.test(value) ? value : DEFAULT_ROOM;
}

export function openLobby(
  room: string, name: string, onChange: (state: LobbyState) => void, onNotice: (message: string) => void,
  identity: Identity,
) {
  try { localStorage.setItem("seed-tower-defense:last-lobby", room); } catch { /* Memory-only lobby still works. */ }
  const recoveryKey = `seed-tower-defense:match-recovery:${room}`;
  let savedAt = 0;
  const hostId = `benjaminmedeirosai-${CHANNEL}-${room}`;
  let localDevice = identity.device;
  let settings = DEFAULT_MATCH_SETTINGS;
  let hostLastSeen = 0;
  let pendingReturn: string | null = null;
  let hosting = false;
  let handOff: HandOff | null = null;
  let signalingTimer: ReturnType<typeof setTimeout> | undefined;
  let peer: Peer | null = null;
  let uplink: DataConnection | null = null;
  let match: Match | null = null;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let online = false;
  let retries = 0;
  let closed = false;
  let roomMessage = "";
  let screenshotRequest = 0;
  let pendingScreenshot: { id: number; finish(delivered: boolean): void } | undefined;
  let view: LobbyState = { status: "connecting", message: "Finding the lobby…", self: "", host: hostId, members: [], playing: false, settings, match: null };
  const connections = new Map<string, DataConnection>();
  const issueLinks = new Map<DataConnection, ReturnType<typeof issueSync>>();
  const feedbackReaders = new Map<DataConnection, ReturnType<typeof issueSync> | null>();
  const historyLinks = new Map<DataConnection, ReturnType<typeof historySync>>();
  const roster = new Map<string, LobbyMember>();
  const identities = new Map<string, Identity>();
  const lastSeen = new Map<string, number>();
  const transferClients = new Set<string>();

  function saveRecovery(force = false) {
    if (!hosting || !match || (!force && Date.now() - savedAt < 1000)) return;
    savedAt = Date.now();
    try { localStorage.setItem(recoveryKey, JSON.stringify({ protocol: CHANNEL, savedAt, match: { ...match, returned: [...match.returned] } })); } catch { /* Quota failures cannot interrupt play. */ }
  }
  function clearRecovery() { try { localStorage.removeItem(recoveryKey); } catch { /* Storage may be unavailable. */ } }
  function restoreMatch(): Match | null {
    try {
      const record = JSON.parse(localStorage.getItem(recoveryKey) ?? "null");
      const saved = record?.match;
      if (record?.protocol !== CHANNEL || Date.now() - record.savedAt > 7 * 86400_000 || !saved || typeof saved.id !== "string" || !isSettings(saved.settings)
        || saved.game?.v !== 7 || saved.game?.versus !== true || !saved.game?.sides?.P || !saved.game?.sides?.E || saved.game.gameOver
        || !SIDES.every(side => isPlayer(saved.seats?.[side]) && typeof (saved.seats[side] as Seat).peerId === "string" && typeof (saved.seats[side] as Seat).token === "string")
        || !SIDES.some(side => saved.seats[side].peerId === hostId && saved.seats[side].token === identity.token)) return null;
      saved.game.paused = true;
      for (const side of SIDES) { saved.seats[side].connected = saved.seats[side].peerId === hostId; saved.seats[side].wantsPlay = false; }
      return { ...saved, returned: new Set<SideId>() };
    } catch { return null; }
  }
  const saveOnExit = () => saveRecovery(true);
  window.addEventListener("pagehide", saveOnExit);

  function update(patch: Partial<LobbyState>) {
    view = { ...view, ...patch };
    onChange(view);
  }

  function send(conn: DataConnection | null | undefined, message: Record<string, unknown>) {
    if (conn?.open) conn.send(message);
  }

  function startHistorySync(conn: DataConnection) {
    if (!issueLinks.has(conn)) issueLinks.set(conn, issueSync(message => send(conn, message)));
    if (!historyLinks.has(conn)) historyLinks.set(conn, historySync((message) => send(conn, message)));
  }

  function receiveHistory(conn: DataConnection, message: Record<string, unknown>) {
    if (typeof message.type === "string" && message.type.startsWith("issue-")) void issueLinks.get(conn)?.receive(message);
    if (typeof message.type === "string" && message.type.startsWith("history-")) {
      void historyLinks.get(conn)?.receive(message);
    }
  }

  function stopMatch() {
    clearInterval(tickTimer);
    match = null;
  }

  function reset() {
    pendingScreenshot?.finish(false);
    view = { ...view, screenshot: undefined };
    hosting = false;
    clearTimeout(signalingTimer);
    clearTimeout(connectTimer);
    clearTimeout(retryTimer);
    stopMatch();
    online = false;
    const old = peer;
    peer = null;
    uplink = null;
    connections.clear();
    for (const link of historyLinks.values()) link.close();
    historyLinks.clear();
    for (const link of issueLinks.values()) link.close();
    issueLinks.clear();
    feedbackReaders.forEach((link, conn) => { link?.close(); conn.close(); }); feedbackReaders.clear();
    roster.clear();
    identities.clear();
    lastSeen.clear();
    transferClients.clear();
    old?.destroy();
  }

  function retryHandOff(message: string) {
    reset();
    if (++retries > 5) {
      handOff = null;
      fail("Host change didn’t finish. Reopen the lobby to try again.");
      return;
    }
    update({ status: "connecting", members: [], devices: undefined, canChangeHost: false, message });
    retryTimer = setTimeout(() => {
      if (handOff === "claiming") claim();
      else if (handOff === "joining") join();
    }, 350 * retries);
  }

  function guestLost(message: string) {
    if (handOff) {
      retryHandOff("Reconnecting to the new host…");
      return;
    }
    const current = view.match;
    reset();
    retries++;
    if (!current && retries > 4) {
      update({ status: "error", message, members: [], devices: undefined, playing: false, match: null });
      return;
    }
    const retained = current && !current.game.gameOver ? {
      ...current,
      game: { ...current.game, paused: true },
      players: {
        P: { ...current.players.P, connected: false, wantsPlay: false },
        E: { ...current.players.E, connected: false, wantsPlay: false },
      },
    } : null;
    update({
      status: "connecting",
      message: retained ? "Connection lost. Rejoining your match…" : message,
      playing: !!retained, members: [], devices: undefined, match: retained,
    });
    retryTimer = setTimeout(retained ? () => join() : claim, Math.min(5000, 400 * retries) + Math.random() * 350);
  }

  function fail(message: string) {
    if (view.match && !hosting && !view.match.game.gameOver) {
      guestLost(message);
      return;
    }
    reset();
    update({ status: "error", message, playing: false, members: [], devices: undefined, match: null });
  }

  function sideFor(id: string): SideId | null {
    const current = match;
    return current ? SIDES.find((side) => !current.returned.has(side) && current.seats[side].peerId === id) ?? null : null;
  }

  function syncClock() {
    clearInterval(tickTimer);
    if (!match || match.game.paused || match.game.gameOver) return;
    tickTimer = setInterval(() => {
      if (!match) return;
      gameTick(match.game);
      publishMatch();
      if (match.game.gameOver) {
        clearInterval(tickTimer);
        const run = versusRun(match.id, match.game, match.seats.P.name, match.seats.E.name);
        if (run) void storeRun(run).then(() => {
          for (const link of historyLinks.values()) void link.announce(run);
        });
      }
    }, TICK_MS / match.settings.speed);
  }

  function pauseMatch() {
    if (!match || match.game.gameOver) return;
    match.game.paused = true;
    saveRecovery(true);
    for (const side of SIDES) match.seats[side].wantsPlay = false;
    syncClock();
    publishMatch();
  }

  function control(id: string, matchId: unknown, kind: unknown) {
    const side = sideFor(id);
    if (!match || match.id !== matchId || !side || match.game.gameOver) return;
    const seat = match.seats[side];
    if (kind === "pause" && !match.game.paused) {
      pauseMatch();
    } else if (kind === "play" && match.game.paused && SIDES.every((s) => match!.seats[s].connected)) {
      seat.wantsPlay = true;
      if (SIDES.every((s) => match!.seats[s].wantsPlay)) {
        match.game.paused = false;
        syncClock();
      }
      publishMatch();
    }
  }

  function transferHost(conn: DataConnection) {
    if (!hosting || match || handOff || !peer || !conn.open || !view.canChangeHost) return;
    handOff = "joining";
    retries = 0;
    // Releasing the signaling ID leaves the data channel open for this message.
    send(conn, { type: "host-transfer", settings });
    hosting = false;
    online = false;
    peer.disconnect();
    update({ status: "connecting", members: [], devices: undefined, canChangeHost: false, screenshot: undefined, message: "Changing host…" });
    retryTimer = setTimeout(() => {
      if (closed || handOff !== "joining") return;
      reset();
      join();
    }, 900);
  }

  function broadcastRoom() {
    const members = Array.from(roster.values());
    const playing = match !== null;
    const keepMatch = sideFor(hostId) !== null;
    const canChangeHost = hosting && !playing && members.length === 2
      && members.some((member) => transferClients.has(member.id));
    update({ members, devices: deviceList(), playing, settings, canChangeHost, message: roomMessage, ...(keepMatch ? {} : { match: null }) });
    for (const [id, conn] of connections) {
      if (!roster.has(id)) continue;
      send(conn, { type: "room", protocol: CHANNEL, members, playing, settings, canChangeHost, message: roomMessage, seated: sideFor(id) !== null });
    }
  }

  function renameMember(id: string, next: string) {
    const member = roster.get(id);
    const clean = next.replace(/\s+/g, " ").trim().slice(0, 24);
    if (!member || !clean) return;
    roster.set(id, { ...member, name: clean });
    if (match) for (const side of SIDES) if (match.seats[side].peerId === id) match.seats[side].name = clean;
    broadcastRoom(); publishMatch();
  }

  function publishMatch() {
    if (!match) return;
    saveRecovery();
    const { id, game, seats, settings: config } = match;
    function publicPlayer(seat: Seat): MatchPlayer {
      const { name, device, connected, wantsPlay } = seat;
      return { name, device, connected, wantsPlay };
    }
    const players = { P: publicPlayer(seats.P), E: publicPlayer(seats.E) };
    for (const side of SIDES) {
      const seat = seats[side];
      if (match.returned.has(side) || !seat.connected) continue;
      const snapshot = playerView(game, side);
      if (seat.peerId === hostId) {
        update({ match: { id, side, game: structuredClone(snapshot), settings: config, players } });
      } else {
        send(connections.get(seat.peerId), { type: "snapshot", id, side, settings: config, players, state: JSON.stringify(snapshot) });
      }
    }
  }

  function returnFromMatch(id: string) {
    const side = sideFor(id);
    if (!match || !side) return;
    clearRecovery();
    if (!match.game.gameOver) {
      roomMessage = `${match.seats[side].name} left the match.`;
      stopMatch();
    } else {
      match.returned.add(side);
      if (match.returned.size === 2) stopMatch();
    }
    broadcastRoom();
  }

  function loseSeat(id: string) {
    const side = sideFor(id);
    if (!match || !side) return;
    if (match.game.gameOver) {
      returnFromMatch(id);
    } else {
      match.seats[side].connected = false;
      pauseMatch();
    }
  }

  function deviceList(): Record<string, DeviceStats> {
    return Object.fromEntries([...identities].map(([id, { device }]) => [id, device]));
  }

  function updateDevice(id: string, device: DeviceStats) {
    const player = identities.get(id);
    if (!player) return;
    player.device = device;
    update({ devices: deviceList() });
    const side = sideFor(id);
    if (match && side) {
      match.seats[side].device = device;
      publishMatch();
    }
  }

  function apply(id: string, matchId: unknown, action: unknown) {
    const side = sideFor(id);
    if (!match || match.id !== matchId || !side || match.game.gameOver || match.game.paused) return;
    const message = applyMatchAction(match.game, side, action);
    publishMatch();
    if (!message) return;
    if (id === hostId) onNotice(message);
    else send(connections.get(id), { type: "notice", message });
  }

  function accept(conn: DataConnection) {
    if (conn.label === FEEDBACK_LABEL) {
      if (feedbackReaders.size >= 8) { conn.close(); return; }
      feedbackReaders.set(conn, null);
      conn.on("open", () => feedbackReaders.set(conn, issueSync(message => send(conn, message))));
      conn.on("data", raw => { if (isObject(raw) && typeof raw.type === "string" && raw.type.startsWith("issue-")) void feedbackReaders.get(conn)?.receive(raw); });
      const closeReader = () => { feedbackReaders.get(conn)?.close(); feedbackReaders.delete(conn); };
      conn.on("close", closeReader); conn.on("error", () => { closeReader(); conn.close(); });
      return;
    }
    const owner = peer;
    if (conn.label !== CHANNEL || connections.has(conn.peer) || connections.size >= MAX_MEMBERS + 1) {
      conn.close();
      return;
    }
    connections.set(conn.peer, conn);
    const deadline = setTimeout(() => {
      if (!roster.has(conn.peer)) {
        conn.close();
        remove();
      }
    }, CONNECTION_TIMEOUT);
    const remove = () => {
      clearTimeout(deadline);
      if (peer !== owner || connections.get(conn.peer) !== conn) return;
      connections.delete(conn.peer);
      historyLinks.get(conn)?.close();
      historyLinks.delete(conn);
      issueLinks.get(conn)?.close();
      issueLinks.delete(conn);
      loseSeat(conn.peer);
      lastSeen.delete(conn.peer);
      transferClients.delete(conn.peer);
      identities.delete(conn.peer);
      roster.delete(conn.peer);
      if (hosting) broadcastRoom();
    };
    conn.on("close", remove);
    conn.on("error", () => { conn.close(); remove(); });
    watchConnection(conn);
    conn.on("data", (value: unknown) => {
      if (peer !== owner || connections.get(conn.peer) !== conn || !isObject(value)) return;
      lastSeen.set(conn.peer, Date.now());
      const member = roster.get(conn.peer);
      if (!member) {
        if (value.type !== "hello" || value.protocol !== CHANNEL || typeof value.name !== "string"
          || typeof value.token !== "string" || !/^\d{1,10}(?:-\d{1,10}){3}$/.test(value.token) || !isDevice(value.device)) {
          conn.close();
          remove();
          return;
        }
        clearTimeout(deadline);
        const current = match;
        const disconnected = current ? SIDES.filter((side) => !current.returned.has(side) && !current.seats[side].connected) : [];
        const resumeSide = current && SIDES.find((side) => {
          const seat = current.seats[side];
          return !current.returned.has(side) && seat.peerId !== hostId && seat.token === value.token;
        });
        const reserved = disconnected.length;
        if (!resumeSide && roster.size + reserved >= MAX_MEMBERS) {
          send(conn, { type: "full" });
          setTimeout(() => { conn.close(); remove(); }, 1000);
          return;
        }
        identities.set(conn.peer, { token: value.token, device: value.device });
        if (value.hostTransfer === true) transferClients.add(conn.peer);
        if (current && resumeSide) {
          const seat = current.seats[resumeSide];
          const oldId = seat.peerId;
          if (seat.connected) pauseMatch();
          seat.peerId = conn.peer;
          seat.connected = true;
          seat.device = value.device;
          connections.get(oldId)?.close();
          roster.set(conn.peer, { id: conn.peer, name: seat.name, ready: false });
          broadcastRoom();
          publishMatch();
        } else {
          roster.set(conn.peer, { id: conn.peer, name: value.name.trim().slice(0, 24) || "Guest", ready: false });
          roomMessage = "";
          broadcastRoom();
        }
        startHistorySync(conn);
      } else if (value.type === "display-name" && typeof value.name === "string") {
        renameMember(conn.peer, value.name);
      } else if (value.type === "screenshot" && hosting && Number.isSafeInteger(value.request) && isScreenshot(value.image)) {
        update({ screenshot: { image: value.image, sender: member.name } });
        send(conn, { type: "screenshot-received", request: value.request });
        onNotice(`Screenshot from ${member.name}. Open Settings to view it.`);
      } else if (value.type === "request-host-transfer") {
        transferHost(conn);
      } else if (value.type === "control") {
        control(conn.peer, value.id, value.kind);
      } else if (value.type === "device" && isDevice(value.device)) {
        updateDevice(conn.peer, value.device);
      } else if (value.type === "ready" && typeof value.ready === "boolean" && !sideFor(conn.peer)) {
        roster.set(conn.peer, { ...member, ready: value.ready });
        broadcastRoom();
        startMatch();
      } else if (value.type === "action") {
        apply(conn.peer, value.id, value.action);
      } else if (value.type === "return" && value.id === match?.id) {
        returnFromMatch(conn.peer);
      } else {
        receiveHistory(conn, value);
      }
    });
  }

  function watchConnection(conn: DataConnection) {
    conn.on("open", () => {
      const connection = conn.peerConnection;
      connection?.addEventListener("connectionstatechange", () => {
        if (connection.connectionState === "disconnected" || connection.connectionState === "failed") conn.close();
      });
    });
  }

  function join(hostCandidate?: Peer) {
    if (closed) return;
    peer = null;
    hostCandidate?.destroy();
    const guest = new Peer();
    peer = guest;
    clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      if (peer !== guest) return;
      if (handOff) retryHandOff("Waiting for the new host…");
      else guestLost("Couldn’t reach this room’s host over WebRTC. Keep the host’s lobby open and awake, then retry, or create a new room and share its invite. If a fresh room also fails, try another network; this connection may need a TURN relay.");
    }, CONNECTION_TIMEOUT);
    guest.on("open", (id) => {
      if (peer !== guest) return;
      const conn = guest.connect(hostId, { label: CHANNEL, reliable: true });
      uplink = conn;
      watchConnection(conn);
      update({ self: id, message: "Connecting directly to the room’s host…" });
      conn.on("open", () => {
        if (peer === guest) send(conn, { type: "hello", protocol: CHANNEL, name, token: identity.token, device: localDevice, hostTransfer: true });
      });
      conn.on("close", () => {
        if (peer === guest) guestLost(online ? "Host disconnected. Reopening the lobby…" : "Looking for the lobby again…");
      });
      conn.on("error", () => {
        if (peer === guest) guestLost("Connection interrupted. Reopening the lobby…");
      });
      conn.on("data", (value: unknown) => {
        if (peer !== guest || !isObject(value)) return;
        hostLastSeen = Date.now();
        if (value.type === "ping") {
          send(conn, { type: "pong" });
        } else if (online && value.type === "host-transfer" && !view.playing && isSettings(value.settings)) {
          settings = value.settings;
          retries = 0;
          handOff = "claiming";
          retryHandOff("Taking over as host…");
        } else if (value.type === "full") {
          handOff = null;
          fail("This lobby already has two players. Join another room or create a new one and share its invite.");
        } else if (value.type === "room" && value.protocol === CHANNEL && isSettings(value.settings) && Array.isArray(value.members)
          && value.members.length <= MAX_MEMBERS && value.members.every(isMember) && value.members.some((member) => member.id === id)) {
          clearTimeout(connectTimer);
          online = true;
          retries = 0;
          handOff = null;
          update({
            status: "online",
            canChangeHost: value.canChangeHost === true,
            members: value.members,
            playing: value.playing === true,
            settings: value.settings,
            message: typeof value.message === "string" ? value.message : "",
            ...(value.seated ? {} : { match: null }),
          });
          startHistorySync(conn);
        } else if (online && value.type === "snapshot" && typeof value.id === "string"
          && isSettings(value.settings) && isObject(value.players) && isPlayer(value.players.P) && isPlayer(value.players.E)
          && (value.side === "P" || value.side === "E") && typeof value.state === "string" && value.state.length < 500_000) {
          try {
            const game = JSON.parse(value.state) as GameState;
            if (game.versus === true && game.v === 7 && game.sides?.P && game.sides.E) {
              if (pendingReturn === value.id) {
                pendingReturn = null;
                send(conn, { type: "return", id: value.id });
                return;
              }
              update({ match: { id: value.id, side: value.side, game, settings: value.settings, players: { P: value.players.P, E: value.players.E } } });
            }
          } catch {
            // Ignore an invalid snapshot. The next update contains the whole state.
          }
        } else if (online && value.type === "screenshot-received" && pendingScreenshot?.id === value.request) {
          pendingScreenshot?.finish(true);
        } else if (online && value.type === "notice" && typeof value.message === "string") {
          onNotice(value.message.slice(0, 200));
        } else if (online) {
          receiveHistory(conn, value);
        }
      });
    });
    guest.on("error", (error) => {
      if (peer !== guest) return;
      if (error.type === "peer-unavailable" || online) guestLost("Connection interrupted. Reopening the lobby…");
      else if (handOff) retryHandOff("Waiting for the new host…");
      else fail("Couldn’t connect to the lobby. Try again.");
    });
  }

  function restoreSignaling(candidate: Peer) {
    clearTimeout(signalingTimer);
    signalingTimer = setTimeout(() => {
      if (peer !== candidate || !candidate.disconnected) return;
      if (candidate.destroyed) return;
      candidate.reconnect();
    }, HEARTBEAT_MS);
  }

  function claim() {
    if (closed) return;
    const candidate = new Peer(hostId);
    peer = candidate;
    connectTimer = setTimeout(() => {
      if (handOff) retryHandOff("Taking over as host…");
      else fail("Couldn’t establish a WebRTC connection. Try again.");
    }, CONNECTION_TIMEOUT);
    candidate.on("open", () => {
      if (peer !== candidate) return;
      clearTimeout(connectTimer);
      online = true;
      retries = 0;
      if (hosting) return;
      handOff = null;
      hosting = true;
      roomMessage = "";
      roster.set(hostId, { id: hostId, name, ready: false });
      identities.set(hostId, { token: identity.token, device: localDevice });
      match = restoreMatch();
      if (match) { settings = match.settings; roomMessage = "Your match is saved. Rejoin when you’re ready."; }
      update({ status: "online", self: hostId });
      broadcastRoom();
      if (match) publishMatch();
    });
    candidate.on("connection", (conn) => {
      if (peer === candidate) accept(conn);
      else conn.close();
    });
    candidate.on("error", (error) => {
      if (peer !== candidate) return;
      if (handOff === "claiming") retryHandOff("Taking over as host…");
      else if (error.type === "unavailable-id" && !online) join(candidate);
      else if (online && error.type === "webrtc") return;
      else if (hosting) restoreSignaling(candidate);
      else fail("Couldn’t reach PeerJS signaling. Try again.");
    });
    candidate.on("disconnected", () => {
      if (peer === candidate && hosting) restoreSignaling(candidate);
    });
  }

  const heartbeat = setInterval(() => {
    if (hosting) {
      for (const [id, conn] of connections) {
        if (!roster.has(id)) continue;
        if (Date.now() - (lastSeen.get(id) ?? 0) >= CONNECTION_LOST_MS) conn.close();
        else send(conn, { type: "ping" });
      }
    } else if (online && Date.now() - hostLastSeen >= CONNECTION_LOST_MS) {
      guestLost("Host connection lost. Reopening the lobby…");
    }
  }, HEARTBEAT_MS);

  function startMatch() {
    if (!online || view.self !== hostId || match) return;
    const ready = [...roster.values()].filter((member) => member.ready);
    const first = ready[0];
    const second = ready[1];
    if (!first || !second) return;
    // getRandomValues also works when the LAN test server is served over HTTP.
    const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
    function makeSeat(member: LobbyMember): Seat {
      const player = identities.get(member.id)!;
      return {
        peerId: member.id, token: player.token, name: member.name, device: player.device, connected: true,
        wantsPlay: false,
      };
    }
    const game = freshVersus(settings.barnHealth, settings.mapId);
    game.speed = settings.speed;
    match = { id, game, settings, seats: { P: makeSeat(first), E: makeSeat(second) }, returned: new Set() };
    roster.set(first.id, { ...first, ready: false });
    roster.set(second.id, { ...second, ready: false });
    roomMessage = "";
    broadcastRoom();
    publishMatch();
    syncClock();
  }

  claim();
  return {
    close() { saveRecovery(true); window.removeEventListener("pagehide", saveOnExit); closed = true; clearInterval(heartbeat); reset(); },
    rename(next: string) {
      const clean = next.replace(/\s+/g, " ").trim().slice(0, 24);
      if (!clean) return;
      name = clean;
      if (hosting) renameMember(hostId, clean);
      else send(uplink, { type: "display-name", name: clean });
    },
    retry() {
      reset();
      handOff = null;
      retries = 0;
      update({ status: "connecting", message: "Finding the lobby…", members: [], playing: false, match: null });
      claim();
    },
    setReady(ready: boolean) {
      if (!online || sideFor(view.self)) return;
      if (view.self === hostId) {
        const member = roster.get(hostId);
        if (!member) return;
        roster.set(hostId, { ...member, ready });
        broadcastRoom();
        startMatch();
      } else send(uplink, { type: "ready", ready });
    },
    shareScreenshot(image: string): Promise<boolean> {
      const conn = uplink;
      if (hosting || !online || !conn?.open || pendingScreenshot || !isScreenshot(image)) return Promise.resolve(false);
      const id = ++screenshotRequest;
      return new Promise((resolve) => {
        const finish = (delivered: boolean) => {
          clearTimeout(timer);
          pendingScreenshot = undefined;
          resolve(delivered);
        };
        const timer = setTimeout(() => finish(false), 10_000);
        pendingScreenshot = { id, finish };
        send(conn, { type: "screenshot", request: id, image });
      });
    },
    changeHost() {
      if (!online || !view.canChangeHost || view.playing) return;
      if (!hosting) {
        send(uplink, { type: "request-host-transfer" });
        return;
      }
      const guest = view.members.find((member) => member.id !== hostId);
      const conn = guest && connections.get(guest.id);
      if (conn) transferHost(conn);
    },
    configure(config: MatchSettings) {
      if (!online || !hosting || match || !isSettings(config)) return;
      settings = config;
      for (const [id, member] of roster) roster.set(id, { ...member, ready: false });
      broadcastRoom();
    },
    device(device: DeviceStats) {
      if (!isDevice(device) || Object.keys(device).every((key) => device[key as keyof DeviceStats] === localDevice[key as keyof DeviceStats])) return;
      localDevice = device;
      if (hosting) updateDevice(hostId, device);
      else send(uplink, { type: "device", device });
    },
    control(id: string, kind: "pause" | "play") {
      if (!online || view.match?.id !== id) return;
      if (hosting) control(hostId, id, kind);
      else send(uplink, { type: "control", id, kind });
    },
    action(id: string, action: MatchAction) {
      if (view.match?.id !== id) return;
      if (view.match.game.paused) {
        onNotice("Match is paused.");
        return;
      }
      if (view.self === hostId) apply(hostId, id, action);
      else send(uplink, { type: "action", id, action });
    },
    returnToLobby(id: string) {
      if (view.match?.id !== id) return;
      if (!online) {
        pendingReturn = id;
        update({ match: null, message: "Leaving the match when the connection returns…" });
        return;
      }
      if (view.self === hostId) returnFromMatch(hostId);
      else send(uplink, { type: "return", id });
    },
  };
}
