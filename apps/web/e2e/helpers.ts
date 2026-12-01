import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Request } from "@playwright/test";

/** Presses Tab until the focused element's accessible name matches, failing after `max` presses. */
export async function tabTo(page: Page, name: string | RegExp, max = 80) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "";
      return el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
    });
    if (typeof name === "string" ? label === name : name.test(label)) return;
  }
  throw new Error(`Could not reach ${String(name)} with Tab`);
}

/** Records every request; `afterLoad` holds those made after `markLoaded()`. */
export function recordRequests(page: Page) {
  const all: Request[] = [];
  const afterLoad: Request[] = [];
  let loaded = false;
  page.on("request", (request) => {
    all.push(request);
    if (loaded) afterLoad.push(request);
  });
  return {
    all,
    afterLoad,
    async markLoaded() {
      await page.waitForLoadState("networkidle");
      loaded = true;
    },
  };
}

/**
 * axe in Chromium only. Its rules read the DOM and ARIA, not the engine, and in Playwright's Firefox build
 * running it after some interactions crashed the content process ("Page crashed") on 1 Dec 2026, while the
 * same page, steps and rules passed in a standalone Firefox script. Other engines run every functional check.
 */
export async function expectNoSeriousAxeViolations(page: Page, state: string) {
  if (page.context().browser()?.browserType().name() !== "chromium") return;
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = results.violations
    .filter((v) => v.impact === "critical" || v.impact === "serious")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(serious, `axe in ${state}`).toEqual([]);
}

export async function setTheme(page: Page, theme: "seance" | "daylight") {
  await page.getByRole("button", { name: theme === "daylight" ? "Daylight theme" : "Séance theme" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

export async function noHorizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** Paths of this build's own static files, relative to the site base: hashed assets, the favicon and the theme boot script. */
export const STATIC_ASSET = /^(assets\/[^/]+\.(woff2|js|css)|favicon\.svg|theme-boot\.js)$/;

/**
 * Requests after load that are not GETs of this build's static files.
 * `site` is the origin or the full base URL; a deployed project site lives
 * under a path such as `/hauntproof/`, and only files under it count.
 */
export function unexpectedAfterLoad(requests: Request[], site: string) {
  const base = new URL(site.endsWith("/") ? site : `${site}/`);
  return requests
    .filter((r) => {
      const url = new URL(r.url());
      if (r.method() !== "GET" || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return true;
      return !STATIC_ASSET.test(url.pathname.slice(base.pathname.length));
    })
    .map((r) => `${r.method()} ${r.url()}`);
}
