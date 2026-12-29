// Protect sheet, Subtotal, Format Painter, tracing precedents and dependents, and the Watch Window.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { key } from "./address";
import { addTrace, traceArrows } from "./audit";
import { buildPivot, createTable } from "./features";
import { outlineGroups, showLevel } from "./outline";
import { copyFormats, paintFormats } from "./painter";
import { hashPassword, legacyHash, makeProtection, nextUnlocked, passwordMatches, protectSheet, setLocked, sha1, sha256, sha384, sha512, unprotectSheet } from "./protect";
import { addSubtotals, hasSubtotals, removeSubtotals } from "./subtotal";
import { readXlsx, writeXlsx } from "./xlsx";
import { unzip } from "./zip";
import { IndexMap, ProtectedError, Workbook, type PivotDef, type Sheet } from "./workbook";

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

function book(rows: (string | number)[][]): { wb: Workbook; sheet: Sheet } {
  const wb = new Workbook();
  const sheet = wb.sheets[0]!;
  wb.transact("Data", () => rows.forEach((line, r) => line.forEach((v, c) => wb.setInput(sheet, r, c, String(v)))));
  return { wb, sheet };
}
const column = (wb: Workbook, sheet: Sheet, col: number, rows: number) => Array.from({ length: rows }, (_, r) => wb.display(sheet, r, col).text);

describe("SHA-512 and Excel's password hashes", () => {
  it("hashes like Node's SHA-512 at every padding edge", () => {
    for (const len of [0, 1, 3, 55, 111, 112, 113, 127, 128, 129, 255, 256, 1000]) {
      const data = new Uint8Array(len).map((_, i) => (i * 37 + len) & 255);
      expect([...sha512(data)].map((b) => b.toString(16).padStart(2, "0")).join("")).toBe(createHash("sha512").update(data).digest("hex"));
    }
  });

  it("hashes like Node's SHA-1, SHA-256 and SHA-384 too", () => {
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    for (const len of [0, 1, 55, 56, 63, 64, 65, 111, 112, 128, 1000]) {
      const data = new Uint8Array(len).map((_, i) => (i * 53 + len) & 255);
      expect(hex(sha1(data))).toBe(createHash("sha1").update(data).digest("hex"));
      expect(hex(sha256(data))).toBe(createHash("sha256").update(data).digest("hex"));
      expect(hex(sha384(data))).toBe(createHash("sha384").update(data).digest("hex"));
    }
  });

  it("checks passwords other tools hashed with SHA-1, SHA-256 or SHA-384, and says why it can't check others", () => {
    const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
    // Excel's scheme worked out with Node's own hashes
    const excel = (alg: string, password: string, spin: number) => {
      const pw = new Uint8Array(password.length * 2);
      for (let i = 0; i < password.length; i++) { pw[i * 2] = password.charCodeAt(i) & 255; pw[i * 2 + 1] = password.charCodeAt(i) >> 8; }
      const unhex = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
      let hash = unhex(createHash(alg).update(new Uint8Array([...salt, ...pw])).digest("hex"));
      for (let i = 0; i < spin; i++) hash = unhex(createHash(alg).update(new Uint8Array([...hash, i & 255, (i >> 8) & 255, (i >> 16) & 255, i >>> 24])).digest("hex"));
      return b64(hash);
    };
    for (const [name, node] of [["SHA-1", "sha1"], ["SHA-256", "sha256"], ["SHA-384", "sha384"], ["SHA-512", "sha512"]] as const) {
      const value = excel(node, "Form2024", 1000);
      expect(hashPassword("Form2024", salt, 1000, name)).toBe(value);
      const p = { allow: makeProtection("").allow, hash: { algorithm: name, value, salt: b64(salt), spin: 1000 } };
      expect(passwordMatches(p, "Form2024")).toBe(true);
      expect(passwordMatches(p, "form2024")).toBe(false);
    }
    const md5 = { allow: makeProtection("").allow, hash: { algorithm: "MD5", value: "x", salt: b64(salt), spin: 10 } };
    expect(() => passwordMatches(md5, "a")).toThrow(/uses MD5, which FlowLabs can't check/);
    const damaged = { allow: makeProtection("").allow, hash: { algorithm: "SHA-512", value: "x", salt: "%%%", spin: 10 } };
    expect(() => passwordMatches(damaged, "a")).toThrow(/damaged/);
    const slow = { allow: makeProtection("").allow, hash: { algorithm: "SHA-512", value: "x", salt: b64(salt), spin: 50_000_000 } };
    expect(() => passwordMatches(slow, "a")).toThrow(/more than FlowLabs does/);
  });

  it("hashes passwords as Excel does (values from Python's hashlib and XlsxWriter)", () => {
    const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
    expect(hashPassword("secret", salt, 100_000)).toBe("M5SOVnbQG4SHyBnRVAYzAx8mPtxyyzMuWxcMv7tkyFO3MBXX9OJjklwPglNHdoHVkKPm4MPfUblqHmAsXfF5HA==");
    expect(hashPassword("Ünïcode✓", salt, 10)).toBe("u2RGAH5q1Fh4pHjDtc0geI8i2QWzXZEW8ocELYOhrvQeDLGyQSQP2EZZyJQePWiZROQGm41PaktvHQeDnOpEvQ==");
    expect(["password", "secret", "abc", "Ünïcode✓"].map(legacyHash)).toEqual(["83AF", "DAA7", "CC1A", "FA25"]);
  });

  it("checks a password against new and old hashes", () => {
    const p = makeProtection("open sesame");
    expect(p.hash).toMatchObject({ algorithm: "SHA-512", spin: 100_000 });
    expect(passwordMatches(p, "open sesame")).toBe(true);
    expect(passwordMatches(p, "Open sesame")).toBe(false);
    expect(passwordMatches({ allow: p.allow, legacy: "daa7" }, "secret")).toBe(true);
    expect(passwordMatches({ allow: p.allow, legacy: "DAA7" }, "secrets")).toBe(false);
    expect(passwordMatches(makeProtection(""), "")).toBe(true);
  });
});

describe("protecting a sheet", () => {
  it("keeps locked cells and lets unlocked ones change", () => {
    const { wb, sheet } = book([["Name", "Ada"], ["Qty", 3], ["Total", "=B2*10"]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 1, r2: 1, c2: 1 }], false);
    protectSheet(wb, sheet, "");
    expect(() => wb.transact("Edit", () => wb.setInput(sheet, 0, 0, "Who"))).toThrow(ProtectedError);
    expect(() => wb.transact("Edit", () => wb.setInput(sheet, 2, 1, "1"))).toThrow(/is locked/);
    wb.transact("Edit", () => wb.setInput(sheet, 1, 1, "4"));
    expect(wb.value(sheet, 2, 1)).toBe(40);
    // typing a date in an unlocked cell may set its format, but formatting alone isn't allowed
    wb.transact("Edit", () => wb.setInput(sheet, 0, 1, "2024-03-01"));
    expect(wb.display(sheet, 0, 1).text).toBe("3/1/2024");
    expect(() => wb.transact("Bold", () => wb.setStyle(sheet, { r1: 1, c1: 1, r2: 1, c2: 1 }, { bold: true }))).toThrow(/formatting cells/);
    expect(wb.canEdit(sheet, 1, 1)).toBe(true);
    expect(wb.canEdit(sheet, 0, 0)).toBe(false);
  });

  it("undoes everything a failed step had done", () => {
    const { wb, sheet } = book([["a", "b"]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 0, r2: 0, c2: 0 }], false);
    protectSheet(wb, sheet, "");
    const before = wb.canUndo();
    expect(() => wb.transact("Fill", () => {
      wb.setInput(sheet, 0, 0, "x"); // unlocked: goes in…
      wb.setInput(sheet, 0, 1, "y"); // …locked: fails, and the first change goes back
    })).toThrow(ProtectedError);
    expect(wb.value(sheet, 0, 0)).toBe("a");
    expect(wb.canUndo()).toBe(before);
  });

  it("allows only what was ticked: rows, formatting, sorting", () => {
    const { wb, sheet } = book([["k"], [3], [1], [2]]);
    protectSheet(wb, sheet, "", { insertRows: true, formatColumns: true });
    wb.transact("Insert", () => wb.shift(sheet, "rows", 5, 1));
    expect(() => wb.transact("Insert", () => wb.shift(sheet, "cols", 0, 1))).toThrow(/inserting columns/);
    expect(() => wb.transact("Delete", () => wb.shift(sheet, "rows", 1, -1))).toThrow(/deleting rows/);
    wb.transact("Width", () => wb.setColWidth(sheet, [0], 200));
    expect(() => wb.transact("Height", () => wb.setRowHeight(sheet, [0], 50))).toThrow(/formatting rows/);
    expect(() => wb.transact("Merge", () => wb.merge(sheet, { r1: 0, c1: 0, r2: 0, c2: 1 }))).toThrow(ProtectedError);
    wb.transact("Freeze", () => wb.setSheetProp(sheet, "freezeRows", 1)); // views aren't protected
    expect(sheet.freezeRows).toBe(1);
  });

  it("won't delete rows holding locked cells even when deleting rows is allowed", () => {
    const { wb, sheet } = book([["locked"], [""], ["open"]]);
    setLocked(wb, sheet, [{ r1: 2, c1: 0, r2: 2, c2: 0 }], false);
    protectSheet(wb, sheet, "", { deleteRows: true });
    expect(() => wb.transact("Delete", () => wb.shift(sheet, "rows", 0, -1))).toThrow(/locked cells/);
    wb.transact("Delete", () => wb.shift(sheet, "rows", 1, -2));
    expect(wb.value(sheet, 0, 0)).toBe("locked");
  });

  it("never locks, unlocks or hides cells while protected, even where formatting is allowed", () => {
    const { wb, sheet } = book([["a", 1], ["b", 2]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 1, r2: 0, c2: 1 }], false);
    protectSheet(wb, sheet, "", { formatCells: true });
    // formatting a locked cell is fine; unlocking it is not
    wb.transact("Bold", () => wb.setStyle(sheet, { r1: 0, c1: 0, r2: 0, c2: 0 }, { bold: true }));
    expect(wb.style(sheet.cells.get(key(0, 0))?.s).bold).toBe(true);
    expect(() => setLocked(wb, sheet, [{ r1: 0, c1: 0, r2: 0, c2: 0 }], false)).toThrow(/can't be locked, unlocked or hidden/);
    expect(() => wb.transact("Hide", () => wb.setStyle(sheet, { r1: 1, c1: 0, r2: 1, c2: 0 }, { hideFormula: true }))).toThrow(ProtectedError);
    expect(wb.canEdit(sheet, 0, 0)).toBe(false);
    // Format Painter from the unlocked cell onto locked ones: they take its look, not its lock
    wb.transact("Fill", () => wb.unprotected(() => wb.setStyle(sheet, { r1: 0, c1: 1, r2: 0, c2: 1 }, { fill: "#ffff00" })));
    paintFormats(wb, sheet, { r1: 1, c1: 0, r2: 1, c2: 0 }, copyFormats(wb, sheet, { r1: 0, c1: 1, r2: 0, c2: 1 }));
    expect(wb.style(sheet.cells.get(key(1, 0))?.s)).toMatchObject({ fill: "#ffff00" });
    expect(wb.canEdit(sheet, 1, 0)).toBe(false);
    // and a locked cell painted onto the unlocked one leaves it unlocked
    paintFormats(wb, sheet, { r1: 0, c1: 1, r2: 0, c2: 1 }, copyFormats(wb, sheet, { r1: 0, c1: 0, r2: 0, c2: 0 }));
    expect(wb.canEdit(sheet, 0, 1)).toBe(true);
    expect(wb.style(sheet.cells.get(key(0, 1))?.s).bold).toBe(true);
  });

  it("lets a PivotTable change on a protected sheet, but not grow over locked cells, nor a new one start", () => {
    const { wb, sheet } = book([["Region", "Sales"], ["East", 1], ["West", 2], ["East", 3]]);
    const out = wb.transact("Sheet", () => wb.addSheet("Pivot"));
    const p: PivotDef = { id: "p1", source: { sheet: sheet.uid, area: { r1: 0, c1: 0, r2: 3, c2: 1 } }, row: 0, col: 0, rows: [], cols: [], values: [{ col: 1, fn: "sum" }], filters: [], totals: true };
    const built = buildPivot(wb, out, p);
    wb.transact("Note", () => wb.setInput(out, 4, 0, "keep me"));
    protectSheet(wb, out, "", { pivotTables: true });
    // by region: four rows (header, East, West, total), clear of A5; by region and sales, five
    const grown = buildPivot(wb, out, { ...built, rows: [0] });
    expect(wb.display(out, 1, 0).text).toBe("East");
    expect(() => buildPivot(wb, out, { ...grown, values: [{ col: 1, fn: "sum" }], filters: [], rows: [0, 1] })).toThrow(/grow over locked cells/);
    expect(wb.display(out, 4, 0).text).toBe("keep me");
    expect(() => buildPivot(wb, out, { ...p, id: "p2", row: 10, output: undefined })).toThrow(/new PivotTable/);
  });

  it("unprotects only with the password, and undoes", () => {
    const { wb, sheet } = book([["x"]]);
    protectSheet(wb, sheet, "pw");
    expect(() => protectSheet(wb, sheet, "")).toThrow(/protected already/);
    expect(unprotectSheet(wb, sheet, "nope")).toBe(false);
    expect(sheet.protection).toBeDefined();
    expect(unprotectSheet(wb, sheet, "pw")).toBe(true);
    wb.transact("Edit", () => wb.setInput(sheet, 0, 0, "y"));
    wb.undo();
    wb.undo();
    expect(sheet.protection).toBeDefined();
  });

  it("moves Tab from one unlocked cell to the next", () => {
    const { wb, sheet } = book([["a", "", "b"], ["", "c", ""]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 1, c1: 0, r2: 1, c2: 0 }, { r1: 1, c1: 2, r2: 1, c2: 2 }], false);
    protectSheet(wb, sheet, "");
    expect(nextUnlocked(wb, sheet, 0, 0)).toEqual({ row: 0, col: 1 });
    expect(nextUnlocked(wb, sheet, 0, 1)).toEqual({ row: 1, col: 0 });
    expect(nextUnlocked(wb, sheet, 1, 2)).toEqual({ row: 0, col: 1 });
    expect(nextUnlocked(wb, sheet, 0, 1, true)).toEqual({ row: 1, col: 2 });
  });

  it("leaves a protected sheet's tables their size", () => {
    const { wb, sheet } = book([["A", "B"], [1, 2]]);
    createTable(wb, sheet, { r1: 0, c1: 0, r2: 1, c2: 1 }, true);
    setLocked(wb, sheet, [{ r1: 2, c1: 0, r2: 2, c2: 1 }], false);
    protectSheet(wb, sheet, "");
    wb.transact("Edit", () => wb.setInput(sheet, 2, 0, "3"));
    expect(sheet.tables[0]!.area.r2).toBe(1);
  });

  it("reads XlsxWriter's protected sheets: the old password hash, what's allowed, unlocked and hidden cells", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("protect.xlsx")));
    const [form, open] = wb.sheets as [Sheet, Sheet];
    expect(form.protection?.legacy).toBe("DAA7");
    expect(form.protection?.allow).toMatchObject({ formatCells: true, insertRows: true, sort: true, objects: true, deleteRows: false, selectLocked: true });
    expect(open.protection?.allow).toMatchObject({ selectLocked: false, autoFilter: true, objects: false });
    expect(wb.canEdit(form, 0, 1)).toBe(true);
    expect(wb.canEdit(form, 0, 0)).toBe(false);
    expect(wb.style(form.cells.get(key(2, 1))?.s).hideFormula).toBe(true);
    expect(unprotectSheet(wb, form, "wrong")).toBe(false);
    expect(unprotectSheet(wb, form, "secret")).toBe(true);
  });

  it("reads columns and rows unlocked as a whole: their empty cells are unlocked too", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("protect-columns.xlsx")));
    const sheet = wb.sheets[0]!;
    expect(sheet.protection?.legacy).toBe("CF75");
    // column B is unlocked (set with the column), row 6 is unlocked and its formulas hidden
    expect(wb.canEdit(sheet, 0, 1)).toBe(true);
    expect(wb.canEdit(sheet, 499, 1)).toBe(true);
    expect(wb.canEdit(sheet, 5, 4)).toBe(true);
    expect(wb.style(sheet.cells.get(key(5, 4))?.s).hideFormula).toBe(true);
    // cells of their own keep their own (locked) style, as in Excel
    expect(wb.canEdit(sheet, 0, 0)).toBe(false);
    expect(wb.canEdit(sheet, 1, 2)).toBe(false);
    expect(wb.canEdit(sheet, 2, 0)).toBe(false);
    // typing in the column works, and the value keeps the cell unlocked
    wb.transact("Type", () => wb.setInput(sheet, 9, 1, "7"));
    expect(wb.value(sheet, 9, 1)).toBe(7);
    expect(wb.canEdit(sheet, 9, 1)).toBe(true);
  });

  it("writes protection, locks and watches to .xlsx and reads them back", async () => {
    const { wb, sheet } = book([["a", 1], ["b", "=B1*2"]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 1, r2: 0, c2: 1 }], false);
    wb.transact("Hide", () => wb.setStyle(sheet, { r1: 1, c1: 1, r2: 1, c2: 1 }, { hideFormula: true }));
    wb.transact("Watch", () => wb.setSheetProp(sheet, "watches", [{ row: 1, col: 1 }]));
    protectSheet(wb, sheet, "pw", { sort: true, selectLocked: false });
    const bytes = await writeXlsx(wb);
    const files = await unzip(bytes);
    const xml = new TextDecoder().decode(files.get("xl/worksheets/sheet1.xml")!);
    const prot = /<sheetProtection[^>]*>/.exec(xml)![0];
    expect(prot).toContain('algorithmName="SHA-512"');
    expect(prot).toContain('spinCount="100000"');
    expect(prot).toContain('sort="0"');
    expect(prot).toContain('selectLockedCells="1"');
    expect(prot).toContain('objects="1"');
    // the schema's order: protection right after the cells, the watches before the drawing
    expect(xml.indexOf("<sheetProtection")).toBe(xml.indexOf("</sheetData>") + "</sheetData>".length);
    expect(xml).toContain('<cellWatches><cellWatch r="B2"/></cellWatches>');
    const back = Workbook.fromJSON(await readXlsx(bytes));
    const s2 = back.sheets[0]!;
    expect(s2.protection?.allow).toMatchObject({ sort: true, selectLocked: false, formatCells: false });
    expect(s2.watches).toEqual([{ row: 1, col: 1 }]);
    expect(back.canEdit(s2, 0, 1)).toBe(true);
    expect(back.style(s2.cells.get(key(1, 1))?.s).hideFormula).toBe(true);
    expect(unprotectSheet(back, s2, "pw")).toBe(true);
  });
});

describe("subtotals", () => {
  const sales = () =>
    book([
      ["Region", "Product", "Sales"],
      ["East", "Pens", 10],
      ["East", "Pens", 5],
      ["East", "Ink", 2],
      ["West", "Pens", 7],
      ["West", "Ink", 1],
      ["", "", ""],
      ["below", "", ""],
    ]);

  it("adds a subtotal at each change, a grand total, and a three-level outline", () => {
    const { wb, sheet } = sales();
    const area = addSubtotals(wb, sheet, { r1: 0, c1: 0, r2: 5, c2: 2 }, { by: 0, fn: 9, columns: [2], replace: true });
    expect(area).toEqual({ r1: 0, c1: 0, r2: 8, c2: 2 });
    expect(column(wb, sheet, 0, 11)).toEqual(["Region", "East", "East", "East", "East Total", "West", "West", "West Total", "Grand Total", "", "below"]);
    expect(column(wb, sheet, 2, 9).slice(4)).toEqual(["17", "7", "1", "8", "25"]);
    expect(sheet.cells.get(key(4, 2))?.f).toBe("SUBTOTAL(9,C2:C4)");
    expect(sheet.cells.get(key(8, 2))?.f).toBe("SUBTOTAL(9,C2:C8)");
    expect(wb.style(sheet.cells.get(key(4, 0))?.s).bold).toBe(true);
    expect(outlineGroups(sheet, "rows").map((g) => [g.level, g.start, g.end])).toEqual([[1, 1, 7], [2, 1, 3], [2, 5, 6]]);
    showLevel(wb, sheet, "rows", 2);
    expect([...sheet.hiddenRows].sort((a, b) => a - b)).toEqual([1, 2, 3, 5, 6]);
    wb.undo();
    wb.undo();
    expect(column(wb, sheet, 0, 8)).toEqual(["Region", "East", "East", "East", "West", "West", "", "below"]);
    expect(sheet.rowLevels.size).toBe(0);
  });

  it("nests subtotals without Replace, and Remove all takes every one out", () => {
    const { wb, sheet } = sales();
    let area = addSubtotals(wb, sheet, { r1: 0, c1: 0, r2: 5, c2: 2 }, { by: 0, fn: 9, columns: [2], replace: true });
    area = addSubtotals(wb, sheet, area, { by: 1, fn: 2, columns: [2], replace: false });
    expect(column(wb, sheet, 1, 14)).toEqual(["Product", "Pens", "Pens", "Pens Count", "Ink", "Ink Count", "", "Pens", "Pens Count", "Ink", "Ink Count", "", "", ""]);
    expect(column(wb, sheet, 0, 14).slice(6, 13)).toEqual(["East Total", "West", "", "West", "", "West Total", "Grand Total"]);
    expect(wb.display(sheet, 6, 2).text).toBe("17"); // the outer total leaves the inner counts out
    expect(wb.display(sheet, 3, 2).text).toBe("2");
    expect(Math.max(...sheet.rowLevels.values())).toBe(3);
    expect(hasSubtotals(sheet, area)).toBe(true);
    const back = removeSubtotals(wb, sheet, area);
    expect(back).toEqual({ r1: 0, c1: 0, r2: 5, c2: 2 });
    expect(column(wb, sheet, 2, 8)).toEqual(["Sales", "10", "5", "2", "7", "1", "", ""]);
    expect(sheet.rowLevels.size).toBe(0);
    expect(() => removeSubtotals(wb, sheet, back)).toThrow(/no subtotals/);
  });

  it("replaces old subtotals, and refuses tables and protected sheets", () => {
    const { wb, sheet } = sales();
    let area = addSubtotals(wb, sheet, { r1: 0, c1: 0, r2: 5, c2: 2 }, { by: 0, fn: 9, columns: [2], replace: true });
    area = addSubtotals(wb, sheet, area, { by: 0, fn: 1, columns: [2], replace: true });
    expect(column(wb, sheet, 0, 9)).toEqual(["Region", "East", "East", "East", "East Average", "West", "West", "West Average", "Grand Average"]);
    expect(wb.display(sheet, 4, 2).text).toBe("5.666666667");
    const t = book([["A", "B"], ["x", 1]]);
    createTable(t.wb, t.sheet, { r1: 0, c1: 0, r2: 1, c2: 1 }, true);
    expect(() => addSubtotals(t.wb, t.sheet, { r1: 0, c1: 0, r2: 1, c2: 1 }, { by: 0, fn: 9, columns: [1], replace: true })).toThrow(/table/);
    const p = sales();
    protectSheet(p.wb, p.sheet, "");
    expect(() => addSubtotals(p.wb, p.sheet, { r1: 0, c1: 0, r2: 5, c2: 2 }, { by: 0, fn: 9, columns: [2], replace: true })).toThrow(ProtectedError);
    expect(column(p.wb, p.sheet, 0, 6)).toEqual(["Region", "East", "East", "East", "West", "West"]);
    void area;
  });
});

describe("inserting and deleting many rows at once", () => {
  it("moves rows, areas and references just as one shift after another does", () => {
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    for (let round = 0; round < 40; round++) {
      const rows = Array.from({ length: 30 }, (_, r) => [r, `=A${r + 1}*2`, r % 3 ? `=SUM(A1:A${r + 1})` : `=B${Math.max(1, 30 - r)}`]);
      const { wb: one } = book(rows);
      const sheet = one.sheets[0]!;
      one.transact("Look", () => {
        one.merge(sheet, { r1: 3, c1: 3, r2: 8, c2: 4 });
        one.setSheetProp(sheet, "conditionals", [{ id: "c", area: { r1: 2, c1: 0, r2: 20, c2: 1 }, kind: "formula", formula: "A3>1", style: { bold: true } }]);
      });
      const many = Workbook.fromJSON(one.toJSON());
      const insert = round % 2 === 0;
      const at = [...new Set(Array.from({ length: 1 + rand(6) }, () => rand(32)))].sort((a, b) => b - a);
      const steps = at.map((a, i) => ({ at: a, count: insert ? 1 + (i % 2) : -1 - (rand(3) && a < 29 ? 1 : 0) }));
      // deletes of touching rows, one after another from the bottom, are the same rows as in one go
      const clean = insert ? steps : steps.filter((s, i) => i === 0 || s.at - s.count - 1 < steps[i - 1]!.at);
      one.transact("One by one", () => clean.forEach((s) => one.shift(sheet, "rows", s.at, s.count)));
      many.transact("At once", () => many.shiftMany(many.sheets[0]!, "rows", clean));
      expect(many.toJSON()).toEqual(one.toJSON());
    }
  });

  it("maps places in the sheet as it was", () => {
    const ins = new IndexMap([{ at: 5, count: 1 }, { at: 2, count: 2 }, { at: 5, count: 1 }]);
    expect([0, 1, 2, 4, 5, 9].map((i) => ins.index(i))).toEqual([0, 1, 4, 6, 9, 13]);
    const del = new IndexMap([{ at: 2, count: -2 }, { at: 3, count: -2 }, { at: 9, count: -1 }]);
    expect([0, 1, 2, 4, 5, 8, 9, 10].map((i) => del.index(i))).toEqual([0, 1, null, null, 2, 5, null, 6]);
    expect(del.total).toBe(4);
    expect(() => new IndexMap([{ at: 1, count: 1 }, { at: 3, count: -1 }])).toThrow();
  });

  it("subtotals a thousand groups quickly, as one step to undo", () => {
    const rows: (string | number)[][] = [["Customer", "Sales"]];
    for (let g = 0; g < 1000; g++) for (let i = 0; i < 4; i++) rows.push([`C${String(g).padStart(4, "0")}`, g + i]);
    const { wb, sheet } = book(rows);
    const t = performance.now();
    addSubtotals(wb, sheet, { r1: 0, c1: 0, r2: 4000, c2: 1 }, { by: 0, fn: 9, columns: [1], replace: true });
    expect(performance.now() - t).toBeLessThan(5000);
    expect(wb.display(sheet, 5, 0).text).toBe("C0000 Total");
    expect(wb.value(sheet, 5, 1)).toBe(0 + 1 + 2 + 3);
    expect(wb.display(sheet, 5001, 0).text).toBe("Grand Total");
    expect(sheet.cells.get(key(5001, 1))?.f).toBe("SUBTOTAL(9,B2:B5001)");
    removeSubtotals(wb, sheet, { r1: 0, c1: 0, r2: 5001, c2: 1 });
    expect(wb.display(sheet, 5, 0).text).toBe("C0001");
    wb.undo();
    expect(wb.display(sheet, 5, 0).text).toBe("C0000 Total");
  });
});

describe("Format Painter", () => {
  it("paints styles, repeating them over a bigger selection, and leaves values alone", () => {
    const { wb, sheet } = book([["a", "b"], [1, 2], [3, 4], [5, 6]]);
    wb.transact("Look", () => {
      wb.setStyle(sheet, { r1: 0, c1: 0, r2: 0, c2: 0 }, { bold: true, fill: "#ffcc00" });
      wb.setStyle(sheet, { r1: 0, c1: 1, r2: 0, c2: 1 }, { italic: true, format: "0.00" });
    });
    const clip = copyFormats(wb, sheet, { r1: 0, c1: 0, r2: 0, c2: 1 });
    const one = paintFormats(wb, sheet, { r1: 2, c1: 0, r2: 2, c2: 0 }, clip);
    expect(one).toEqual({ r1: 2, c1: 0, r2: 2, c2: 1 });
    expect(wb.style(sheet.cells.get(key(2, 0))?.s)).toMatchObject({ bold: true, fill: "#ffcc00" });
    expect(wb.display(sheet, 2, 1).text).toBe("4.00");
    expect(wb.value(sheet, 2, 0)).toBe(3);
    paintFormats(wb, sheet, { r1: 5, c1: 0, r2: 6, c2: 3 }, clip);
    expect([0, 1, 2, 3].map((c) => Boolean(wb.style(sheet.cells.get(key(6, c))?.s).bold))).toEqual([true, false, true, false]);
    wb.undo();
    expect(sheet.cells.get(key(6, 2))).toBeUndefined();
  });

  it("paints merged cells and conditional formats, formulas moved to their new place", () => {
    const { wb, sheet } = book([["x", "", 5], [1, 2, 9]]);
    wb.transact("Look", () => {
      wb.merge(sheet, { r1: 0, c1: 0, r2: 0, c2: 1 });
      wb.setSheetProp(sheet, "conditionals", [{ id: "r", area: { r1: 0, c1: 2, r2: 1, c2: 2 }, kind: "formula", formula: "C1>B1", style: { fill: "#00ff00" } }]);
    });
    const clip = copyFormats(wb, sheet, { r1: 1, c1: 0, r2: 1, c2: 2 });
    expect(clip.rules[0]!.formula).toBe("C2>B2");
    paintFormats(wb, sheet, { r1: 4, c1: 3, r2: 4, c2: 3 }, clip);
    const added = sheet.conditionals.find((c) => c.id !== "r")!;
    expect(added.area).toEqual({ r1: 4, c1: 5, r2: 4, c2: 5 });
    expect(added.formula).toBe("F5>E5");
    const merged = copyFormats(wb, sheet, { r1: 0, c1: 0, r2: 0, c2: 1 });
    wb.transact("Values", () => ["10", "20", "30", "40"].forEach((v, c) => wb.setInput(sheet, 8, c, v)));
    paintFormats(wb, sheet, { r1: 8, c1: 0, r2: 8, c2: 3 }, merged);
    expect(sheet.merges).toContainEqual({ r1: 8, c1: 0, r2: 8, c2: 1 });
    expect(sheet.merges).toContainEqual({ r1: 8, c1: 2, r2: 8, c2: 3 });
    // painting never deletes values: the ones under a merge stay in their cells
    expect([0, 1, 2, 3].map((c) => wb.value(sheet, 8, c))).toEqual([10, 20, 30, 40]);
  });

  it("copies whole columns' widths, and works on another sheet", () => {
    const { wb, sheet } = book([["a"]]);
    wb.transact("Width", () => wb.setColWidth(sheet, [0], 210));
    const clip = copyFormats(wb, sheet, { r1: 0, c1: 0, r2: 1_048_575, c2: 0 });
    const other = wb.transact("Sheet", () => wb.addSheet());
    paintFormats(wb, other, { r1: 0, c1: 3, r2: 1_048_575, c2: 3 }, clip);
    expect(other.colWidths.get(3)).toBe(210);
  });
});

describe("tracing and watching", () => {
  it("lists a formula's precedents and a cell's dependents, across sheets", () => {
    const { wb, sheet } = book([[1, 2, "=A1+SUM(B1:B3)+Data!A1"], ["=A1*2"]]);
    const data = wb.transact("Sheet", () => wb.addSheet("Data"));
    wb.transact("Edit", () => wb.setInput(data, 0, 0, "=Sheet1!A1"));
    expect(wb.precedentsOf(sheet, 0, 2)).toEqual([
      { sheet: sheet.uid, area: { r1: 0, c1: 0, r2: 0, c2: 0 } },
      { sheet: sheet.uid, area: { r1: 0, c1: 1, r2: 2, c2: 1 } },
      { sheet: data.uid, area: { r1: 0, c1: 0, r2: 0, c2: 0 } },
    ]);
    expect(wb.precedentsOf(sheet, 0, 0)).toEqual([]);
    const deps = wb.dependentsOf(sheet, 0, 0).map((d) => [d.sheet === data.uid ? "Data" : "Sheet1", d.row, d.col]).sort();
    expect(deps).toEqual([["Data", 0, 0], ["Sheet1", 0, 2], ["Sheet1", 1, 0]]);
    expect(wb.dependentsOf(sheet, 1, 1).map((d) => [d.row, d.col])).toEqual([[0, 2]]);
  });

  it("draws one more level of arrows each time, red from errors", () => {
    const { wb, sheet } = book([[1, "=A1*2", "=B1+1", "=1/0", "=D1+C1"]]);
    const at = { sheet: sheet.uid, row: 0, col: 4 };
    let traces = addTrace([], at, "precedents");
    const one = traceArrows(wb, traces);
    expect(one.map((a) => [a.from.area.c1, a.error])).toEqual([[3, true], [2, false]]);
    traces = addTrace(traces, at, "precedents");
    expect(traceArrows(wb, traces).map((a) => a.from.area.c1)).toEqual([3, 2, 1]);
    traces = addTrace(traces, at, "precedents");
    expect(traceArrows(wb, traces)).toHaveLength(4);
    const deps = traceArrows(wb, addTrace(addTrace([], { sheet: sheet.uid, row: 0, col: 0 }, "dependents"), { sheet: sheet.uid, row: 0, col: 0 }, "dependents"));
    expect(deps.map((a) => [a.kind, a.from.area.c1, a.to.col])).toEqual([["dependent", 0, 1], ["dependent", 1, 2]]);
  });

  it("keeps watched cells on their cells as rows move", () => {
    const { wb, sheet } = book([["a"], ["b"], ["c"]]);
    wb.transact("Watch", () => wb.setSheetProp(sheet, "watches", [{ row: 2, col: 0 }, { row: 0, col: 0 }]));
    wb.transact("Insert", () => wb.shift(sheet, "rows", 1, 2));
    expect(sheet.watches).toEqual([{ row: 4, col: 0 }, { row: 0, col: 0 }]);
    wb.transact("Delete", () => wb.shift(sheet, "rows", 0, -1));
    expect(sheet.watches).toEqual([{ row: 3, col: 0 }]);
    const copy = Workbook.fromJSON(wb.toJSON());
    expect(copy.sheets[0]!.watches).toEqual([{ row: 3, col: 0 }]);
  });
});
