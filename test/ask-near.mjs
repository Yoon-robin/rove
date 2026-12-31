// node test/drive.mjs test/ask-near.mjs: a question under the toolbar has its answers next to its words however wide
// the window is; with long words, or in a narrow window, every answer is still inside. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.ASK = async (w, host, more = {}) => { R.win.setContentSize(w, 600); R.asks.push({ id: 7001, kind: "site", tab: R.active, origin: "https://meet.example.com", host, what: ["camera", "microphone"], done: [], ...more }); R.select(R.active); await sleep(500);
  const got = await R.win.webContents.executeJavaScript("(() => { const box = (id) => document.getElementById(id).getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(document.getElementById('askWhat')); const ids = ['askNo', 'askOnce', 'askYes', 'askShut']; return { wide: innerWidth, gap: Math.round(box('askNo').left - Math.min(range.getBoundingClientRect().right, box('askWhat').right)), between: Math.round(box('askYes').left - box('askOnce').right), who: document.getElementById('askWho').scrollWidth <= document.getElementById('askWho').clientWidth, inside: ids.filter((i) => !document.getElementById(i).hidden).every((i) => box(i).width > 20 && box(i).left >= 0 && box(i).right <= innerWidth), shut: Math.round(innerWidth - box('askShut').right) }; })()");
  R.asks.splice(0); R.select(R.active); await sleep(200); return got; };`;
export default [
  { js: H + `const got = [await ASK(1200, "meet.example.com"), await ASK(1880, "meet.example.com")];
    return CHECK("the answers are next to the question, wide or not; the cross is at the end", got.every((g) => g.gap >= 8 && g.gap <= 24 && g.between <= 12 && g.inside && g.shut <= 12) && got[1].wide > got[0].wide, got);` },
  { js: `const got = [await ASK(800, "a-very-long-name-of-a-site-that-goes-on-and-on-and-on-and-on.and-on-and-on.example.com"), await ASK(480, "a-very-long-name-of-a-site-that-goes-on.example.com"), await ASK(480, "a.com")];
    return CHECK("long words, a narrow window: every answer inside", got.every((g) => g.inside && g.shut <= 12), got);` },
  { js: `const got = await ASK(900, "meet.example.com", { kind: "pass", what: ["save"], name: "a-very-long-name-".repeat(12) + "@example.com", login: {} });
    return CHECK("a long question: who asks is whole, the answers inside", got.who && got.inside, got);` },
];
