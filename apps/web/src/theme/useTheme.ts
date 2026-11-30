import { useCallback, useState } from "react";
import { browserStore, isTheme, type Theme, type WorkspaceStore } from "../store/workspaceStore";

/**
 * The boot script (public/theme-boot.js) has already set `data-theme` before
 * first paint, so the initial value is read from the document.
 */
export function useTheme(store: WorkspaceStore = browserStore): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => {
    const current = document.documentElement.dataset.theme;
    return isTheme(current) ? current : "seance";
  });
  const setTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next;
    store.saveTheme(next);
    setThemeState(next);
  }, [store]);
  return [theme, setTheme];
}
