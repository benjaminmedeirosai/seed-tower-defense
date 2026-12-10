# Seed Tower Defense

## Play

The site opens to **Solo**, with Campaign, Free Play, and History in its second navigation row. Campaign and Free Play share one active save and one green Resume button. Starting either mode replaces that save; campaign progress and completed match history remain intact. Free Play lets you choose an opponent, map, enemy head start, and starting barn health. Saves and campaign records live in the current browser. Phones show five taller main tabs: Solo, Multiplayer, Game Guide, Tutorial, and Strategies. At 760px and above, Settings and Feedback move from the title row into the main navigation.

**Tutorial** opens a separate practice field with enemy AI disabled. It walks through seed selection, real growth stages, animal launches and routes, then offers untimed practice before a tour of the stats and farmer controls. Exit returns to the main menu and preserves the previous solo game. Tutorial sessions do not enter match history.

Multiplayer connects to the remembered two-player lobby in the background (default **main**); choose **Multiplayer** to view it. The first player there hosts it. The lobby name, compact invite button, and controls to join or create another room appear at the top. A full lobby stays limited to two people; additional devices can switch rooms or create a new room and share its invite. The roster identifies the host and shows each player’s readiness. Your **Ready** button sits on your player row. When both players are ready, the match starts automatically. Either player can select **Change host** before the match. Match settings sit below the roster. The host chooses game speed and starting barn health before readying up; changing settings clears both ready states. At 1×, a game second lasts one real second. Use 0.5× for a slower match. Either player can pause without a limit; a lost connection also pauses the match until both players press **Play**. A returning player reconnects to their remembered lobby in the background and can select **Rejoin match**. The player identity survives tab closure, and the host stores a local recovery snapshot so reopening the host browser restores the paused match. The host’s browser runs the match and must be open and awake for play to advance. GitHub Pages serves the app; PeerJS handles signaling and WebRTC connects devices directly. Some networks block direct connections and require a TURN relay, which is not configured by this app. Local previews and published copies should use different room names when testing.

The game fills the window and adapts to its width. The host can open **Player device stats** in the lobby. During a match, **Settings** shows both players’ viewport and screen dimensions, pixel ratio, touch support.

Multiplayer no longer shows a Screenshot sharing section. Use **Feedback** to attach and share screenshots with their game context. The existing in-match screenshot controls remain available in match Settings.

## Rules and tutorial shortcuts

The tutorial’s **Chapters** menu can jump to any lesson and prepares the required practice field, farmer, and resources. Water practice compares one-drop and three-drop trips, including buying the Bucket upgrade from the base two-drop bucket, then guides a Pump purchase.

The coin and water counters show estimated income and net water flow per 60 game seconds. Their detail panels include recorded Coinflower earnings and water-level shares, purchased/overflowed/delivered drops, unintended thirst losses, and supply or delivery pressure. Older saves begin recording these histories when loaded; the panels show the recording start time.

All upgrades cost **10 × current level** coins and apply immediately when paid. Starting stats are **Level 1**, the maximum is **Level 5**, and the four purchases cost 10, 20, 30, and 40 coins. Pitchfork adds **5 damage** per level. Barn Health is a starting match setting, not an upgrade. Free Play and multiplayer default both barns to **200 HP** and let you choose another starting value. Campaign enemy barns have **100 HP in stages 1–2, 200 HP in stages 3–6, and 300 HP in stages 7–12**; your barn starts at **200 HP**. Water purchases and barn repairs are manual only. Each click of the repair button queues one unit; click repeatedly to choose how many units to repair. The farmer tops up his bucket whenever tank water is available at the barn, at **1 second per drop**; fighting takes priority. The base bucket holds **2 drops**. Movement starts at **0.7 tiles/second**, with **+0.1 tiles/second** per Speed level.

After their drawn route ends, animals take deterministic shortest approaches toward the enemy barn, resolving equal paths by stepping along rows before columns. A barn-adjacent animal stops to attack on its next step. Animals attack nearby plants before chasing shooters. Retaliation allows just one clear step into attack range, so plant screens are chewed through rather than circled. Pigs require a target directly ahead before slamming; side tiles receive splash damage. A vacant center cannot trigger a slam against separated plants. Every Bramble struck retaliates independently.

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

Use **💬 Send feedback** from the game menu or the main menu’s Feedback button. **Save feedback** stores the game snapshot, message, device/layout diagnostics, and attachments in this browser’s IndexedDB. Use **📎 Attach files** for images or other files, or paste images directly into the message area. Up to eight attachments are supported, with non-image files up to 2 MB each and 4 MB of encoded attachment data in total; images are compressed. **View all feedback** lists saved and received feedback, reporter/device, sharing status, and open/fixed status, with export, share, fix, and reopen actions. Existing saved reports remain available.

During local development, opening a report or the tracker connects to the report receiver. A localhost page on the developer’s laptop receives reports; LAN clients can share after the connection is confirmed. Share always saves locally first and waits for the receiving browser to persist the report before confirming success. Keep the localhost page open and awake. The local build preserves a random receiver address in ignored `dist/issue-receiver.json`; it is never published under `docs/`. Deployed pages share through connected lobby peers, without a dedicated report receiver or a local-network restriction.

Explicitly shared reports and later status changes also synchronize over multiplayer connections, including through intermediate devices. Unshared local reports stay private. Newer status revisions win, with deterministic tie-breaking for concurrent edits. Feedback and attachments remain available offline in each browser after synchronization.

### Queue display

Settings → **Queue layout** chooses Sidebar or Overlay and remembers the preference. The bottom-left Queue button opens or closes either layout. The saved Sidebar/Overlay choice applies at every width, including phones. Sidebar uses up to 360px; phone layouts use a compact 106–116px sidebar with an icon and wrapping text above 30px controls; bottom-overlay controls remain 44px, leaving more width for the board. Its header contains Clear queue and a single Sidebar/Overlay toggle; the bottom-left Queue button also collapses it. Resource stats stay centered in the top toolbar, independent of the queue. Only one purchase of each upgrade type can be pending; its price corner shows its position in the combined visible queue. Overlay and sidebar share a header with the layout toggle and Clear queue, and an independently scrolling job list. Queue rows separate position, job icon, and description; brief “Auto priority” notices explain automatic nearby planting or urgent watering decisions.

The app always fills the browser window. Seed and animal pickers scale from about 70px squares on phones to 83px on tablets. Selected plants, animals, queued seeds, and gates show anchored popovers without resizing the board. Queue timers are omitted, row controls are 44px squares, and row numbers are hidden below 760px.

Settings → Display independently remembers Summon pickers and Object details placement: Near selected tile (default) or Bottom of screen. Both placements overlay the board without resizing it. Detail panels fit their contents; route controls match the footer control height.

The bell recalls the farmer, then holds him at the barn with his weapon drawn for three game seconds. Its progress ring shows the guard interval; active combat takes priority, and bucket filling/work resume afterward. Feedback uses an editable message area for mobile image insertion and a Paste image button. Clipboard API image reads require HTTPS (or same-device localhost); Attach files works on LAN HTTP connections too.

Feedback shows an icon-based connection state, disables Save after successful persistence, and resets that confirmation when edited. Confirmed sharing opens a thank-you screen with links to open/all feedback. Viewing history preserves the draft. Compact farmer controls use available width for readable status text.

Drag the queue sidebar’s right-hand divider to choose its width. The preference survives reloads and is constrained to the available screen space. Double-click the divider to reset; keyboard arrows adjust it, with Home/End for limits. Queue cards use compact, medium, or full layouts based on the sidebar’s own width (30/36/44px controls); bottom-overlay controls stay 44px.

Queue rows have neutral borders. Both queue headers place an icon-only layout switch beside the title. Clear queue is red and sits immediately before the layout switch when the panel is wide enough, or on its own row in narrow panels. The layout icons distinguish side-by-side and top/bottom panels.

Production feedback can be read at `?lobby=ROOM&feedback=1` while that lobby’s host is online. This feedback-only connection does not occupy a player seat. The history screen offers an Open feedback link and Export all feedback (JSON), including attachments and diagnostics. Only explicitly shared feedback synchronizes; each receiving browser keeps an offline copy and can relay it to future peers. Share confirmation waits for a peer to persist the record. GitHub Pages is static: curl can fetch the app, but browser-stored feedback must be retrieved through the browser or its JSON export, not a server API.

Feedback, resource breakdowns, the in-game guide, and strategies share a responsive panel layout. Phones use the area below the game’s stats bar; tablets use centered cards with margins and scrolling bodies. Resource and feedback cards cap at 560px; guide/strategy cards cap at 720px. Home-page guide/strategy content has a 760px reading width. Opening resource details leaves the board and footer in place underneath.

The lobby connects in the background while browsing the main menu or playing solo. The Multiplayer tab shows a connection light; opening it reveals invite, player, and match setup cards. A new browser connects as Farmer until a display name is entered. Rejoining remains explicit so a recovered multiplayer match does not interrupt a solo game. Host recovery checkpoints are saved at most once per second and on page exit; after a browser crash the last second may be lost. Recovery uses the same browser profile/site storage and is retained for seven days. Both clients must reload when the multiplayer protocol changes.

At 720px and above, Campaign places stage selection on the left and the selected stage’s details and leaderboard on the right. Free Play pairs its opponent list with a setup card showing the selected opponent, map, head start, and barn health. Narrow screens keep the stacked layout.

The multiplayer lobby uses the same 720px breakpoint: room/invite controls and diagnostics sit on the left, with players, rejoin, and match setup on the right. Phones stack those cards. The setup heading is inside its card rather than spanning its border.

### Named maps

Campaign, Free Play, the guide, and multiplayer use the same map names and previews. Existing layouts are Crossroads (standard middle band/four fence sections), Greenway (wide fertile band/no fences), and Narrow Divide (one fertile row/six fence sections). Five additional maps use the standard 8 × 11 board:

- Garden Keeps: fertile gardens enclosed by fences around each barn, with dry ground outside.
- Ribbon Fields: lengthwise ribbons of dry soil, grass, and fertile soil.
- Clover Basin: a rounded fertile center, grass surrounding it, and dry outer edges.
- Twin Lanes: two fertile center columns connecting the barns.
- East Orchard: a fenced fertile orchard in the eastern two columns, with a single middle-row entrance at F6; the board edge closes its eastern side.

Every layout is symmetric between the two ends, including East Orchard (both players see the same eastern flank). Multiplayer exposes map, speed, and starting barn HP; the host's choice is replicated to the guest before the match starts. Free Play combines any map with an independent AI and head start; grants that collide with a fence move to the nearest open tile on the enemy's half. Multirow fence sections keep independent damage and repair state across saves. Smaller board sizes are deferred so routes, formations, and board scaling keep one standard geometry.

Campaign has twelve stages, with each campaign map played twice: Crossroads (1–2), Narrow Divide (3–4), Clover Basin (5–6), Garden Keeps (7–8), Double Pens (9–10), and East Orchard (11–12). Existing stage IDs remain stable for progress and history. Garden Watch has a symmetric four-Pod line and two Chickens; Keep Siege has four Brambles, two Pods, two Coinflowers, and two Goats. Eastern Crown has three rear Coinflowers, three Pods, two Brambles, and a Chicken/Goat/Pig trio near the barn. Orchard Barrage fills all ten tiles inside the orchard with mature enemy Pods, including the southern half, backed by three rear Coinflowers. Chicken King puts six Chickens in one rear pen; Royal Roost fills both enemy pens with twelve. Both use Pressure Offense AI. Both sides still start with 45 coins and no free upgrades; asset value alone does not measure the difficulty of a fortified position.

Map dropdowns include brief layout facts alongside the name. Multiplayer places a larger preview beside its setup controls; Campaign uses a larger preview aligned to the top of its map details.

Campaign and Free Play map previews show the actual starting plants and animals, including placements adjusted around fences. Enemy animals start near their barn (beside the walls on Garden Keeps), with preset routes around fences. Penned Chickens are the exception: they start inside their rear pens and must chew through one fence row before advancing. Both sides start with 45 coins; head-start assets are additional and do not cost the enemy starting coins. These placements apply to new matches; existing saves keep their current units.

Double Pens has mirrored 3×2 pens on both flanks of both barns. The board edge and barn sides close the back pens; single fence rows 3 and 9 screen them from midfield. The central two columns stay open. This map is also selectable in Free Play and multiplayer. Penned head starts retain fence-breaking routes when combined with other Free Play maps.

## Recorded games

New matches record the full event history and structured player commands, with game-second timing, sequence order, exact animal routes, planting coordinates, upgrade queueing and purchase times, queue edits, farmer orders, and rules changes. Action context captures coins, water, upgrades, barn health, units, and farmer work; enemy plants also mark the species actually visible to the player. The initial state and a rules/build fingerprint are retained. Balance changes during a resumed recording add a version-change checkpoint. Games resumed from before recording began are labeled partial; earlier missing events cannot be reconstructed.

Each completed campaign attempt is kept in the stage leaderboard, including losses, draws, and attempts stopped by starting another game; every winning time is ranked instead of collapsing each player to one row. Level tiles and the selected stage header retain the personal-best winning time. The on-screen live log keeps a short tail, while the archive retains all recorded events. Active recordings and completed histories use IndexedDB, with a small localStorage resume marker. History displays events in pages and offers per-game and all-history JSON exports. Completed solo games announce themselves immediately to connected lobby peers, including games finished after the connection opened; a 30-second inventory check also catches newly stored records. Devices must be connected to the same lobby to exchange histories. If your phone has a separate player ID, select one of its leaderboard entries and choose “This is me” to include that profile in your personal-best badges. Large histories transfer in chunks with a 64 MiB transfer limit; failures are shown instead of silently sending an empty history. Both devices must use this updated build to transfer large recordings. Existing smaller histories remain compatible.

Match decisions are deterministic: animals use a fixed shortest-path tie-break, launches use the first clear front door, Baseline mirrors every second visible action after four ticks, and initiative uses a persistent fixed action cycle. No gameplay RNG or seed is needed. Profile and network IDs still use random identifiers; those do not affect game decisions.

## Campaign AI simulations

Run `bun sim/campaign-ai.ts` to test every campaign stage with all nine live AI loadouts in the player seat. Each stage keeps its assigned enemy AI, standing units, map, and barn health. The player keeps the normal 200 HP barn, starting purse, and player-side farmer rules. No UI autoplay is enabled. Each seat has independent AI decision state; Baseline's mirror observes completed actions rather than hidden seed orders.

The default is one deterministic trial per pairing and a 3,600-game-second limit: 108 matches total. Repeating the same setup and action sequence produces the same result; extra identical trials do not measure win probability. Results distinguish wins, losses, draws, and timeouts. Zero AI wins is not proof a stage is impossible for a human. The default JSON output is `/private/tmp/seed-campaign-ai-results.json`. Set `CAMPAIGN_SAMPLES`, `CAMPAIGN_HORIZON`, or `CAMPAIGN_OUTPUT` to change the run, and pass stage numbers to select stages, for example `bun sim/campaign-ai.ts 9 10 11 12`. Existing files in `sim/results/` describe the earlier random-decision engine and earlier campaign order, not this deterministic revision.

Settings → Player lets you change your display name (up to 24 characters). It updates the name on this device, existing solo history rows, and a connected multiplayer lobby without dropping the match. The profile ID and times remain unchanged; peers receive the name update.

Solo → History → Results summarizes synced human-play results by campaign level and enemy AI. Wins and losses form the win-rate denominator; draws and stopped attempts remain separate counts. Median completion times use wins only. Rule-version and player-profile filters keep older balance settings and personal results distinguishable. Fewer than five decided games is marked Early data. Enemy-AI win rate includes the stages and head starts it faced, so it is observational evidence, not a controlled AI-versus-AI strength ranking.
