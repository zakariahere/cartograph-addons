// Installs @cartograph/core and the reliability lens from Cartograph's own repo instead of npm:
// before they are published, and in CI to check these add-ons against the host's main.
//   node scripts/host.mjs [git ref, default main]
// Clones (or updates) zakariahere/cartograph into .host/, builds and packs the two packages,
// and installs the tarballs here without touching package.json.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const ref = process.argv[2] ?? "main";
const dir = resolve(".host");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && cmd === npm });

if (!existsSync(dir)) run("git", ["clone", "--quiet", "https://github.com/zakariahere/cartograph.git", dir]);
run("git", ["fetch", "--quiet", "origin", ref], dir);
run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], dir);
run(npm, ["ci", "--no-audit", "--no-fund", "--loglevel=error"], dir);
run("node", ["scripts/build.mjs", "--packages"], dir);
run("node", ["scripts/types.mjs", "core", "addon-reliability"], dir);
const out = join(dir, "packs");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
run(npm, ["pack", "-w", "@cartograph/core", "-w", "@cartograph/addon-reliability", "--pack-destination", out, "--loglevel=error"], dir);
const tarballs = readdirSync(out).filter((f) => f.endsWith(".tgz")).map((f) => join(out, f));
run(npm, ["install", "--no-save", "--no-audit", "--no-fund", ...tarballs], process.cwd());
console.log(`host: @cartograph/core and the lens from cartograph@${ref}`);
