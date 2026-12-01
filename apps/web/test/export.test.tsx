import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InvestigationResult } from "@hauntproof/engine";
import { ExportPanel } from "../src/features/export/ExportPanel";
import { JSON_FILENAME, MARKDOWN_FILENAME, buildReport, isReport, md, reportJson, reportMarkdown } from "../src/features/export/exportReport";
import { SHARE_MAX_CHARS, decodeShare, encodeShare } from "../src/features/export/sharePayload";
import { SHARE_INVALID } from "../src/features/workspace/Workspace";
import { mockAssumptions, mockLayout, mockLuxLoopFinding, mockPhantomFinding } from "../src/services/mock/fixtures";
import { assertProperty, fc } from "./helpers/fc";
import { HOLLOW_YAML, MemoryStorage, renderWorkspace } from "./helpers/render";
import { createWorkspaceStore } from "../src/store/workspaceStore";

afterEach(() => {
  vi.useRealTimers();
});

const result = (findings = [mockLuxLoopFinding(42), mockPhantomFinding(42)]): InvestigationResult => ({
  findings,
  bound: { sequences: 300, maxCommands: 20, seeds: [42], timedOut: false },
  budget: { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 },
  assumptions: mockAssumptions,
  layout: mockLayout,
  coverage: { supported: 12, total: 13, unsupported: [{ automationId: "a", reason: "template trigger", range: { start: { line: 4, col: 1 }, end: { line: 4, col: 9 } } }] },
  engineVersion: "engine-test",
});

const FORBIDDEN = /\b(safe|guaranteed|proved|proven)\b/i;

describe("Markdown report", () => {
  it("has the evidence sections, is deterministic and makes no forbidden claim", () => {
    const text = reportMarkdown(buildReport(result(), false));
    expect(reportMarkdown(buildReport(result(), false))).toBe(text);
    for (const heading of ["# Hauntproof report", "## Findings (2)", "### Ghost 01: Poltergeist", "### Ghost 02: Phantom", "## Coverage", "## Assumptions", "## Explored bound", "## Limitations"]) {
      expect(text).toContain(heading);
    }
    expect(text).toContain("Replay: seed 42, path `mock:ui-preview`, locally minimal");
    expect(text).toContain("Commands:");
    expect(text).toContain("**first violation**");
    expect(text).toContain("Engine: `engine-test`");
    expect(text).toContain("A-ORD: cascades processed first-in, first-out");
    expect(text).toContain("`a`: template trigger (line 4)");
    expect(text).not.toMatch(FORBIDDEN);
    expect(text).not.toContain("Mock data");
  });

  it("labels mock data and states zero findings as a bound", () => {
    const text = reportMarkdown(buildReport(result([]), true));
    expect(text).toContain("> **Mock data.**");
    expect(text).toContain("No ghosts found in 300 sequences of ≤20 events. That is a bound, not a proof.");
  });

  it("escapes Markdown in user-derived text", () => {
    expect(md("[x](javascript:alert(1)) <b>*")).toBe("\\[x\\]\\(javascript:alert\\(1\\)\\) \\<b\\>\\*");
  });
});

describe("JSON report", () => {
  it("is versioned and passes its own schema check", () => {
    const json = reportJson(buildReport(result(), true));
    expect(json.ok).toBe(true);
    const parsed: unknown = JSON.parse(json.ok ? json.text : "null");
    expect(isReport(parsed)).toBe(true);
    expect(parsed).toMatchObject({ format: "hauntproof-report", version: 2, mock: true, engineVersion: "engine-test" });
  });

  it("rejects values JSON cannot hold", () => {
    const report = buildReport(result(), false);
    expect(reportJson({ ...report, budget: { ...report.budget, seed: Number.NaN } }).ok).toBe(false);
  });

  // Feature: haunted-twin-ui, Property: exported JSON parses into the schema
  it("any number of findings exports to schema-valid JSON", () => {
    assertProperty(fc.property(fc.array(fc.constantFrom(mockLuxLoopFinding(1), mockPhantomFinding(2)), { maxLength: 6 }), fc.boolean(), (findings, mock) => {
      const json = reportJson(buildReport(result(findings), mock));
      expect(json.ok && isReport(JSON.parse(json.text))).toBe(true);
    }));
  });
});

describe("share payload", () => {
  // Feature: haunted-twin-ui, Property: share round-trip preserves only the allowed projection
  it("round-trips any workspace that fits, and rejects the rest as too large", () => {
    assertProperty(fc.property(fc.string({ unit: "grapheme", maxLength: 3000 }), fc.string({ unit: "grapheme", maxLength: 500 }), fc.option(fc.constantFrom("hollow-house", "quiet-house"), { nil: null }), (yaml, spec, sample) => {
      const encoded = encodeShare({ yaml, spec, sample });
      if (!encoded.ok) {
        expect(encoded.size).toBeGreaterThan(SHARE_MAX_CHARS);
        return;
      }
      expect(encoded.encoded.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
      expect(encoded.encoded).toMatch(/^[A-Za-z0-9_-]*$/);
      const decoded = decodeShare(encoded.encoded);
      expect(decoded.ok && decoded.workspace).toEqual({ v: 1, yaml, spec, sample });
    }));
  });

  it("never throws on arbitrary fragment text", () => {
    assertProperty(fc.property(fc.string({ maxLength: 200 }), (text) => {
      const decoded = decodeShare(text);
      expect(decoded.ok === false || typeof decoded.workspace.yaml === "string").toBe(true);
    }));
  });

  it("rejects oversized, extra-field and wrong-version payloads", () => {
    expect(decodeShare("A".repeat(SHARE_MAX_CHARS + 1))).toEqual({ ok: false, reason: "too_large" });
    const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    expect(decodeShare(b64({ v: 1, yaml: "", spec: "", sample: null, url: "https://x" }))).toEqual({ ok: false, reason: "invalid" });
    expect(decodeShare(b64({ v: 2, yaml: "", spec: "", sample: null }))).toEqual({ ok: false, reason: "invalid" });
    expect(decodeShare(b64({ v: 1, yaml: "", spec: "", sample: "../etc" }))).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("share link in the workspace", () => {
  const link = (yaml: string) => {
    const encoded = encodeShare({ yaml, spec: "WHEN shared", sample: null });
    if (!encoded.ok) throw new Error("too large");
    return encoded.encoded;
  };

  it("asks before replacing the workspace; Cancel keeps it", () => {
    const storage = new MemoryStorage();
    createWorkspaceStore(() => storage).save({ yaml: "- id: mine\n", spec: "", sample: null });
    window.history.replaceState(null, "", `#/investigate?share=${link("- id: shared\n")}`);
    renderWorkspace({ storage, share: link("- id: shared\n") });
    const dialog = screen.getByRole("alertdialog", { name: "Open the shared workspace?" });
    expect(dialog.textContent).toMatch(/carries \d+ bytes/);
    expect(window.location.hash).toBe("#/investigate");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText("automations.yaml") as HTMLTextAreaElement).value).toBe("- id: mine\n");
  });

  it("Open replaces both editors", () => {
    renderWorkspace({ share: link(HOLLOW_YAML) });
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Open shared workspace" }));
    expect((screen.getByLabelText("automations.yaml") as HTMLTextAreaElement).value).toBe(HOLLOW_YAML);
    expect((screen.getByLabelText("house.ears") as HTMLTextAreaElement).value).toBe("WHEN shared");
  });

  it("an invalid link shows an error and changes nothing", () => {
    const storage = new MemoryStorage();
    createWorkspaceStore(() => storage).save({ yaml: "- id: mine\n", spec: "", sample: null });
    renderWorkspace({ storage, share: "not*valid" });
    expect(screen.getByText(SHARE_INVALID)).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect((screen.getByLabelText("automations.yaml") as HTMLTextAreaElement).value).toBe("- id: mine\n");
  });
});

describe("ExportPanel", () => {
  it("downloads with fixed filenames and creates a copyable share link", async () => {
    const downloads: string[] = [];
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:local"), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<ExportPanel isMock={false} result={result()} workspace={{ yaml: HOLLOW_YAML, spec: "", sample: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    expect(downloads).toEqual([MARKDOWN_FILENAME, JSON_FILENAME]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share link" })));
    const url = (screen.getByLabelText("Share link") as HTMLInputElement).value;
    expect(url).toMatch(/#\/investigate\?share=[A-Za-z0-9_-]+$/);
    expect(writeText).toHaveBeenCalledWith(url);
    expect(screen.getByText("Link copied.")).toBeTruthy();
  });

  it("explains when the workspace is too large for a link", () => {
    render(<ExportPanel isMock={false} result={null} workspace={{ yaml: "x".repeat(SHARE_MAX_CHARS), spec: "", sample: null }} />);
    expect(screen.getByRole("button", { name: "Markdown" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Share link" }));
    expect(screen.getByRole("alert").textContent).toMatch(/too large for a link .* Download the Markdown or JSON report instead\./);
  });
});
