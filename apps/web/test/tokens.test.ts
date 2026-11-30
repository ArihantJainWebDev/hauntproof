import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { relativePosix } from "./helpers/paths";
import { AA_MINIMUM, TEXT_PAIRS, TOKENS, TOKEN_NAMES, contrastRatio, type ThemeName } from "../src/theme/tokens";

const css = readFileSync(join(__dirname, "../src/styles/index.css"), "utf8");

function themeBlock(theme: ThemeName): Record<string, string> {
  const match = new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`No block for ${theme}`);
  return Object.fromEntries([...match[1].matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]));
}

describe("CSS variables match the token table", () => {
  it.each(["seance", "daylight"] as const)("%s", (theme) => {
    const block = themeBlock(theme);
    for (const name of TOKEN_NAMES) expect(block[name], `--${name}`).toBe(TOKENS[theme][name]);
    const extra = Object.keys(block).filter((name) => !(TOKEN_NAMES as readonly string[]).includes(name));
    expect(extra).toEqual(["popover-shadow"]);
  });

  it("every colour token is exposed as a semantic Tailwind utility through a variable", () => {
    const themeInline = /@theme inline\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const name of TOKEN_NAMES) expect(themeInline).toContain(`--color-${name}: var(--${name});`);
    expect(themeInline).not.toMatch(/--color-[a-z0-9-]+:\s*#/);
  });
});

describe("WCAG 2.2 AA contrast", () => {
  it.each(["seance", "daylight"] as const)("every text pair passes in %s", (theme) => {
    for (const pair of TEXT_PAIRS) {
      const ratio = contrastRatio(TOKENS[theme][pair.fg], TOKENS[theme][pair.bg]);
      expect(ratio, `${pair.fg} on ${pair.bg} (${pair.size})`).toBeGreaterThanOrEqual(AA_MINIMUM[pair.size]);
    }
  });

  it("--text-3 is marked large/bold-only because it fails 4.5:1 in both themes", () => {
    for (const theme of ["seance", "daylight"] as const) {
      expect(contrastRatio(TOKENS[theme]["text-3"], TOKENS[theme].bg)).toBeLessThan(4.5);
    }
    expect(TEXT_PAIRS.filter((p) => p.fg === "text-3").every((p) => p.size === "large")).toBe(true);
  });

  it("components never colour text with --text-3 (the scan cannot tell large text from small)", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".tsx") && /\btext-text-3\b|\bfill-text-3\b/.test(readFileSync(path, "utf8"))) offenders.push(name);
    });
    walk(join(__dirname, "../src"));
    expect(offenders).toEqual([]);
  });
});

describe("no colour literals in components", () => {
  it("JSX uses semantic utilities, not hex or rgb literals", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".tsx") && /#[0-9a-fA-F]{6}\b|rgba?\(|\[(?:#|color:)/.test(readFileSync(path, "utf8"))) offenders.push(relativePosix(join(__dirname, "../src"), path));
    });
    walk(join(__dirname, "../src"));
    expect(offenders).toEqual([]);
  });
});
