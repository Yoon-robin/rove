// node test/drive.mjs test/extension-events.mjs: the second start with an extension installed, and three
// tabs from yesterday. Its worker (4 MB, slow to come up) still hears of the window and the tabs that
// were there before it, in order: what a password manager's badge on the first tab hangs on. So does a second one
// that takes 5 s: the first does not wait for it, and it hears of nothing twice.
// A page on 127.0.0.1: no network. Each line prints ok or FAIL.
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

export async function before(home, runOnce) {
  const site = createServer((q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end("<title>" + q.url + "</title><p>page"); });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  site.unref();
  const urls = ["a", "b", "c"].map((p) => `http://127.0.0.1:${site.address().port}/${p}`);
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls, titles: urls, pinned: [], group: [], groups: [], active: 1, bounds: null, nav: urls.map((url) => ({ entries: [{ url, title: url }], index: 0 })) }] }));
  const busy = Array.from({ length: 40000 }, (_, n) => `function part${n}(a, b) { const c = { a, b, n: ${n} }; return c.a ? [c.b, c.n].join("-") : null; } part${n}(${n}, 1);`).join("\n");
  for (const [name, first] of [["heard", busy], ["slow", "const till = performance.now() + 5000; while (performance.now() < till);"]]) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "manifest.json"), JSON.stringify({ manifest_version: 3, name, version: "1.0", key: der.toString("base64"), permissions: ["tabs"],
      background: { service_worker: "worker.js" }, content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["page.js"] }] }));
    writeFileSync(join(at, "page.js"), `addEventListener('ask', () => chrome.runtime.sendMessage('heard?', (a) => { document.documentElement.dataset.${name} = JSON.stringify(a.heard); document.documentElement.dataset.${name}Order = JSON.stringify(a.order); }));`);
    writeFileSync(join(at, "worker.js"), first + `
const heard = [], order = [];
chrome.windows.onCreated.addListener(() => heard.push("window"));
chrome.tabs.onCreated.addListener((t) => heard.push("tab"));
chrome.tabs.onActivated.addListener((a) => { heard.push("active"); order.push(a.tabId); });
chrome.tabs.onUpdated.addListener((id, c) => heard.push("updated " + Object.keys(c).sort().join("+") + (c.status ? " " + c.status : "")));
chrome.runtime.onMessage.addListener((m, s, answer) => { answer({ heard, order }); });`);
  }
  await runOnce(8000);
}
const ASK = (name) => `const wc = R.active.view.webContents;
    await wc.executeJavaScript("dispatchEvent(new Event('ask'))"); await new Promise((r) => setTimeout(r, 500));
    const heard = JSON.parse(await wc.executeJavaScript("document.documentElement.dataset.${name} || '[]'"));
    const ok = heard.filter((x) => x === "tab").length === 3 && heard.filter((x) => x === "window").length <= 1 && heard.includes("active") && heard.indexOf("tab") < heard.indexOf("active") && heard.some((x) => /complete/.test(x));`;
export default [
  { wait: 2500, js: ASK("heard") + ` return (ok ? "ok   " : "FAIL ") + "the worker hears of all three tabs, the one in front and its page done: " + JSON.stringify(heard);` },
  // one tab and the other in front by turns, all the while the slow one comes up and starts to hear
  { js: `for (let i = 0; i < 90; i++) { R.select(R.tabs[i % 2]); await new Promise((r) => setTimeout(r, 50)); } R.select(R.tabs[1]);` },
  { wait: 1500, js: `await R.active.view.webContents.executeJavaScript("dispatchEvent(new Event('ask'))"); await new Promise((r) => setTimeout(r, 500));
    const order = JSON.parse(await R.active.view.webContents.executeJavaScript("document.documentElement.dataset.slowOrder || '[]'")).slice(-80), twice = order.filter((id, i) => id === order[i - 1]).length;
    return (order.length === 80 && !twice ? "ok   " : "FAIL ") + "what comes while it starts to hear is told in its turn: " + JSON.stringify({ n: order.length, twice });` },
  { js: ASK("slow") + ` return (ok ? "ok   " : "FAIL ") + "one that takes 5 s to come up hears of the same, once: " + JSON.stringify(heard);` },
];
