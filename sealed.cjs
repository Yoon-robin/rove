// What only the account's own Roves can read (ADR-008): sealed here before it is sent, with a key that comes out of
// the RobinPass vault, so that neither the server nor a copy of its disk can open it. One key for each use and
// account; kid, its name, may be told: it says whether two Roves have the same one, and nothing else.
// A box: 12 bytes iv, 16 tag, AES-256-GCM of the JSON, filled up so that its length says little.
// about: what the box is and whose; put anywhere else, it does not open.
const { createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require("node:crypto");
const STEP = 4096;

const keyOf = (root, use, account) => Buffer.from(hkdfSync("sha256", root, "", `rove/${use}/v1\0${account}`, 32));
const kidOf = (key) => Buffer.from(hkdfSync("sha256", key, "", "kid", 12)).toString("base64url");

function seal(value, key, about) {
  const plain = Buffer.from(JSON.stringify(value)), full = Buffer.alloc(Math.ceil((plain.length + 1) / STEP) * STEP, " ");
  plain.copy(full);
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(about.join("\0")));
  const body = Buffer.concat([c.update(full), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(box, key, about) {
  const b = Buffer.from(box, "base64"), d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(about.join("\0")));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
}
module.exports = { keyOf, kidOf, seal, unseal };
