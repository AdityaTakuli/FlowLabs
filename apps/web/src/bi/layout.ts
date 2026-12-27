// The dashboard grid: 12 columns, rows of ROW_PX. Tiles move and resize on it; tiles in the way are
// pushed down, and everything floats up to close gaps (like most dashboard tools).
import type { Placed } from "./spec";

export const COLUMNS = 12;
export const ROW_PX = 76;
export const MIN_W = 2;
export const MIN_H = 2;
export const MAX_H = 16;

export function collides(a: Placed, b: Placed): boolean {
  return a.id !== b.id && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function bottom(tiles: Placed[]): number {
  return tiles.reduce((most, t) => Math.max(most, t.y + t.h), 0);
}

function clamp<T extends Placed>(tile: T): T {
  const w = Math.max(MIN_W, Math.min(COLUMNS, Math.round(tile.w)));
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.round(tile.h)));
  const x = Math.max(0, Math.min(COLUMNS - w, Math.round(tile.x)));
  const y = Math.max(0, Math.round(tile.y));
  return { ...tile, x, y, w, h };
}

/** Float every tile up as far as it goes, top to bottom, left to right. */
export function compact<T extends Placed>(tiles: T[]): T[] {
  const order = [...tiles].sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: T[] = [];
  for (const tile of order) {
    let moved = { ...tile, y: 0 };
    while (placed.some((p) => collides(moved, p))) moved = { ...moved, y: moved.y + 1 };
    placed.push(moved);
  }
  const at = new Map(placed.map((t) => [t.id, t]));
  return tiles.map((t) => at.get(t.id)!);
}

/** The tiles with one put at a new place or size: the others float up around it (so dragging a tile
    over another swaps them). ``final`` floats the moved one up too, once it is dropped. */
function settle<T extends Placed>(tiles: T[], changed: T, final: boolean): T[] {
  const fixed = clamp(changed);
  const others = tiles.filter((t) => t.id !== fixed.id).sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: T[] = [fixed];
  for (const tile of others) {
    let moved = { ...tile, y: 0 };
    while (placed.some((p) => collides(moved, p))) moved = { ...moved, y: moved.y + 1 };
    placed.push(moved);
  }
  const at = new Map((final ? compact(placed) : placed).map((t) => [t.id, t]));
  return tiles.map((t) => at.get(t.id)!);
}

export function moveTile<T extends Placed>(tiles: T[], id: string, x: number, y: number, final = true): T[] {
  const tile = tiles.find((t) => t.id === id);
  return tile ? settle(tiles, { ...tile, x, y }, final) : tiles;
}

export function resizeTile<T extends Placed>(tiles: T[], id: string, w: number, h: number, final = true): T[] {
  const tile = tiles.find((t) => t.id === id);
  return tile ? settle(tiles, { ...tile, w, h }, final) : tiles;
}

/** Where a new tile of this size goes: the first gap it fits in, else the bottom. */
export function freeSpot(tiles: Placed[], w: number, h: number): { x: number; y: number } {
  const width = Math.max(MIN_W, Math.min(COLUMNS, w));
  const end = bottom(tiles);
  for (let y = 0; y <= end; y++) {
    for (let x = 0; x + width <= COLUMNS; x++) {
      const probe = { id: "\u0000probe", x, y, w: width, h };
      if (!tiles.some((t) => collides(probe, t))) return { x, y };
    }
  }
  return { x: 0, y: end };
}
