// node test/drive.mjs test/extension-installed.mjs: an extension is told once that it is installed and each time that
// Rove starts, and the menus it makes when told are there the next time too (Electron tells neither, and the menus went
// with Rove: one that makes them only when installed had none). A small extension, its second start. No network.
import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let at, manifest;
export async function before(home, runOnce) {
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
  const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
  at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
  manifest = { manifest_version: 3, name: "told", version: "1.0", key: der.toString("base64"), permissions: ["storage", "contextMenus"], background: { service_worker: "worker.js" } };
  writeFileSync(join(at, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(at, "page.html"), "<!doctype html>");
  writeFileSync(join(at, "worker.js"), `let last = Promise.resolve(); const note = (s) => { last = last.then(async () => { const { heard = [] } = await chrome.storage.local.get("heard"); await chrome.storage.local.set({ heard: [...heard, s] }); }); };
    chrome.runtime.onInstalled.addListener((d) => { note(d.reason + " " + (d.previousVersion || "")); chrome.contextMenus.create({ id: "one", title: "Told menu", contexts: ["page"] }); chrome.contextMenus.create({ id: "two", title: "Tick", type: "checkbox", checked: true }); });
    chrome.runtime.onStartup.addListener(() => note("startup"));`);
  // nothing known of before (extensions.json there, empty): it is a new one, not one an older Rove had
  writeFileSync(join(home, "extensions.json"), "{}");
  await runOnce(5000);
  if (!existsSync(join(home, "extensions.json")) || !/Told menu/.test(readFileSync(join(home, "extensions.json"), "utf8"))) console.log("FAIL the menus are not kept");
}
const H = `const { BrowserWindow } = process.mainModule.require("electron"); globalThis.SES = R.active.view.webContents.session; globalThis.EXT = SES.extensions.getAllExtensions()[0]; globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.HEARD = async () => { const w = new BrowserWindow({ show: false, webPreferences: { session: SES, sandbox: true } }); await w.loadURL("chrome-extension://" + EXT.id + "/page.html"); const r = await w.webContents.executeJavaScript("chrome.storage.local.get('heard').then((o) => o.heard)"); w.destroy(); return r; };
  globalThis.MENU = () => { const m = R.exts.menu(R.active.view.webContents, { pageURL: "https://a.b/", mediaType: "none" })[0]; return m && [m.label, ...(m.submenu?.items || []).map((i) => i.label + (i.type === "checkbox" ? " " + i.checked : ""))]; };
  globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);`;
export default [
  { wait: 1500, js: H + ` await R.active.view.webContents.loadURL("data:text/html,x"); const got = await HEARD(); return CHECK("told it is installed, once, and of each start", got?.join() === "install ,startup,startup", got);` },
  { js: `const got = MENU(); return CHECK("the menus of the first start are in the second", JSON.stringify(got) === '["told","Told menu","Tick true"]', got);` },
  { js: `const fs = process.mainModule.require("node:fs"), f = process.mainModule.require("node:path").join(EXT.path, "manifest.json"); const m = JSON.parse(fs.readFileSync(f)); m.version = "1.1"; fs.writeFileSync(f, JSON.stringify(m)); globalThis.CAME = EXT.id;
    await R.exts.setOn(EXT.id, false); await R.exts.setOn(CAME, true); EXT = SES.extensions.getExtension(CAME); await sleep(1200);
    const got = { heard: (await HEARD()).slice(3), menu: MENU() }; return CHECK("a new version: told from which, and makes its menus anew", got.heard.join() === "update 1.0" && got.menu?.length === 3, got);` },
  { js: `await R.exts.setOn(CAME, false); await R.exts.setOn(CAME, true); await sleep(900); const got = { heard: (await HEARD()).length, menu: MENU()?.length }; return CHECK("only off and on again: told nothing, its menus there", got.heard === 4 && got.menu === 3, got);` },
];
