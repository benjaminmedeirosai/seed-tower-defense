// Drizzle schema for this space.
//
// The whole match is one saved game: a single row (id = 1) whose `state`
// column holds the full serialized game state as JSON. The client saves on
// every tick and every action, and restores the row verbatim on open — game
// time is tick count only, so time spent away never advances the match.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const gameState = sqliteTable("game_state", {
  id: integer("id").primaryKey(),
  state: text("state").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** The player's current Barn Rules settings (single row, id = 1), stored
 *  as JSON. This table — not the game-state blob — is the source of truth
 *  for the rules: the assistant (barn manager) writes it from chat via
 *  setBarnRules while the client is busy overwriting the game state on
 *  every tick, and the client polls it (getBarnRules) and applies what it
 *  finds into the running match. */
export const barnRules = sqliteTable("barn_rules", {
  id: integer("id").primaryKey(),
  settings: text("settings").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** The barn-keeper request log: every request the player submitted to
 *  the barn keeper (Muse), stored verbatim, with its processing
 *  status — "pending", "applied", or "needs_info" — and the keeper's
 *  note saying what was applied or what information is missing. Two
 *  kinds share the one lifecycle: "rule" (barn-rule requests, sent from
 *  chat) and "command" (holistic AI commands sent from the in-game
 *  command panel — barn rules, order-queue instructions, strategy
 *  requests, anything). The game only records and displays them; all
 *  interpretation happens on the keeper's side. */
export const ruleRequests = sqliteTable("rule_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["rule", "command"] })
    .notNull()
    .default("rule"),
  text: text("text").notNull(),
  status: text("status", { enum: ["pending", "applied", "needs_info"] })
    .notNull()
    .default("pending"),
  note: text("note").notNull().default(""),
  /** Match tick at submission time (0 when no match exists yet). */
  tick: integer("tick").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
});
