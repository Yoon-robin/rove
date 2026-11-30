// node test/drive.mjs test/search-settings.mjs: ≡ 설정 › 검색엔진 opens a page of its own in the same
// box instead of a Windows menu (it was the one part of ≡ not drawn as Rove): the engine of normal
// windows, of private ones (at first 일반 창과 같이) and the address bar's three suggestion kinds,
// each changed in place with the keyboard kept on it, and 뒤로 back to 설정. No network.
// Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.EV = (s) => R.overlay.webContents.executeJavaScript(s);
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.PAGE = () => EV("(() => { const m = document.querySelector('.pop.search'); if (!m) return null; const on = (g) => [...m.querySelectorAll('[data-pick]')].filter((b) => b.dataset.pick.startsWith(g + ':') && b.getAttribute('aria-checked') === 'true').map((b) => b.textContent.trim());"
  + " return { normal: on('engine'), priv: on('privateEngine'), suggest: [...m.querySelectorAll('[data-suggest]')].map((b) => b.dataset.suggest + '=' + b.getAttribute('aria-checked')), focus: document.activeElement.dataset.pick || document.activeElement.dataset.suggest || document.activeElement.dataset.do || '' }; })()");
R.win.setContentSize(1280, 800); await sleep(600); R.lastMenu = null;`;
export default [
  { js: H + `R.showOverlay({ kind: "settings" }); await sleep(600); await EV("(document.querySelector('[data-do=engine]').focus(), document.querySelector('[data-do=engine]').click())"); await sleep(600);
    const got = { kind: R.overlayOn?.kind, menu: !!R.lastMenu, ...(await PAGE()) };
    return CHECK("검색엔진: a page in the box, no Windows menu; Google, 일반 창과 같이, all three suggestions on, the keyboard on Google", got.kind === "search" && !got.menu && got.normal.join() === "Google" && got.priv.join() === "일반 창과 같이"
      && got.suggest.join() === "history=true,bookmark=true,tab=true" && got.focus === "engine:google", got);` },
  { js: `await EV("(document.querySelector('[data-pick=\\"engine:naver\\"]').focus(), document.querySelector('[data-pick=\\"engine:naver\\"]').click())"); await sleep(700);
    const got = { set: R.settings.engine, name: R.snapshot().engine, kind: R.overlayOn?.kind, ...(await PAGE()) };
    return CHECK("Naver: chosen and shown, the keyboard kept on it, the page stays", got.set === "naver" && got.name === "Naver" && got.normal.join() === "Naver" && got.focus === "engine:naver" && got.kind === "search", got);` },
  { js: `await EV("(document.querySelector('[data-pick=\\"privateEngine:duckduckgo\\"]').focus(), document.querySelector('[data-pick=\\"privateEngine:duckduckgo\\"]').click())"); await sleep(700); const chosen = R.settings.privateEngine, p1 = await PAGE();
    await EV("(document.querySelector('[data-pick=\\"privateEngine:\\"]').focus(), document.querySelector('[data-pick=\\"privateEngine:\\"]').click())"); await sleep(700); const p2 = await PAGE();
    const got = { chosen, p1: p1.priv, p2: p2.priv, kept: "privateEngine" in R.settings, normal: p2.normal };
    return CHECK("비공개 창: DuckDuckGo, then 일반 창과 같이 again (nothing kept); normal stays Naver", chosen === "duckduckgo" && got.p1.join() === "DuckDuckGo" && got.p2.join() === "일반 창과 같이" && !got.kept && got.normal.join() === "Naver", got);` },
  { js: `await EV("(document.querySelector('[data-suggest=history]').focus(), document.querySelector('[data-suggest=history]').click())"); await sleep(700);
    const got = { off: R.settings.suggestOff, ...(await PAGE()) };
    return CHECK("방문 기록 off: kept, drawn off, the keyboard on it", got.off.join() === "history" && got.suggest.join() === "history=false,bookmark=true,tab=true" && got.focus === "history", got);` },
  { js: `await EV("(document.querySelector('[data-do=back]').focus(), document.querySelector('[data-do=back]').click())"); await sleep(600);
    const got = { kind: R.overlayOn?.kind, row: await EV("document.querySelector('.pop.settings [data-do=engine]')?.textContent.trim()"), focus: await EV("document.activeElement.dataset.do") };
    return CHECK("뒤로: 설정 again, 검색엔진 says Naver, the keyboard on it", got.kind === "settings" && got.row === "검색엔진Naver" && got.focus === "engine", got);` },
];
