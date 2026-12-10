import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const receiverConfig = await readFile(new URL("../dist/issue-receiver.json", import.meta.url), "utf8").catch(() => JSON.stringify({ id: "seed-issues-" + randomUUID() }));

const client = fileURLToPath(new URL(".", import.meta.url));
const outdir = fileURLToPath(new URL("../docs", import.meta.url));
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const gameBuild = createHash("sha256").update(await readFile(client + "src/game.ts")).update(await readFile(client + "src/library.ts")).update(await readFile(client + "src/game-recording.ts")).digest("hex");

const result = await Bun.build({
  entrypoints: [client + "pages.html"],
  outdir,
  target: "browser",
  minify: true,
  splitting: true,
  publicPath: "./",
  define: { __GAME_BUILD__: JSON.stringify(gameBuild), "process.env.NODE_ENV": '"production"' },
});
if (!result.success) throw new AggregateError(result.logs, "GitHub Pages build failed");

await rename(outdir + "/pages.html", outdir + "/index.html");
await writeFile(outdir + "/.nojekyll", "");

// Both branch publishing locations boot the same compiled game.
const html = await readFile(outdir + "/index.html", "utf8");
await writeFile(new URL("../index.html", import.meta.url), html
  .replaceAll('src="./', 'src="./docs/')
  .replaceAll('href="./', 'href="./docs/'));
await writeFile(new URL("../.nojekyll", import.meta.url), "");

// Preserve the existing local preview server's ignored build directory.
const preview = fileURLToPath(new URL("../dist", import.meta.url));
await rm(preview, { recursive: true, force: true });
await cp(outdir, preview, { recursive: true });

// Local preview only: never include a report receiver address in Pages assets.
await writeFile(preview + "/issue-receiver.json", receiverConfig);
