import type { Layout } from "@hauntproof/engine";

/**
 * Deterministic twin geometry. Positions come only from the order of areas and
 * entity IDs in the Layout, never from user-provided coordinates or styles.
 * Every room and glyph lies inside the fixed-width viewBox.
 */
export type GlyphKind = "light" | "lux_sensor" | "motion" | "door";

export interface GlyphBox {
  kind: GlyphKind;
  entityId: string;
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
  rooms: RoomBox[];
}

export const TWIN_WIDTH = 640;
export const ROOM_GAP = 16;
export const ROOM_HEADER = 52;
export const ROOM_PAD = 16;
export const SLOT = 76;
export const GLYPH_RADIUS = 18;
const MIN_ROOM_HEIGHT = 132;

export function twinGeometry(layout: Layout): TwinGeometry {
  const cols = layout.areas.length <= 1 ? 1 : 2;
  const roomWidth = (TWIN_WIDTH - ROOM_GAP * (cols + 1)) / cols;
  const slotsPerRow = Math.max(1, Math.floor((roomWidth - 2 * ROOM_PAD) / SLOT));
  const entitiesOf = (index: number): Array<{ kind: GlyphKind; entityId: string }> => {
    const area = layout.areas[index];
    return [
      ...area.lights.map(({ entityId }) => ({ kind: "light" as const, entityId })),
      ...area.luxSensors.map((entityId) => ({ kind: "lux_sensor" as const, entityId })),
      ...area.motionSensors.map((entityId) => ({ kind: "motion" as const, entityId })),
      ...area.doors.map((entityId) => ({ kind: "door" as const, entityId })),
    ];
  };
  const heightFor = (count: number) => Math.max(MIN_ROOM_HEIGHT, ROOM_HEADER + Math.max(1, Math.ceil(count / slotsPerRow)) * SLOT + ROOM_PAD);

  const rooms: RoomBox[] = [];
  let y = ROOM_GAP;
  for (let row = 0; row * cols < layout.areas.length; row += 1) {
    const indexes = Array.from({ length: cols }, (_, col) => row * cols + col).filter((index) => index < layout.areas.length);
    const rowHeight = Math.max(...indexes.map((index) => heightFor(entitiesOf(index).length)));
    indexes.forEach((index, col) => {
      const x = ROOM_GAP + col * (roomWidth + ROOM_GAP);
      const glyphs = entitiesOf(index).map(({ kind, entityId }, slot) => ({
        kind,
        entityId,
        cx: x + ROOM_PAD + SLOT / 2 + (slot % slotsPerRow) * SLOT,
        cy: y + ROOM_HEADER + SLOT / 2 - 10 + Math.floor(slot / slotsPerRow) * SLOT,
      }));
      rooms.push({ areaId: layout.areas[index].id, x, y, width: roomWidth, height: rowHeight, glyphs });
    });
    y += rowHeight + ROOM_GAP;
  }
  return { width: TWIN_WIDTH, height: Math.max(y, MIN_ROOM_HEIGHT + 2 * ROOM_GAP), rooms };
}
