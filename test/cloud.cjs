// The account's server for the tests: RobinCloud itself (yoonrobin.xyz server/cloud.mjs) with made-up members, on
// this PC, so that the two sides are tried together and not a stand-in's idea of the other. ROVE_CLOUD: where that
// file is; otherwise the checkouts beside this one. null: not on this PC (it is not in Rove's public repository).
const { createServer } = require("node:http");
const { existsSync, mkdtempSync, readdirSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const SOURCE = [process.env.ROVE_CLOUD, "../../server/cloud.mjs", "../../../yoonrobin-rove/server/cloud.mjs"].filter(Boolean)
  .map((p) => resolve(__dirname, p)).find((p) => existsSync(p) && existsSync(join(p, "..", "rove-sync.mjs")));

// names: at cloud.rove.localhost and ai.rove.localhost, as the real ones are two names of one site (Chromium finds them; Node may not)
async function cloud({ port = 0, names = false } = {}) {
  const at = (n) => (names ? `${n}.rove.localhost` : "127.0.0.1");
  if (!SOURCE) return null;
  const { createCloud, configFromEnv } = await import(pathToFileURL(SOURCE).href);
  const { authConfigFromEnv, createMemberAuth } = await import(pathToFileURL(join(SOURCE, "..", "member.mjs")).href);
  const { serveFactors } = await import(pathToFileURL(join(SOURCE, "..", "factors.mjs")).href);
  // another of our services, for signing in there only: its login is member.mjs's, as RobinAI's is
  let ai = null;
  const second = createServer((q, s) => { ({ "/api/login": ai.handleLogin, "/api/logout": ai.handleLogout, "/api/sso/note": ai.handleSsoNote })[q.url]?.(q, s) ?? s.writeHead(200, { "content-type": "text/html" }).end("ai"); });
  await new Promise((r) => second.listen(0, "127.0.0.1", r));
  second.unref();
  const other = `http://${at("ai")}:${second.address().port}`, ROBIN_SSO_SECRET = "made-up-for-the-tests-0123456789abcdef", MOCK = "ann:pw-ann,bob:pw-bob";
  // Windows keeps the folder while this process has its database open (end() can not take it): the ones left by earlier runs
  for (const d of readdirSync(tmpdir())) if (d.startsWith("rove-cloud-")) try { const at = join(tmpdir(), d); if (Date.now() - statSync(at).mtimeMs > 3600e3) rmSync(at, { recursive: true, force: true }); } catch { /* in use */ }
  const dir = mkdtempSync(join(tmpdir(), "rove-cloud-"));
  // (it asks Cloud whether a member has a second step; the made-up ones have none)
  const factors = serveFactors(join(dir, "devices.sqlite"), { isActive: () => true, secondFactor: async () => "ok" });
  factors.unref();
  const config = { ...configFromEnv({ CLOUD_AUTH: "mock", CLOUD_MOCK_USERS: MOCK, ROBIN_SSO_SECRET, CLOUD_DOMAIN: "yoonrobin.xyz", CLOUD_COOKIE_SECURE: "0", CLOUD_BASE: "",
    CLOUD_DATA: dir, ROBIN_DEVICE_DB: join(dir, "devices.sqlite") }), ssoPeers: new Map([[other, "ai"]]), log() {} };
  const c = { dir, origin: "", other, server: null, seen: [],
    async start() {
      c.server = createCloud(config);
      c.server.prependListener("request", (req) => c.seen.push({ method: req.method, url: req.url, headers: req.headers }));
      await new Promise((r) => c.server.listen(port, "127.0.0.1", r));
      port = c.server.address().port;
      c.origin = `http://${at("cloud")}:${port}`;
      ai ||= createMemberAuth({ ...authConfigFromEnv({ T_AUTH: "mock", T_MOCK_USERS: MOCK, T_COOKIE_SECURE: "0", ROBIN_DEVICE_DB: join(dir, "devices.sqlite"), ROBIN_SSO_SECRET }, "T"), ssoPeers: new Map([[c.origin, "cloud"]]), log() {} }, { name: "ai", secretEnv: "T", refused: "no" });
    },
    async stop() { c.server.closeAllConnections(); await new Promise((r) => c.server.close(r)); },
    // signs in as the page does; the cookie, "name=value"
    async login(user, at = c.origin) {
      const r = await fetch(`${at}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: at }, body: JSON.stringify({ user, password: `pw-${user}` }) });
      if (r.status !== 200) throw new Error(`login ${r.status}`);
      return r.headers.get("set-cookie").split(";")[0];
    },
    async end() { second.closeAllConnections(); second.close(); factors.close(); await c.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
  await c.start();
  return c;
}
module.exports = { cloud };
