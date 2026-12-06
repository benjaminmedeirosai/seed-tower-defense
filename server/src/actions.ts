// Actions for Seed Tower Defense.
//
// The match is a single-player game whose entire state lives in one row of
// the `game_state` table as a JSON string. The client runs the simulation,
// saves the full state here on every tick and after every action, and loads
// it back verbatim when the page opens — so leaving, reloading, or an app
// update never resets the match, and time away never advances it (the state
// carries a tick count, not a wall-clock deadline).
//
// Barn keeper pipeline: the player works out farmer-behavior rules in chat
// with the assistant (the "barn keeper"), and sends holistic AI commands
// from the in-game command panel. Each submission lands in `rule_requests`
// verbatim as "pending" (kind "rule" or "command"); the keeper reads the
// log plus the current settings (getBarnRules), writes the transcribed
// deterministic settings (setBarnRules), and resolves the request "applied"
// (with a note on what was applied) or "needs_info" (with a note on what's
// missing).
// The settings live in their own `barn_rules` row — the source of truth —
// because the client overwrites the game-state blob every tick; the client
// polls getBarnRules, applies new settings into the running match, and pops
// a "📜 Barn rules updated" badge when a request resolves.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const loadGameResponse = z.object({ state: z.string().nullable() });
const okResponse = z.object({ ok: z.literal(true) });
const saveGameResponse = z.object({ ok: z.literal(true), stored: z.boolean() });

/** The deterministic Barn Rules settings — plain data the game engine
 *  interprets. Must stay in sync with BarnRules / DEFAULT_RULES in
 *  client/src/game.ts. */
const autoQueueSettings = z.object({
  enabled: z.boolean(),
  species: z.string(),
  routePreset: z.string(),
  behavior: z.string(),
});

const seedHunterSettings = z.object({
  enabled: z.boolean(),
});

const barnRulesSettings = z.object({
  partialBucket: z.boolean(),
  stayHome: z.boolean(),
  bell: z.enum(["drop", "finish"]),
  watering: z.string(),
  leash: z.boolean(),
  autoRepairPct: z.number(),
  autoQueue: autoQueueSettings,
  seedHunter: seedHunterSettings,
  note: z.string(),
});
type BarnRulesSettings = z.infer<typeof barnRulesSettings>;

const DEFAULT_SETTINGS: BarnRulesSettings = {
  partialBucket: true,
  stayHome: false,
  bell: "drop",
  watering: "closest",
  leash: false,
  autoRepairPct: 0,
  autoQueue: { enabled: false, species: "chicken", routePreset: "bottom", behavior: "enroute" },
  seedHunter: { enabled: false },
  note: "",
};

/** The Chicken Spam migration: `autoQueue` is the RETIRED Chicken
 *  Spam standing order. Seed Attack strictly dominates it (it
 *  chooses the Chicken when the Chicken is right, and its pressure
 *  mode covers what the spam was for), so the spam no longer exists
 *  as a separate setting: any stored or incoming settings with the
 *  auto-queue still switched ON fold into Seed Attack — seedHunter
 *  enabled, autoQueue cleared — so the player's "spam chickens"
 *  intent keeps working as Seed Attack's pressure mode and nothing
 *  silently changes behavior. The field stays in the schema only
 *  so pre-retirement rows and keeper writes still parse. */
function migrateSpamSettings(s: BarnRulesSettings): BarnRulesSettings {
  if (!s.autoQueue.enabled) return s;
  return {
    ...s,
    seedHunter: { enabled: true },
    autoQueue: { ...s.autoQueue, enabled: false },
  };
}

const ruleRequestDto = z.object({
  id: z.number(),
  kind: z.enum(["rule", "command"]),
  text: z.string(),
  status: z.enum(["pending", "applied", "needs_info"]),
  note: z.string(),
  tick: z.number(),
  createdAt: z.number(),
  resolvedAt: z.number().nullable(),
});

const getBarnRulesResponse = z.object({
  settings: barnRulesSettings.nullable(),
  requests: z.array(ruleRequestDto),
});

const setBarnRulesResponse = z.object({
  ok: z.literal(true),
  settings: barnRulesSettings,
});

const addRuleRequestResponse = z.object({
  ok: z.literal(true),
  id: z.number(),
  tick: z.number(),
});

const claimGameNumberResponse = z.object({ n: z.number() });

/** Challenge Hub world ids — must stay in sync with WORLDS in
 *  client/src/game.ts (the server validates the arm/record calls
 *  against this list; the client is the definition's home). */
const worldId = z.enum([
  "first-steps",
  "pod-line-head-start",
  "open-field",
  "rich-enemy",
  "the-long-fence",
  "fortress",
]);

const getPendingWorldResponse = z.object({ worldId: z.string().nullable() });

const worldResultsResponse = z.object({
  results: z.record(z.string(), z.object({ w: z.number(), l: z.number() })),
});

const getMatchLogResponse = z.object({
  found: z.boolean(),
  /** The match's number (matches are numbered in start order via
   *  claimGameNumber); null when the save predates numbering or
   *  carries no number. */
  gameNumber: z.number().nullable(),
  tick: z.number(),
  gameOver: z.boolean(),
  endResult: z.string().nullable(),
  /** The library loadout id the opponent fields in this match (the
   *  new-match picker's choice; null when the save predates the
   *  picker, which means the Baseline AI). */
  oppLoadout: z.string().nullable(),
  /** The Challenge Hub world this match is played in (null = a
   *  standard match, or a save that predates the hub). */
  worldId: z.string().nullable(),
  log: z.array(
    z.object({
      tick: z.number(),
      side: z.string(),
      kind: z.string(),
      text: z.string(),
    }),
  ),
});

export const Actions = {
  loadGame: defineAction({
    description:
      "Loads the saved Seed Tower Defense match state (JSON string), or null when no match has been saved yet.",
    request: z.object({}),
    response: loadGameResponse,
    async handler(ctx): Promise<z.infer<typeof loadGameResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 1))
        .limit(1);
      return { state: rows[0]?.state ?? null };
    },
  }),

  saveGame: defineAction({
    description:
      "Saves the full Seed Tower Defense match state (JSON string), replacing the previously saved match — with a monotonic guard: a write whose (gameNumber, tick) is strictly older than the stored match's is REFUSED (stored: false), so a stale save — a hung request landing late, a background copy of the page still running an old match — can never resurrect a game the player has already moved past. Equal (gameNumber, tick) writes land (actions at the same tick change the state without advancing it).",
    request: z.object({ state: z.string().min(2).max(500_000) }),
    response: saveGameResponse,
    async handler(ctx, args): Promise<z.infer<typeof saveGameResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 1))
        .limit(1);
      const stamp = (raw: string | undefined): { n: number; t: number } | null => {
        if (!raw) return null;
        try {
          const d = JSON.parse(raw) as { gameNumber?: unknown; tick?: unknown };
          if (typeof d.gameNumber === "number" && typeof d.tick === "number") {
            return { n: d.gameNumber, t: d.tick };
          }
        } catch {
          // unparseable — no stamp, the write is judged on its own
        }
        return null;
      };
      const stored = stamp(rows[0]?.state);
      const incoming = stamp(args.state);
      if (
        stored && incoming &&
        (stored.n > incoming.n || (stored.n === incoming.n && stored.t > incoming.t))
      ) {
        return { ok: true as const, stored: false };
      }
      await db
        .insert(schema.gameState)
        .values({ id: 1, state: args.state, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.gameState.id,
          set: { state: args.state, updatedAt: new Date() },
        });
      return { ok: true as const, stored: true };
    },
  }),

  claimGameNumber: defineAction({
    description:
      "Claims the next match number: matches are numbered in the order they are started (Game 1, Game 2, …). The counter lives in the game_state table's id=2 row (its state column holds the last number claimed, as a decimal string) — deliberately outside the match row itself, so wiping or replacing a match never resets or reuses a number. The client calls this when a new match starts and stores the returned number in the match state.",
    request: z.object({}),
    response: claimGameNumberResponse,
    async handler(ctx): Promise<z.infer<typeof claimGameNumberResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 2))
        .limit(1);
      const prev = rows[0] ? Number.parseInt(rows[0].state, 10) : NaN;
      const n = (Number.isFinite(prev) && prev > 0 ? prev : 0) + 1;
      await db
        .insert(schema.gameState)
        .values({ id: 2, state: String(n), updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.gameState.id,
          set: { state: String(n), updatedAt: new Date() },
        });
      return { n };
    },
  }),

  armWorldStart: defineAction({
    description:
      "Arms a one-shot Challenge Hub world start: the next time the game client finds no valid saved match, it starts a fresh match in the named world instead of a standard one. Stored in the game_state table's id=3 row (outside the match row, like the game counter). Used to start a world match for the player from chat; the in-game hub starts worlds directly and does not need this.",
    request: z.object({ worldId }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.gameState)
        .values({ id: 3, state: args.worldId, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.gameState.id,
          set: { state: args.worldId, updatedAt: new Date() },
        });
      return { ok: true as const };
    },
  }),

  getPendingWorld: defineAction({
    description:
      "Returns and CLEARS the armed Challenge Hub world start (see armWorldStart), or null when none is armed. One-shot: the client calls it exactly when it is starting a fresh match, so an armed world is consumed by the start it was armed for.",
    request: z.object({}),
    response: getPendingWorldResponse,
    async handler(ctx): Promise<z.infer<typeof getPendingWorldResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 3))
        .limit(1);
      const armed = rows[0]?.state;
      if (!armed) return { worldId: null };
      await db.delete(schema.gameState).where(eq(schema.gameState.id, 3));
      const parsed = worldId.safeParse(armed);
      return { worldId: parsed.success ? parsed.data : null };
    },
  }),

  getWorldResults: defineAction({
    description:
      "Returns the player's Challenge Hub completion record: per world id, his wins and losses in finished world matches. Stored as JSON in the game_state table's id=4 row (outside the match row, so wiping or replacing a match never touches the record).",
    request: z.object({}),
    response: worldResultsResponse,
    async handler(ctx): Promise<z.infer<typeof worldResultsResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 4))
        .limit(1);
      const raw = rows[0]?.state;
      if (!raw) return { results: {} };
      try {
        // The stored JSON also carries the `recorded` game-number
        // list (recordWorldResult's idempotency ledger) — strip
        // everything that isn't a per-world {w, l} entry before
        // the strict parse.
        const rawObj = JSON.parse(raw) as Record<string, unknown>;
        const onlyResults: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rawObj)) {
          if (v && typeof v === "object" && "w" in v && "l" in v) onlyResults[k] = v;
        }
        const parsed = worldResultsResponse.safeParse({ results: onlyResults });
        return parsed.success ? parsed.data : { results: {} };
      } catch {
        return { results: {} };
      }
    },
  }),

  recordWorldResult: defineAction({
    description:
      "Records one finished Challenge Hub world match in the player's completion record (see getWorldResults): increments the world's win or loss count. Idempotent per match when the caller passes gameNumber: the recorded game numbers are kept inside the same stored JSON (a `recorded` list the responses strip), so re-recording the same finished match — the game client fires this on every load that restores a finished world match, and a home-screen widget rendering the page counts as a load — never inflates the record.",
    request: z.object({
      worldId,
      result: z.enum(["win", "lose"]),
      gameNumber: z.number().int().min(0).optional(),
    }),
    response: worldResultsResponse,
    async handler(ctx, args): Promise<z.infer<typeof worldResultsResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 4))
        .limit(1);
      let results: Record<string, { w: number; l: number }> = {};
      let recorded: number[] = [];
      const raw = rows[0]?.state;
      if (raw) {
        try {
          const parsedRaw = JSON.parse(raw) as Record<string, unknown> & { recorded?: unknown };
          const onlyResults: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(parsedRaw)) {
            if (v && typeof v === "object" && "w" in v && "l" in v) onlyResults[k] = v;
          }
          const parsed = worldResultsResponse.safeParse({ results: onlyResults });
          if (parsed.success) results = parsed.data.results;
          if (Array.isArray(parsedRaw.recorded)) {
            recorded = parsedRaw.recorded.filter(
              (n): n is number => typeof n === "number" && Number.isFinite(n),
            );
          }
        } catch {
          results = {};
          recorded = [];
        }
      }
      if (args.gameNumber !== undefined && args.gameNumber > 0 && recorded.includes(args.gameNumber)) {
        return { results };
      }
      const cur = results[args.worldId] ?? { w: 0, l: 0 };
      if (args.result === "win") cur.w += 1;
      else cur.l += 1;
      results[args.worldId] = cur;
      if (args.gameNumber !== undefined && args.gameNumber > 0) {
        recorded.push(args.gameNumber);
        if (recorded.length > 500) recorded = recorded.slice(-500);
      }
      const serialized = JSON.stringify({ ...results, recorded });
      await db
        .insert(schema.gameState)
        .values({ id: 4, state: serialized, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.gameState.id,
          set: { state: serialized, updatedAt: new Date() },
        });
      return { results };
    },
  }),

  getMatchLog: defineAction({
    description:
      "Returns the saved match's move log (both sides' seed orders, plantings, animal launches, upgrades, rule changes, barn bites, gate sections chewed through, and deaths — water deaths marked explicitly), plus the match's number (gameNumber — matches are numbered in start order; null on a pre-numbering save), the current tick, the result, the library loadout the opponent fields (oppLoadout — null on a pre-picker save, meaning the Baseline AI), and the Challenge Hub world the match is played in (worldId — null for a standard match). Use it to review a finished or in-progress match in chat.",
    request: z.object({}),
    response: getMatchLogResponse,
    async handler(ctx): Promise<z.infer<typeof getMatchLogResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 1))
        .limit(1);
      const raw = rows[0]?.state;
      if (!raw) return { found: false, gameNumber: null, tick: 0, gameOver: false, endResult: null, oppLoadout: null, worldId: null, log: [] };
      try {
        const data = JSON.parse(raw) as {
          tick?: unknown;
          gameOver?: unknown;
          endResult?: unknown;
          oppLoadout?: unknown;
          worldId?: unknown;
          gameNumber?: unknown;
          log?: unknown;
        };
        const entries: { tick: number; side: string; kind: string; text: string }[] = [];
        if (Array.isArray(data.log)) {
          for (const e of data.log) {
            const o = e as { tick?: unknown; side?: unknown; kind?: unknown; text?: unknown };
            if (typeof o?.tick === "number" && typeof o?.text === "string") {
              entries.push({
                tick: o.tick,
                side: typeof o.side === "string" ? o.side : "?",
                kind: typeof o.kind === "string" ? o.kind : "?",
                text: o.text,
              });
            }
          }
        }
        return {
          found: true,
          gameNumber: typeof data.gameNumber === "number" && data.gameNumber > 0 ? data.gameNumber : null,
          tick: typeof data.tick === "number" ? data.tick : 0,
          gameOver: data.gameOver === true,
          endResult: typeof data.endResult === "string" ? data.endResult : null,
          oppLoadout: typeof data.oppLoadout === "string" ? data.oppLoadout : null,
          worldId: typeof data.worldId === "string" && data.worldId !== "" ? data.worldId : null,
          log: entries.slice(-400),
        };
      } catch {
        return { found: false, gameNumber: null, tick: 0, gameOver: false, endResult: null, oppLoadout: null, worldId: null, log: [] };
      }
    },
  }),

  getBarnRules: defineAction({
    description:
      "Returns the player's current Barn Rules settings (null if never set) and the barn-keeper request log (newest first): each submitted request verbatim with its kind ('rule' or 'command'), its status (pending/applied/needs_info), the keeper's note, and the match tick at submission. The game client polls this to apply settings and show the logs; the barn keeper reads it to pick up pending rules AND pending commands.",
    request: z.object({}),
    response: getBarnRulesResponse,
    async handler(ctx): Promise<z.infer<typeof getBarnRulesResponse>> {
      const db = ctx.db<typeof schema>();
      const ruleRows = await db
        .select()
        .from(schema.barnRules)
        .where(eq(schema.barnRules.id, 1))
        .limit(1);
      let settings: BarnRulesSettings | null = null;
      const rawSettings = ruleRows[0]?.settings;
      if (rawSettings) {
        try {
          const parsed = barnRulesSettings.safeParse(JSON.parse(rawSettings));
          if (parsed.success) settings = parsed.data;
        } catch {
          settings = null;
        }
      }
      if (settings) {
        // Fold a pre-retirement Chicken Spam setting into Seed
        // Attack (see migrateSpamSettings) and persist the fold, so
        // the stored source of truth converges on the new shape.
        const migrated = migrateSpamSettings(settings);
        if (migrated !== settings) {
          settings = migrated;
          const serialized = JSON.stringify(migrated);
          await db
            .update(schema.barnRules)
            .set({ settings: serialized, updatedAt: new Date() })
            .where(eq(schema.barnRules.id, 1));
        }
      }
      const reqRows = await db
        .select()
        .from(schema.ruleRequests)
        .orderBy(desc(schema.ruleRequests.id))
        .limit(50);
      return {
        settings,
        requests: reqRows.map((r) => ({
          id: r.id,
          kind: r.kind,
          text: r.text,
          status: r.status,
          note: r.note,
          tick: r.tick,
          createdAt: r.createdAt.getTime(),
          resolvedAt: r.resolvedAt ? r.resolvedAt.getTime() : null,
        })),
      };
    },
  }),

  setBarnRules: defineAction({
    description:
      "Writes the player's Barn Rules settings — the deterministic rule configuration the game engine reads (partial-bucket departures, stay-home defender, bell response, baseline watering behavior, the enemy leash, the auto-repair threshold percent (0 = repairs only when the player queues them), the Seed Attack player strategy {enabled} (stored under the legacy field name seedHunter — it covers BOTH seed hunts and pressure launches: the old Chicken Spam auto-queue order is RETIRED, and a write that still carries autoQueue.enabled=true is folded into seedHunter.enabled=true, since Seed Attack's pressure mode is the spam's successor), and the posted note text). Any subset of fields may be given; omitted fields keep their current values. Used by the barn keeper from chat or after a command, after transcribing a rule/command request — the game itself only displays the posted rules; it has no rule controls.",
    request: z.object({
      partialBucket: z.boolean().optional(),
      stayHome: z.boolean().optional(),
      bell: z.enum(["drop", "finish"]).optional(),
      watering: z.string().min(1).max(40).optional(),
      leash: z.boolean().optional(),
      autoRepairPct: z.number().int().min(0).max(100).optional(),
      autoQueue: autoQueueSettings.optional(),
      seedHunter: seedHunterSettings.optional(),
      note: z.string().max(2000).optional(),
    }),
    response: setBarnRulesResponse,
    async handler(ctx, args): Promise<z.infer<typeof setBarnRulesResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.barnRules)
        .where(eq(schema.barnRules.id, 1))
        .limit(1);
      let current: BarnRulesSettings = { ...DEFAULT_SETTINGS };
      const raw = rows[0]?.settings;
      if (raw) {
        try {
          const parsed = barnRulesSettings.safeParse(JSON.parse(raw));
          if (parsed.success) current = parsed.data;
        } catch {
          // keep defaults
        }
      }
      const next: BarnRulesSettings = migrateSpamSettings({
        partialBucket: args.partialBucket ?? current.partialBucket,
        stayHome: args.stayHome ?? current.stayHome,
        bell: args.bell ?? current.bell,
        watering: args.watering ?? current.watering,
        leash: args.leash ?? current.leash,
        autoRepairPct: args.autoRepairPct ?? current.autoRepairPct,
        autoQueue: args.autoQueue ?? current.autoQueue,
        seedHunter: args.seedHunter ?? current.seedHunter,
        note: args.note ?? current.note,
      });
      const serialized = JSON.stringify(next);
      await db
        .insert(schema.barnRules)
        .values({ id: 1, settings: serialized, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.barnRules.id,
          set: { settings: serialized, updatedAt: new Date() },
        });
      return { ok: true as const, settings: next };
    },
  }),

  addRuleRequest: defineAction({
    description:
      "Logs a request the player submitted to the barn keeper, verbatim, with status 'pending' and the current match tick. kind 'rule' is a barn-rule request (from chat); kind 'command' is a holistic AI command sent from the in-game command panel (barn rules, order-queue instructions, strategy requests — anything). Both kinds share the same pending/applied/needs_info lifecycle and show in the game's logs until the keeper resolves them.",
    request: z.object({
      text: z.string().min(1).max(2000),
      kind: z.enum(["rule", "command"]).optional(),
    }),
    response: addRuleRequestResponse,
    async handler(ctx, args): Promise<z.infer<typeof addRuleRequestResponse>> {
      const db = ctx.db<typeof schema>();
      let tick = 0;
      const rows = await db
        .select()
        .from(schema.gameState)
        .where(eq(schema.gameState.id, 1))
        .limit(1);
      const raw = rows[0]?.state;
      if (raw) {
        try {
          const data = JSON.parse(raw) as { tick?: unknown };
          if (typeof data.tick === "number") tick = data.tick;
        } catch {
          tick = 0;
        }
      }
      const inserted = await db
        .insert(schema.ruleRequests)
        .values({ kind: args.kind ?? "rule", text: args.text, status: "pending", note: "", tick })
        .returning({ id: schema.ruleRequests.id });
      return { ok: true as const, id: inserted[0]?.id ?? 0, tick };
    },
  }),

  resolveRuleRequest: defineAction({
    description:
      "Resolves a barn-keeper request (rule or command): marks it 'applied' (note says what was applied/done) or 'needs_info' (note says what information is missing). The player sees the status and note in the game's request/command logs, and the game pops a badge when a request resolves while it's open.",
    request: z.object({
      id: z.number().int().positive(),
      status: z.enum(["applied", "needs_info"]),
      note: z.string().min(1).max(500),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.ruleRequests)
        .set({ status: args.status, note: args.note, resolvedAt: new Date() })
        .where(eq(schema.ruleRequests.id, args.id));
      return { ok: true as const };
    },
  }),
} satisfies ActionsModule;
