import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { Diagnostic } from "@hauntproof/engine";
import { Workspace } from "../../src/features/workspace/Workspace";
import type { SampleFixture } from "../../src/samples";
import { ServicesProvider } from "../../src/services/ServicesContext";
import { fixStub } from "../../src/services/fixStub";
import { investigationStub } from "../../src/services/investigationStub";
import { parserService } from "../../src/services/parser";
import { specCheckStub } from "../../src/services/specCheckStub";
import type { InvestigationEvent, InvestigationService, Services, SpecCheckService } from "../../src/services/types";
import { createWorkspaceStore, type WorkspaceStore } from "../../src/store/workspaceStore";
import { installMatchMedia } from "../setup";

/** In-memory Storage double. `failWith` makes setItem throw that DOMException name. */
export class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  failWith: string | null = null;
  failReads = false;
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(key: string) {
    if (this.failReads) throw new DOMException("denied", "SecurityError");
    return this.data.get(key) ?? null;
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.failWith) throw new DOMException("failed", this.failWith);
    this.data.set(key, String(value));
  }
}

export const HOLLOW_YAML = "- id: dark-motion-light\n  triggers:\n    - platform: state\n      entity_id: binary_sensor.living_room_motion\n      to: \"on\"\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.living_room\n";

export const TEST_SAMPLES: SampleFixture[] = [
  { id: "hollow-house", name: "Hollow House", yaml: HOLLOW_YAML, spec: "WHILE binary_sensor.living_room_motion IS on, light.living_room SHALL be on.", layout: "{\"areas\":[]}" },
];

/** A scriptable investigation service: tests push events through `emit`. */
export function controllableInvestigation(overrides: Partial<InvestigationService> = {}) {
  const runs: Array<{ emit: (event: InvestigationEvent) => void; emitRaw: (event: InvestigationEvent) => void; cancel: ReturnType<typeof vi.fn>; budget: Parameters<InvestigationService["start"]>[3]; spec: string }> = [];
  const service: InvestigationService = {
    available: true,
    isMock: true,
    engineVersion: "test-engine",
    start(_ir, spec, _layout, budget, onEvent) {
      const cancel = vi.fn();
      let cancelled = false;
      runs.push({ emit: (event) => { if (!cancelled) onEvent(event); }, emitRaw: onEvent, cancel, budget, spec });
      return { cancel: () => { cancelled = true; cancel(); } };
    },
    ...overrides,
  };
  return { service, runs };
}

export function staticSpecCheck(diagnostics: Diagnostic[], isMock = true): SpecCheckService & { calls: string[] } {
  const calls: string[] = [];
  return { isMock, calls, check: (text) => { calls.push(text); return Promise.resolve(diagnostics); } };
}

export function testServices(overrides: Partial<Services> = {}): Services {
  return { parser: parserService, specCheck: specCheckStub, investigation: investigationStub, fix: fixStub, ...overrides };
}

interface RenderOptions {
  services?: Services;
  samples?: SampleFixture[];
  storage?: MemoryStorage;
  store?: WorkspaceStore;
  sample?: string | null;
  share?: string | null;
  width?: number;
}

export function renderWorkspace(options: RenderOptions = {}) {
  if (options.width) installMatchMedia(options.width);
  const storage = options.storage ?? new MemoryStorage();
  const store = options.store ?? createWorkspaceStore(() => storage);
  const setTheme = vi.fn();
  const utils = render(
    <ServicesProvider services={options.services ?? testServices()}>
      <Workspace
        route={{ screen: "investigate", sample: options.sample ?? null, share: options.share ?? null }}
        samples={options.samples ?? TEST_SAMPLES}
        setTheme={setTheme}
        store={store}
        theme="seance"
      />
    </ServicesProvider>,
  );
  return { ...utils, storage, store, setTheme };
}
