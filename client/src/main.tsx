import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./App";
import type { GameStorage } from "./game-storage";
import "./space-theme.css";

const spaceStorage: GameStorage = {
  loadGame: api.loadGame,
  saveGame: api.saveGame,
  claimGameNumber: api.claimGameNumber,
  getPendingWorld: api.getPendingWorld,
  getWorldResults: api.getWorldResults,
  getBarnRules: api.getBarnRules,
  recordWorldResult: (args) => api.recordWorldResult({
    ...args,
    worldId: args.worldId as Parameters<typeof api.recordWorldResult>[0]["worldId"],
  }),
};

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App api={spaceStorage} />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
