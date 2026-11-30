import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

/** jsdom has no matchMedia. Tests default to a wide screen without reduced motion. */
export function installMatchMedia(width: number, reducedMotion = false) {
  window.matchMedia = (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const matches = min ? width >= Number(min[1]) : /prefers-reduced-motion:\s*reduce/.test(query) ? reducedMotion : false;
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}

beforeEach(() => {
  // Node-environment tests (the build-output scan) have no window.
  if (typeof window === "undefined") return;
  window.scrollTo = () => {};
  installMatchMedia(1440);
  window.localStorage.clear();
  window.location.hash = "";
  document.documentElement.dataset.theme = "seance";
});

afterEach(() => {
  cleanup();
});
