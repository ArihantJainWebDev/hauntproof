import { useEffect, useState } from "react";

/** Workspace layouts from docs/planning/05 §6 and ui-shell Req 2. */
export type LayoutMode = "three" | "two" | "tabs";

export const THREE_PANE_QUERY = "(min-width: 1280px)";
export const TWO_PANE_QUERY = "(min-width: 900px)";

function match(query: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

export function layoutModeFor(threePane: boolean, twoPane: boolean): LayoutMode {
  if (threePane) return "three";
  return twoPane ? "two" : "tabs";
}

/** ≥1280 px three panes, 900–1279 px Sources as a drawer, <900 px tabs. */
export function useLayoutMode(): LayoutMode {
  const read = () => layoutModeFor(match(THREE_PANE_QUERY), match(TWO_PANE_QUERY));
  const [mode, setMode] = useState<LayoutMode>(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const queries = [window.matchMedia(THREE_PANE_QUERY), window.matchMedia(TWO_PANE_QUERY)];
    const update = () => setMode(read());
    queries.forEach((query) => query.addEventListener("change", update));
    return () => queries.forEach((query) => query.removeEventListener("change", update));
  }, []);
  return mode;
}

/** True while the user asks for reduced motion. */
export function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => match(query));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setReduced(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return reduced;
}
