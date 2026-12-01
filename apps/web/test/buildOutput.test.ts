// @vitest-environment node
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relativePosix } from "./helpers/paths";
import { build } from "vite";

const root = join(__dirname, "..");
const outDirs: Record<"production" | "test", string> = {
  production: mkdtempSync(join(tmpdir(), "hp-prod-")),
  test: mkdtempSync(join(tmpdir(), "hp-test-")),
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** Match `pattern` against the "/"-separated path relative to the build dir, never the raw platform path (Windows uses "\"). */
const read = (mode: keyof typeof outDirs, pattern: RegExp) =>
  files(outDirs[mode])
    .map((abs) => ({ abs, rel: relativePosix(outDirs[mode], abs) }))
    .filter(({ rel }) => pattern.test(rel))
    .map(({ abs, rel }) => ({ file: rel, text: readFileSync(abs, "utf8") }));

/** Strings that exist only in mock modules (services/mock/*). */
const MOCK_STRINGS = ["HP_MOCK_MARKER", "mock-ui-preview", "mock-lux-loop", "Mock check:", "Mock failure scenario"];

/** URLs allowed in shipped JS: XML namespaces, React's error-decoder link, JSON-schema ids inside zod, the repo link. */
const ALLOWED_URL = [
  /^http:\/\/www\.w3\.org\//,
  /^https:\/\/react\.dev\/errors\/$/,
  // Base UI's production error decoder link inside its error messages; never fetched.
  /^https:\/\/base-ui\.com\/production-error$/,
  /^https?:\/\/json-schema\.org\//,
  /^https:\/\/github\.com\/Dhruv-Mishra-dm\/hauntproof$/,
  /^http:\/\/\[\$\{e\}\]$/,
];

const CLAIMS = [/\bguaranteed\b/i, /AI-powered/i, /proves? your home/i, /fully compatible/i, /home is safe/i];
/**
 * The engine's own claims-policy guard (BANNED_WORDS in packages/engine/src/fix/text.ts),
 * which the minifier inlines into one regex alternation in the worker bundle. It rejects
 * these words in fix text; it is not a claim. Only this exact alternation is exempt.
 */
const ENGINE_BANNED_WORDS_GUARD = "(safe|proves|proven|guaranteed)";

beforeAll(async () => {
  const nodeEnv = process.env.NODE_ENV;
  for (const mode of ["production", "test"] as const) {
    // Vitest sets NODE_ENV=test, which would make Vite bundle React's development build.
    process.env.NODE_ENV = "production";
    await build({ root, configFile: join(root, "vite.config.ts"), mode, logLevel: "silent", build: { outDir: outDirs[mode], emptyOutDir: true } });
  }
  process.env.NODE_ENV = nodeEnv;
}, 120_000);

afterAll(() => {
  for (const dir of Object.values(outDirs)) rmSync(dir, { recursive: true, force: true });
});

describe("production build output", () => {
  it("contains no mock module or scripted mock data", () => {
    const found = read("production", /./).flatMap(({ file, text }) => MOCK_STRINGS.filter((marker) => text.includes(marker)).map((marker) => `${marker} in ${file}`));
    expect(found).toEqual([]);
  });

  it("the test-mode build does contain the mocks (the scan can see them)", () => {
    const all = read("test", /\.js$/).map((f) => f.text).join("\n");
    expect(all.includes("HP_MOCK_MARKER")).toBe(true);
  });

  it("index.html declares the CSP and has no inline script", () => {
    const html = readFileSync(join(outDirs.production, "index.html"), "utf8");
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1].replaceAll("&#39;", "'") ?? "";
    for (const directive of ["default-src 'self'", "script-src 'self'", "connect-src 'self'", "worker-src 'self'", "object-src 'none'", "style-src 'self'", "font-src 'self'"]) {
      expect(csp).toContain(directive);
    }
    for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(attrs).toMatch(/\ssrc="/);
      expect(body.trim()).toBe("");
    }
    expect(html).not.toMatch(/\son[a-z]+="/i);
  });

  it("CSS has no banned style and only the popover shadow", () => {
    const offenders: string[] = [];
    for (const { file, text } of read("production", /\.css$/)) {
      for (const banned of [/(linear|radial|conic)-gradient[^;]*/g, /backdrop-filter[^;]*/g, /text-shadow[^;]*/g, /[^;{]*infinite[^;}]*/g]) {
        for (const [match] of text.matchAll(banned)) offenders.push(`${file}: ${match.slice(0, 80)}`);
      }
      for (const [, value] of text.matchAll(/box-shadow:([^;}]+)/g)) {
        if (!/^(none|var\(--tw-inset-shadow\), var\(--tw-inset-ring-shadow\), var\(--tw-ring-offset-shadow\), var\(--tw-ring-shadow\), var\(--tw-shadow\))$/.test(value.trim())) offenders.push(`${file}: box-shadow:${value.slice(0, 80)}`);
      }
      for (const [, value] of text.matchAll(/--tw-shadow:([^;}]+)/g)) {
        if (!/var\(--popover-shadow\)|^0 0 #0000$/.test(value.trim())) offenders.push(`${file}: --tw-shadow:${value.slice(0, 80)}`);
      }
      for (const [, url] of text.matchAll(/url\(([^)]+)\)/g)) {
        if (!/^\/assets\/[^/]+\.woff2?$/.test(url)) offenders.push(`${file}: url(${url.slice(0, 80)})`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("ships fonts from its own origin", () => {
    const fonts = read("production", /\.woff2$/).map((f) => f.file);
    expect(fonts.some((f) => f.includes("inter"))).toBe(true);
    expect(fonts.some((f) => f.includes("instrument-serif"))).toBe(true);
    expect(fonts.some((f) => f.includes("jetbrains-mono"))).toBe(true);
  });

  it("ships the OFL licence of every self-hosted font", () => {
    const licences = read("production", /licenses\/.*-OFL\.txt$/);
    expect(licences.map((f) => f.file.split("/").pop()).sort()).toEqual(["instrument-serif-OFL.txt", "inter-OFL.txt", "jetbrains-mono-OFL.txt"]);
    for (const { text } of licences) expect(text).toContain("SIL Open Font License");
  });

  it("JS contains only allow-listed URLs, no audio and no forbidden claim", () => {
    const offenders: string[] = [];
    for (const { file, text } of read("production", /\.js$/)) {
      for (const [url] of text.matchAll(/https?:\/\/[^\s"'`)\\]+/g)) {
        if (!ALLOWED_URL.some((allowed) => allowed.test(url))) offenders.push(`${file}: ${url}`);
      }
      const scanned = text.replaceAll(ENGINE_BANNED_WORDS_GUARD, "(banned-words guard)");
      for (const banned of [/<audio|new Audio\(/, ...CLAIMS]) {
        const match = banned.exec(scanned);
        if (match) offenders.push(`${file}: ${scanned.slice(Math.max(0, match.index - 30), match.index + 40)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("source scans", () => {
  const sources = files(join(root, "src")).filter((f) => /\.(ts|tsx|css)$/.test(f)).map((file) => ({ file: relativePosix(root, file), text: readFileSync(file, "utf8") }));

  it("no innerHTML or dangerouslySetInnerHTML", () => {
    for (const { file, text } of sources) expect(text, file).not.toMatch(/innerHTML|dangerouslySetInnerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("no skull icons, audio or eval", () => {
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(/\bSkull\b|💀|☠/);
      expect(text, file).not.toMatch(/<audio|new Audio\(/);
      expect(text, file).not.toMatch(/\beval\(|new Function\(/);
    }
  });

  it("numbers are formatted with an explicit locale", () => {
    // Regression: toLocaleString() used the machine locale and gave "20,97,153" on an en-IN PC.
    for (const { file, text } of sources) expect(text, file).not.toMatch(/toLocale(String|DateString|TimeString)\(\)/);
  });

  it("no network APIs in the app source", () => {
    for (const { file, text } of sources) expect(text, file).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
  });

  it("components never import mocks or the parser directly", () => {
    for (const { file, text } of sources) {
      if (file.startsWith("src/services/")) continue;
      expect(text, file).not.toMatch(/from "[^"]*services\/mock\//);
      expect(text, file).not.toMatch(/import \{[^}]*parseAutomations[^}]*\} from "@hauntproof\/engine"/);
    }
  });
});
