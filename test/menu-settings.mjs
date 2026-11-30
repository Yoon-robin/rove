// node test/drive.mjs test/menu-settings.mjs: ≡ is commands only and fits a 1280×800 window without
// scrolling (with its switches it ran 80px past the bottom); its 설정 row opens the switches in a
// box of their own at the same place, as Brave's and Chrome's 설정 are apart from the menu, and a
// switch there still works. No network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.EV = (s) => R.overlay.webContents.executeJavaScript(s);
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
R.win.setContentSize(1280, 800); await sleep(600);`;
export default [
  { js: H + `R.showOverlay({ kind: "menu" }); await sleep(700);
    const got = await EV("(() => { const m = document.querySelector('.pop.menu'); return { sh: m.scrollHeight, ch: m.clientHeight, switches: m.querySelectorAll('.rk-switch').length, set: !!m.querySelector('[data-do=settings]') }; })()");
    return CHECK("≡ at 1280×800: no scrolling, no switches, a 설정 row", got.sh <= got.ch && got.switches === 0 && got.set, got);` },
  { js: `await EV("document.querySelector('[data-do=settings]').click()"); await sleep(600);
    const got = { kind: R.overlayOn?.kind, ...(await EV("(() => { const m = document.querySelector('.pop.settings'); return { rows: [...m.querySelectorAll('.switchrow span, .rk-menu__item')].map((x) => x.textContent.trim()), focus: document.activeElement.getAttribute('aria-label') }; })()")) };
    const want = ["안 쓰는 탭 재우기", "세로 탭", "지난 탭으로 시작", "검색엔진Google", "광고·추적 막기", "다른 사이트 쿠키 막기"];
    return CHECK("설정: the switches and 검색엔진, the keyboard on the first", got.kind === "settings" && JSON.stringify(got.rows) === JSON.stringify(want) && got.focus === "안 쓰는 탭 재우기", got);` },
  { js: `const before = !!R.settings.sleep; await EV("document.querySelector('[data-sleep]').click()"); await sleep(700);
    const got = { before, after: !!R.settings.sleep, shown: await EV("document.querySelector('[data-sleep]')?.getAttribute('aria-checked')"), focus: await EV("document.activeElement.getAttribute('aria-label')"), kind: R.overlayOn?.kind };
    return CHECK("a switch there: on, drawn on, the keyboard kept on it, the box stays open", got.after === !got.before && got.shown === String(got.after) && got.focus === "안 쓰는 탭 재우기" && got.kind === "settings", got);` },
];
