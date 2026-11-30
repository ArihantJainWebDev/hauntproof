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

export const acceptedExtensions = ACCEPTED_EXTENSIONS.join(",");
