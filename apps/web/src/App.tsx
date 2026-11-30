import { useEffect, useState } from "react";
import type { Theme } from "./components/ThemeToggle";
import { Landing } from "./features/landing/Landing";
import { Workspace } from "./features/workspace/Workspace";

type Route = "landing" | "investigate";

function readRoute(): Route {
  return window.location.hash.startsWith("#/investigate") ? "investigate" : "landing";
}

function useHashRoute() {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);

  return route;
}

function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => (document.documentElement.dataset.theme === "daylight" ? "daylight" : "seance"));

  const setTheme = (next: Theme) => {
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem("hauntproof.theme.v1", next);
    } catch {
      // localStorage can be disabled or full. The theme still applies for this visit.
    }
    setThemeState(next);
  };

  return [theme, setTheme];
}

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useTheme();
  return route === "investigate"
    ? <Workspace setTheme={setTheme} theme={theme} />
    : <Landing setTheme={setTheme} theme={theme} />;
}
