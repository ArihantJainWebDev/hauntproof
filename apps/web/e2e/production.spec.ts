import { expect, test } from "@playwright/test";
import { expectNoSeriousAxeViolations, recordRequests, unexpectedAfterLoad } from "./helpers";

test.describe("production build", () => {
  test("no mock data, real EARS diagnostics, CSP clean", async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("./#/investigate?sample=hollow-house");
    await requests.markLoaded();

    await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);
    await expect(page.getByRole("button", { name: "Hold a séance" })).toBeEnabled();
    // House-spec checking is the real EARS engine in production: no unavailable notice, real diagnostics.
    await expect(page.getByText("House-spec checking is not available in this build yet.")).toHaveCount(0);
    await expect(page.getByLabel("house.ears")).toHaveValue(/WHILE/);
    const spec = await page.getByLabel("house.ears").inputValue();
    await page.getByLabel("house.ears").fill(`${spec.trimEnd()}\nTHE HOUSE SHALL NOT light.nowhere FLIP MORE THAN 3 TIMES IN 1 minute`);
    const badLine = spec.trimEnd().split("\n").length + 1;
    await expect(page.getByRole("button", { name: new RegExp(`^Line ${badLine}: Error: .*light\\.nowhere`) })).toBeVisible();
    await page.getByLabel("house.ears").fill(spec);
    await expect(page.getByText("Mock data")).toHaveCount(0);
    await expect(page.getByLabel("Scenario")).toHaveCount(0);
    await expect(page.locator("meta[http-equiv='Content-Security-Policy']")).toHaveCount(1);

    await page.getByRole("button", { name: /^Coverage/ }).first().click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Daylight theme" }).click();

    const origin = new URL(baseURL!).origin;
    expect(requests.all.map((r) => new URL(r.url()).origin).filter((o) => o !== origin)).toEqual([]);
    console.log(`after-load requests: ${requests.afterLoad.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(requests.afterLoad, baseURL!)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("real séance on the Hollow House: both P0 ghosts, replay from the worker's trace, nothing sent anywhere", async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("./#/investigate?sample=hollow-house");
    await requests.markLoaded();
    await page.getByRole("button", { name: "Hold a séance" }).click();
    const cards = page.getByTestId("finding-card");
    await expect(cards.first()).toBeVisible({ timeout: 15_000 });
    const classes = await page.getByTestId("ghost-class").allTextContents();
    console.log(`hollow-house ghosts: ${classes.join(", ")}`);
    expect(classes).toContain("Poltergeist");
    expect(classes).toContain("Phantom");
    await expect(page.getByText(/^Search complete within 300 sequences of ≤20 events\.$/)).toBeVisible();
    await expect(page.getByText("Mock data")).toHaveCount(0);
    // Fixes are connected (M7): no unavailable notice on the finding cards.
    await expect(page.getByText("Available once fixes are connected.")).toHaveCount(0);
    await expectNoSeriousAxeViolations(page, "production findings");
    // The twin pane and the replay drawer show the worker's counterexample.
    await expect(page.getByRole("group", { name: "Haunted twin at the first violation of Ghost 01" })).toBeVisible();
    await page.getByRole("button", { name: "Replay Ghost 01" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("causal-row").first()).toBeVisible();
    await page.getByRole("button", { name: "Last step" }).click();
    await expect(drawer.getByText(/^First violation:/)).toBeVisible();
    await expectNoSeriousAxeViolations(page, "production replay drawer");
    console.log(`after-load requests (séance): ${requests.afterLoad.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(requests.afterLoad, baseURL!)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("real fix check on the Hollow House: the engine's verdicts per template, apply and undo, nothing sent anywhere", async ({ page, baseURL }) => {
    // Hauntproof output, not an HA result. Expected verdicts are the M7 acceptance results for seed 42.
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("./#/investigate?sample=hollow-house");
    await requests.markLoaded();
    const original = await page.getByLabel("automations.yaml").inputValue();
    await page.getByRole("button", { name: "Hold a séance" }).click();
    const poltergeist = page.getByTestId("finding-card").filter({ has: page.getByTestId("ghost-class").getByText("Poltergeist") });
    const phantom = page.getByTestId("finding-card").filter({ has: page.getByTestId("ghost-class").getByText("Phantom") });
    await expect(poltergeist).toHaveCount(1, { timeout: 15_000 });

    await poltergeist.getByRole("button", { name: "Fix" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByText(/^4 templates checked, 2 apply to this ghost\.$/)).toBeVisible({ timeout: 30_000 });
    const hysteresis = drawer.getByRole("article", { name: "Hysteresis band: No violation in bound" });
    await expect(hysteresis).toBeVisible();
    await expect(drawer.getByRole("article", { name: "for: stabilisation: Ghost persists" })).toBeVisible();
    await expect(hysteresis.getByTestId("fix-verdict-text")).toHaveText(/^No violation of .* in 1200 sequences of ≤20 events \(seed 42 \+ 3 fresh seeds\), under these assumptions\./);
    const skipped = drawer.getByRole("region", { name: "Templates that do not apply" });
    await expect(skipped.getByRole("listitem")).toHaveText([/^Restart mode: /, /^Turn off when motion clears: /]);
    await expectNoSeriousAxeViolations(page, "production fix drawer");
    await hysteresis.getByRole("button", { name: "Apply to automations.yaml" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/^Applied the Hysteresis band fix to automations\.yaml\./)).toBeVisible();
    expect(await page.getByLabel("automations.yaml").inputValue()).not.toBe(original);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByLabel("automations.yaml")).toHaveValue(original);

    await phantom.getByRole("button", { name: "Fix" }).click();
    await expect(drawer.getByText(/^4 templates checked, 2 apply to this ghost\.$/)).toBeVisible({ timeout: 30_000 });
    await expect(drawer.getByRole("article", { name: "Restart mode: Ghost persists" })).toBeVisible();
    await expect(drawer.getByRole("article", { name: "Turn off when motion clears: No violation in bound" })).toBeVisible();
    await expect(drawer.getByText("Mock data")).toHaveCount(0);
    console.log(`after-load requests (fix check): ${requests.afterLoad.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(requests.afterLoad, baseURL!)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("landing hero plays the golden lux-loop trace, pauses, and loads nothing off-site", async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("./");
    const hero = page.getByRole("region", { name: "The Hollow House lux loop, replayed from a recorded counterexample" });
    await expect(hero).toBeVisible();
    await expect(hero.getByText("Hauntproof output, not an HA result · seed 42")).toBeVisible();
    await expect(hero.getByText(/The recorded trace has 46 steps and 11 flips of light\.living_room over 20 s of simulated time\./)).toBeVisible();
    const twin = hero.getByRole("group", { name: /^Recorded lux loop on the Hollow House floorplan, step \d+ of 46$/ });
    const first = await twin.getAttribute("aria-label");
    await expect(twin).not.toHaveAttribute("aria-label", first!, { timeout: 3000 });
    await hero.getByRole("button", { name: "Pause" }).click();
    const paused = await twin.getAttribute("aria-label");
    await page.waitForTimeout(1500);
    await expect(twin).toHaveAttribute("aria-label", paused!);
    await expectNoSeriousAxeViolations(page, "landing hero");
    await requests.markLoaded();
    const origin = new URL(baseURL!).origin;
    expect(requests.all.map((r) => new URL(r.url()).origin).filter((o) => o !== origin)).toEqual([]);
    expect(unexpectedAfterLoad(requests.afterLoad, baseURL!)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("landing hero with reduced motion rests on the 11th flip and does not play", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("./");
    const hero = page.getByRole("region", { name: "The Hollow House lux loop, replayed from a recorded counterexample" });
    await expect(hero.getByRole("group", { name: "Recorded lux loop on the Hollow House floorplan, step 46 of 46" })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(hero.getByRole("group", { name: "Recorded lux loop on the Hollow House floorplan, step 46 of 46" })).toBeVisible();
    await expect(hero.getByRole("button", { name: "Play" })).toHaveAttribute("aria-pressed", "false");
  });

  test("command menu: Ctrl+K from the landing loads the Hollow House, Ctrl+K again holds a séance, toasts confirm a download", async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("./");
    await requests.markLoaded();
    await page.keyboard.press("Control+K");
    const menu = page.getByRole("dialog", { name: "Command menu" });
    await expect(menu).toBeVisible();
    await expect(page.getByPlaceholder("Type a command or search…")).toBeFocused();
    await expectNoSeriousAxeViolations(page, "landing command menu");
    await page.keyboard.type("hollow");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);

    await page.keyboard.press("Control+K");
    await page.keyboard.type("hold a");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("finding-card").first()).toBeVisible({ timeout: 15_000 });

    await page.keyboard.press("Control+K");
    await page.keyboard.type("markdown");
    const download = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    expect((await download).suggestedFilename()).toBe("hauntproof-report.md");
    await expect(page.getByText("Report downloaded")).toBeVisible();
    await expectNoSeriousAxeViolations(page, "workspace with a toast");

    expect(unexpectedAfterLoad(requests.afterLoad, baseURL!)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("M6 in the worker: the lux-loop replay explains its steps, counts flips as the monitor does and stops at the violation", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto("./#/investigate?sample=hollow-house");
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByTestId("finding-card").first()).toBeVisible({ timeout: 15_000 });
    const card = page.getByTestId("finding-card").filter({ hasText: "Poltergeist" });
    await card.getByRole("button", { name: /^Replay/ }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByTestId("causal-row").nth(7)).toContainText("fired: numeric_state sensor.living_room_lux crossed below 50");
    await drawer.getByRole("button", { name: "Play" }).click();
    // 1,205 steps, violation at step 49: playback rests there instead of running through the 10-minute tail.
    await expect(drawer.getByRole("button", { name: "Play" })).toBeVisible({ timeout: 60_000 });
    await expect(drawer.getByTestId("twin-caption")).toContainText("light.living_room: 11 flips in the last 60 s, 10 allowed");
    await expect(drawer.getByTestId("causal-row").nth(48)).toHaveAttribute("aria-current", "step");
    await expectNoSeriousAxeViolations(page, "annotated replay");
    expect(errors).toEqual([]);
  });

  test("room physics switch (MWP-5b): off, the lux loop disappears and the phantom stays; on again, it returns", async ({ page }) => {
    const classes = async () => {
      await expect(page.getByText(/^Search complete within 300 sequences/)).toBeVisible({ timeout: 15_000 });
      return (await page.getByTestId("ghost-class").allTextContents()).sort();
    };
    await page.goto("./#/investigate?sample=hollow-house");
    const physics = page.getByRole("switch", { name: "Room physics" });
    await physics.click();
    await expect(physics).toHaveAttribute("aria-checked", "false");
    await page.getByRole("button", { name: "Hold a séance" }).click();
    expect(await classes()).toEqual(["Phantom"]);
    await expect(page.getByText("Search complete within 300 sequences of ≤20 events, with room physics off.")).toBeVisible();
    await expectNoSeriousAxeViolations(page, "room physics off");
    await physics.click();
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByText("Search complete within 300 sequences of ≤20 events.")).toBeVisible({ timeout: 15_000 });
    expect(await classes()).toEqual(["Phantom", "Poltergeist"]);
  });

  test("real séance on the Quiet House: no ghosts, stated as a bound", async ({ page }) => {
    await page.goto("./#/investigate?sample=quiet-house");
    await page.getByRole("button", { name: "Hold a séance" }).click();
    await expect(page.getByText(/^No ghosts found in 300 sequences of ≤20 events\. That's a bound, not a blessing\./)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("finding-card")).toHaveCount(0);
  });
});
