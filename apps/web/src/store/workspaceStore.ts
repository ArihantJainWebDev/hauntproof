export type Theme = "seance" | "daylight";

export interface SavedWorkspace {
  v: 1;
  yaml: string;
  spec: string;
  sample: string | null;
}

export const WORKSPACE_KEY = "hauntproof.workspace.v1";
export const THEME_KEY = "hauntproof.theme.v1";
/** Every key this app writes. "Clear local data" removes all of them. */
export const STORAGE_KEYS = [WORKSPACE_KEY, THEME_KEY] as const;

export type SaveResult = { saved: true } | { saved: false; reason: "quota" | "unavailable" };

export function isTheme(value: unknown): value is Theme {
  return value === "seance" || value === "daylight";
}

export function isSavedWorkspace(value: unknown): value is SavedWorkspace {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.v === 1
    && typeof v.yaml === "string"
    && typeof v.spec === "string"
    && (v.sample === null || typeof v.sample === "string")
    && Object.keys(v).length === 4;
}

/**
 * Storage access throws DOMException for expected reasons: storage disabled by
 * the browser (SecurityError) or full (QuotaExceededError). Anything else is a
 * bug and is rethrown. This module is the only place the web app catches
 * storage errors.
 */
function isExpectedStorageError(error: unknown): error is DOMException {
  return typeof DOMException !== "undefined" && error instanceof DOMException;
}

function isQuotaError(error: DOMException) {
  return error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED" || error.code === 22;
}

export interface WorkspaceStore {
  load(): SavedWorkspace | null;
  save(workspace: Omit<SavedWorkspace, "v">): SaveResult;
  loadTheme(): Theme | null;
  saveTheme(theme: Theme): SaveResult;
  clear(): void;
}

/** A versioned wrapper over an injected Storage. `getStorage` may itself throw (SecurityError). */
export function createWorkspaceStore(getStorage: () => Storage): WorkspaceStore {
  const read = (key: string): string | null => {
    try {
      return getStorage().getItem(key);
    } catch (error) {
      if (isExpectedStorageError(error)) return null;
      throw error;
    }
  };

  const write = (key: string, value: string): SaveResult => {
    try {
      getStorage().setItem(key, value);
      return { saved: true };
    } catch (error) {
      if (isExpectedStorageError(error)) return { saved: false, reason: isQuotaError(error) ? "quota" : "unavailable" };
      throw error;
    }
  };

  const parse = (text: string | null): unknown => {
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      // JSON.parse throws SyntaxError for a corrupted value: treat it as absent.
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  };

  return {
    load() {
      const value = parse(read(WORKSPACE_KEY));
      return isSavedWorkspace(value) ? value : null;
    },
    save({ yaml, spec, sample }) {
      const value: SavedWorkspace = { v: 1, yaml, spec, sample };
      return write(WORKSPACE_KEY, JSON.stringify(value));
    },
    loadTheme() {
      const value = read(THEME_KEY);
      return isTheme(value) ? value : null;
    },
    saveTheme(theme) {
      return write(THEME_KEY, theme);
    },
    clear() {
      for (const key of STORAGE_KEYS) {
        try {
          getStorage().removeItem(key);
        } catch (error) {
          if (!isExpectedStorageError(error)) throw error;
        }
      }
    },
  };
}

export const browserStore: WorkspaceStore = createWorkspaceStore(() => window.localStorage);
