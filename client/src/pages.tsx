import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState, useEffect, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { startIssueReceiver } from "./issue-sharing";
import { App } from "./App";
import { browserStorage } from "./game-storage";
import type { DeviceStats } from "./match-settings";
import "./pages.css";

const Lobby = lazy(() => import("./LobbyScreen"));
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Pages() {
  useEffect(startIssueReceiver, []);
  const [screen, setScreen] = useState<"hub" | "lobby">(
    () => new URLSearchParams(location.search).has("lobby") ? "lobby" : "hub",
  );

  const [phone, setPhone] = useState<DeviceStats>();
  const openMultiplayer = () => setScreen("lobby");
  const openHub = () => {
    queryClient.removeQueries({ queryKey: ["saved-game"] });
    const url = new URL(location.href);
    if (url.searchParams.has("lobby")) {
      url.searchParams.delete("lobby");
      history.replaceState(null, "", url);
    }
    setScreen("hub");
  };

  const frameStyle: CSSProperties | undefined = phone && {
    "--phone-width": `${phone.width}px`,
    "--phone-height": `${phone.height}px`,
  } as CSSProperties;
  return (
    <div className="phone-frame" style={frameStyle}>
      {screen === "hub" ? <App api={browserStorage} landing openLobby={openMultiplayer} /> : (
        <Suspense fallback={
          <App api={browserStorage} landing openLobby={openMultiplayer} multiplayerContent={<p role="status">Loading multiplayer…</p>} />
        }>
          <Lobby onHub={openHub} onPhone={setPhone} menuShell={content => (
            <App api={browserStorage} landing openLobby={openMultiplayer} multiplayerContent={content} />
          )} />
        </Suspense>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><Pages /></QueryClientProvider>,
);
