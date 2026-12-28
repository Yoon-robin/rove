// The account's server for the tests: RobinCloud itself (yoonrobin.xyz server/cloud.mjs) with made-up members, on
// this PC, so that the two sides are tried together and not a stand-in's idea of the other. ROVE_CLOUD: where that
// file is; otherwise the checkouts beside this one. null: not on this PC (it is not in Rove's public repository).
const { existsSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const SOURCE = [process.env.ROVE_CLOUD, "../../server/cloud.mjs", "../../../yoonrobin-rove/server/cloud.mjs"].filter(Boolean)
  .map((p) => resolve(__dirname, p)).find((p) => existsSync(p) && existsSync(join(p, "..", "rove-sync.mjs")));

async function cloud({ port = 0 } = {}) {
  if (!SOURCE) return null;
  const { createCloud, configFromEnv } = await import(pathToFileURL(SOURCE).href);
  const dir = mkdtempSync(join(tmpdir(), "rove-cloud-"));
  const config = { ...configFromEnv({ CLOUD_AUTH: "mock", CLOUD_MOCK_USERS: "ann:pw-ann,bob:pw-bob", CLOUD_DOMAIN: "yoonrobin.xyz", CLOUD_COOKIE_SECURE: "0", CLOUD_BASE: "",
    CLOUD_DATA: dir, ROBIN_DEVICE_DB: join(dir, "devices.sqlite") }), log() {} };
  const c = { dir, origin: "", server: null, seen: [],
    async start() {
      c.server = createCloud(config);
      c.server.prependListener("request", (req) => c.seen.push({ method: req.method, url: req.url, headers: req.headers }));
      await new Promise((r) => c.server.listen(port, "127.0.0.1", r));
      port = c.server.address().port;
      c.origin = `http://127.0.0.1:${port}`;
    },
    async stop() { c.server.closeAllConnections(); await new Promise((r) => c.server.close(r)); },
    // signs in as the page does; the cookie, "name=value"
    async login(user) {
      const r = await fetch(`${c.origin}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: c.origin }, body: JSON.stringify({ user, password: `pw-${user}` }) });
      if (r.status !== 200) throw new Error(`login ${r.status}`);
      return r.headers.get("set-cookie").split(";")[0];
    },
    async end() { await c.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
  await c.start();
  return c;
}
module.exports = { cloud };
