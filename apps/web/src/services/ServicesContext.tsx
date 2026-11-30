import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { productionServices } from "./select";
import type { Services } from "./types";

const ServicesContext = createContext<Services>(productionServices);

/** Components get services only from here, so tests and M8b can swap them. */
export function ServicesProvider({ services, children }: { services: Services; children: ReactNode }) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  return useContext(ServicesContext);
}
