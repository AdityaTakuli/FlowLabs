// Colours on screen: a file's dark colours are lightened on a dark sheet, and kept on a light one.
import { describe, expect, it } from "vitest";
import { legible } from "./render";

const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => ((v / 255) <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe("legible colours", () => {
  it("keeps a colour that shows, and lightens navy on black", () => {
    expect(legible("#254061", "#ffffff")).toBe("#254061");
    expect(legible("#4472c4", "#0c0c0d")).toBe("#4472c4");
    const lifted = legible("#254061", "#0c0c0d");
    expect(lifted).not.toBe("#254061");
    expect(contrast(lifted, "#0c0c0d")).toBeGreaterThanOrEqual(3);
    // a pale colour on white is darkened the same way
    expect(contrast(legible("#f2f2f2", "#ffffff"), "#ffffff")).toBeGreaterThanOrEqual(3);
    // what it can't read, it leaves alone
    expect(legible("red", "#000000")).toBe("red");
  });
});
