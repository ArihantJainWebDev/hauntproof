// Unit tests for the secrets helper (task 5.4).
// Requirements: 17.3, 17.4, 17.6.
// Planted tokens are built at runtime so this file holds no Token_Like_String literal.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { REDACTED, TOKEN_RE, redact, resultsScan, scanFiles, scanText } from "../src/secrets.mjs";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RESULTS_DIR = join(PKG_ROOT, "results");

/** A JWT-shaped string like a real HA token: three base64url segments, the first starting with `eyJ`. */
function plantedJwt(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: "planted-test-issuer", iat: 1 })).toString("base64url");
  const signature = ["c2ln", "bmF0", "dXJl", "X3Rl", "c3Q"].join("");
  return [header, payload, signature].join(".");
}

/** A configured HA_Token value that is not JWT-shaped. */
const CONFIGURED = ["cfg", "token", "value", "9f3a7c"].join("-");

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hp-secrets-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(dir: string, rel: string, content: string | Buffer): string {
  const p = join(dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
  return p;
}

describe("scanText and redact", () => {
  it("the planted string is JWT-shaped and starts with eyJ", () => {
    const jwt = plantedJwt();
    expect(jwt.startsWith("eyJ")).toBe(true);
    expect(jwt.split(".")).toHaveLength(3);
    expect(TOKEN_RE.test(jwt)).toBe(true);
  });

  it("finds a planted JWT-shaped string and keeps it out of the snippet", () => {
    const jwt = plantedJwt();
    const text = `line one\nAuthorization: Bearer ${jwt}\nline three`;
    const r = scanText(text);
    expect(r.match).toBe(true);
    expect(r.snippetRedacted).toBeDefined();
    expect(r.snippetRedacted).toContain(REDACTED);
    expect(r.snippetRedacted).not.toContain(jwt);
    expect(r.snippetRedacted).not.toContain(jwt.split(".")[2]);
  });

  it("finds the configured token only when it is passed", () => {
    const text = `{"token": "${CONFIGURED}"}`;
    expect(scanText(text).match).toBe(false);
    const r = scanText(text, CONFIGURED);
    expect(r.match).toBe(true);
    expect(r.snippetRedacted).not.toContain(CONFIGURED);
    expect(r.snippetRedacted).toContain(REDACTED);
  });

  it("an empty or blank configured token matches nothing", () => {
    expect(scanText("plain text", "").match).toBe(false);
    expect(scanText("plain text", "   ").match).toBe(false);
  });

  it("passes base64 text without the three-segment ey shape", () => {
    const b64 = Buffer.from(JSON.stringify({ a: 1, b: "two" })).toString("base64url");
    expect(b64.startsWith("ey")).toBe(true);
    const cases = [
      b64, // ey but a single segment
      `${b64}.${b64}`, // ey but only two segments
      `abc${b64.slice(3)}.def.ghi`, // three segments, first not ey
      Buffer.from("hello world, no secrets here").toString("base64"),
      "sha256: 3f5a.e1b2.c3d4",
    ];
    for (const c of cases) expect(scanText(c).match, c).toBe(false);
  });

  it("redact replaces every token occurrence and leaves clean text unchanged", () => {
    const jwt = plantedJwt();
    const text = `a=${jwt} b=${CONFIGURED} c=${jwt}`;
    const out = redact(text, CONFIGURED);
    expect(out).toBe(`a=${REDACTED} b=${REDACTED} c=${REDACTED}`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain(CONFIGURED);
    expect(redact("nothing to hide", CONFIGURED)).toBe("nothing to hide");
  });

  it("a snippet never cuts through a token at the context edge", () => {
    const jwt = plantedJwt();
    const text = `${jwt}${"x".repeat(5)}${jwt}${"y".repeat(100)}`;
    const r = scanText(text);
    expect(r.match).toBe(true);
    for (const seg of jwt.split(".")) expect(r.snippetRedacted).not.toContain(seg);
  });
});

describe("scanFiles and resultsScan on synthetic files", () => {
  it("names each file holding a Token_Like_String and only those", () => {
    const dir = tempDir();
    const jwtFile = writeFile(dir, "a/run.json", JSON.stringify({ header: `Bearer ${plantedJwt()}` }));
    const cfgFile = writeFile(dir, "b/log.txt", `token=${CONFIGURED}\n`);
    const clean = writeFile(dir, "c/clean.json", JSON.stringify({ entity: "input_boolean.living_light", state: "on" }));
    const missing = join(dir, "missing.json");

    const found = scanFiles([jwtFile, cfgFile, clean, missing], CONFIGURED);
    expect(found).toEqual([{ file: jwtFile }, { file: cfgFile }]);
    // Output names files only: no matched text anywhere in the result.
    const serialised = JSON.stringify(found);
    expect(serialised).not.toContain(plantedJwt());
    expect(serialised).not.toContain(CONFIGURED);
  });

  it("resultsScan walks nested dirs and decompresses .gz files", () => {
    const dir = tempDir();
    writeFile(dir, "s1/run-1/summary.json", "{}");
    const gz = writeFile(dir, "s1/run-1/raw.json.gz", gzipSync(Buffer.from(`{"t":"${plantedJwt()}"}`)));
    const nested = writeFile(dir, "s3/deep/x/trace.json", `{"t":"${plantedJwt()}"}`);
    writeFile(dir, "s3/clean.json.gz", gzipSync(Buffer.from('{"ok":true}')));

    expect(resultsScan(dir)).toEqual([{ file: gz }, { file: nested }]);
  });

  it("regression (Property 7, seed -275990647): a token whose header is {\"\":\"\"} is found", () => {
    // Shrunk counterexample: header base64url of {"":""} starts with `eyI`, not `eyJ`.
    // Built at runtime so this file holds no Token_Like_String literal.
    const token = ["ey", "IiOiIifQ", ".A.A"].join("");
    expect(token.split(".")[0]).toBe(Buffer.from(JSON.stringify({ "": "" })).toString("base64url"));
    const dir = tempDir();
    const file = writeFile(dir, "qhev.log", token);
    expect(scanFiles([file])).toEqual([{ file }]);
    expect(resultsScan(dir)).toEqual([{ file }]);
  });

  it("resultsScan reports nothing for clean, empty and missing directories", () => {
    const dir = tempDir();
    writeFile(dir, "s1/run.json", JSON.stringify({ status: "agree" }));
    expect(resultsScan(dir, CONFIGURED)).toEqual([]);
    expect(resultsScan(tempDir())).toEqual([]);
    expect(resultsScan(join(dir, "does-not-exist"))).toEqual([]);
  });
});

describe("Results_Scan over the real validation/results/", () => {
  it("no file under validation/results/ holds a Token_Like_String", () => {
    // Passes when the directory is absent or empty; otherwise the failure lists each file.
    const files = resultsScan(RESULTS_DIR).map((m) => m.file);
    expect(files, `Token_Like_String found in: ${files.join(", ")}`).toEqual([]);
  });
});
