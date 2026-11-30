export const FILE_SIZE_CAP = 2_097_152;
const ACCEPTED_EXTENSIONS = [".yaml", ".yml", ".txt"] as const;

export type FileGateResult =
  | { ok: true }
  | { ok: false; reason: "extension" | "size" };

export function shouldReadFile(name: string, size: number): FileGateResult {
  const lowerName = name.toLowerCase();
  if (!ACCEPTED_EXTENSIONS.some((extension) => lowerName.endsWith(extension))) {
    return { ok: false, reason: "extension" };
  }
  if (!Number.isFinite(size) || size > FILE_SIZE_CAP || size < 0) {
    return { ok: false, reason: "size" };
  }
  return { ok: true };
}

export function readFileAsText(file: File, onText: (text: string) => void, onFailure: (message: string) => void): FileGateResult {
  const gate = shouldReadFile(file.name, file.size);
  if (!gate.ok) return gate;
  const reader = new FileReader();
  reader.onload = () => typeof reader.result === "string" ? onText(reader.result) : onFailure(`${file.name} could not be read as text.`);
  reader.onerror = () => onFailure(`${file.name} could not be read.`);
  reader.readAsText(file);
  return gate;
}

export function rejectionMessage(file: Pick<File, "name" | "size">, reason: "extension" | "size") {
  return reason === "extension"
    ? `${file.name} is not a supported file. Choose .yaml, .yml or .txt.`
    : `${file.name} is ${file.size.toLocaleString("en")} bytes. The limit is ${FILE_SIZE_CAP.toLocaleString("en")} bytes.`;
}

export const acceptedExtensions = ACCEPTED_EXTENSIONS.join(",");
