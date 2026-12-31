// Reading mode (robin 2026-11-25 "rove 다음 버전"): Mozilla's Readability
// (Apache-2.0, node_modules/@mozilla/readability; a release has the two files
// in readability/) runs in an isolated world of the page (its scripts never
// see it) and gives the article back. The article is shown as a data: page
// that runs no script (its CSP) in the same tab: Back goes to the page.
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const WORLD = 1003;
function source(name) {
  const one = join(__dirname, "readability", name);
  return readFileSync(existsSync(one) ? one : join(__dirname, "node_modules", "@mozilla", "readability", name), "utf8");
}
let srcRead = null;
let srcAble = null;

// is this page an article? Readability's own quick look, at every page that has loaded. It takes each
// p into script to find most too short to count (3 MB kept by a page of 1,500); the engine's own
// search hands it only those over the 140 letters it asks for
const LONG = ["p", "pre", "article", "div[br]"].map((s) => `//${s}[string-length(.) >= 140]`).join("|");
const LOOK = `document.contentType !== "text/html" ? isProbablyReaderable(document) : isProbablyReaderable({ querySelectorAll(what) {
  const got = []; if (what !== "p, pre, article") return got;
  const all = document.evaluate(${JSON.stringify(LONG)}, document, null, XPathResult.UNORDERED_NODE_ITERATOR_TYPE, null);
  for (let n; (n = all.iterateNext());) got.push(n);
  return got; } })`;
async function readable(wc) {
  srcAble ??= source("Readability-readerable.js");
  try {
    return !!(await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${srcAble}\n;${LOOK}` }]));
  } catch { return false; }
}

async function article(wc) {
  srcRead ??= source("Readability.js");
  const code = `${srcRead}
;(() => {
  // the title again at the top of the article: Readability leaves it out, but knows no letter that is not a-z.
  // Without the site's name after it when the page's own h1 has it so ("산길 일기 - 겨울 신문")
  const bare = (s) => s.toLowerCase().replace(/\\s+/g, "");
  const top = (el, h) => { const before = el.ownerDocument.createRange(); before.setStart(el, 0); before.setEndBefore(h); return before.toString().trim().length < 200; }; // (a date, a name)
  let name = "";
  const r = new Readability(document.cloneNode(true), { charThreshold: 300, serializer(el) {
    const h = el.querySelector("h1, h2"), said = bare(h?.textContent || ""), title = r._articleTitle || "";
    if (said && top(el, h) && (bare(title) === said || (bare(title.split(/\\s[-–—|:·»]\\s/)[0]) === said && [...document.querySelectorAll("h1")].some((x) => bare(x.textContent) === said)))) { name = h.textContent.trim().replace(/\\s+/g, " "); h.remove(); }
    return el.innerHTML; } });
  const a = r.parse();
  return a && a.content ? { title: name || a.title || document.title, byline: a.byline || "", site: a.siteName || location.hostname, content: a.content,
    lang: document.documentElement.lang || "", dir: a.dir || "", length: a.length || 0 } : null;
})()`;
  try { return await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]); } catch { return null; }
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// the page: the kit's colours, a reading measure; nothing runs, nothing but pictures loads
function page(a, url) {
  const minutes = Math.max(1, Math.round((a.length || 0) / 600));
  return `<!doctype html><html lang="${esc(a.lang)}"${a.dir ? ` dir="${esc(a.dir)}"` : ""}><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; font-src data:">
<meta name="referrer" content="no-referrer"><meta name="color-scheme" content="dark"><title>${esc(a.title)}</title>
<style>
:root{--page:#0e0e10;--head:#f5f5f7;--text:#dcdce0;--soft:#a5a5aa;--line:#29292d;--hover:#18181b;--accent:#a595f7}
html{background:var(--page)}body{margin:0;color:var(--text);font:450 18px/1.8 "Pretendard Variable",Pretendard,"Malgun Gothic","Segoe UI",sans-serif;word-break:keep-all;overflow-wrap:break-word}
main{max-width:680px;margin:0 auto;padding:56px 24px 96px;animation:wait .6s step-end}@keyframes wait{from,to{visibility:hidden}}
header{margin-bottom:40px;padding-bottom:28px;border-bottom:1px solid var(--line)}
.site{display:block;margin-bottom:14px;color:var(--soft);font-size:13px;font-weight:550;letter-spacing:.01em;text-decoration:none}
.site:hover{color:var(--head)}
h1.t{margin:0;color:var(--head);font-size:32px;line-height:1.3;font-weight:700;letter-spacing:-.01em}
.by{margin:14px 0 0;color:var(--soft);font-size:14px;line-height:1.6}
h1,h2,h3,h4{color:var(--head);line-height:1.35;font-weight:650}h2{font-size:24px;margin:2em 0 .6em}h3{font-size:20px;margin:1.8em 0 .5em}
p,ul,ol,figure,blockquote,pre,table{margin:0 0 1.2em}
a{color:var(--accent);text-decoration:underline;text-decoration-color:rgb(165 149 247 / 45%);text-underline-offset:3px}a:hover{text-decoration-color:currentColor}
img,video,svg{max-width:100%;height:auto;border-radius:7px}figure{margin:1.6em 0}figcaption{margin-top:8px;color:var(--soft);font-size:14px;line-height:1.6}
blockquote{margin-left:0;padding-left:18px;border-left:2px solid var(--line);color:var(--soft)}
pre,code{font:14px/1.6 Consolas,"D2Coding",monospace}pre{padding:14px 16px;border-radius:7px;background:var(--hover);overflow-x:auto}:not(pre)>code{padding:1px 5px;border-radius:5px;background:var(--hover)}
table{border-collapse:collapse;display:block;overflow-x:auto;font-size:15px;line-height:1.55}td,th{padding:6px 10px;border:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--head);font-weight:600}
td>:last-child,th>:last-child{margin-bottom:0}td p,td ul,td ol,td figure{margin-top:0;margin-bottom:.5em}td img{border-radius:5px}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}::selection{background:rgb(165 149 247 / 34%)}
</style></head><body><main><header><a class="site" href="${esc(url)}">${esc(a.site)} · ${minutes}분</a><h1 class="t">${esc(a.title)}</h1>${a.byline ? `<p class="by">${esc(a.byline)}</p>` : ""}</header>
<article>${clean(a.content)}</article></main></body></html>`;
}
// what a page could still do without script: go somewhere by itself, or post a form
const clean = (html) => String(html).replace(/<\/?(meta|base|link|form|iframe|frame|object|embed|script|noscript|style)\b[^>]*>/gi, "");

// Chromium takes an address of up to 2 MB
const START = "data:text/html;charset=utf-8;base64,";
function dataUrl(html) {
  const u = START + Buffer.from(html, "utf8").toString("base64");
  return u.length < 2 * 1024 * 1024 ? u : null;
}
const isReader = (url) => typeof url === "string" && url.startsWith(START);
const textOf = (url) => Buffer.from(url.slice(START.length), "base64").toString("utf8");

// Its letters (letters(text): their CSS) come beside it: in it, the address would be longer than Chromium takes. The words
// are shown once they are in them, or the lines would be set twice before the reader's eyes; in 0.6 s whatever happens (wait).
async function dress(wc, url, letters) {
  const here = () => !wc.isDestroyed() && wc.getURL() === url;
  try {
    const css = await letters(textOf(url));
    if (!here()) return; // gone on to a site meanwhile: nothing of ours goes there
    await wc.insertCSS(css);
    await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: "document.body.offsetHeight, document.fonts.ready.then(() => 1)" }]);
  } finally { if (here()) await wc.insertCSS("main{animation:none!important}"); }
}

module.exports = { readable, article, page, dataUrl, isReader, dress };
