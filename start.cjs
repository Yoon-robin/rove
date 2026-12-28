// Rove's first file. Chromium starts its graphics process as soon as this has been read, and nothing can be
// drawn until that is ready (270 ms, on its own core); what is read here comes before it, what main.cjs
// reads and does goes on beside it. So here is only what Chromium has to be told before it starts, and the
// settings that takes; everything else is main.cjs, read at "ready".
// Node's file threads: four, 8 MB each, from the first file written off this thread on. Rove writes one at a time
process.env.UV_THREADPOOL_SIZE = "1";
const { app, Menu, nativeTheme, protocol } = require("electron");
const { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const TEST = !!process.env.ROVE_TEST;
const TEST_FOCUS = TEST && !!process.env.ROVE_TEST_FOCUS;

const home = process.env.ROVE_HOME || join(process.env.LOCALAPPDATA || app.getPath("appData"), "Rove");
mkdirSync(home, { recursive: true });
app.setPath("userData", join(home, "profile"));
app.setName("Rove");
app.setAppUserModelId("xyz.yoonrobin.rove");
// ROVE_TEST_SOUND: no global mute (to see a tab's sound mark; such a test mutes its tab first)
if (TEST) { if (!process.env.ROVE_TEST_SOUND) app.commandLine.appendSwitch("mute-audio"); app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion"); }
if (process.env.ROVE_DEBUG_PORT && !app.isPackaged) app.commandLine.appendSwitch("remote-debugging-port", process.env.ROVE_DEBUG_PORT);
protocol.registerSchemesAsPrivileged([{ scheme: "rove", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) { app.quit(); return; } // one is running: it hears of this one

const logFile = join(home, "rove.log");
const log = (text) => {
  try {
    if (statSync(logFile, { throwIfNoEntry: false })?.size > 1e6) writeFileSync(logFile, "");
    appendFileSync(logFile, `${new Date().toISOString()} ${text}
`);
  } catch { /* no log, no matter */ }
};

// the small files: what they are for and how they are kept, files.cjs
const withAddress = (v) => v.every((x) => typeof x?.url === "string"), addresses = (w) => Array.isArray(w?.urls) && w.urls.every((u) => typeof u === "string");
const files = require("./files.cjs").files({ home, log, copied: {
  "history.json": withAddress, "bookmarks.json": withAddress, "settings.json": () => true,
  "account.json": (v) => typeof v.who?.id === "string" && Array.isArray(v.gone) && !!v.kept, // account.cjs
  "tabs.json": (v) => (Array.isArray(v.windows) ? v.windows.every(addresses) : addresses(v)), // one window's: before 0.9
} });
// allow: hosts ads are not stopped on; sleep: tabs not looked at for SLEEP_AFTER
// are put to sleep; zoom: { host: factor } (not 1); awake: sites (edup.co.kr)
// whose pages keep going with the window down (main.cjs keepGoing)
// start: "last" (the last run's tabs) or "home" (one home tab)
// cookies: other sites' cookies blocked (a page's frames and pictures from another site get none and set none),
// in every window as Brave's Shields and Chrome's private windows: Electron has no per-session or per-site
// switch for it, only Chromium's one for the whole run, so a change takes the next start (D-071)
const settings = { block: true, allow: [], sleep: true, zoom: {}, vertical: false, narrow: false, hideFolded: false, awake: [], start: "last", suggestOff: [], hiddenSites: [], cookies: true, spell: true, ...files.load("settings.json", {}) };
const COOKIES_AT_START = !!settings.cookies;
if (COOKIES_AT_START) app.commandLine.appendSwitch("test-third-party-cookie-phaseout");

Menu.setApplicationMenu(null);
nativeTheme.themeSource = "dark";
// the spell checker's dictionaries come with Rove (tools/dictionaries.cjs): put where Chromium
// looks before it starts, it never fetches them from Google's servers (Brave sends that
// through its own). Without the folder (a dev copy that hasn't run the tool) Chromium fetches.
{
  const from = join(__dirname, "dictionaries"), to = join(app.getPath("userData"), "Dictionaries");
  for (const name of ["en-US-10-2.bdic", "ko-3-0.bdic"]) {
    try {
      const have = statSync(join(from, name), { throwIfNoEntry: false });
      if (!have || statSync(join(to, name), { throwIfNoEntry: false })?.size === have.size) continue;
      mkdirSync(to, { recursive: true });
      writeFileSync(join(to, name), readFileSync(join(from, name))); // readFileSync: also out of app.asar
    } catch (e) { log(`맞춤법 사전을 못 옮김 ${name}: ${e.message}`); }
  }
}

module.exports = { TEST, TEST_FOCUS, home, log, files, settings, COOKIES_AT_START };
// Rove started again meanwhile is heard of after "ready", so main.cjs hears it (test/start-again.mjs).
// The event, not whenReady(): an error while main.cjs is read is shown, in a promise it would be swallowed
app.once("ready", () => { require("./main.cjs"); });
