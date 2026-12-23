// Builds each add-on into packages/<name>/dist/index.js: one ESM module that imports its
// dependencies (@cartograph/core, zod) by name, so it shares the host's copy of each.
//   node scripts/build.mjs [--watch]
import { build, context } from "esbuild";

const PACKAGES = ["kafka", "mongo", "cqrs", "agents", "adk", "langchain"];
const options = (name) => ({
  entryPoints: [`packages/${name}/src/index.ts`],
  outfile: `packages/${name}/dist/index.js`,
  bundle: true,
  packages: "external",
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: "linked",
  legalComments: "none",
  conditions: ["source"],
  logLevel: "warning",
});

if (process.argv.includes("--watch")) {
  for (const n of PACKAGES) await (await context(options(n))).watch();
} else {
  await Promise.all(PACKAGES.map((n) => build(options(n))));
  console.log(`built ${PACKAGES.map((n) => `packages/${n}/dist`).join(", ")}`);
}
