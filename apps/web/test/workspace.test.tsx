import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import App from "../src/App";
import { ConfirmDialog } from "../src/components/ConfirmDialog";
import { Drawer } from "../src/components/Drawer";
import { RESTORED_NOTICE, SAVED_NOTICE, SAVE_FAILED_NOTICE } from "../src/features/workspace/Workspace";
import { layoutModeFor } from "../src/features/workspace/useLayoutMode";
import { parseRoute } from "../src/route";
import { THEME_KEY, WORKSPACE_KEY, createWorkspaceStore, isSavedWorkspace } from "../src/store/workspaceStore";
import { FILE_SIZE_CAP } from "../src/import/fileGate";
import { assertProperty, fc } from "./helpers/fc";
import { relativePosix } from "./helpers/paths";
import { HOLLOW_YAML, MemoryStorage, TEST_SAMPLES, renderWorkspace, testServices } from "./helpers/render";
import { parserService } from "../src/services/parser";

afterEach(() => {
  vi.useRealTimers();
});

const editor = (name: "automations.yaml" | "house.ears") => screen.getByLabelText(name) as HTMLTextAreaElement;

describe("Property 5", () => {
  // Feature: ui-shell, Property 5: Workspace store round-trips
  it("saving then loading returns an equal workspace and theme", () => {
    const yamlArb = fc.oneof(fc.string({ unit: "grapheme", maxLength: 200 }), fc.constant("a".repeat(FILE_SIZE_CAP)));
    assertProperty(fc.property(
      yamlArb,
      fc.string({ unit: "grapheme", maxLength: 200 }),
      fc.option(fc.string({ maxLength: 20 }), { nil: null }),
      fc.constantFrom("seance" as const, "daylight" as const),
      (yaml, spec, sample, theme) => {
        const storage = new MemoryStorage();
        const store = createWorkspaceStore(() => storage);
        expect(store.save({ yaml, spec, sample })).toEqual({ saved: true });
        expect(store.load()).toEqual({ v: 1, yaml, spec, sample });
        expect(store.saveTheme(theme)).toEqual({ saved: true });
        expect(store.loadTheme()).toBe(theme);
      },
    ), { numRuns: 100 });
  });

  it("treats throwing or invalid storage as absent without throwing", () => {
    const valueArb = fc.oneof(fc.string(), fc.json(), fc.constant("{\"v\":1,\"yaml\":1,\"spec\":\"\",\"sample\":null}"), fc.constant("{\"v\":2,\"yaml\":\"\",\"spec\":\"\",\"sample\":null}"));
    assertProperty(fc.property(valueArb, fc.boolean(), (raw, throws) => {
      const storage = new MemoryStorage();
      storage.setItem(WORKSPACE_KEY, raw);
      storage.setItem(THEME_KEY, raw);
      storage.failReads = throws;
      const store = createWorkspaceStore(() => storage);
      const loaded = store.load();
      expect(loaded === null || isSavedWorkspace(loaded)).toBe(true);
      const theme = store.loadTheme();
      expect(theme === null || theme === "seance" || theme === "daylight").toBe(true);
    }));
  });

  it("reports a quota failure as not saved and rethrows unexpected errors", () => {
    const storage = new MemoryStorage();
    storage.failWith = "QuotaExceededError";
    expect(createWorkspaceStore(() => storage).save({ yaml: "x", spec: "", sample: null })).toEqual({ saved: false, reason: "quota" });
    const broken = createWorkspaceStore(() => { throw new TypeError("bug"); });
    expect(() => broken.load()).toThrow(TypeError);
  });

  it("the store is the only module in src/ that catches storage errors", () => {
    const files: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    });
    walk(join(__dirname, "../src"));
    const withStorageCatch = files.filter((file) => {
      const text = readFileSync(file, "utf8");
      return /localStorage|getStorage\(\)/.test(text) && /catch\s*[({]/.test(text);
    });
    expect(withStorageCatch.map((f) => relativePosix(join(__dirname, "../src"), f))).toEqual(["store/workspaceStore.ts"]);
  });
});

describe("persistence in the workspace", () => {
  it("restores the saved workspace when no sample is requested", () => {
    const storage = new MemoryStorage();
    createWorkspaceStore(() => storage).save({ yaml: "- id: saved\n", spec: "WHEN x", sample: null });
    renderWorkspace({ storage });
    expect(editor("automations.yaml").value).toBe("- id: saved\n");
    expect(editor("house.ears").value).toBe("WHEN x");
    expect(screen.getByText(RESTORED_NOTICE)).toBeTruthy();
  });

  it("a requested sample wins over the saved workspace", () => {
    const storage = new MemoryStorage();
    createWorkspaceStore(() => storage).save({ yaml: "- id: saved\n", spec: "", sample: null });
    renderWorkspace({ storage, sample: "hollow-house" });
    expect(editor("automations.yaml").value).toBe(HOLLOW_YAML);
  });

  it("saves 300 ms after an edit, and not on load", () => {
    vi.useFakeTimers();
    const { storage } = renderWorkspace();
    act(() => vi.advanceTimersByTime(1000));
    expect(storage.getItem(WORKSPACE_KEY)).toBeNull();
    fireEvent.change(editor("automations.yaml"), { target: { value: "- id: mine\n" } });
    act(() => vi.advanceTimersByTime(299));
    expect(storage.getItem(WORKSPACE_KEY)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(JSON.parse(storage.getItem(WORKSPACE_KEY)!)).toEqual({ v: 1, yaml: "- id: mine\n", spec: "", sample: null });
    expect(screen.getByText(SAVED_NOTICE)).toBeTruthy();
  });

  it("shows the not-saved notice when the quota is exceeded and keeps the text", () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    storage.failWith = "QuotaExceededError";
    renderWorkspace({ storage });
    fireEvent.change(editor("automations.yaml"), { target: { value: "big" } });
    act(() => vi.advanceTimersByTime(300));
    expect(screen.getByText(SAVE_FAILED_NOTICE)).toBeTruthy();
    expect(editor("automations.yaml").value).toBe("big");
  });

  it("starts empty with no error when storage reads throw", () => {
    const storage = new MemoryStorage();
    storage.failReads = true;
    renderWorkspace({ storage });
    expect(editor("automations.yaml").value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Clear local data asks first, then removes every key and empties the editors", () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, "daylight");
    createWorkspaceStore(() => storage).save({ yaml: "- id: saved\n", spec: "WHEN", sample: null });
    renderWorkspace({ storage });
    const clear = screen.getByRole("button", { name: "Clear local data" });
    clear.focus();
    fireEvent.click(clear);
    const dialog = screen.getByRole("alertdialog", { name: "Clear local data?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(storage.getItem(WORKSPACE_KEY)).not.toBeNull();
    expect(document.activeElement).toBe(clear);
    fireEvent.click(clear);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Clear local data" }));
    act(() => vi.advanceTimersByTime(1000));
    expect(storage.length).toBe(0);
    expect(editor("automations.yaml").value).toBe("");
    expect(editor("house.ears").value).toBe("");
  });
});

describe("sample overwrite confirmation", () => {
  const trigger = () => screen.getByRole("combobox", { name: "House" });
  /** Opens the Base UI house picker and picks a house by its name. */
  const chooseHouse = async (name: string) => {
    const user = userEvent.setup();
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name }));
  };

  it("loads directly when nothing was edited", async () => {
    renderWorkspace();
    await chooseHouse("Hollow House");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(editor("automations.yaml").value).toBe(HOLLOW_YAML);
    expect(trigger().textContent).toContain("Hollow House");
  });

  it("asks before replacing edited text; Cancel keeps it", async () => {
    renderWorkspace();
    fireEvent.change(editor("automations.yaml"), { target: { value: "- id: mine\n" } });
    await chooseHouse("Hollow House");
    const dialog = await screen.findByRole("alertdialog", { name: "Replace your edited text?" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(editor("automations.yaml").value).toBe("- id: mine\n");
    expect(trigger().textContent).toContain("Untitled house");
    await chooseHouse("Hollow House");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Load the Hollow House" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(editor("automations.yaml").value).toBe(HOLLOW_YAML);
  });

  it("does not ask again after a sample is loaded and left unedited", async () => {
    renderWorkspace({ sample: "hollow-house", samples: [...TEST_SAMPLES, { ...TEST_SAMPLES[0], id: "quiet-house", name: "Quiet House", yaml: "- id: q\n" }] });
    await chooseHouse("Quiet House");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(editor("automations.yaml").value).toBe("- id: q\n");
  });

  it("shows an empty selector when there are no samples", async () => {
    renderWorkspace({ samples: [] });
    await userEvent.setup().click(trigger());
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Untitled house"]);
  });
});

describe("layout modes", () => {
  it("maps widths to modes at the 900 and 1280 px boundaries", () => {
    expect(layoutModeFor(true, true)).toBe("three");
    expect(layoutModeFor(false, true)).toBe("two");
    expect(layoutModeFor(false, false)).toBe("tabs");
  });

  it.each([
    [1920, "three"],
    [1280, "three"],
    [1279, "two"],
    [900, "two"],
    [899, "tabs"],
    [375, "tabs"],
  ] as const)("at %i px the workspace uses the %s layout", (width, mode) => {
    renderWorkspace({ width, sample: "hollow-house" });
    expect(document.querySelector("main")?.getAttribute("data-layout")).toBe(mode);
  });

  it("900–1279 px: Sources opens as a labelled drawer, Escape closes it and focus returns", async () => {
    renderWorkspace({ width: 1000, sample: "hollow-house" });
    expect(screen.queryByLabelText("automations.yaml")).toBeNull();
    const open = screen.getByRole("button", { name: "Sources" });
    open.focus();
    fireEvent.click(open);
    const drawer = await screen.findByRole("dialog", { name: "Sources" });
    expect(within(drawer).getByLabelText("automations.yaml")).toBeTruthy();
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it("below 900 px: Twin, Findings and Sources tabs with arrow-key navigation", async () => {
    renderWorkspace({ width: 375, sample: "hollow-house" });
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Twin", "Findings", "Sources"]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Findings" }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("tab-findings");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Findings" }), { key: "End" });
    expect(await screen.findByLabelText("automations.yaml")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Timeline" })).toBeTruthy();
  });

  it("the twin placeholder is static text", () => {
    renderWorkspace({ samples: [] });
    expect(screen.getByText("This house is suspiciously quiet.")).toBeTruthy();
    expect(screen.getByText("Load the Hollow House or paste your automations.")).toBeTruthy();
  });
});

describe("drawer and dialog focus", () => {
  // Base UI owns the focus trap; jsdom cannot move focus on a synthetic Tab, so the trap itself is covered by Playwright.
  it("Drawer moves focus in, is modal, closes on Escape and returns focus", async () => {
    const onClose = vi.fn();
    const Opener = () => <button type="button">open</button>;
    const { rerender } = render(<Opener />);
    const opener = screen.getByRole("button", { name: "open" });
    opener.focus();
    rerender(<><Opener /><Drawer eyebrow="e" onClose={onClose} title="T"><button type="button">inside</button></Drawer></>);
    const dialog = await screen.findByRole("dialog", { name: "T" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    rerender(<Opener />);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
  it("ConfirmDialog starts on Cancel and Escape cancels", async () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog confirmLabel="Go" onCancel={onCancel} onConfirm={() => {}} title="Sure?">Body</ConfirmDialog>);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Cancel"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
describe("routing", () => {
  it.each([
    ["", { screen: "landing" }],
    ["#/", { screen: "landing" }],
    ["#/investigate", { screen: "investigate", sample: null, share: null }],
    ["#/investigate?sample=hollow-house", { screen: "investigate", sample: "hollow-house", share: null }],
    ["#/investigate?share=abc", { screen: "investigate", sample: null, share: "abc" }],
    ["#/elsewhere", { screen: "landing" }],
  ])("%s", (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it("the theme toggle saves the theme and sets data-theme", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Daylight theme" }));
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("daylight");
    expect(screen.getByRole("button", { name: "Daylight theme" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Séance theme" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("editor and empty states", () => {
  it("parses the YAML once, 300 ms after the last edit", () => {
    vi.useFakeTimers();
    const parse = vi.fn((text: string) => parserService.parse(text));
    renderWorkspace({ services: testServices({ parser: { parse } }) });
    parse.mockClear();
    fireEvent.change(editor("automations.yaml"), { target: { value: "- id: a" } });
    act(() => vi.advanceTimersByTime(200));
    fireEvent.change(editor("automations.yaml"), { target: { value: "- id: ab" } });
    act(() => vi.advanceTimersByTime(299));
    expect(parse).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(parse.mock.calls).toEqual([["- id: ab"]]);
  });

  it("keeps editor text as plain text", () => {
    renderWorkspace();
    fireEvent.change(editor("automations.yaml"), { target: { value: "<img src=x onerror=alert(1)><b>bold</b>" } });
    expect(document.querySelector("img, b")).toBeNull();
    expect(editor("automations.yaml").value).toBe("<img src=x onerror=alert(1)><b>bold</b>");
  });

  it("“Add a rule →” focuses the house-spec editor", () => {
    renderWorkspace({ sample: null });
    fireEvent.click(screen.getByRole("button", { name: "Add a rule →" }));
    expect(document.activeElement).toBe(editor("house.ears"));
  });

  it("the empty workspace offers the sample and the assumptions say they appear after a séance", () => {
    renderWorkspace();
    expect(screen.getByRole("button", { name: "Load the Hollow House" })).toBeTruthy();
    expect(document.activeElement).toBe(editor("automations.yaml"));
    fireEvent.click(screen.getByRole("button", { name: "Open assumptions" }));
    expect(within(screen.getByRole("dialog", { name: "Assumptions" })).getByText("Assumptions and bounds appear here after a séance.")).toBeTruthy();
  });
});
