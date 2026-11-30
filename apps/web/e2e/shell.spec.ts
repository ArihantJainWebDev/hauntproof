import { expect, test } from "@playwright/test";
import { expectNoSeriousAxeViolations, noHorizontalOverflow, recordRequests, setTheme, tabTo, unexpectedAfterLoad } from "./helpers";

test.describe("test-mode build (labelled mocks)", () => {
  test("keyboard-only shell flow with same-origin requests only", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/");
    await requests.markLoaded();

    await tabTo(page, /^Investigate the Hollow House$/);
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toHaveAttribute("data-layout", "three");
    await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);

    // Paste YAML into the editor from the keyboard.
    await page.getByLabel("automations.yaml").focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText("\n");
    await expect(page.getByLabel("automations.yaml")).toHaveValue(/\n$/);

    // Coverage panel: open with Enter, close with Escape, focus returns.
    await tabTo(page, /^Coverage \d+\/\d+/);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "What we could read" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(":focus")).toHaveAttribute("aria-label", /^Coverage \d+\/\d+/);

    // Start and cancel a séance (slow mock scenario).
    await page.getByLabel("Scenario").selectOption("slow");
    await tabTo(page, "Hold a séance");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(page.getByText("SEQUENCES", { exact: false }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Hold a séance" })).toBeFocused();

    // Theme switch from the keyboard.
    await tabTo(page, "Daylight theme");
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "daylight");

    const origin = new URL(baseURL!).origin;
    expect(requests.all.map((r) => new URL(r.url()).origin).filter((o) => o !== origin)).toEqual([]);
    // After load, only GETs of this build's static files (lazily used fonts, the favicon) are allowed.
    console.log(`after-load requests: ${requests.afterLoad.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(requests.afterLoad, origin)).toEqual([]);
  });

  test("findings render with the Mock label, and replay opens from the keyboard", async ({ page }) => {
    await page.goto("/#/investigate?sample=hollow-house");
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByTestId("finding-card")).toHaveCount(2);
    await expect(page.getByTestId("finding-card").first().getByText("Mock data")).toBeVisible();
    await expect(page.getByTestId("mock-label").first()).toBeVisible();
    await page.getByTestId("finding-card").first().getByRole("button", { name: "Replay" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("finding-card").first().getByRole("button", { name: "Replay" })).toBeFocused();
  });

  test("exorcise from the keyboard: replay a step, apply a fix, download the patched YAML, undo", async ({ page }) => {
    await page.goto("/#/investigate?sample=hollow-house");
    const original = await page.getByLabel("automations.yaml").inputValue();
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByTestId("finding-card")).toHaveCount(2);
    await page.getByTestId("finding-card").first().getByRole("button", { name: "Replay" }).focus();
    await page.keyboard.press("Enter");
    const slider = page.getByRole("slider", { name: "Trace step" });
    await slider.focus();
    await page.keyboard.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", /^Step 22 of 22, /);
    await expect(page.getByRole("dialog").getByTestId("cycle-counter")).toHaveText("flips 11 / max 10");
    await page.keyboard.press("Escape");
    await page.getByTestId("finding-card").first().getByRole("button", { name: "Replay" }).click();
    await expect(page.getByRole("slider", { name: "Trace step" })).toHaveAttribute("aria-valuetext", /^Step 22 of 22, /);
    await page.getByRole("tab", { name: "Fix" }).click();
    const hysteresis = page.getByRole("article", { name: "Hysteresis band: No violation in bound" });
    const [patched] = await Promise.all([page.waitForEvent("download"), hysteresis.getByRole("button", { name: "Download patched YAML" }).click()]);
    expect(patched.suggestedFilename()).toBe("hauntproof-patched-automations.yaml");
    await hysteresis.getByRole("button", { name: "Apply to automations.yaml" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByLabel("automations.yaml")).toHaveValue(/above: 1000/);
    await expect(page.getByText(/^Applied the Hysteresis band fix to automations\.yaml\./)).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByLabel("automations.yaml")).toHaveValue(original);
  });

  test("export downloads and a share link reopen locally without network", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/#/investigate?sample=hollow-house");
    await requests.markLoaded();
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByTestId("finding-card")).toHaveCount(2);
    const [markdown] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Markdown" }).click()]);
    expect(markdown.suggestedFilename()).toBe("hauntproof-report.md");
    const [json] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "JSON" }).click()]);
    expect(json.suggestedFilename()).toBe("hauntproof-report.json");
    await page.getByRole("button", { name: "Share link" }).click();
    const url = await page.getByLabel("Share link").inputValue();
    expect(new URL(url).hash).toMatch(/^#\/investigate\?share=/);
    await page.goto("/#/");
    await page.goto(url);
    await page.getByRole("alertdialog", { name: "Open the shared workspace?" }).getByRole("button", { name: "Open shared workspace" }).click();
    await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);
    const origin = new URL(baseURL!).origin;
    const network = requests.afterLoad.filter((r) => !r.url().startsWith("blob:"));
    console.log(`after-load requests (export/share): ${network.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(network, origin)).toEqual([]);
  });

  for (const theme of ["seance", "daylight"] as const) {
    test(`axe: no critical or serious violations in ${theme}`, async ({ page }) => {
      // About a dozen full-page axe scans; this took 35.7 s on upstream main, over the 30 s default.
      test.setTimeout(90_000);
      await page.goto("/");
      await setTheme(page, theme);
      await expectNoSeriousAxeViolations(page, `${theme} landing`);

      await page.goto("/#/investigate");
      await expectNoSeriousAxeViolations(page, `${theme} empty workspace`);

      await page.goto("/#/investigate?sample=hollow-house");
      await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);
      await expectNoSeriousAxeViolations(page, `${theme} loaded`);

      await page.getByLabel("Scenario").selectOption("slow");
      await page.getByRole("button", { name: "Hold a séance" }).click();
      await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} running`);
      await page.getByRole("button", { name: "Cancel" }).click();

      await page.getByLabel("Scenario").selectOption("findings");
      await page.getByRole("button", { name: "Hold a séance" }).click();
      await expect(page.getByTestId("finding-card").first()).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} findings`);

      await page.getByTestId("finding-card").first().getByRole("button", { name: "Replay" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} replay drawer`);
      await page.getByRole("tab", { name: "Fix" }).click();
      await expect(page.getByTestId("fix-card")).toHaveCount(2);
      await expect(page.getByRole("article", { name: "for: stabilisation: Ghost persists" })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} fix drawer`);
      await page.getByRole("article", { name: "for: stabilisation: Ghost persists" }).getByRole("button", { name: "Replay this counterexample" }).first().click();
      await expect(page.getByText(/Replaying evidence from the fix check/)).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} evidence replay`);
      await page.getByRole("tab", { name: "Fix" }).click();
      await page.getByRole("article", { name: "Hysteresis band: No violation in bound" }).getByRole("button", { name: "Apply to automations.yaml" }).click();
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} applied fix`);
      await page.getByRole("button", { name: "Undo" }).click();
      await page.getByRole("button", { name: "Share link" }).click();
      await expect(page.getByLabel("Share link")).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} share link`);

      await page.getByLabel("Scenario").selectOption("failure");
      await page.getByRole("button", { name: "Hold a séance" }).click();
      await expect(page.getByRole("heading", { name: "The séance was interrupted" })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} error`);

      await page.getByLabel("Scenario").selectOption("timeout");
      await page.getByRole("button", { name: "Hold a séance" }).click();
      await expect(page.getByText("Time limit reached")).toBeVisible();
      await expectNoSeriousAxeViolations(page, `${theme} timeout`);

      await page.getByRole("button", { name: /^Coverage/ }).first().click();
      await expectNoSeriousAxeViolations(page, `${theme} coverage panel`);
    });
  }

  for (const [width, mode] of [[375, "tabs"], [900, "two"], [1280, "three"], [1920, "three"]] as const) {
    test(`viewport ${width} px: ${mode} layout, no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      expect(await noHorizontalOverflow(page)).toBe(true);
      await page.goto("/#/investigate?sample=hollow-house");
      await expect(page.locator("main")).toHaveAttribute("data-layout", mode);
      expect(await noHorizontalOverflow(page)).toBe(true);
      if (mode === "two") {
        await page.getByRole("button", { name: "Sources" }).click();
        await expect(page.getByRole("dialog", { name: "Sources" })).toBeVisible();
        expect(await noHorizontalOverflow(page)).toBe(true);
      }
      if (mode === "tabs") {
        for (const tab of ["Findings", "Sources", "Twin"]) {
          await page.getByRole("tab", { name: tab }).click();
          expect(await noHorizontalOverflow(page)).toBe(true);
        }
        await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
      }
    });
  }

  test("reduced motion: no transitions or animations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/#/investigate?sample=hollow-house");
    const durations = await page.evaluate(() => {
      const els = [document.body, ...document.querySelectorAll<HTMLElement>("button, a, .btn, .chip, textarea, [class*='transition']")];
      return [...new Set(els.flatMap((el) => {
        const style = getComputedStyle(el);
        return [style.transitionDuration, style.animationName === "none" ? "0s" : style.animationName];
      }))];
    });
    expect(durations.every((d) => d.split(",").every((part) => part.trim() === "0s"))).toBe(true);
  });
});
