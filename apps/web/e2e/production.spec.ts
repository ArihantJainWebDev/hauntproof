import { expect, test } from "@playwright/test";
import { recordRequests, unexpectedAfterLoad } from "./helpers";

test.describe("production build", () => {
  test("séance disabled with the stub reason, no mock data, CSP clean", async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requests = recordRequests(page);
    await page.goto("/#/investigate?sample=hollow-house");
    await requests.markLoaded();

    await expect(page.getByLabel("automations.yaml")).toHaveValue(/dark-motion-light/);
    await expect(page.getByRole("button", { name: "Hold a séance" })).toBeDisabled();
    await expect(page.getByText("The investigation engine is not connected in this build yet.")).toBeVisible();
    // House-spec checking is the real EARS engine in production: no unavailable notice, real diagnostics.
    await expect(page.getByText("House-spec checking is not available in this build yet.")).toHaveCount(0);
    await expect(page.getByLabel("house.ears")).toHaveValue(/WHILE/);
    await expect(page.getByRole("button", { name: /^Line 2: Error: / }).first()).toBeVisible();
    await expect(page.getByText("Mock data")).toHaveCount(0);
    await expect(page.getByLabel("Scenario")).toHaveCount(0);
    await expect(page.locator("meta[http-equiv='Content-Security-Policy']")).toHaveCount(1);

    await page.getByRole("button", { name: /^Coverage/ }).first().click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Daylight theme" }).click();

    const origin = new URL(baseURL!).origin;
    expect(requests.all.map((r) => new URL(r.url()).origin).filter((o) => o !== origin)).toEqual([]);
    console.log(`after-load requests: ${requests.afterLoad.map((r) => new URL(r.url()).pathname).join(", ") || "none"}`);
    expect(unexpectedAfterLoad(requests.afterLoad, origin)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
