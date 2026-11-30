import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAutomations } from "../../../src/index";
import type { IR } from "../../../src/index";

// Repository-root `fixtures/samples/`, resolved from this file's own location.
export const SAMPLES_DIR: string = fileURLToPath(
  new URL("../../../../../fixtures/samples/", import.meta.url),
);

export const HOUSES: readonly string[] = ["hollow-house", "quiet-house"];

export interface LoadedHouse {
  readonly house: string;
  readonly yaml: string;
  readonly ir: IR;
  readonly houseEars: string;
  readonly layout: unknown;
}

function readText(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

export function readHouseFile(house: string, name: string): string {
  return readText(join(SAMPLES_DIR, house, name));
}

export function readSamplesFile(name: string): string {
  return readText(join(SAMPLES_DIR, name));
}

export function loadHouse(house: string): LoadedHouse {
  const yaml = readHouseFile(house, "automations.yaml");
  return {
    house,
    yaml,
    ir: parseAutomations(yaml),
    houseEars: readHouseFile(house, "house.ears"),
    layout: JSON.parse(readHouseFile(house, "layout.json")) as unknown,
  };
}

// The `- id:` values at column 1, in file order.
export function automationIdLines(yaml: string): string[] {
  const ids: string[] = [];
  for (const line of yaml.split("\n")) {
    const match = /^- id:\s*(.*?)\s*$/.exec(line);
    if (match) ids.push(match[1].replace(/^(['"])(.*)\1$/, "$2"));
  }
  return ids;
}

export function nonBlankLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}
