import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
/**
 * findBy and waitFor give up after 1 s by default, separately from testTimeout.
 * Lazy chunks can take longer when the engine, web and validation suites run together.
 */
configure({ asyncUtilTimeout: 5000 });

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
