// .xlsx and CSV: what other apps write reads in, and what FlowLabs writes reads back the same.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { key } from "./address";
import { applyFilter, chartData, chartSource, createTable, toggleFilter, uid } from "./features";
import { csvWorkbook, parseCsv, readXlsx, writeCsv, writeXlsx } from "./xlsx";
import { parseChartRef } from "./xlsxCharts";
import { unzip } from "./zip";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, Workbook, type ChartDef, type Sheet } from "./workbook";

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
