import type { Layout } from "@hauntproof/engine";

/**
 * Deterministic twin geometry. Positions come only from the order of areas and
 * entity IDs in the Layout, never from user-provided coordinates or styles.
 * Rooms tile the house outline with shared walls, like a floorplan, and every
 * room and glyph lies inside the fixed-width viewBox.
 */
export type GlyphKind = "light" | "lux_sensor" | "motion" | "door";

export interface GlyphBox {
  kind: GlyphKind;
  entityId: string;
  /** Short visible label: the entity name without its domain and room prefix. */
  label: string;
  /** Centre of the glyph. */
  cx: number;
  cy: number;
}

export interface RoomBox {
  areaId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  glyphs: GlyphBox[];
}

export interface TwinGeometry {
  width: number;
  height: number;
  /** The house outline that contains every room. */
  house: { x: number; y: number; width: number; height: number };
  rooms: RoomBox[];
}

export const TWIN_WIDTH = 640;
/** ViewBox width of the stacked plan, so its text stays legible on a phone. */
export const TWIN_NARROW_WIDTH = 360;
/** Margin between the viewBox edge and the outer wall. */
export const HOUSE_MARGIN = 4;
export const ROOM_HEADER = 64;
export const ROOM_PAD = 16;
/** Bottom strip of each room, where the lux meter sits. */
export const ROOM_FOOTER = 28;
export const SLOT_WIDTH = 88;
export const SLOT_HEIGHT = 84;
export const GLYPH_RADIUS = 18;
const LABEL_MAX = 11;

const KIND_SHORT: Record<GlyphKind, string> = { light: "light", lux_sensor: "lux", motion: "motion", door: "door" };

/**
 * `sensor.living_room_lux` in `living_room` reads "lux"; `light.living_room` reads "light".
 * The full entity ID stays in the accessible name and the title.
 */
export function glyphLabel(entityId: string, areaId: string, kind: GlyphKind): string {
  const name = entityId.includes(".") ? entityId.slice(entityId.indexOf(".") + 1) : entityId;
  const stripped = name === areaId ? "" : name.startsWith(`${areaId}_`) ? name.slice(areaId.length + 1) : name;
  const label = stripped || KIND_SHORT[kind];
  return label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
}

/** `maxColumns` 1 stacks the rooms for narrow containers; the default plan is two rooms wide. */
export function twinGeometry(layout: Layout, maxColumns: 1 | 2 = 2): TwinGeometry {
  const count = layout.areas.length;
  const cols = count <= 1 ? 1 : maxColumns;
  const width = maxColumns === 1 ? TWIN_NARROW_WIDTH : TWIN_WIDTH;
  const inner = width - 2 * HOUSE_MARGIN;
  const cellWidth = inner / cols;
  const slotsPerRow = Math.max(1, Math.floor((cellWidth - 2 * ROOM_PAD) / SLOT_WIDTH));

  const entitiesOf = (index: number): Array<{ kind: GlyphKind; entityId: string }> => {
    const area = layout.areas[index];
    return [
      ...area.lights.map(({ entityId }) => ({ kind: "light" as const, entityId })),
      ...area.luxSensors.map((entityId) => ({ kind: "lux_sensor" as const, entityId })),
      ...area.motionSensors.map((entityId) => ({ kind: "motion" as const, entityId })),
      ...area.doors.map((entityId) => ({ kind: "door" as const, entityId })),
    ];
  };
  const rowsFor = (entities: number, perRow: number) => Math.max(1, Math.ceil(entities / perRow));
  const heightFor = (entities: number, perRow: number) => ROOM_HEADER + rowsFor(entities, perRow) * SLOT_HEIGHT + ROOM_FOOTER;

  const rooms: RoomBox[] = [];
  let y = HOUSE_MARGIN;
  for (let row = 0; row * cols < count; row += 1) {
    const indexes = Array.from({ length: cols }, (_, col) => row * cols + col).filter((index) => index < count);
    // A room alone on the last row spans the house, like a hallway across the plan.
    const roomWidth = inner / indexes.length;
    const perRow = Math.max(1, Math.floor((roomWidth - 2 * ROOM_PAD) / SLOT_WIDTH));
    const rowHeight = Math.max(...indexes.map((index) => heightFor(entitiesOf(index).length, perRow)));
    indexes.forEach((index, col) => {
      const x = HOUSE_MARGIN + col * roomWidth;
      const entities = entitiesOf(index);
      const areaId = layout.areas[index].id;
      const glyphs = entities.map(({ kind, entityId }, slot) => {
        const line = Math.floor(slot / perRow);
        const inLine = Math.min(perRow, entities.length - line * perRow);
        // Each line of glyphs is centred in the room.
        const start = x + (roomWidth - inLine * SLOT_WIDTH) / 2;
        return {
          kind,
          entityId,
          label: glyphLabel(entityId, areaId, kind),
          cx: start + SLOT_WIDTH / 2 + (slot % perRow) * SLOT_WIDTH,
          cy: y + ROOM_HEADER + GLYPH_RADIUS + 8 + line * SLOT_HEIGHT,
        };
      });
      rooms.push({ areaId, x, y, width: roomWidth, height: rowHeight, glyphs });
    });
    y += rowHeight;
  }
  const houseHeight = Math.max(y - HOUSE_MARGIN, heightFor(0, slotsPerRow));
  return {
    width,
    height: houseHeight + 2 * HOUSE_MARGIN,
    house: { x: HOUSE_MARGIN, y: HOUSE_MARGIN, width: inner, height: houseHeight },
    rooms,
  };
}
