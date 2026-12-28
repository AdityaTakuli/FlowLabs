// Pictures on the sheet: inserted from a file or pasted, moved and resized like charts (keeping
// their shape), kept in the workbook as data: URLs.
import { useState } from "react";
import { uid } from "../engine/features";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type PictureDef, type Sheet, type Workbook } from "../engine/workbook";
import { dragBox } from "./layout";

/** Files bigger than this are refused (they would make the workbook slow to save). */
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** A picture's longest side is kept to this many pixels. */
const MAX_SIDE = 2400;
const KEPT = ["image/png", "image/jpeg", "image/gif"];

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The picture could not be read."));
    reader.readAsDataURL(blob);
  });

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That file is not a picture FlowLabs can show (PNG, JPEG, GIF, WebP, BMP or SVG)."));
    img.src = src;
  });

/** A picture file as a data: URL Excel can keep too (PNG, JPEG or GIF), and its size. */
export async function loadPicture(file: Blob): Promise<{ src: string; width: number; height: number }> {
  if (file.size > MAX_PICTURE_BYTES) throw new Error(`That picture is ${(file.size / 1048576).toFixed(0)} MB. Pictures up to ${MAX_PICTURE_BYTES / 1048576} MB can go in a sheet.`);
  const original = await readAsDataUrl(file);
  const img = await loadImage(original);
  const width = img.naturalWidth || img.width || 300;
  const height = img.naturalHeight || img.height || 200;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  if (KEPT.includes(file.type) && scale === 1) return { src: original, width, height };
  // other kinds (WebP, BMP, SVG) and very large pictures are drawn again as PNG (or JPEG)
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return { src: canvas.toDataURL(type, 0.92), width: canvas.width, height: canvas.height };
}

/** Put a picture at a cell's top-left corner, at most 480×360 on the sheet. */
export function insertPicture(wb: Workbook, sheet: Sheet, at: { row: number; col: number }, picture: { src: string; width: number; height: number }, name: string): PictureDef {
  let x = 0;
  for (let c = 0; c < at.col; c++) x += sheet.hiddenCols.has(c) ? 0 : (sheet.colWidths.get(c) ?? DEFAULT_COL_WIDTH);
  let y = 0;
  for (let r = 0; r < at.row; r++) y += sheet.hiddenRows.has(r) || sheet.filterHidden.has(r) ? 0 : (sheet.rowHeights.get(r) ?? DEFAULT_ROW_HEIGHT);
  const fit = Math.min(1, 480 / picture.width, 360 / picture.height);
  const made: PictureDef = { id: uid(), src: picture.src, name: name.replace(/\.[^.]+$/, "") || "Picture", x, y, w: Math.max(16, Math.round(picture.width * fit)), h: Math.max(16, Math.round(picture.height * fit)) };
  wb.transact("Insert picture", () => wb.setSheetProp(sheet, "pictures", [...sheet.pictures, made]));
  return made;
}

export function PictureLayer({ wb, sheet, scrollX, scrollY, offsetX, offsetY, selected, onSelect }: { wb: Workbook; sheet: Sheet; scrollX: number; scrollY: number; offsetX: number; offsetY: number; selected: string | null; onSelect: (id: string | null) => void }) {
  const [moving, setMoving] = useState<{ id: string; dx: number; dy: number; resize: boolean; start: { x: number; y: number; w: number; h: number } } | null>(null);
  const [live, setLive] = useState<{ id: string; x: number; y: number; w: number; h: number } | null>(null);
  if (!sheet.pictures.length) return null;
  /** Resizing keeps the picture's shape: the height follows the width. */
  const boxFor = (m: NonNullable<typeof moving>, e: { clientX: number; clientY: number }) => {
    const b = dragBox(m, e, 16, 16);
    return m.resize ? { ...b, h: Math.max(16, Math.round((b.w * m.start.h) / m.start.w)) } : b;
  };
  return (
    <>
      {sheet.pictures.map((p) => {
        const box = live?.id === p.id ? live : p;
        return (
          <div
            key={p.id}
            className={`sheet-picture ${selected === p.id ? "selected" : ""}`}
            style={{ left: offsetX + box.x - scrollX, top: offsetY + box.y - scrollY, width: box.w, height: box.h }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect(p.id);
              const resize = (e.target as HTMLElement).classList.contains("sheet-chart-grip");
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setMoving({ id: p.id, dx: e.clientX, dy: e.clientY, resize, start: { x: p.x, y: p.y, w: p.w, h: p.h } });
            }}
            onPointerMove={(e) => {
              if (moving?.id === p.id) setLive({ id: p.id, ...boxFor(moving, e) });
            }}
            onPointerUp={(e) => {
              const end = moving?.id === p.id ? boxFor(moving, e) : null;
              if (end && live) wb.transact(moving!.resize ? "Resize picture" : "Move picture", () => wb.setSheetProp(sheet, "pictures", sheet.pictures.map((x) => (x.id === p.id ? { ...x, ...end } : x))));
              setMoving(null);
              setLive(null);
            }}
          >
            <img src={p.src} alt={p.alt ?? p.name} draggable={false} />
            {selected === p.id && <span className="sheet-chart-grip" aria-hidden="true" />}
          </div>
        );
      })}
    </>
  );
}
