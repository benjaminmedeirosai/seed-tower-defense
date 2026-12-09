import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, useEffect, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { startIssueReceiver, startFeedbackReader } from "./issue-sharing";
import { App } from "./App";
import { browserStorage } from "./game-storage";
import type { DeviceStats } from "./match-settings";
import "./pages.css";

import Lobby from "./LobbyScreen";
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Pages() {
  useEffect(startIssueReceiver, []);
  useEffect(() => { const params = new URLSearchParams(location.search); return params.has("feedback") ? startFeedbackReader(params.get("lobby") ?? "main") : undefined; }, []);
  const params = new URLSearchParams(location.search);
  const feedbackOnly = params.has("feedback");
  const [phone, setPhone] = useState<DeviceStats>();

  const frameStyle: CSSProperties | undefined = phone && {
    "--phone-width": `${phone.width}px`,
    "--phone-height": `${phone.height}px`,
  } as CSSProperties;
  return (
    <div className="phone-frame" style={frameStyle}>
      {feedbackOnly ? <App api={browserStorage} landing openLobby={() => { location.href = `?lobby=${encodeURIComponent(params.get("lobby") ?? "main")}`; }} /> : (
        <Lobby onHub={() => {}} onPhone={setPhone} menuShell={(content, status) => (
          <App api={browserStorage} landing openLobby={() => {}} multiplayerContent={content}
            multiplayerStatus={status} initialMultiplayer={params.has("lobby")} />
        )} />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><Pages /></QueryClientProvider>,
);
