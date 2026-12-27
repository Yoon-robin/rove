// Builds out/RoveSetup.exe with the C# compiler of .NET Framework 4.x, which every
// Windows 10 and 11 has (C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe).
// Nothing to install. The window (setup.xaml) and its font (fonts/, from font.py) go
// inside the exe as resources.
//   node setup/build.cjs        -> out/RoveSetup.exe
"use strict";
const { execFileSync } = require("node:child_process");
const { mkdirSync, existsSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const here = __dirname;
const rove = join(here, "..");
const fw = join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319");
const csc = join(fw, "csc.exe");
if (!existsSync(csc)) throw new Error(`no C# compiler at ${csc}`);
const refs = [
  join(fw, "WPF", "PresentationFramework.dll"), join(fw, "WPF", "PresentationCore.dll"), join(fw, "WPF", "WindowsBase.dll"),
  "System.Xaml.dll", "System.Net.Http.dll", "System.IO.Compression.dll", "System.IO.Compression.FileSystem.dll",
  "System.Web.Extensions.dll", "Microsoft.CSharp.dll", "System.Core.dll", "System.Numerics.dll",
];
const res = ["setup.xaml", ...["450", "550", "650"].map((w) => `fonts/RoveSetup-${w}.ttf`)];
for (const r of res) if (!existsSync(join(here, r))) throw new Error(`missing ${r} (fonts: python setup/font.py)`);

// keys: the release keys the window trusts; from: where the releases are (test/setup-flow.mjs gives its own of both)
function build(out, keys, from) {
  if (!Array.isArray(keys) || !keys.length || keys.some((k) => !/^[A-Za-z0-9+/=]+$/.test(k))) throw new Error("config.cjs updateKeys");
  mkdirSync(out, { recursive: true });
  const exe = join(out, "RoveSetup.exe"), keyFile = join(out, "SetupKeys.cs");
  writeFileSync(keyFile, `// made by setup/build.cjs from config.cjs updateKeys
static class Release
{
    public const string From = ${JSON.stringify(from)};
    public static readonly string[] Keys = { ${keys.map((k) => JSON.stringify(k)).join(", ")} };
}
`);
  execFileSync(csc, [
    "/nologo", "/target:winexe", "/optimize+", "/platform:anycpu", "/utf8output", "/codepage:65001",
    `/out:${exe}`, `/win32icon:${join(rove, "rove.ico")}`, `/win32manifest:${join(here, "setup.manifest")}`,
    ...refs.map((r) => `/reference:${r}`),
    ...res.map((r) => `/resource:${join(here, r)},${r.split("/").pop()}`),
    join(here, "Setup.cs"), join(here, "Ed25519.cs"), keyFile,
  ], { stdio: "inherit", cwd: fw });
  return exe;
}
module.exports = build;
// the same keys as the installed Rove's (config.cjs), kept in one place
if (require.main === module) console.log(build(join(rove, "out"), require(join(rove, "config.cjs")).updateKeys, "https://github.com/Yoon-robin/rove/releases/latest/download/"));
