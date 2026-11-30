import type { TraceStep } from "@hauntproof/engine";
import { Clock, Cpu, Gauge, House, ToggleRight, type LucideIcon } from "lucide-react";

/** One label, icon and colour per trace channel. Colour is never the only signal. */
export const CHANNEL: Record<TraceStep["channel"], { label: string; dot: string; text: string; Icon: LucideIcon }> = {
  env: { label: "Environment", dot: "bg-accent", text: "text-accent", Icon: House },
  sensor: { label: "Sensor", dot: "bg-env-lux", text: "text-env-lux", Icon: Gauge },
  automation: { label: "Automation", dot: "bg-auto", text: "text-auto", Icon: Cpu },
  state: { label: "State", dot: "bg-text-2", text: "text-text-2", Icon: ToggleRight },
  timer: { label: "Timer", dot: "bg-time", text: "text-time", Icon: Clock },
};

export const CHANNEL_ORDER: Array<TraceStep["channel"]> = ["env", "sensor", "automation", "state", "timer"];
