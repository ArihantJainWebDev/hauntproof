import type { Layout } from "@hauntproof/engine";
import { DoorClosed, Footprints, Gauge, Lightbulb } from "lucide-react";
import type { ReactNode } from "react";

interface FloorplanProps {
  layout: Layout;
  /** Area ID where the selected ghost acts, taken from its trace. */
  hauntedArea: string | null;
  hauntedLabel: string | null;
}

function EntityRow({ icon, entityId, role, note }: { icon: ReactNode; entityId: string; role: string; note?: string }) {
  return (
    <li className="flex items-center gap-2.5 py-1.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-surface text-text-2">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-[11px] text-text">{entityId}</span>
        <span className="block text-[11px] text-text-3">{role}{note ? ` · ${note}` : ""}</span>
      </span>
    </li>
  );
}

/** Static plan of the loaded layout. The text lists every entity, so nothing exists only as a picture. */
export function Floorplan({ layout, hauntedArea, hauntedLabel }: FloorplanProps) {
  return (
    <div aria-label="Rooms in the loaded layout" className="grid gap-3 sm:grid-cols-2" role="list">
      {layout.areas.map((area, index) => {
        const haunted = area.id === hauntedArea;
        return (
          <div className={`relative overflow-hidden rounded-[8px] border bg-bg ${haunted ? "border-ghost/70" : "border-border"}`} key={area.id} role="listitem">
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
              <defs>
                <pattern height="14" id={`hp-room-dots-${index}`} patternUnits="userSpaceOnUse" width="14"><circle className="fill-border" cx="1" cy="1" r="0.9" /></pattern>
              </defs>
              <rect fill={`url(#hp-room-dots-${index})`} height="100%" width="100%" />
            </svg>
            <div className="relative p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold text-text">{area.name}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-text-3">{area.id}</p>
                </div>
                {haunted && hauntedLabel && <span className="chip border-ghost/50 bg-surface text-ghost">{hauntedLabel}</span>}
              </div>
              <ul className="mt-3 divide-y divide-border/70">
                {area.lights.map((light) => <EntityRow entityId={light.entityId} icon={<Lightbulb aria-hidden="true" className="text-env-lux" size={13} strokeWidth={1.5} />} key={light.entityId} note={`adds ${light.contributionLux} lx`} role="light" />)}
                {area.luxSensors.map((id) => <EntityRow entityId={id} icon={<Gauge aria-hidden="true" className="text-env-lux" size={13} strokeWidth={1.5} />} key={id} role="lux sensor" />)}
                {area.motionSensors.map((id) => <EntityRow entityId={id} icon={<Footprints aria-hidden="true" className="text-accent" size={13} strokeWidth={1.5} />} key={id} role="motion sensor" />)}
                {area.doors.map((id) => <EntityRow entityId={id} icon={<DoorClosed aria-hidden="true" className="text-text-2" size={13} strokeWidth={1.5} />} key={id} role="door" />)}
              </ul>
            </div>
          </div>
        );
      })}
    </div>
  );
}
