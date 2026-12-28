// Pictures in .xlsx files: a picture shape (xdr:pic, ECMA-376 Part 1 §20.5.2.25) in the sheet's
// drawing, its image in xl/media. Read into PictureDefs (data: URLs) and written back from them.
import { uid } from "./features";
import { anchorXml, readDrawingAnchors, type PartFiles } from "./xlsxCharts";
import { escapeXml, kid, type XmlNode } from "./zip";
import type { PictureDef, Sheet, SheetJSON } from "./workbook";

const EMU = 9525;
/** Pictures browsers can show, by file extension. */
export const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml" };
const IMAGE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

export function bytesToBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A data: URL's type and bytes (null when it is not a base64 data: URL). */
export function dataUrlBytes(src: string): { type: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(src);
  if (!m || !m[2]) return null;
  const text = atob(m[3]!);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return { type: m[1]!, bytes };
}

function findDeep(n: XmlNode | undefined, name: string): XmlNode | undefined {
  if (!n) return undefined;
  if (n.name === name) return n;
  for (const c of n.children) {
    const found = findDeep(c, name);
    if (found) return found;
  }
  return undefined;
}

/** The pictures in a sheet's drawing (EMF, WMF and TIFF ones are left out: browsers can't show them). */
export function readSheetPictures(files: PartFiles & { bytes(path: string): Uint8Array | undefined }, drawingPath: string, json: SheetJSON): PictureDef[] {
  const rels = files.rels(drawingPath);
  const out: PictureDef[] = [];
  for (const { box, node } of readDrawingAnchors(files, drawingPath, json)) {
    const pic = node.children.find((c) => c.name === "pic") ?? findDeep(kid(node, "AlternateContent"), "pic");
    if (!pic) continue;
    const target = rels.get(findDeep(pic, "blip")?.attrs.embed ?? "")?.target;
    const ext = (target?.split(".").pop() ?? "").toLowerCase();
    const type = IMAGE_TYPES[ext];
    const bytes = target ? files.bytes(target) : undefined;
    if (!type || !bytes) continue;
    const props = findDeep(pic, "cNvPr")?.attrs ?? {};
    // the picture's own size, when it gives one: its cells may be sized differently here
    const own = findDeep(kid(pic, "spPr"), "ext")?.attrs;
    const w = own && Number(own.cx) > 0 ? Number(own.cx) / EMU : box.w;
    const h = own && Number(own.cy) > 0 ? Number(own.cy) / EMU : box.h;
    out.push({
      id: uid(), src: `data:${type};base64,${bytesToBase64(bytes)}`, name: props.name || "Picture", ...(props.descr ? { alt: props.descr } : {}),
      x: Math.round(box.x), y: Math.round(box.y), w: Math.max(8, Math.round(w)), h: Math.max(8, Math.round(h)),
    });
  }
  return out;
}

/** A sheet's pictures for its drawing: the shapes, their relationships and the image files. */
export function writeSheetPictures(sheet: Sheet, firstImage: number, firstId: number): { anchors: string[]; rels: string[]; media: [string, Uint8Array][]; types: Set<string> } {
  const anchors: string[] = [];
  const rels: string[] = [];
  const media: [string, Uint8Array][] = [];
  const types = new Set<string>();
  for (const p of sheet.pictures) {
    const data = dataUrlBytes(p.src);
    const ext = data ? Object.entries(IMAGE_TYPES).find(([e, t]) => t === data.type && e !== "jpg")?.[0] : undefined;
    if (!data || !ext || ext === "svg") continue; // Excel keeps an SVG beside a PNG copy, which is the one read
    const n = firstImage + media.length;
    const rid = `rIdI${media.length + 1}`;
    media.push([`xl/media/image${n}.${ext}`, data.bytes]);
    types.add(ext);
    rels.push(`<Relationship Id="${rid}" Type="${IMAGE_REL}" Target="../media/image${n}.${ext}"/>`);
    const id = firstId + anchors.length;
    anchors.push(anchorXml(sheet, p,
      `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${escapeXml(p.name)}"${p.alt ? ` descr="${escapeXml(p.alt)}"` : ""}/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:xfrm><a:off x="${Math.round(p.x * EMU)}" y="${Math.round(p.y * EMU)}"/><a:ext cx="${Math.round(p.w * EMU)}" cy="${Math.round(p.h * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`));
  }
  return { anchors, rels, media, types };
}
