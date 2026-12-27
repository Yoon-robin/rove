// The least an Electron browser can be: one window, a page in a view of its own per tab, nothing
// else. tools/bench.mjs holds Rove against it: what is over this is ours, the rest is Chromium's.
const { app, BrowserWindow, WebContentsView } = require("electron");
app.setPath("userData", process.env.ROVE_HOME);
app.commandLine.appendSwitch("mute-audio");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false }), tabs = [];
  win.showInactive();
  const R = globalThis.__rove = { win, tabs, active: null,
    newTab(url) {
      const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      R.active?.view.setVisible(false);
      win.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 84, width: 1264, height: 677 });
      view.webContents.loadURL(url);
      tabs.push(R.active = { view });
    },
    closeTab(t) { win.contentView.removeChildView(t.view); t.view.webContents.close(); tabs.splice(tabs.indexOf(t), 1); R.active = tabs.at(-1); R.active?.view.setVisible(true); } };
  R.newTab(process.env.ROVE_START);
});
