# Sheets

**Sheets** are spreadsheets inside FlowLabs. They work like Excel: the same formulas, number
formats, shortcuts and data tools, and they open and save Excel's `.xlsx` files. Use a sheet to
tidy data, add calculated columns, summarize with a PivotTable or chart, then save the table as a
dataset and train a model on it.

Open the page with **Sheets** in the top bar. Each project also has a sheet: **Analyze → Sheet**
copies the project's data into one.

## Start a workbook

- **New workbook** opens one empty sheet.
- **Open a file** reads an Excel workbook (`.xlsx`) or a CSV file into a new workbook.
- **Open a dataset** copies a dataset into a workbook, with its header row bold and frozen. The
  dataset itself does not change. A sheet holds about two million cells; bigger datasets open with
  their first rows.

Workbooks save themselves a moment after each change. The name at the top left renames the
workbook; the arrow beside it goes back to the list.

## Type and move

Click a cell and type. **Enter** keeps the value and moves down; **Tab** moves right. After a row
typed with Tab, Enter goes back to the column you started in, one row down, as in Excel.

- Numbers can be typed as `1,234.5`, `12%`, `$5` or `1e3`; dates as `1/2/2024`, `2024-01-02` or
  `Jan 2, 2024`; times as `10:30` or `6 PM`. The cell takes a matching format.
- Start with an apostrophe (`'007`) to keep a number as text.
- **F2** edits the cell in place; **Alt+Enter** starts a new line in it.
- **Ctrl+arrow** jumps to the edge of the data; add **Shift** to select up to there.
- Click a column letter or row number to select it; drag across headers to select several.

On a Mac, use **⌘** wherever this page says **Ctrl**.

## Formulas

Start with `=`. FlowLabs calculates about 400 of Excel's functions the way Excel does, including:

| Kind | Examples |
| --- | --- |
| Math | `SUM`, `SUMIFS`, `SUMPRODUCT`, `ROUND`, `MOD`, `SUBTOTAL`, `AGGREGATE` |
| Statistics | `AVERAGE`, `COUNTIFS`, `MEDIAN`, `STDEV.S`, `PERCENTILE.INC`, `RANK.EQ`, `CORREL`, `FORECAST.LINEAR`, `NORM.DIST`, `T.TEST` |
| Lookup | `XLOOKUP`, `VLOOKUP`, `INDEX`, `MATCH`, `XMATCH`, `OFFSET`, `INDIRECT` |
| Logic | `IF`, `IFS`, `IFERROR`, `SWITCH`, `AND`, `OR`, `LET`, `LAMBDA`, `MAP`, `REDUCE` |
| Text | `TEXT`, `LEFT`, `MID`, `TEXTJOIN`, `TEXTSPLIT`, `TEXTBEFORE`, `SUBSTITUTE`, `REGEXEXTRACT` |
| Dates | `DATE`, `TODAY`, `EDATE`, `EOMONTH`, `DATEDIF`, `NETWORKDAYS`, `WORKDAY` |
| Finance | `PMT`, `FV`, `NPV`, `IRR`, `XIRR`, `RATE`, `SLN`, `DDB` |
| Dynamic arrays | `FILTER`, `SORT`, `SORTBY`, `UNIQUE`, `SEQUENCE`, `VSTACK`, `TAKE`, `GROUPBY` |

The full list is under the **fx** button beside the formula bar, by category, with what each one
takes and does.

- While you type, suggestions show matching functions; **Tab** picks one. A hint shows which
  argument you are on.
- Click cells (or use the arrow keys) while typing a formula to put their references in. Each
  reference gets a colour, in the formula and on the grid.
- **F4** cycles a reference through `A1`, `$A$1`, `A$1` and `$A1`.
- A formula that gives several values **spills** into the cells beside it (a dashed edge shows
  the area). If something is in the way it shows `#SPILL!` until you clear it.
- Refer to other sheets as `Sheet2!A1` (quote names with spaces: `'My data'!A1`).
- Name a cell or range: select it, type a name in the box at the left of the formula bar and press
  Enter. Then `=SUM(Sales)` works anywhere. **Insert → Names** lists names; a name holding a
  `LAMBDA` is a function of your own.
- Circular references show 0, as in Excel, and the bar at the bottom names the cell.

Formulas move as Excel's do: copying or filling them shifts their relative references, inserting
rows and columns moves the references that point past them, and deleting cells a formula uses turns
that part into `#REF!`.

## Copy, fill and paste

- **Ctrl+C**, **Ctrl+X**, **Ctrl+V**. Pasting from Excel, Google Sheets or a web page keeps the
  rows and columns. A cut moves the cells when you paste.
- **Ctrl+Alt+V** is Paste Special: values, formulas, formats, transposed, or skipping blanks.
- Drag the small square at the corner of the selection (the fill handle) to continue a series:
  1, 2, 3…; Jan, Feb, Mar…; Mon, Tue…; Q1, Q2…; Item 1, Item 2…; dates by day. Hold **Ctrl** to copy
  instead. Double-click it to fill down as far as the column beside has data.
- **Ctrl+D** and **Ctrl+R** fill down and right.
- **Ctrl+Enter** puts what you typed in every selected cell.

## Format

The toolbar has fonts, sizes, bold, italic, underline, strikethrough, text and fill colours,
borders, alignment, wrap text, merge cells and number formats. **Ctrl+1** opens Format Cells, which
takes any Excel number format code, such as `#,##0.00`, `0.0%`, `"$"#,##0;[Red]-"$"#,##0`,
`yyyy-mm-dd` or `[h]:mm`.

Shortcuts: **Ctrl+B/I/U**, **Ctrl+5** (strikethrough), **Ctrl+Shift+$** (currency), **%**
(percent), **!** (number), **#** (date), **@** (time), **^** (scientific), **~** (General),
**Ctrl+Shift+&** (outline border), **Ctrl+Shift+_** (no borders). **F4** repeats the last format.

**Format Painter** (the brush beside the clipboard menu) gives other cells the look of the selected
ones: click it, then select the cells to paint. Double-click it to paint several places, and press
**Esc** when done. It copies fonts, fills, borders, number formats, merged cells and conditional
formats (and the widths or heights of whole columns or rows), repeating the pattern over a bigger
selection. Values and formulas stay as they are.

Rows and columns: drag a header's edge to resize, double-click it to fit the contents. Freeze the
top rows or first columns from the rows-and-columns menu. **Ctrl+9** and **Ctrl+0** hide rows and
columns; **Ctrl+Shift+9** and **Ctrl+Shift+0** show them again.

## Data tools

From the **Data** menu:

- **Sort** by several columns, each A to Z or Z to A, by cell or font colour, or by month and day
  names; left to right too. A header row stays put.
- **Filter** (**Ctrl+Shift+L**) puts a button on each header. Choose values from a list (with
  search), or a condition (greater than, between, contains, begins with…), or the top 10 items or
  percent. `SUBTOTAL` leaves out the rows a filter hides.
- **Format as table** (**Ctrl+T**) bands the rows, adds filter buttons and names the table.
  Formulas can use its columns by name: `=SUM(Table1[Sales])`, and `=[@Units]*[@Price]` in the
  table. A formula typed into an empty column fills the whole column; typing just under or beside
  the table makes it grow.
- **PivotTable** summarizes a table: pick fields for rows, columns, values (sum, count, average,
  max, min, distinct count) and filters in the pane on the right. Refresh it after the data
  changes.
- **Chart** (**Alt+F1**): column, stacked column, bar, stacked bar, line, area, pie, doughnut and
  scatter, floating over the sheet and redrawn as the cells change. Drag to move, drag the corner
  to resize, double-click to edit, Delete to remove. The data can be on another sheet: type
  `Data!A1:C13` (or `'Sales 2025'!A1:C13`) as its range. FlowLabs works out whether the first row
  holds the series' names and the first column the labels (a scatter's X values); the two boxes in
  the chart's window change that when it guesses wrong.
- **Sparklines**: small charts inside cells, one for each row of numbers (or each column). Select
  the numbers and choose **Data → Sparklines…**: FlowLabs suggests the column beside them. Lines,
  columns, or win/loss (up for a gain, down for a loss). Mark the high, low, first, last or
  negative points, show an axis at zero, give every sparkline the same scale (or set its lowest
  and highest values), and choose what empty cells do: leave a gap, count as zero, or join the
  line. Click a sparkline's cell and choose **Data → Edit sparklines…** to change or clear them.
  The data can be on another sheet, and hidden rows are left out unless you ask for them.
- **Slicers**: buttons that filter a table or a PivotTable by one column's values. Click a cell in
  the table (or PivotTable), choose **Data → Slicer…** and tick the columns. Click a button to
  show only that value; **Ctrl**+click, or turn on **Multi-Select** (the tick at the top), to pick
  more; **Clear filter** (the ×) shows everything again. Values that no row has with the other
  filters show dimmed, at the end. A table's slicer is its filter: the filter button in its header
  shows the same choice. Drag a slicer to move it, drag its corner to resize, double-click its
  header for settings (its header text, buttons side by side, order, hiding values with no data),
  and press **Delete** to remove it, which clears its filter too.
- **Pictures**: **Data → Picture…** puts a PNG, JPEG, GIF, WebP, BMP or SVG picture at the selected
  cell, or paste one (a screenshot, say) with **Ctrl+V**. Drag it to move, drag its corner to resize
  (it keeps its shape), **Delete** to remove. Pictures up to 10 MB; very large ones are scaled down
  to 2,400 pixels on their longest side.
- **Group rows and columns** (the outline): select some rows and press **Shift+Alt+→** (or
  **Data → Group rows**, **Group columns**); **Shift+Alt+←** ungroups. A − button on the row just
  below the group (the column just right of it) collapses it, + shows it again. Groups go seven
  levels deep: the numbered buttons in the top-left corner show only level 1, 2 and so on, and the
  last shows everything. **Data → Clear outline** removes the groups.
- **Subtotal** (**Data → Subtotal…**): click in a list sorted by a column (say Region), choose that
  column, a function (Sum, Count, Average, Max, Min…) and the columns to total. FlowLabs adds a row
  under each region (`East Total`, with `=SUBTOTAL(9,C2:C4)`), a grand total under the list, and
  groups the rows: the corner's **2** shows only the totals, **1** only the grand total. Run it
  again on another column with **Replace current subtotals** unticked to put subtotals inside the
  ones there; **Remove all** takes them out again.
- **Goal Seek** (**Data → Goal Seek…**): the number for one cell that makes a formula give the
  value you want. Say B4 holds `=-PMT(B3/12,B2,B1)`: set B4 to 500 by changing B3, and Goal Seek
  finds the rate that makes the payment 500. It shows what it found, and **Keep it** puts it in the
  cell (**Ctrl+Z** takes it back).
- **Data table** (**Data → Data table…**): a formula worked out for many values of one input, or of
  two. With the loan above, type rates down D2:D4 and `=B4` in E1, select D1:E4 and give B3 (the
  rate) as the **column input cell**: E2:E4 show the payment for each rate. For two inputs, put the
  formula in the top-left corner, one input's values along the top and the other's down the side,
  and give both cells. The table follows its formulas from then on. Its cells come from
  `=TABLE(…)`, so they can be formatted, and the whole table cleared, but not typed over one by one.
- **Scenario Manager** (**Data → Scenario Manager…**): named sets of values for some cells (a best
  case, a worst case) to switch between. **Add** keeps up to 32 cells' values; **Show** puts a
  scenario's values in (**Ctrl+Z** puts the old ones back); **Summary** makes a sheet with each
  scenario beside the values there now, and what the result cells you name would show with each.
- **Text to columns** splits a column by commas, tabs, spaces or any character, or by fixed widths.
- **Remove duplicates** keeps the first of rows that repeat in the columns you choose.
- **Flash fill** (**Ctrl+E**): type one or two examples next to the data (such as `Lee, Ann` beside
  `Ann Lee`) and FlowLabs fills the rest the same way.
- **Data validation** limits what a cell takes: a list (with a drop-down, **Alt+↓**), whole
  numbers, decimals, dates, times, text length, or a formula. It can show a message when the cell is
  selected and stop, warn about or allow other values. **Circle invalid data** marks cells that
  break their rules.

**Rules** (conditional formatting) colours cells by their values: greater than, between, text that
contains, dates, duplicates, top and bottom items, above average, a formula of your own; or shows
the values themselves with data bars, colour scales and icon sets. **Manage rules** orders them.

## Find, check, print

- **Ctrl+F** finds and **Ctrl+H** replaces, in values or formulas, on one sheet or all.
- **Ctrl+G** (or **F5**) goes to a cell, range or name. **Special…** selects the cells of one kind:
  blanks, constants or formulas (numbers, text, logicals or errors), notes, the current region or
  array, row or column differences, precedents and dependents (direct or all levels), the last
  cell, visible cells only, or cells with conditional formats or data validation. It looks within
  the selection, or the whole sheet when one cell is selected.
- **Formulas → Evaluate formula** works a formula out one step at a time: each click shows the value
  of the underlined part, in the order Excel works them out. **Step in** shows the formula of the
  cell a reference points to, and **Step out** goes back with its value.
- Green corners (top left) mark cells that look like mistakes: a formula giving an error, a number
  kept as text, a formula unlike the ones above and below it (or either side), a total whose range
  stops short of numbers right next to it, and a formula in an unlocked cell. Select the cell and
  the button beside it says what's wrong and fixes it (**Convert to number**, **Copy formula from
  above**, **Include the cells next to it**, **Lock the cell**) or **Ignore error** for that cell.
  **Formulas → Error checking** goes through every mark on the sheet; **Hide error marks** turns
  them off.
- **Ctrl+`** shows formulas instead of values.
- **Formulas → Trace precedents** draws arrows from the cells a formula reads to it (a range gets a
  box; red arrows come from cells showing an error, dashed ones from another sheet). **Trace
  dependents** draws arrows to the formulas that read the cell. Each click goes one level further;
  **Remove arrows** clears them, and so does any change. **Ctrl+[** selects the cells a formula
  reads and **Ctrl+]** the formulas that read the cell.
- **Formulas → Watch Window** keeps some cells in view, with their values and formulas, while you
  work elsewhere: select cells and choose **Add watch**; double-click one to go to it.
- Notes: **Shift+F2**. A red corner marks a cell with a note.
- The bar at the bottom shows the sum, average and count of the selected cells.
- **Ctrl+P** prints the sheet.

## Protect a sheet

Right-click a sheet's tab and choose **Protect sheet…** (or use the rows-and-columns menu). While a
sheet is protected, its locked cells can't change. Every cell is locked until you unlock it: select
the cells people should fill in and choose **Unlock cells** (or **Format cells → Protection**)
before protecting the sheet. On a protected sheet, **Tab** goes from one unlocked cell to the next,
like a form. **Hide the formula** keeps a cell's formula out of the formula bar.

When you protect a sheet you choose what everyone may still do: select locked cells, format cells,
columns or rows, insert or delete rows and columns, sort, filter, use PivotTables, and move charts,
pictures and slicers. A password is optional; without it anyone can unprotect the sheet. It is kept
as Excel keeps it (a salted SHA-512 hash), so Excel and LibreOffice open protected sheets from
FlowLabs, and FlowLabs opens theirs: old-style passwords, SHA-1, SHA-256 and SHA-384 ones too, and
forms whose input columns or rows were unlocked as a whole. Cells can't be locked or unlocked while
the sheet is protected, even when formatting is allowed, and a PivotTable on a protected sheet can
change (with **Use PivotTables**) but not grow over locked cells. Protection stops changes made by
mistake; it is not encryption, and a lost password can't be found again.

## Excel and CSV files

**File → Download as Excel** saves an `.xlsx` that Excel, Google Sheets, Numbers and LibreOffice
open: values, formulas, number formats, fonts, fills, borders, alignment, merged cells, column
widths, row heights, frozen panes, filters (with the values they keep), tables, data validation,
conditional formatting, names, charts, sparklines, table slicers, pictures, grouped rows and
columns, subtotals, protected sheets (with locked and hidden cells), watched cells, data tables,
scenarios and ignored error marks. Charts in the file keep their
place, data and title, and carry their numbers too, so programs that do not recalculate show them.
PivotTables are saved as the values they show, so their slicers are not saved. **Download this
sheet as .csv** saves the values as they show.

**File → Import** adds the sheets of an `.xlsx` or `.csv` file to the workbook you have open.

Charts in an Excel file open as charts: columns, bars (stacked too), lines, areas, pies, doughnuts
and scatter charts, where Excel put them, drawing the cells they draw there, also from other
sheets. Other kinds open as the closest of these (a radar chart as lines, a bubble chart as a
scatter). A chart's own colours, fonts, axis settings, trendlines and data labels are not kept: it
takes FlowLabs' style.

Sparklines in an Excel file open as sparklines, with their colours, marked points, axis and scale,
and slicers on tables open as slicers, with what they keep. A sparkline's date axis is not kept.
Pictures open where Excel put them (EMF, WMF and TIFF pictures are left out: browsers cannot show
them), and grouped rows and columns open grouped, collapsed where they were.

Not carried over from Excel files: VBA macros (FlowLabs never runs them), shapes and text boxes,
PivotTables (their values come in as cells) and their slicers, and timelines.

## From a sheet to a model

Select a table (or a cell inside one) and choose **Save as dataset**. The first row names the
columns; the values are saved as they show, with formulas giving their results and dates kept as
dates. In a project's **Analyze → Sheet**, FlowLabs then offers to use it as the project's data.

## Ask the AI

Open the AI panel with **Ctrl+L** or the **AI** button in the top bar and describe what you want:
*add a total under the numbers*, *a column with each row's share*, *explain the formulas I selected*,
*summarize this sheet on a new sheet*. It writes the values and formulas into the cells and selects
them; **Undo** in the panel (or Ctrl+Z) takes the change back. It sees the sheet's names, its first
rows, its last row and the cells you select. See
[the AI panel](guide:sql#the-ai-panel) for setting up a provider.

## Keyboard shortcuts

| Keys | Does |
| --- | --- |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+Space, Shift+Space | Select the column, the row |
| Ctrl+A | Select the data around the cell, then the whole sheet |
| Ctrl+Home, Ctrl+End | The first cell, the last used cell |
| Ctrl+PageUp, Ctrl+PageDown | The previous and next sheet |
| Shift+F11 | A new sheet |
| Ctrl+- , Ctrl+Shift+= | Delete, insert rows or columns |
| Ctrl+;, Ctrl+Shift+; | Today's date, the time now |
| Alt+= | AutoSum |
| Shift+Alt+→, Shift+Alt+← | Group, ungroup the selected rows (or columns) |
| Ctrl+[, Ctrl+] | Select the cells a formula reads, the formulas that read the cell |
| Tab (on a protected sheet) | The next unlocked cell |
| Shift+F3 | Insert a function |
| Ctrl+F3 | Names |
| Shift+F10 | The right-click menu |
| F9 | Calculate everything again |
| Ctrl+O, Ctrl+N | Import a file, a new workbook |
| Ctrl+F1 | Hide or show the toolbar |
| Ctrl+L | Open the AI panel |
