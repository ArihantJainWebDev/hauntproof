/**
 * Colour tokens from docs/planning/05 §2.1 (and .kiro/steering/ui-design.md),
 * the typed source of truth. src/styles/index.css mirrors these values as CSS
 * variables per theme; test/tokens.test.ts fails if the two drift apart and
 * checks WCAG 2.2 AA contrast for every text pair below.
 */
export type ThemeName = "seance" | "daylight";

export const TOKEN_NAMES = [
  "bg",
  "surface",
  "surface-2",
  "border",
  "text",
  "text-2",
  "text-3",
  "accent",
  "on-accent",
  "ghost",
  "warn",
  "ok",
  "env-lux",
  "env-temp",
  "auto",
  "time",
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
export type TokenTable = Record<ThemeName, Record<TokenName, string>>;

export const TOKENS: TokenTable = {
  seance: {
    bg: "#0b0d10",
    surface: "#12151a",
    "surface-2": "#181c22",
    border: "#262b33",
    text: "#e6e8eb",
    "text-2": "#9aa3ae",
    "text-3": "#6b7480",
    accent: "#5eead4",
    "on-accent": "#042f2a",
    ghost: "#f87171",
    warn: "#fbbf24",
    ok: "#4ade80",
    "env-lux": "#fde68a",
    "env-temp": "#fb923c",
    auto: "#a78bfa",
    time: "#60a5fa",
  },
  daylight: {
    bg: "#f7f7f5",
    surface: "#ffffff",
    "surface-2": "#f0f0ec",
    border: "#deded8",
    text: "#17191c",
    "text-2": "#4f5661",
    "text-3": "#7a808a",
    accent: "#0f766e",
    "on-accent": "#ffffff",
    ghost: "#b91c1c",
    warn: "#b45309",
    ok: "#15803d",
    "env-lux": "#a16207",
    "env-temp": "#c2410c",
    auto: "#6d28d9",
    time: "#1d4ed8",
  },
};

/** "body" needs 4.5:1; "large" (large or bold text only) needs 3:1. */
export type TextSize = "body" | "large";

export interface TextPair {
  fg: TokenName;
  bg: TokenName;
  size: TextSize;
}

const BACKGROUNDS: TokenName[] = ["bg", "surface", "surface-2"];
/** Status and channel colours appear as small text on panels and the page, not on raised surfaces. */
const STATUS: TokenName[] = ["accent", "ghost", "warn", "ok", "env-lux", "env-temp", "auto", "time"];

/** Every foreground/background pair the UI uses for text. */
export const TEXT_PAIRS: TextPair[] = [
  ...BACKGROUNDS.flatMap((bg): TextPair[] => [
    { fg: "text", bg, size: "body" },
    { fg: "text-2", bg, size: "body" },
    // --text-3 is below 4.5:1 in both themes, so it is reserved for large or bold text.
    { fg: "text-3", bg, size: "large" },
  ]),
  ...STATUS.flatMap((fg): TextPair[] => (["bg", "surface"] as TokenName[]).map((bg) => ({ fg, bg, size: "body" }))),
  { fg: "on-accent", bg: "accent", size: "body" },
];

function channel(value: number) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [m[1], m[2], m[3]].map((part) => channel(parseInt(part, 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const AA_MINIMUM: Record<TextSize, number> = { body: 4.5, large: 3 };
