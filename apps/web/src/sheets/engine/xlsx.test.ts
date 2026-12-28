// .xlsx and CSV: what other apps write reads in, and what FlowLabs writes reads back the same.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { key } from "./address";
import { applyFilter, buildPivot, chartData, chartSource, createTable, toggleFilter, uid } from "./features";
import { insertSlicers, selectSlicer, slicerItems } from "./slicers";
import { insertSparklines, makeSparklines } from "./sparklines";
import { groupLines, outlineGroups, setCollapsed } from "./outline";
import { dataUrlBytes } from "./xlsxPictures";
import { csvWorkbook, parseCsv, readXlsx, writeCsv, writeXlsx } from "./xlsx";
import { parseChartRef } from "./xlsxCharts";
import { unzip, zip } from "./zip";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, Workbook, type ChartDef, type PivotDef, type Sheet, type SparklineGroup } from "./workbook";

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

describe("reading .xlsx", () => {
  it("reads a workbook made by openpyxl", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("openpyxl.xlsx")));
    expect(wb.sheets.map((s) => s.name)).toEqual(["Sales", "Lookup", "T"]);
    const [sales, lookup, t] = wb.sheets as [never, never, never];
    expect(wb.value(sales, 1, 3)).toBe(15);
    expect(wb.value(sales, 5, 3)).toBe(15 + 9 + 21);
    expect(wb.display(sales, 1, 4).text).toBe("2024-01-02");
    expect(wb.display(sales, 1, 2).text).toBe("$1.50");
    expect(wb.style(wb.sheets[0]!.cells.get(key(0, 0))!.s)).toMatchObject({ bold: true, color: "#ff0000", size: 14 });
    expect(wb.style(wb.sheets[0]!.cells.get(key(0, 1))!.s).fill).toBe("#ffff00");
    expect(wb.style(wb.sheets[0]!.cells.get(key(0, 2))!.s).bottom).toMatchObject({ style: "thick", color: "#0000ff" });
    expect(wb.style(wb.sheets[0]!.cells.get(key(0, 3))!.s)).toMatchObject({ h: "center", wrap: true });
    expect(wb.sheets[0]!.merges).toEqual([{ r1: 7, c1: 0, r2: 7, c2: 2 }]);
    expect(wb.sheets[0]!.freezeRows).toBe(1);
    expect(wb.sheets[0]!.freezeCols).toBe(1);
    expect(wb.sheets[0]!.colWidths.get(0)).toBe(145);
    expect(wb.sheets[0]!.rowHeights.get(0)).toBe(40);
    expect(wb.sheets[0]!.validations[0]).toMatchObject({ kind: "list", source: "Yes,No" });
    expect(wb.sheets[0]!.conditionals.map((c) => c.kind)).toEqual(["cell", "scale"]);
    expect(wb.value(lookup, 0, 0)).toBe(9);
    expect(wb.value(lookup, 1, 0)).toBe(7);
    expect(wb.value(lookup, 2, 0)).toBe("Tuesday");
    expect(wb.evaluateFormula(wb.sheets[1]!, "SUM(Units)")).toBe(21);
    expect(wb.sheets[2]!.tables[0]).toMatchObject({ name: "Scores", area: { r1: 0, c1: 0, r2: 2, c2: 1 } });
    expect(wb.value(t, 0, 3)).toBe(8);
  });
  it("reads a workbook made by LibreOffice", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("libreoffice.xlsx")));
    const s = wb.sheets[0]!;
    expect(wb.value(s, 0, 0)).toBe("a");
    expect(wb.value(s, 1, 1)).toBe(2);
    expect([wb.value(s, 1, 2), wb.value(s, 3, 2)]).toEqual([3, 11]);
  });
});

describe("writing .xlsx", () => {
  it("round-trips values, formulas, styles and features", async () => {
    const wb = new Workbook();
    const s = wb.sheets[0]!;
    wb.transact("fill", () => {
      wb.setInput(s, 0, 0, "Name");
      wb.setInput(s, 0, 1, "Amount");
      wb.setInput(s, 1, 0, "Ann");
      wb.setInput(s, 1, 1, "$1,234.50");
      wb.setInput(s, 2, 0, "Bob");
      wb.setInput(s, 2, 1, "12%");
      wb.setInput(s, 3, 1, "=SUM(B2:B3)");
      wb.setInput(s, 4, 1, "=XLOOKUP(\"Bob\",A2:A3,B2:B3)");
      wb.setInput(s, 5, 0, "=SORT(A2:A3,1,-1)");
      wb.setInput(s, 1, 2, "1/2/2024");
      wb.setInput(s, 2, 2, "TRUE");
      wb.setInput(s, 3, 2, "=1/0");
      wb.setStyle(s, { r1: 0, c1: 0, r2: 0, c2: 1 }, { bold: true, fill: "#ddebf7", bottom: { style: "thin" } });
      wb.merge(s, { r1: 8, c1: 0, r2: 8, c2: 2 });
      wb.setColWidth(s, [0], 150);
      wb.setSheetProp(s, "freezeRows", 1);
      wb.setSheetProp(s, "validations", [{ area: { r1: 1, c1: 3, r2: 20, c2: 3 }, kind: "list", source: "Low,High", allowBlank: true, dropdown: true }]);
      wb.setSheetProp(s, "conditionals", [{ id: uid(), area: { r1: 1, c1: 1, r2: 3, c2: 1 }, kind: "cell", op: ">", a: "100", style: { fill: "#ffc7ce" } }]);
      wb.defineName("Amounts", "Sheet1!$B$2:$B$3");
      const other = wb.addSheet("Two");
      wb.setInput(other, 0, 0, "=SUM(Amounts)");
    });
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes));
    const b = back.sheets[0]!;
    expect(back.value(b, 1, 1)).toBe(1234.5);
    expect(back.display(b, 1, 1).text).toBe("$1,234.50");
    expect(back.display(b, 2, 1).text).toBe("12%");
    expect(back.editText(b, 3, 1)).toBe("=SUM(B2:B3)");
    expect(back.value(b, 4, 1)).toBe(0.12);
    expect([back.value(b, 5, 0), back.value(b, 6, 0)]).toEqual(["Bob", "Ann"]);
    expect(back.display(b, 1, 2).text).toBe("1/2/2024");
    expect(back.value(b, 2, 2)).toBe(true);
    expect(String(back.value(b, 3, 2))).toBe("#DIV/0!");
    expect(back.style(b.cells.get(key(0, 0))!.s)).toMatchObject({ bold: true, fill: "#ddebf7" });
    expect(b.merges).toEqual([{ r1: 8, c1: 0, r2: 8, c2: 2 }]);
    expect(b.colWidths.get(0)).toBe(150);
    expect(b.freezeRows).toBe(1);
    expect(b.validations[0]).toMatchObject({ kind: "list", source: "Low,High" });
    expect(b.conditionals[0]).toMatchObject({ kind: "cell", op: ">", a: "100", style: { fill: "#ffc7ce" } });
    expect(back.value(back.sheets[1]!, 0, 0)).toBeCloseTo(1234.62);
  });
  it("keeps tables and filters", async () => {
    const wb = new Workbook();
    const s = wb.sheets[0]!;
    wb.transact("fill", () => [["Item", "Qty"], ["a", "1"], ["b", "2"]].forEach((r, i) => r.forEach((v, j) => wb.setInput(s, i, j, v))));
    createTable(wb, s, { r1: 0, c1: 0, r2: 2, c2: 1 }, true);
    wb.transact("f", () => wb.setInput(s, 0, 3, "=SUM(Table1[Qty])"));
    const back = Workbook.fromJSON(await readXlsx(await writeXlsx(wb)));
    expect(back.sheets[0]!.tables[0]?.name).toBe("Table1");
    expect(back.value(back.sheets[0]!, 0, 3)).toBe(3);
    const f = new Workbook();
    const fs = f.sheets[0]!;
    f.transact("fill", () => [["x"], ["1"], ["2"]].forEach((r, i) => f.setInput(fs, i, 0, r[0]!)));
    toggleFilter(f, fs, { r1: 0, c1: 0, r2: 2, c2: 0 });
    applyFilter(f, fs);
    expect((await readXlsx(await writeXlsx(f))).sheets[0]!.filter?.area).toEqual({ r1: 0, c1: 0, r2: 2, c2: 0 });
  });
});

describe("CSV", () => {
  it("reads and writes", () => {
    expect(parseCsv('a,b\n"x, y",2\r\n"say ""hi""",3\n')).toEqual([["a", "b"], ["x, y", "2"], ['say "hi"', "3"]]);
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    const wb = Workbook.fromJSON(csvWorkbook("data", "name,amount,day\nAnn,1.5,2024-01-02\nBob,2,2024-01-03\n"));
    const s = wb.sheets[0]!;
    expect(wb.value(s, 1, 1)).toBe(1.5);
    expect(wb.display(s, 1, 2).text).toBe("2024-01-02");
    expect(writeCsv(wb)).toBe("name,amount,day\r\nAnn,1.5,2024-01-02\r\nBob,2,2024-01-03");
  });
});

describe("charts in .xlsx", () => {
  const strip = (c: ChartDef) => ({ kind: c.kind, data: c.data, title: c.title, legend: c.legend, byRows: c.byRows ?? false, sheet: c.sheet, header: c.header, labels: c.labels });

  it("reads the charts openpyxl draws", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("charts.xlsx")));
    const [sales, summary, points] = wb.sheets as [Sheet, Sheet, Sheet];
    expect(sales.charts.map((c) => c.kind)).toEqual(["column", "line", "area"]);
    const [col, line, area] = sales.charts as [ChartDef, ChartDef, ChartDef];
    expect(strip(col)).toEqual({ kind: "column", data: { r1: 0, c1: 0, r2: 6, c2: 2 }, title: "Sales by month", legend: true, byRows: false, sheet: undefined, header: true, labels: true });
    expect(line.title).toBe("Trend");
    // no names: the block starts under the header row; no legend
    expect(area).toMatchObject({ data: { r1: 1, c1: 0, r2: 6, c2: 1 }, header: false, labels: true, legend: false });
    // anchored at E2: where column E and row 2 start on this sheet
    expect(col.x).toBe(4 * DEFAULT_COL_WIDTH);
    expect(col.y).toBe(DEFAULT_ROW_HEIGHT);
    expect(col.w).toBeGreaterThan(300);
    // charts on another sheet draw the Sales sheet's data
    expect(summary.charts.map((c) => [c.kind, c.sheet])).toEqual([["pie", sales.uid], ["stackedbar", sales.uid]]);
    expect(summary.charts[0]).toMatchObject({ title: "North by month", data: { r1: 0, c1: 0, r2: 6, c2: 1 } });
    const pie = chartData(wb, chartSource(wb, summary, summary.charts[0]!)!, summary.charts[0]!.data, false, summary.charts[0]);
    expect(pie.categories).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
    expect(pie.series.map((s) => [s.name, s.values[5]])).toEqual([["North", 210]]);
    // a scatter on a sheet whose name needs quotes: X from the first column
    const scatter = points.charts[0]!;
    expect(scatter).toMatchObject({ kind: "scatter", title: "Price and units", data: { r1: 0, c1: 0, r2: 6, c2: 1 }, labels: true });
    expect(chartData(wb, points, scatter.data, false, { ...scatter, scatter: true }).xs).toEqual([1.5, 2, 2.5, 3, 3.5, 4]);
  });

  it("writes charts that read back the same", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("charts.xlsx")));
    const again = Workbook.fromJSON(await readXlsx(await writeXlsx(wb)));
    wb.sheets.forEach((sheet, i) => {
      const other = again.sheets[i]!;
      expect(other.charts.map(strip)).toEqual(sheet.charts.map(strip));
      other.charts.forEach((c, k) => {
        const was = sheet.charts[k]!;
        for (const side of ["x", "y", "w", "h"] as const) expect(Math.abs(c[side] - was[side])).toBeLessThanOrEqual(1);
      });
    });
  });

  it("writes the parts other programs need", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.renameSheet(sheet, "Q1 & Q2");
    [["Region", "Sales", "Profit"], ["East", 10, 2], ["West", 20, 5.5], ["North", null, 1]].forEach((row, r) => row.forEach((v, c) => v !== null && wb.setInput(sheet, r, c, String(v))));
    wb.setSheetProp(sheet, "charts", [
      { id: uid(), kind: "stacked", data: { r1: 0, c1: 0, r2: 3, c2: 2 }, title: "Totals <by> region", x: 400, y: 30, w: 480, h: 300, legend: true },
      { id: uid(), kind: "doughnut", data: { r1: 0, c1: 0, r2: 3, c2: 1 }, title: "", x: 400, y: 360, w: 300, h: 240, legend: false },
    ]);
    const files = await unzip(await writeXlsx(wb));
    const text = (path: string) => new TextDecoder().decode(files.get(path)!);
    expect(text("[Content_Types].xml")).toContain('PartName="/xl/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"');
    expect(text("[Content_Types].xml")).toContain('PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"');
    expect(text("xl/worksheets/sheet1.xml")).toContain('<drawing r:id="rIdD1"/>');
    expect(text("xl/worksheets/_rels/sheet1.xml.rels")).toContain('Target="../drawings/drawing1.xml"');
    expect(text("xl/drawings/_rels/drawing1.xml.rels")).toContain('Target="../charts/chart1.xml"');
    const bar = text("xl/charts/chart1.xml");
    expect(bar).toContain("<c:f>'Q1 &amp; Q2'!$B$2:$B$4</c:f>");
    expect(bar).toContain("<c:f>'Q1 &amp; Q2'!$A$2:$A$4</c:f>");
    expect(bar).toContain('<c:grouping val="stacked"/>');
    expect(bar).toContain("Totals &lt;by&gt; region");
    // cached values, with the empty cell left out
    expect(bar).toContain('<c:ptCount val="3"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numCache>');
    expect(text("xl/charts/chart2.xml")).toContain("<c:doughnutChart>");
    expect(text("xl/charts/chart2.xml")).not.toContain("<c:legend>");
    // every part is well-formed: each opened element is closed
    for (const path of ["xl/charts/chart1.xml", "xl/charts/chart2.xml", "xl/drawings/drawing1.xml"]) {
      const body = text(path).replace(/<\?xml[^>]*\?>/, "");
      const open = (body.match(/<[a-zA-Z][^>]*[^/]>/g) ?? []).length;
      const close = (body.match(/<\/[^>]+>/g) ?? []).length;
      expect(open).toBe(close);
    }
  });

  it("leaves out a chart whose data sheet is gone, and reads none from a file without", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.setSheetProp(sheet, "charts", [{ id: uid(), kind: "column", data: { r1: 0, c1: 0, r2: 3, c2: 1 }, title: "", x: 0, y: 0, w: 300, h: 200, legend: true, sheet: 99 }]);
    const files = await unzip(await writeXlsx(wb));
    expect([...files.keys()].some((p) => p.includes("chart"))).toBe(false);
    expect((await readXlsx(fixture("openpyxl.xlsx"))).sheets.every((s) => !s.charts)).toBe(true);
  });

  it("reads chart references as Excel writes them", () => {
    expect(parseChartRef("Sheet1!$B$2:$B$9")).toEqual({ sheet: "Sheet1", area: { r1: 1, c1: 1, r2: 8, c2: 1 } });
    expect(parseChartRef("'It''s, mine'!$A$1")).toEqual({ sheet: "It's, mine", area: { r1: 0, c1: 0, r2: 0, c2: 0 } });
    expect(parseChartRef("(Sheet1!$B$2:$B$3,Sheet1!$B$5:$B$6)")).toEqual({ sheet: "Sheet1", area: { r1: 1, c1: 1, r2: 2, c2: 1 } });
    expect(parseChartRef("[1]Other!$A$1")).toBeNull();
    expect(parseChartRef("{1,2,3}")).toBeNull();
  });

  it("charts follow rows inserted on their data's sheet", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("charts.xlsx")));
    const [sales, summary] = wb.sheets as [Sheet, Sheet];
    wb.shift(sales, "rows", 0, 2);
    expect(summary.charts[0]!.data).toEqual({ r1: 2, c1: 0, r2: 8, c2: 1 });
    expect(sales.charts[0]!.data).toEqual({ r1: 2, c1: 0, r2: 8, c2: 2 });
    wb.shift(summary, "rows", 0, 5);
    expect(summary.charts[0]!.data).toEqual({ r1: 2, c1: 0, r2: 8, c2: 1 });
  });
});

/** Whether every element in some XML is closed, in order (well-formed, as far as tags go). */
function nested(xml: string): boolean {
  const open: string[] = [];
  for (const m of xml.replace(/<\?[^>]*\?>/g, "").matchAll(/<(\/?)([^\s/>]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (!m[1]) open.push(m[2]!);
    else if (open.pop() !== m[2]) return false;
  }
  return open.length === 0;
}

const strip = <T extends { id: string }>(list: T[] | undefined) => (list ?? []).map(({ id: _id, ...rest }) => rest);
const text = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path));

describe("sparklines in .xlsx", () => {
  it("reads the sparklines XlsxWriter writes (as Excel writes them)", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("sparklines.xlsx")));
    const [sales, summary] = wb.sheets as [Sheet, Sheet];
    const byRow = new Map(sales.sparklines.map((g) => [g.items[0]!.row, g]));
    expect(byRow.get(1)).toMatchObject({ kind: "line", markers: true, high: true, low: true, color: "#254061", highColor: "#4f81bd", items: [{ row: 1, col: 7, data: { r1: 1, r2: 1, c1: 1, c2: 6 } }] });
    expect(byRow.get(2)).toMatchObject({ kind: "column", first: true, last: true, color: "#c00000" });
    expect(byRow.get(3)).toMatchObject({ kind: "winloss", negative: true, axis: true });
    expect(byRow.get(4)).toMatchObject({ kind: "line", empty: "span", min: 0, max: "group", weight: 2.25 });
    expect(byRow.get(1)!.empty).toBeUndefined(); // "gap"
    // one group of three on the Summary sheet, drawing the Sales sheet's rows
    expect(summary.sparklines.length).toBe(1);
    expect(summary.sparklines[0]!.items.map((it) => [it.row, it.col, it.data.r1, it.sheet])).toEqual([[1, 1, 1, sales.uid], [2, 1, 2, sales.uid], [3, 1, 3, sales.uid]]);
    expect(summary.sparklines[0]!.color).toBe("#e46c0a");
  });

  it("writes them back the same, with their data on other sheets", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("sparklines.xlsx")));
    wb.renameSheet(wb.sheets[0]!, "Q1 & Q2");
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes));
    expect(back.sheets.map((s) => strip(s.sparklines))).toEqual(wb.sheets.map((s) => strip(s.sparklines)));
    const xml = text(await unzip(bytes), "xl/worksheets/sheet2.xml");
    expect(xml).toContain('<ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}">');
    expect(xml).toContain("<xm:f>'Q1 &amp; Q2'!B2:G2</xm:f><xm:sqref>B2</xm:sqref>");
    expect(xml.indexOf("<extLst>")).toBeGreaterThan(xml.indexOf("</sheetData>"));
    const sales = text(await unzip(bytes), "xl/worksheets/sheet1.xml");
    expect(sales).toContain('type="stacked"');
    expect(sales).toContain('manualMin="0" minAxisType="custom"');
    expect(sales).toContain('maxAxisType="group"');
  });

  it("writes the ones made in FlowLabs", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.transact("set", () => [[1, 5, 3], [4, -2, 6]].forEach((r, i) => r.forEach((v, j) => wb.setInput(sheet, i, j, String(v)))));
    const g = makeSparklines("column", sheet, { r1: 0, r2: 1, c1: 0, c2: 2 }, sheet, { r1: 0, r2: 1, c1: 3, c2: 3 });
    const made: SparklineGroup = { ...g, negative: true, axis: true, high: true, highColor: "#00aa00" };
    insertSparklines(wb, sheet, made);
    const back = Workbook.fromJSON(await readXlsx(await writeXlsx(wb)));
    // an axis with no colour is written as Excel's default, black
    expect(strip(back.sheets[0]!.sparklines)).toEqual(strip([{ ...made, axisColor: "#000000" }]));
  });
});

describe("slicers in .xlsx", () => {
  it("reads the table slicers excelize writes", async () => {
    const json = await readXlsx(fixture("slicers.xlsx"));
    const wb = Workbook.fromJSON(json);
    const sheet = wb.sheets[0]!;
    expect(sheet.slicers.map((s) => [s.source, s.column, s.index, s.caption, s.sort, s.x, s.y])).toEqual([
      [{ table: "Sales" }, "Region", 0, "Region", undefined, 4 * DEFAULT_COL_WIDTH, 0],
      [{ table: "Sales" }, "Product", 1, "Pick a product", "desc", 4 * DEFAULT_COL_WIDTH, 14 * DEFAULT_ROW_HEIGHT],
    ]);
    // the cache's defined names are Excel's bookkeeping, not names for formulas
    expect(json.names).toEqual([]);
    const items = slicerItems(wb, sheet.slicers[0]!);
    expect(typeof items !== "string" && items.items.map((x) => x.label)).toEqual(["East", "North", "West"]);
    // TableStyleMedium2 is Excel's default blue, and a blue table comes back blue
    expect(sheet.tables[0]!.style).toBe("blue");
    for (const style of ["blue", "orange", "grey", "plain", "green", "purple"]) {
      const t = new Workbook();
      t.transact("set", () => t.setInput(t.sheets[0]!, 0, 0, "A"));
      t.transact("style", () => t.setSheetProp(t.sheets[0]!, "tables", [{ name: "T", area: { r1: 0, c1: 0, r2: 1, c2: 0 }, style, banded: true, totals: false, header: true }]));
      expect((await readXlsx(await writeXlsx(t))).sheets[0]!.tables![0]!.style).toBe(style);
    }
  });

  it("writes slicers that read back with their selection", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    const rows = [["Region", "Product", "Units"], ["East", "Tea", 10], ["West", "Coffee", 4], ["East", "Coffee", 7], ["North", "Tea", 3]];
    wb.transact("set", () => rows.forEach((r, i) => r.forEach((v, j) => wb.setInput(sheet, i, j, String(v)))));
    const table = createTable(wb, sheet, { r1: 0, c1: 0, r2: 4, c2: 2 }, true);
    const [region, product] = insertSlicers(wb, sheet, { table: table.name }, ["Region", "Product", "Units"], [0, 1], { x: 320, y: 10 });
    wb.transact("look", () => wb.setSheetProp(sheet, "slicers", sheet.slicers.map((s) => (s.id === product!.id ? { ...s, sort: "desc" as const, columns: 2, caption: "What & which" } : s))));
    selectSlicer(wb, region!, ["East", "North"]);
    // a PivotTable's slicer is not kept: FlowLabs does not keep PivotTables in .xlsx
    const p: PivotDef = { id: uid(), source: { sheet: sheet.uid, area: { r1: 0, c1: 0, r2: 4, c2: 2 } }, row: 0, col: 10, rows: [0], cols: [], values: [{ col: 2, fn: "sum" }], filters: [], totals: true };
    buildPivot(wb, sheet, p);
    insertSlicers(wb, sheet, { pivot: p.id, sheet: sheet.uid }, ["Region"], [0], { x: 0, y: 400 });
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes));
    const got = back.sheets[0]!;
    expect(got.slicers.map((s) => [s.caption, s.column, s.index, s.sort, s.columns])).toEqual([["Region", "Region", 0, undefined, undefined], ["What & which", "Product", 1, "desc", 2]]);
    for (const [i, s] of got.slicers.entries()) {
      const was = sheet.slicers[i]!;
      expect(Math.abs(s.x - was.x) + Math.abs(s.y - was.y) + Math.abs(s.w - was.w) + Math.abs(s.h - was.h)).toBeLessThan(4);
    }
    expect(got.filter!.columns[0]).toEqual({ values: ["East", "North"] });
    expect([...got.filterHidden]).toEqual([2]);
    expect(got.hiddenRows.size).toBe(0);
    const items = slicerItems(back, got.slicers[0]!);
    expect(typeof items !== "string" && items.items.map((x) => `${x.label}${x.selected ? "*" : ""}`)).toEqual(["East*", "North*", "West"]);

    const files = await unzip(bytes);
    expect([...files.keys()].filter((f) => /slicer/i.test(f)).sort()).toEqual(["xl/slicerCaches/slicerCache1.xml", "xl/slicerCaches/slicerCache2.xml", "xl/slicers/slicer1.xml"]);
    const types = text(files, "[Content_Types].xml");
    expect(types).toContain('<Override PartName="/xl/slicers/slicer1.xml" ContentType="application/vnd.ms-excel.slicer+xml"/>');
    expect(types).toContain('<Override PartName="/xl/slicerCaches/slicerCache2.xml" ContentType="application/vnd.ms-excel.slicerCache+xml"/>');
    const book = text(files, "xl/workbook.xml");
    expect(book).toContain('<definedName name="Slicer_Region">#N/A</definedName>');
    expect(book).toContain('<ext xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main" uri="{46BE6895-7355-4a93-B00E-2C351335B9C9}"><x15:slicerCaches xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:slicerCache r:id="rIdC1"/><x14:slicerCache r:id="rIdC2"/></x15:slicerCaches></ext>');
    expect(text(files, "xl/_rels/workbook.xml.rels")).toContain('Type="http://schemas.microsoft.com/office/2007/relationships/slicerCache" Target="slicerCaches/slicerCache1.xml"');
    expect(text(files, "xl/slicerCaches/slicerCache2.xml")).toContain('<x15:tableSlicerCache tableId="1" column="2" sortOrder="descending"/>');
    expect(text(files, "xl/slicers/slicer1.xml")).toContain('caption="What &amp; which" columnCount="2"');
    const sheetXml = text(files, "xl/worksheets/sheet1.xml");
    expect(sheetXml).toContain('<x14:slicerList xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:slicer r:id="rIdS1"/></x14:slicerList>');
    expect(text(files, "xl/worksheets/_rels/sheet1.xml.rels")).toContain('Type="http://schemas.microsoft.com/office/2007/relationships/slicer" Target="../slicers/slicer1.xml"');
    const drawing = text(files, "xl/drawings/drawing1.xml");
    expect(drawing.match(/<sle:slicer /g)?.length).toBe(2);
    expect(drawing).toContain('<mc:Choice xmlns:sle15="http://schemas.microsoft.com/office/drawing/2012/slicer" Requires="sle15">');
    expect(text(files, "xl/tables/table1.xml")).toContain('<autoFilter ref="A1:C5"><filterColumn colId="0"><filters><filter val="East"/><filter val="North"/></filters></filterColumn></autoFilter>');
    // every part is well-formed XML
    for (const [name, data] of files) if (/\.(xml|rels)$/.test(name)) expect(nested(new TextDecoder().decode(data)), name).toBe(true);
  });

  it("keeps a filter's values, and a totals row out of the table's filter", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    const rows = [["Name", "Kind"], ["a", "x"], ["b", ""], ["c", "y"]];
    wb.transact("set", () => rows.forEach((r, i) => r.forEach((v, j) => v !== "" && wb.setInput(sheet, i, j, String(v)))));
    toggleFilter(wb, sheet, { r1: 0, c1: 0, r2: 3, c2: 1 });
    wb.transact("f", () => wb.setSheetProp(sheet, "filter", { ...sheet.filter!, columns: { 1: { values: ["x", ""] } } }));
    applyFilter(wb, sheet);
    const back = Workbook.fromJSON(await readXlsx(await writeXlsx(wb))).sheets[0]!;
    expect(back.filter!.columns[1]).toEqual({ values: ["x", ""] });
    expect([...back.filterHidden]).toEqual([3]);
    const t = new Workbook();
    const s2 = t.sheets[0]!;
    t.transact("set", () => rows.forEach((r, i) => r.forEach((v, j) => t.setInput(s2, i, j, String(v || "z")))));
    const table = createTable(t, s2, { r1: 0, c1: 0, r2: 3, c2: 1 }, true);
    t.transact("totals", () => t.setSheetProp(s2, "tables", [{ ...table, totals: true }]));
    expect(text(await unzip(await writeXlsx(t)), "xl/tables/table1.xml")).toContain('<autoFilter ref="A1:B3">');
  });
});

describe("filters in Excel files", () => {
  it("keeps rows hidden by hand or by filters it can't read, and skips date filters", async () => {
    const row = (r: number, region: string, date: number, hidden = false) => `<row r="${r}"${hidden ? ' hidden="1"' : ""}><c r="A${r}" t="inlineStr"><is><t>${region}</t></is></c><c r="B${r}"><v>${date}</v></c></row>`;
    const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${row(1, "Region", 0)}${row(2, "East", 45292)}${row(3, "West", 45293, true)}${row(4, "East", 45294, true)}${row(5, "North", 45658)}</sheetData>` +
      `<autoFilter ref="A1:B5"><filterColumn colId="0"><filters><filter val="East"/><filter val="North"/></filters></filterColumn><filterColumn colId="1"><filters><dateGroupItem year="2024" dateTimeGrouping="year"/></filters></filterColumn></autoFilter></worksheet>`;
    const bytes = await zip([
      ["xl/workbook.xml", '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
      ["xl/worksheets/sheet1.xml", sheetXml],
    ]);
    const s = (await readXlsx(bytes)).sheets[0]!;
    // the list of regions is read; the year filter is not (it would have kept nothing)
    expect(s.filter!.columns).toEqual({ 0: { values: ["East", "North"] } });
    // row 3 (West) fails the list: the filter's. Row 4 (East) passes it: hidden some other way
    expect(s.filterHidden).toEqual([2]);
    expect(s.hiddenRows).toEqual([3]);
  });

  it("decides by the results the file keeps for formulas, and leaves a row it can't tell hidden", async () => {
    const f = (r: number, formula: string, v: string | null, t = "str") => `<c r="A${r}"${v !== null ? ` t="${t}"` : ""}><f>${formula}</f>${v !== null ? `<v>${v}</v>` : ""}</c>`;
    const sheetXml = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><outlinePr summaryBelow="0"/></sheetPr><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Region</t></is></c></row>` +
      `<row r="2" hidden="1">${f(2, '"W"&amp;"est"', "West")}</row><row r="3" hidden="1">${f(3, '"E"&amp;"ast"', "East")}</row><row r="4" hidden="1">${f(4, "1/0", "#DIV/0!", "e")}</row><row r="5" hidden="1">${f(5, "NOW()", null)}</row>` +
      `<row r="6" collapsed="1"/><row r="7" outlineLevel="1" hidden="1"/><row r="8" outlineLevel="1" hidden="1"/></sheetData>` +
      `<autoFilter ref="A1:A5"><filterColumn colId="0"><filters><filter val="East"/></filters></filterColumn></autoFilter></worksheet>`;
    const bytes = await zip([
      ["xl/workbook.xml", '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
      ["xl/worksheets/sheet1.xml", sheetXml],
    ]);
    const s = (await readXlsx(bytes)).sheets[0]!;
    // West and #DIV/0! fail the list; East passes (hidden by hand); NOW() has no result to go by
    expect(s.filterHidden).toEqual([1, 3]);
    expect(s.hiddenRows).toEqual([2, 4, 6, 7]);
    // the summary row was above its group (row 6 for rows 7-8): FlowLabs keeps it below (row 9)
    const wb = Workbook.fromJSON({ ...(await readXlsx(bytes)) });
    expect(outlineGroups(wb.sheets[0]!, "rows")).toEqual([{ start: 6, end: 7, level: 1, summary: 8, collapsed: true }]);
  });

  it("anchors pictures past filtered rows, and keeps WebP pictures", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.transact("set", () => ["H", "a", "b", "c"].forEach((v, i) => wb.setInput(sheet, i, 0, v)));
    toggleFilter(wb, sheet, { r1: 0, c1: 0, r2: 3, c2: 0 });
    wb.transact("f", () => wb.setSheetProp(sheet, "filter", { ...sheet.filter!, columns: { 0: { values: ["c"] } } }));
    applyFilter(wb, sheet);
    // rows 2 and 3 are filtered out: row 5 starts 2 rows (48 pixels) down
    const webp = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";
    wb.transact("pic", () => wb.setSheetProp(sheet, "pictures", [{ id: "p", src: webp, name: "W", x: 0, y: 2 * DEFAULT_ROW_HEIGHT, w: 20, h: 20 }]));
    const bytes = await writeXlsx(wb);
    const drawing = text(await unzip(bytes), "xl/drawings/drawing1.xml");
    expect(drawing).toContain("<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row>");
    expect(text(await unzip(bytes), "[Content_Types].xml")).toContain('<Default Extension="webp" ContentType="image/webp"/>');
    const back = Workbook.fromJSON(await readXlsx(bytes)).sheets[0]!;
    expect(back.pictures.map((p) => [p.src, p.y])).toEqual([[webp, 2 * DEFAULT_ROW_HEIGHT]]);
  });
});

describe("pictures and grouped rows in .xlsx", () => {
  it("reads XlsxWriter's picture and outline (as Excel writes them)", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("pictures-outline.xlsx")));
    const sheet = wb.sheets[0]!;
    expect(outlineGroups(sheet, "rows").map((g) => [g.level, g.start, g.end, g.summary, g.collapsed])).toEqual([
      [1, 1, 3, 4, false],
      [1, 5, 5, 6, true],
      [2, 1, 2, 3, true],
    ]);
    expect([...sheet.hiddenRows].sort()).toEqual([1, 2, 5]);
    expect(outlineGroups(sheet, "cols").map((g) => [g.start, g.end, g.summary, g.collapsed])).toEqual([[1, 2, 3, true]]);
    expect(sheet.pictures.length).toBe(1);
    const pic = sheet.pictures[0]!;
    // at F2 and 4,2 pixels in: A (96) + B and C (hidden) + D (80) + E (96) + 4; its own size, 80×40
    expect([pic.alt, pic.x, pic.y, pic.w, pic.h]).toEqual(["The orange logo", DEFAULT_COL_WIDTH + 80 + DEFAULT_COL_WIDTH + 4, DEFAULT_ROW_HEIGHT + 2, 80, 40]);
    expect(pic.src.startsWith("data:image/png;base64,iVBOR")).toBe(true);
  });

  it("writes them back the same", async () => {
    const wb = Workbook.fromJSON(await readXlsx(fixture("pictures-outline.xlsx")));
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes)).sheets[0]!;
    const sheet = wb.sheets[0]!;
    expect(outlineGroups(back, "rows")).toEqual(outlineGroups(sheet, "rows"));
    expect(outlineGroups(back, "cols")).toEqual(outlineGroups(sheet, "cols"));
    expect([...back.hiddenRows].sort()).toEqual([...sheet.hiddenRows].sort());
    expect(strip(back.pictures).map((p) => ({ ...p, x: Math.round(p.x), y: Math.round(p.y) }))).toEqual(strip(sheet.pictures));
    const files = await unzip(bytes);
    const xml = text(files, "xl/worksheets/sheet1.xml");
    expect(xml).toContain('outlineLevelRow="2" outlineLevelCol="1"');
    expect(xml).toMatch(/<row r="4"[^>]* outlineLevel="1" collapsed="1">/);
    expect(xml).toMatch(/<col min="4" max="4"[^>]* collapsed="1"\/>/);
    expect([...files.keys()].filter((f) => f.startsWith("xl/media/"))).toEqual(["xl/media/image1.png"]);
    expect(text(files, "[Content_Types].xml")).toContain('<Default Extension="png" ContentType="image/png"/>');
    const drawing = text(files, "xl/drawings/drawing1.xml");
    expect(drawing).toContain('<a:blip r:embed="rIdI1"/>');
    expect(drawing).toContain('descr="The orange logo"');
    expect(text(files, "xl/drawings/_rels/drawing1.xml.rels")).toContain('Target="../media/image1.png"');
  });

  it("writes pictures and groups made in FlowLabs, next to a chart", async () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.transact("set", () => [[1, 2], [3, 4], [5, 6]].forEach((r, i) => r.forEach((v, j) => wb.setInput(sheet, i, j, String(v)))));
    groupLines(wb, sheet, "rows", 0, 1);
    setCollapsed(wb, sheet, "rows", outlineGroups(sheet, "rows")[0]!, true);
    const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=";
    wb.transact("pic", () => wb.setSheetProp(sheet, "pictures", [{ id: "p", src: gif, name: "Dot", x: 300, y: 48, w: 30, h: 30 }]));
    wb.transact("chart", () => wb.setSheetProp(sheet, "charts", [{ id: "c", kind: "column", data: { r1: 0, r2: 2, c1: 0, c2: 1 }, title: "T", x: 0, y: 100, w: 300, h: 200, legend: true } as ChartDef]));
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes)).sheets[0]!;
    expect(back.pictures.map((p) => [p.name, p.src, Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h)])).toEqual([["Dot", gif, 300, 48, 30, 30]]);
    expect(back.charts.length).toBe(1);
    expect(outlineGroups(back, "rows")).toEqual([{ start: 0, end: 1, level: 1, summary: 2, collapsed: true }]);
    expect([...back.hiddenRows].sort()).toEqual([0, 1]);
    // the chart and the picture share one drawing, with an id each
    const files = await unzip(bytes);
    const rels = text(files, "xl/drawings/_rels/drawing1.xml.rels");
    expect(rels).toContain("relationships/chart");
    expect(rels).toContain("relationships/image");
    expect(dataUrlBytes(gif)!.bytes.length).toBe(files.get("xl/media/image1.gif")!.length);
  });
});
