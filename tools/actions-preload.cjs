// The toolbar's extension buttons (<browser-action-list>, electron-chrome-extensions)
// need their element put into our screen by a preload. Ours run sandboxed, where a
// preload can take nothing but "electron", so the library's part is bundled into one
// file. main.cjs builds it when Rove runs from the source; a release builds
// it into the app (scripts/release-rove.mjs).
const { statSync } = require("node:fs");
const { join } = require("node:path");

function build(outfile) {
  require("esbuild").buildSync({
    stdin: {
      contents: 'if (location.href.startsWith("rove://ui/index.html")) require("electron-chrome-extensions/browser-action").injectBrowserAction();',
      resolveDir: join(__dirname, ".."),
      loader: "js",
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    external: ["electron"],
    outfile,
    logLevel: "warning",
    legalComments: "eof",
  });
  return outfile;
}

// only when a dependency or this file has changed since (npm dates the files themselves 1985): esbuild takes a tenth of a second and 10 MB at each start
function refresh(outfile) {
  const at = (f) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
  if (at(outfile) <= Math.max(at(__filename), at(join(__dirname, "..", "package-lock.json")))) build(outfile);
}

module.exports = { build, refresh };
