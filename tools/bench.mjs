// node tools/bench.mjs [app folder ...] [--runs 3]: the numbers Rove is held to, for this folder or
// for several taken in turns (an older commit unpacked under out/, say), the middle of the runs.
// One hidden Rove at a time with a profile of its own; run it with nothing else busy on the PC.
import { spawnSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), args = process.argv.slice(2);
const k = args.indexOf("--runs"), runs = k < 0 ? 3 : +args.splice(k, 2)[1];
const apps = args.length ? args.map((a) => resolve(a)) : [root];
const exe = join(root, "node_modules", "electron", "dist", "electron.exe");
const flat = (o, at = "") => Object.entries(o).flatMap(([n, v]) => (typeof v === "object" ? flat(v, at + n + ".") : [[at + n, v]]));
const middle = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];

const seen = apps.map(() => new Map());
for (let i = 0; i < runs; i++) for (const [n, app] of apps.entries()) {
  const r = spawnSync(process.execPath, [join(root, "test", "drive.mjs"), join(root, "tools", "bench.steps.mjs")], { encoding: "utf8", timeout: 120e3, env: { ...process.env, ROVE_EXE: exe, ROVE_ARG: app } });
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    if (!line.startsWith("{")) throw new Error(`${app}: ${line}`);
    for (const [name, v] of flat(JSON.parse(line))) seen[n].set(name, [...(seen[n].get(name) || []), v]);
  }
}
console.log(["", ...apps].join("\t"));
for (const name of seen[0].keys()) console.log([name, ...seen.map((m) => middle(m.get(name) || [NaN]))].join("\t"));
