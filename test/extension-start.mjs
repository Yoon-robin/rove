// node test/drive.mjs test/extension-start.mjs: at a start the pages wait for the installed extensions'
// content scripts, not for their workers (some 70 ms each from the second start on, one after another
// before the first window).
// Three small store-style extensions whose workers take 1.5 s to start, and one with a
// version missing, put in this run's Extensions folder; a page on 127.0.0.1: no network.
// Each line prints ok or FAIL.
const H = `const sleep = globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const need = (m) => process.mainModule.require(m);
const { session } = need("electron"), fs = need("node:fs"), path = need("node:path"), crypto = need("node:crypto");
globalThis.X = need("./extensions.cjs"); globalThis.SES = session.fromPartition("persist:rove"); globalThis.SX = SES.extensions || SES;
globalThis.wc = () => R.active.view.webContents;
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
const SW = SES.serviceWorkers, begin = SW.startWorkerForScope.bind(SW); SW.startWorkerForScope = async (scope) => { await sleep(1500); return begin(scope); };
globalThis.DIR = path.join(process.env.ROVE_HOME, "Extensions");
globalThis.IDS = [];
// read first: two versions of one, the newer without its number (the library's comparing throws)
globalThis.BROKEN = "";
for (let i = 0; i < 4; i++) {
  const der = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
  const id = [...crypto.createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
  if (i === 3) {
    BROKEN = id;
    for (const version of ["1.0", undefined]) { const v = path.join(DIR, "a".repeat(32), (version || "2.0") + "_0"); fs.mkdirSync(v, { recursive: true }); fs.writeFileSync(path.join(v, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Broken", version, key: der.toString("base64") })); }
    continue;
  }
  const v = path.join(DIR, id, "1.0_0"); fs.mkdirSync(v, { recursive: true });
  IDS.push(id);
  fs.writeFileSync(path.join(v, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Start " + i, version: "1.0", key: der.toString("base64"), action: {},
    background: { service_worker: "worker.js" }, content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["page.js"], run_at: "document_start" }] }));
  fs.writeFileSync(path.join(v, "worker.js"), "chrome.runtime.onMessage.addListener((m, s, answer) => { answer('heard ' + m); });");
  // 2 MB: read after the extension is loaded, so a page let in too soon would miss it
  fs.writeFileSync(path.join(v, "page.js"), "/*" + "x".repeat(2e6) + "*/ const d = document.documentElement.dataset; d.ext" + i + " = document.scripts.length; chrome.runtime.sendMessage('hello', (a) => { d.answer" + i + " = a; });");
}
IDS.sort(); // the folder's order
const srv = need("node:http").createServer((q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end("<title>first</title><script>window.first = Object.keys(document.documentElement.dataset).join()</script><p>page"); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
globalThis.PAGE = "http://127.0.0.1:" + srv.address().port + "/";
globalThis.IN = (js) => wc().executeJavaScript(js);`;
export default [
  { js: H + `const t0 = Date.now(); globalThis.WORKERS = await X.loadInstalled(SES, DIR, {}); const took = Date.now() - t0;
    await wc().loadURL(PAGE);
    const got = { took, loaded: IDS.filter((id) => SX.getExtension(id)).length, first: await IN("window.first") };
    return CHECK("loaded without waiting for three slow workers; all three are in the first page before its own script", took < 1000 && got.loaded === 3 && got.first.split(",").sort().join() === "ext0,ext1,ext2", got);` },
  { js: `const got = { list: R.exts.list().map((x) => x.id).sort().join() === IDS.join(), order: SX.getAllExtensions().map((x) => x.id).filter((id) => IDS.includes(id)).join() === IDS.join(), broken: !SX.getExtension(BROKEN) };
    return CHECK("a broken one is left out and holds nobody up; the rest in the folder's order", got.list && got.order && got.broken, got);` },
  { js: `let d; for (let i = 0; i < 80; i++) { d = await IN("({ ...document.documentElement.dataset })"); if (d.answer0 && d.answer1 && d.answer2) break; await sleep(100); }
    return CHECK("what the first page says to a worker still coming up is answered", [0, 1, 2].every((i) => d["answer" + i] === "heard hello"), d);` },
  { js: `const done = await Promise.race([Promise.all(WORKERS).then(() => true), sleep(8000)]);
    const up = Object.values(SES.serviceWorkers.getAllRunning()).map((w) => w.scope).filter((s) => IDS.some((id) => s.includes(id))).length;
    return CHECK("the workers are started all the same", done === true && up === 3, { done, up });` },
];
