import { useEffect, useState } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Tooltip } from "@base-ui/react/tooltip";
import { MotionConfig } from "motion/react";
import { Toaster } from "./components/Toaster";
import { Landing } from "./features/landing/Landing";
import { Workspace } from "./features/workspace/Workspace";
import { parseRoute, type Route } from "./route";
import { useTheme } from "./theme/useTheme";

function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHashChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.screen]);
  return route;
}

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useTheme();
  return (
    // Base UI never renders inline <style> elements, which the CSP blocks; motion follows prefers-reduced-motion.
    <CSPProvider disableStyleElements>
      <MotionConfig reducedMotion="user">
        <Tooltip.Provider delay={400}>
          {route.screen === "investigate"
            ? <Workspace key={`${route.sample ?? ""}|${route.share ?? ""}`} route={route} setTheme={setTheme} theme={theme} />
            : <Landing setTheme={setTheme} theme={theme} />}
          <Toaster theme={theme} />
        </Tooltip.Provider>
      </MotionConfig>
    </CSPProvider>
  );
}
