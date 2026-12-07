import { mkdir, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const client = fileURLToPath(new URL(".", import.meta.url));
const outdir = fileURLToPath(new URL("../dist", import.meta.url));
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const result = await Bun.build({
  entrypoints: [client + "pages.html"],
  outdir,
  target: "browser",
  minify: true,
  splitting: true,
  publicPath: "./",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!result.success) throw new AggregateError(result.logs, "GitHub Pages build failed");

await rename(outdir + "/pages.html", outdir + "/index.html");
