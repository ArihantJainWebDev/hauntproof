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

export const samples: SampleFixture[] = Object.entries(yamlFiles).flatMap(([path, yaml]) => {
  const id = sampleId(path);
  const specPath = Object.keys(specFiles).find((candidate) => sampleId(candidate) === id);
  const layoutPath = Object.keys(layoutFiles).find((candidate) => sampleId(candidate) === id);
  if (!id || !specPath || !layoutPath) return [];
  return [{ id, name: id.replace(/(^|-)([a-z])/g, (_, separator: string, letter: string) => `${separator ? " " : ""}${letter.toUpperCase()}`), yaml, spec: specFiles[specPath], layout: layoutFiles[layoutPath] }];
});

export function sampleById(id: string | null) {
  return samples.find((sample) => sample.id === id);
}
