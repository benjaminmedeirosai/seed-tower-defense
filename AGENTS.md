# Working in this repository

This repository contains a TypeScript app: a React client in
`client/`, server actions in `server/src/actions.ts`, the schema in
`server/src/schema.ts`, and Drizzle SQL migrations in `drizzle/` (see
`space.json` for its runtime and slug).

Work directly in this repository. The primary assistant may inspect and edit
source files, run local checks, and build using the repository's scripts.
A local build does not publish or deploy the app. Do not hand-edit generated
build output; change the source instead.

Use one AI agent by default. Only use sub-agents when they are genuinely
needed and the user has explicitly approved their use for the task. Do not
delegate automatically or require a builder subagent to make changes.

Keep communication concise and technical. Discuss any dependency or package
installation with the user and obtain approval before installing it.

## App data

Use the app's supported data access and migration workflows. Do not directly
modify a live app database with SQLite or ad hoc scripts unless the user
explicitly authorizes that operation.
