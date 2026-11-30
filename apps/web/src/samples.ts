import type { Area, Layout } from "@hauntproof/engine";

export interface SampleFixture {
  id: string;
  name: string;
  yaml: string;
  spec: string;
  layout: string;
}

const yamlFiles = import.meta.glob("../../../fixtures/samples/*/automations.yaml", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const specFiles = import.meta.glob("../../../fixtures/samples/*/house.ears", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const layoutFiles = import.meta.glob("../../../fixtures/samples/*/layout.json", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;

function sampleId(path: string) {
  return path.split("/samples/")[1]?.split("/")[0] ?? "";
}

/** Folder id to display name: `quiet-house` → "Quiet House" (sample-houses D-4). */
export function sampleName(id: string): string {
  return id.replace(/(^|-)([a-z])/g, (_, separator: string, letter: string) => `${separator ? " " : ""}${letter.toUpperCase()}`);
}

/** Every folder under fixtures/samples/ with all three files, sorted by folder id. */
export const samples: SampleFixture[] = Object.entries(yamlFiles).sort(([a], [b]) => a.localeCompare(b)).flatMap(([path, yaml]) => {
  const id = sampleId(path);
  const specPath = Object.keys(specFiles).find((candidate) => sampleId(candidate) === id);
  const layoutPath = Object.keys(layoutFiles).find((candidate) => sampleId(candidate) === id);
  if (!id || !specPath || !layoutPath) return [];
  return [{ id, name: sampleName(id), yaml, spec: specFiles[specPath], layout: layoutFiles[layoutPath] }];
});

export function sampleById(id: string | null) {
  return samples.find((sample) => sample.id === id);
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

function isArea(value: unknown): value is Area {
  if (typeof value !== "object" || value === null) return false;
  const area = value as Record<string, unknown>;
  return typeof area.id === "string"
    && typeof area.name === "string"
    && Array.isArray(area.lights)
    && area.lights.every((light) => typeof light === "object" && light !== null
      && typeof (light as Record<string, unknown>).entityId === "string"
      && typeof (light as Record<string, unknown>).contributionLux === "number")
    && isStringArray(area.luxSensors)
    && isStringArray(area.motionSensors)
    && isStringArray(area.doors);
}

/** Reads layout.json text into a Layout, or null when it is absent or not a valid layout. */
export function parseLayout(text: string | null | undefined): Layout | null {
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // JSON.parse throws for malformed input, an expected failure: treat as no layout.
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const areas = (value as Record<string, unknown>).areas;
  return Array.isArray(areas) && areas.every(isArea) ? { areas } : null;
}
