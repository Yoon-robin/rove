// node test/drive.mjs test/reader-look.mjs: the look at every loaded page for reading mode answers as
// Readability's own does, while taking few of the page's parts into script. No network: a local server
// in Rove's main process gives the pages. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
const long = "Seoul is the capital and largest city of South Korea, on the Han River. ".repeat(12), mid = "A line of words that counts for a little, but not much on its own, said in a hundred and sixty letters or so, to be sure of it, once and then again here and there. ";
const P = { article: "<article><p>" + long + "</p><p>" + long + "</p></article>", list: "<p>short</p>".repeat(1500), one: "<p>" + mid + "</p>", many: ("<p>" + mid + "</p>").repeat(12),
  breaks: "<div>" + long + "<br><br>" + long + "</div>", hidden: ("<p style='display:none'>" + long + "</p>").repeat(4), comments: ("<p class='comment'>" + long + "</p>").repeat(4), items: "<ul>" + ("<li><p>" + long + "</p></li>").repeat(4) + "</ul>",
  code: "<pre>" + long + long + "</pre>", spaces: ("<p>" + " ".repeat(300) + "few</p>").repeat(9), emoji: ("<p>" + "\u{1F697}".repeat(75) + "</p>").repeat(12) };
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { const [, k, x] = q.url.split("/"); s.writeHead(200, { "content-type": x ? "application/xhtml+xml" : "text/html; charset=utf-8" });
  s.end(x ? "<html xmlns='http://www.w3.org/1999/xhtml'><head><title>t</title></head><body>" + P[k] + "</body></html>" : "<!doctype html><title>t</title>" + P[k]); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.KINDS = Object.keys(P);
globalThis.OWN = process.mainModule.require("node:fs").readFileSync(process.mainModule.require("node:path").join(process.mainModule.require("electron").app.getAppPath(), "node_modules/@mozilla/readability/Readability-readerable.js"), "utf8");`;
export default [
  { js: H + `const wc = R.active.view.webContents, got = {}, off = [];
    for (const k of [...KINDS, "article/x", "list/x"]) { await wc.loadURL("http://127.0.0.1:" + SRV.address().port + "/" + k); const ours = await R.reader.readable(wc), theirs = await wc.executeJavaScriptInIsolatedWorld(2222, [{ code: OWN + ";isProbablyReaderable(document)" }]); got[k] = ours; if (ours !== theirs) off.push(k); }
    SRV.closeAllConnections?.(); SRV.close();
    return CHECK("the same answer as the library's, page by page", !off.length && got.article && got.many && got.breaks && got.emoji && !got.list && !got.one && got["article/x"], { off, got });` },
];
