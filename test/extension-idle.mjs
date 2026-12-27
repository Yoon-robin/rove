// node test/drive.mjs test/extension-idle.mjs: an extension told of its button has 30 s from then for its work, as in
// Chrome (its worker went 30 s after it came up, whatever it was in the middle of), and then sleeps. Prints ok or FAIL.
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash, generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
export function before(home) {
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
  const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
  const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "slow", version: "1.0", key: der.toString("base64"), permissions: ["tabs"], action: { default_title: "slow" }, background: { service_worker: "worker.js" } }));
  writeFileSync(join(at, "worker.js"), `chrome.action.onClicked.addListener(() => setTimeout(() => chrome.tabs.create({ url: "rove://ui/newtab.html" }), 10000));`);
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true }));
}
export default [
  { js: `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms)); globalThis.UNTIL = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(50); } return -1; };
    globalThis.SW = process.mainModule.require("electron").session.fromPartition("persist:rove").serviceWorkers; globalThis.RUNS = () => Object.keys(SW.getAllRunning()).length; globalThis.STOPS = 0; SW.on("running-status-changed", (d) => { if (d.runningStatus === "stopped") STOPS++; });
    await UNTIL(RUNS, 5000); globalThis.CAME = Date.now(); const btn = "document.getElementById('actions').shadowRoot.querySelector('.action')"; await UNTIL(() => R.win.webContents.executeJavaScript("!!" + btn), 4000); await sleep(3000); globalThis.BTN = btn; return "ok   up: " + RUNS();` },
  { js: `await sleep(9500);` }, { js: `await sleep(CAME + 21500 - Date.now());` },
  { js: `globalThis.N = R.tabs.length; await R.win.webContents.executeJavaScript(BTN + ".click(), 1"); globalThis.PRESSED = Date.now(); await sleep(8000);` },
  { js: `await UNTIL(() => R.tabs.length > N, 5000); const got = { opened: R.tabs.length - N, stops: STOPS, after: Date.now() - CAME }; return (got.opened === 1 && !got.stops ? "ok   " : "FAIL ") + "pressed 21 s after it came up, 10 s of work: done: " + JSON.stringify(got);` },
  { js: `await sleep(9000);` },
  { js: `await sleep(5500);` },
  { js: `const s = await UNTIL(() => !RUNS(), 9500); const got = { s, since: Date.now() - PRESSED, stops: STOPS }; return (s >= 0 && got.since > 28000 ? "ok   " : "FAIL ") + "and then it sleeps: " + JSON.stringify(got);` },
];
