// Tests de scripts/companion-release.mjs (node --test scripts/companion-release.test.mjs) : une Release porte Windows
// et Linux ensemble, ou rien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "companion-release.mjs");
const VERSION = JSON.parse(readFileSync(join(ROOT, "apps", "companion", "src-tauri", "tauri.conf.json"), "utf8")).version;
const TAG = `companion-v${VERSION}`;
// Signature factice : base64 d'un texte minisign (« untrusted comment: … »), assez longue pour passer le contrôle
const SIG = Buffer.from(`untrusted comment: signature from tauri secret key\n${"R".repeat(120)}\ntrusted comment: faux`).toString("base64");

function setup({ appimage = true, appimageSig = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), "rc-release-"));
  const win = join(base, "nsis");
  const lin = join(base, "appimage");
  mkdirSync(win);
  mkdirSync(lin);
  writeFileSync(join(win, `Roster Companion_${VERSION}_x64-setup.exe`), "MZfaux");
  writeFileSync(join(win, `Roster Companion_${VERSION}_x64-setup.exe.sig`), SIG);
  if (appimage) writeFileSync(join(lin, `Roster Companion_${VERSION}_amd64.AppImage`), "\x7fELFfaux");
  if (appimage && appimageSig) writeFileSync(join(lin, `Roster Companion_${VERSION}_amd64.AppImage.sig`), SIG);
  return { base, win, lin, out: join(base, "out") };
}

function run(d) {
  return spawnSync(process.execPath, [SCRIPT, "--tag", TAG, "--dir-windows", d.win, "--dir-linux", d.lin, "--out", d.out, "--repo", "Sleyvazh/forever-roster"], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
}

test("latest.json liste Windows et Linux", () => {
  const d = setup();
  const r = run(d);
  assert.equal(r.status, 0, r.stderr);
  const latest = JSON.parse(readFileSync(join(d.out, "assets", "latest.json"), "utf8"));
  assert.deepEqual(Object.keys(latest.platforms).sort(), ["linux-x86_64", "windows-x86_64"]);
  assert.match(latest.platforms["linux-x86_64"].url, /Roster-Companion_\d+\.\d+\.\d+_x86_64\.AppImage$/);
  assert.match(latest.platforms["windows-x86_64"].url, /Roster-Companion_\d+\.\d+\.\d+_x64-setup\.exe$/);
  assert.equal(latest.platforms["linux-x86_64"].signature, SIG);
  assert.ok(existsSync(join(d.out, "assets", "Roster-Companion-x86_64.AppImage")));
  assert.ok(existsSync(join(d.out, "assets", "Roster-Companion-setup.exe")));
  assert.ok(existsSync(join(d.out, "assets", `Roster-Companion_${VERSION}_x86_64.AppImage.sig`)));
  assert.equal(readFileSync(join(d.out, "assets", "SHA256SUMS.txt"), "utf8").trim().split("\n").length, 4);
  assert.match(readFileSync(join(d.out, "notes.md"), "utf8"), /chmod \+x Roster-Companion-x86_64\.AppImage/);
});

test("release_sans_appimage_echoue", () => {
  const d = setup({ appimage: false });
  const r = run(d);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /AppImage/);
  assert.ok(!existsSync(join(d.out, "assets", "latest.json")));
});

test("AppImage non signée refusée", () => {
  const d = setup({ appimageSig: false });
  const r = run(d);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /\.sig/);
});
