# Seed Tower Defense

## Play

The site opens to the **main menu**. Campaign and Free Play each have an independent save and Resume button. Free Play lets you choose an opponent, terrain, enemy head start, and starting barn health. Saves and campaign records live in the current browser.

**Settings → Start tutorial** opens a separate practice field with enemy AI disabled. It walks through seed selection, real growth stages, animal launches and routes, then offers untimed practice before a tour of the stats and farmer controls. Exit returns to the main menu and preserves the previous solo game. Tutorial sessions do not enter match history.

Choose **Multiplayer** to join a two-player lobby (default **main**). The first player there hosts it. The lobby name, compact invite button, and controls to join or create another room appear at the top. A full lobby stays limited to two people; additional devices can switch rooms or create a new room and share its invite. The roster identifies the host and shows each player’s readiness. Your **Ready** button sits on your player row. When both players are ready, the match starts automatically. Either player can select **Change host** before the match. Match settings sit below the roster. The host chooses game speed, timeouts per player, and starting barn health before readying up; changing settings clears both ready states. At 1×, a game second lasts one real second. Use 0.5× for a slower match. A timeout or a lost connection pauses the match until both players press **Play**. A disconnected player can reclaim their seat from the same browser tab, including after a reload. The host’s browser runs the match and must stay open and awake. GitHub Pages serves the app; PeerJS handles signaling and WebRTC connects devices directly. Some networks block direct connections and require a TURN relay, which is not configured by this app. Local previews and published copies should use different room names when testing.

On desktop the game sits in a centered phone-sized frame capped at 860px high and fitted to shorter screens. The host can open **Player device stats** in the lobby. During a match, **Settings** shows both players’ viewport and screen dimensions, pixel ratio, touch support, and timeout balances.

The guest can choose **Share screenshot** in match **Settings** or under **Screenshot sharing** in the lobby. Pick an existing screenshot, preview it, and choose **Send to host**. The host can view the latest screenshot in match **Settings** or from the lobby. The image is sent directly over the game connection and kept in the current host browser session.

## Rules and tutorial shortcuts

The tutorial’s **Chapters** menu can jump to any lesson and prepares the required practice field, farmer, and resources. Water practice compares one-drop and three-drop trips, including buying the Bucket upgrade from the base two-drop bucket, then guides a Pump purchase.

The coin and water counters show estimated income and net water flow per 60 game seconds. Their detail panels include recorded Coinflower earnings and water-level shares, purchased/overflowed/delivered drops, unintended thirst losses, and supply or delivery pressure. Older saves begin recording these histories when loaded; the panels show the recording start time.

All upgrades cost **10 × current level** coins and apply immediately when paid. Starting stats are **Level 1**, the maximum is **Level 5**, and the four purchases cost 10, 20, 30, and 40 coins. Pitchfork adds **5 damage** per level. Barn Health is a starting match setting, not an upgrade. Free Play and multiplayer default both barns to **200 HP** and let you choose another starting value. Campaign stages 1–6 give the enemy **200, 200, 250, 300, 350, and 400 HP** respectively; your barn starts at **200 HP**. Water purchases and barn repairs are manual only. Each click of the repair button queues one unit; click repeatedly to choose how many units to repair. The farmer tops up his bucket whenever tank water is available at the barn, at **1 second per drop**; fighting takes priority. The base bucket holds **2 drops**. Movement starts at **0.7 tiles/second**, with **+0.1 tiles/second** per Speed level.

After their drawn route ends, animals take varied shortest approaches toward the enemy barn, mixing row and column steps. Animals attack nearby plants before chasing shooters. Retaliation allows just one clear step into attack range, so plant screens are chewed through rather than circled. Pigs require a target directly ahead before slamming; side tiles receive splash damage. A vacant center cannot trigger a slam against separated plants. Every Bramble struck retaliates independently.

Plant health, damage, and Coinflower payout intervals use explicit editable tables in `client/src/game.ts`. Water and soil percentages in the dictionary are approximate summaries, not combat rules. Coinflower payouts are one coin each; soil and water change the time between payouts.

## GitHub Pages

In repository **Settings → Pages**, use **Deploy from a branch**, select **main**, and choose **/(root)** or **/docs**. Both contain an `index.html` that opens the compiled game. The root entry loads assets from `docs/`; publishing `/docs` serves those same assets directly. No custom GitHub Actions deployment workflow is required. PeerJS Cloud handles multiplayer signaling.

Run the build before committing UI or game changes, and commit the generated `index.html`, `.nojekyll`, and `docs/` files along with the source. The build also refreshes ignored `dist/` for the existing local preview server.

For a local build, use Node.js and Bun 1.3.10 from the repository root.

```sh
npm ci --prefix client
npm run typecheck --prefix client
npm run build --prefix client
python3 -m http.server --directory dist 8000
```

Open [localhost:8000](http://localhost:8000). To try 1v1 on one computer, open the same lobby in two browser profiles, or use a regular window and a private window.

For a phone test, connect the phone and computer to the same Wi-Fi and serve the build with `python3 -m http.server 8000 --bind 0.0.0.0 --directory dist`. Open `http://<computer-LAN-IP>:8000` on both devices, choose **Multiplayer**, and enter a display name on each device. Mark both players ready, then select **Start 1v1** on the host. PeerJS signaling requires internet access.

### Feedback

Use **💬 Send feedback** from the game menu or Settings. **Save feedback** stores the game snapshot, message, device/layout diagnostics, and attachments in this browser’s IndexedDB. Use **📎 Attach files** for images or other files, or paste images directly into the message area. Up to eight attachments are supported, with non-image files up to 2 MB each and 4 MB of encoded attachment data in total; images are compressed. **Settings → Feedback history** lists saved and received feedback, reporter/device, sharing status, and open/fixed status, with export, share, fix, and reopen actions. Existing saved reports remain available.

During local development, opening a report or the tracker connects to the report receiver. A localhost page on the developer’s laptop receives reports; LAN clients can share after the connection is confirmed. Share always saves locally first and waits for the receiving browser to persist the report before confirming success. Keep the localhost page open and awake. The local build preserves a random receiver address in ignored `dist/issue-receiver.json`; it is never published under `docs/`. Deployed pages offer browser-local saving and export without a dedicated report receiver.

Explicitly shared reports and later status changes also synchronize over multiplayer connections, including through intermediate devices. Unshared local reports stay private. Newer status revisions win, with deterministic tie-breaking for concurrent edits. Feedback and attachments remain available offline in each browser after synchronization.

### Queue display

Settings → **Queue layout** chooses Sidebar or Overlay and remembers the preference. The bottom-left Queue button opens or closes either layout. The saved Sidebar/Overlay choice applies at every width, including phones. Sidebar uses up to 360px; phone layouts use a compact 106–116px sidebar with an icon and wrapping text above 30px controls; bottom-overlay controls remain 44px, leaving more width for the board. Its header contains Clear queue and a single Sidebar/Overlay toggle; the bottom-left Queue button also collapses it. Resource stats stay centered in the top toolbar, independent of the queue. Only one purchase of each upgrade type can be pending; its price corner shows its position in the combined visible queue. Overlay and sidebar share a header with the layout toggle and Clear queue, and an independently scrolling job list. Queue rows separate position, job icon, and description; brief “Auto priority” notices explain automatic nearby planting or urgent watering decisions.

The app always fills the browser window. Seed and animal pickers scale from about 70px squares on phones to 83px on tablets. Selected plants, animals, queued seeds, and gates show anchored popovers without resizing the board. Queue timers are omitted, row controls are 44px squares, and row numbers are hidden below 760px.

Settings → Display independently remembers Summon pickers and Object details placement: Near selected tile (default) or Bottom of screen. Both placements overlay the board without resizing it. Detail panels fit their contents; route controls match the footer control height.

The bell recalls the farmer, then holds him at the barn with his weapon drawn for three game seconds. Its progress ring shows the guard interval; active combat takes priority, and bucket filling/work resume afterward. Feedback uses an editable message area for mobile image insertion and a Paste image button. Clipboard API image reads require HTTPS (or same-device localhost); Attach files works on LAN HTTP connections too.

Feedback shows an icon-based connection state, disables Save after successful persistence, and resets that confirmation when edited. Confirmed sharing opens a thank-you screen with links to open/all feedback. Viewing history preserves the draft. Compact farmer controls use available width for readable status text.

Drag the queue sidebar’s right-hand divider to choose its width. The preference survives reloads and is constrained to the available screen space. Double-click the divider to reset; keyboard arrows adjust it, with Home/End for limits. Queue cards use compact, medium, or full layouts based on the sidebar’s own width (30/36/44px controls); bottom-overlay controls stay 44px.

Queue rows have neutral borders. Both queue headers place an icon-only layout switch beside the title. Clear queue is red and sits immediately before the layout switch when the panel is wide enough, or on its own row in narrow panels. The layout icons distinguish side-by-side and top/bottom panels.
