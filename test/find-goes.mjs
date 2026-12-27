// node test/drive.mjs test/find-goes.mjs: find in page over pages. Gone to another site with the box open, the same words
// are found there (it said 0/0: the search was ended after the new page came); no count till they are looked for; a page on
// its way when they were; a link that leads to no page (204, as a download does). A local server on this PC under two names. Prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.BAR = (js) => R.win.webContents.executeJavaScript(js);
globalThis.COUNT = () => BAR("document.getElementById('findCount').textContent");
globalThis.LOOK = async (text) => { await BAR("findText.value = " + JSON.stringify(text) + ", findText.dispatchEvent(new Event('input')), 1"); await sleep(500); return COUNT(); };
globalThis.ENTER = async () => { await BAR("findText.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })), 1"); await sleep(500); return COUNT(); };
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { const [, n, wait] = q.url.split("/"); setTimeout(() => { if (n === "none") { s.writeHead(204); s.end(); return; } s.writeHead(200, { "content-type": "text/html" }); s.end("<title>p</title>" + "<p>word</p>".repeat(Number(n) || 0)); }, Number(wait) || 0); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r));
globalThis.AT = (n, wait = "") => "http://" + (n % 2 ? "127.0.0.1" : "localhost") + ":" + SRV.address().port + "/" + n + "/" + wait;`;
export default [
  { js: H + `await sleep(600); R.go(AT(3)); await sleep(900); R.setFind(true); await sleep(200); const got = [await LOOK("word")];
    for (const n of [8, 5]) { R.go(AT(n)); await sleep(900); got.push(await COUNT(), await LOOK("word"), await ENTER()); }
    return CHECK("another site: no count till looked for, then all of them, Enter on to the next", got.join() === "1/3,,1/8,2/8,,1/5,2/5", got);` },
  { js: `R.go(AT(2)); await sleep(900); const first = await ENTER(); R.active.view.webContents.executeJavaScript("location.href = " + JSON.stringify("/6")).catch(() => {}); await sleep(900); const got = [first, await COUNT(), await ENTER()];
    return CHECK("Enter alone, and a page of the same site", got.join() === "1/2,,1/6", got);` },
  { js: `R.go(AT(7, 1500)); await sleep(300); const old = await LOOK("word"); await sleep(2000); const there = await COUNT(), got = [old, there, await ENTER()];
    return CHECK("looked for while the next page was on its way: the old one's, then the new one's by itself", got.join() === "1/6,1/7,2/7", got);` },
  { js: `const wc = R.active.view.webContents; R.go(AT(8)); await new Promise((r) => wc.once("dom-ready", r)); R.setFind(false); await sleep(700); R.setFind(true); await sleep(500); const got = [await COUNT()]; R.go(AT(7)); await sleep(900); got.push(await ENTER());
    return CHECK("the box shut as the new page came: opened again, all of them", got.join() === "1/8,1/7", got);` },
  { js: `R.active.view.webContents.executeJavaScript("location.href = " + JSON.stringify("/none")).catch(() => {}); await sleep(700); const got = [await ENTER(), await ENTER()]; R.setFind(false); SRV.close();
    return CHECK("a link that led to no page: Enter finds here again", got.join() === "1/7,2/7", got);` },
];
