import { useEffect, useState } from "react";
import { parseHeroTrace, type HeroTrace } from "./features/landing/heroTrace";

/**
 * The golden lux-loop counterexample for the landing hero (Req 1.9), from
 * `fixtures/golden/lux-loop.trace.json`. A lazy glob, not an import: a build
 * without the file still works (the hero then shows only the labelled
 * explanation), and a long trace becomes its own same-origin chunk instead of
 * growing the first-load bundle.
 */
const files = import.meta.glob("../../../fixtures/golden/lux-loop.trace.json", { import: "default" }) as Record<string, () => Promise<unknown>>;
const load = Object.values(files)[0];

/** True when this build bundles the golden trace. */
export const HAS_GOLDEN_LUX_LOOP = load !== undefined;

let cached: Promise<HeroTrace | null> | null = null;

export function loadGoldenLuxLoop(): Promise<HeroTrace | null> {
  if (!load) return Promise.resolve(null);
  // Not caught (testing-and-security): a chunk that fails to load surfaces as an error, and the hero keeps its explanation.
  cached ??= load().then(parseHeroTrace);
  return cached;
}

/** The parsed golden trace once loaded; null while loading, when absent, or when it does not parse. */
export function useGoldenLuxLoop(): HeroTrace | null {
  const [hero, setHero] = useState<HeroTrace | null>(null);
  useEffect(() => {
    let live = true;
    void loadGoldenLuxLoop().then((value) => {
      if (live) setHero(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return hero;
}
