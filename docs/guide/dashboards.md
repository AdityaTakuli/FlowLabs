# Dashboards

**Dashboards** put charts from your datasets on one page. Build a chart by dragging fields onto
shelves, arrange charts on a grid, filter them all at once, and click a bar or a slice to filter
the other charts by it. FlowLabs groups and sums the data for you, so a dataset of millions of rows
draws as quickly as a small one.

Open the page with **Dashboards** in the top bar. Each project also has **Analyze → Explore** for
charts on its own data (see [Explore in a project](guide:dashboards#explore-in-a-project)).

## Start a dashboard

- **New dashboard** opens an empty one. The name at the top left renames it; the arrow beside it
  goes back to the list.
- In the list, each dashboard has **Rename**, **Duplicate** and **Delete**. Deleting a dashboard
  keeps its datasets.

Dashboards save themselves a moment after each change.

## Build a chart

Click **Chart** (or **Add a chart** on an empty dashboard). The chart builder opens:

1. Pick the data at the top left: a dataset, **A query on your datasets…** for a SQL query whose
   result you want to chart (with the same table names as the [SQL editor](guide:sql)), or a
   database you connected (see [Charts on a database](guide:dashboards#charts-on-a-database)).
2. Click a field to add it, or drag it onto a shelf:
   - **X axis:** what the bars, points or slices are for (a category, a date, a number).
   - **Y axis:** what is measured. Numbers are summed, yes/no fields become a share (an average of
     true), text is counted (distinct values). **Rows** counts rows.
   - **Colour:** splits each bar or line by a category, or colours cells and points by a number.
   - **Size** (scatter plots) and **Detail** (a row for each value in a table) appear when they help.
3. **Done** puts the chart on the dashboard; **Cancel** leaves it as it was.

Clicking fields builds a sensible chart on its own: a number alone shows its total, a category
then splits it into bars, a date draws a line by month. Two raw numbers make a scatter plot, and a
number dropped alone on X makes a histogram.

### Change a field

Click a field on a shelf for its menu:

- **Sum, Average, Median, Minimum, Maximum, Count, Distinct**: how a measure is summed up.
  **Use as a category** groups by its values instead.
- For a date: **Year, Quarter, Month, Week, Day** (or **Hour**), or a part of the date:
  **Month of year**, **Weekday**, **Hour of day**.
- For a number on X: **Exact values**, **Bins** with a size worked out from the data, or a bin
  size of your own.
- **Numbers** sets how a number is written on the axis, in tooltips, tables and big numbers:
  **Number**, **Percent** (0.265 shows as 26.5%, for shares and rates), or **Money** in a currency
  you pick, each with a number of **Decimals**. **Automatic** writes 1.2M, 12.5 and 0.042. The format
  only changes how the chart reads: the data stays as it is.
- **Sort** by this field, largest or smallest first.
- **Filter on…** adds a filter for it. **Remove** takes it off (so does dragging it back onto the
  field list).

Dates and numbers written as text (`18/12/2025`, `1,909.47`, `$12`) are read as dates and numbers.
Codes with leading zeros (`01234`) stay text.

### Chart types

The row of icons above the shelves picks the chart. **Automatic** (the star) picks one from the
fields, and names its pick beside the icons:

| Chart | Good for |
| --- | --- |
| **Bars** | comparing categories; grouped, **Stacked** or **100%**, and **Horizontal** for long names |
| **Line**, **Area** | change over time; areas can stack |
| **Scatter** | two numbers against each other, with colour and size |
| **Donut** | parts of a whole (up to nine slices; smaller ones go into Other) |
| **Heatmap** | a measure across two categories |
| **Number** | one or more totals, with a trend line when there is a date |
| **Table** | the exact values, sortable, with bars in the cells |

**Sort** and **Show** (top 3, 5, 10, 20 or 50) under the chart types order the groups and keep the
biggest ones.

### Lines across the values

**Lines** under the chart types draws reference lines on bars, lines, areas and scatter charts:

- **Average**, **Median**, **Minimum** or **Maximum** of what the chart shows. After **Show: Top 10**
  that is the ten bars shown. A dashed line goes where the value is, labelled with it. When colour
  splits the chart, each series gets its own line in its colour. A stacked chart gets one line, for
  the totals.
- **A value of your own**, like a target: type it as you would write it (`150K`, `1,500`, `2.5M`,
  `$40`, or `25%` on a chart of percentages) and give it a name. It is drawn as a solid orange line,
  and the axis stretches to show it.

Lines only change the drawing, so adding one runs no new query. A **100%** chart shows no lines,
because every bar reaches 100%.

### Filters on a chart

**Filter** on the Filters shelf picks a field:

- **Values** for categories: tick the values to keep. **All**, **None** and **Only** (beside a value)
  are quick ways to choose; **Search** finds values in long lists.
- **Range** for numbers and dates: from, to, or both.
- **Contains** keeps text that contains some letters, in any case.
- **Empty** keeps the rows with no value, or the rows with one.

### Calculations

**Calculation**, below the fields, makes a new field from the others, like a spreadsheet formula:

| Formula | What it gives |
| --- | --- |
| `[profit] / [sales]` | A number for each row, to sum up or average |
| `if([amount] > 100, 'big', 'small')` | A category for each row |
| `datediff('day', [ordered_on], [shipped_on])` | Days between two dates |
| `sum([profit]) / sum([sales])` | A margin, summed up already |
| `countd([customer])` | How many different customers |

Fields are written in `[brackets]` (a plain one-word name works without them) and text in
`'quotes'`. Click a field or a function in the editor to put it in at the cursor. The formula is
checked as you type: it says what it makes, or what is wrong.

A formula with `sum`, `avg`, `median`, `min`, `max`, `count` or `countd` is **summed up already**:
it goes on Y as it is, in each group (a margin per region is total profit over total sales in that
region, not an average of row margins). It cannot also use fields outside those, and it cannot be a
filter. A formula without them works out a value for each row, and is a category or a number like
any other field: it can be summed, put in bins, filtered and shown in a table.

- **Numbers**: `+ - * /`, `^` for a power, `%` for the remainder, `round([x], 2)`, `abs`, `floor`,
  `ceil`, `sqrt`, `ln`, `log`, `least(a, b)`, `greatest(a, b)`. Dividing by zero gives an empty value.
- **Logic**: `= != < <= > >=`, `and`, `or`, `not`, `if(test, then, else)`, `ifnull([x], other)`,
  `isnull([x])`.
- **Text**: `lower`, `upper`, `trim`, `length`, `left([x], 3)`, `right([x], 3)`,
  `replace([x], 'a', 'b')`, `contains([x], 'part')`, `startswith`, `endswith`, and `&` to join.
- **Dates**: `year`, `quarter`, `month`, `day`, `weekday` (1 is Monday), `hour`,
  `datetrunc('month', [d])`, `datediff('day', [a], [b])`, `dateadd('day', 7, [d])`, `today()`, `now()`.
- **Types**: `number([x])` reads text as a number, `text([x])` writes a value as text, `date([x])`
  reads text as a date.

A calculation can use the ones above it in the list. The pencil beside one edits, renames or
deletes it; renaming keeps it on its shelves. Calculations belong to their chart.

### The query behind a chart

**SQL** at the bottom of a chart shows the query FlowLabs runs, with **Copy**. In a project,
**Open in SQL** opens it in the SQL view to build on.

## Charts on a database

Databases you connected on the [Databases](guide:databases) page or in a project's SQL view
(PostgreSQL, MySQL, SQL Server, Oracle, SQLite, Snowflake, BigQuery and the others) are listed
under **Databases** in the chart's data picker:

1. Pick the database. **Start from a table…** writes `select * from` that table; change the query
   as you like, in that database's own SQL (joins, `where`, views).
2. **Use this query**. Its fields appear on the left, as for a dataset.

The query runs once, read-only, even on a connection that allows changes, and the chart keeps a
**snapshot** of its rows: the charts are quick, and the database is not asked again each time a
filter changes. A query keeps its first 1,000,000 rows. Under the chart, **Snapshot** says when it
was taken; **Refresh** there, or **Refresh** in the dashboard's toolbar for every chart on a
database, runs the queries again. Snapshots are kept until FlowLabs closes and are not saved to disk.

Columns named `id` or ending in `_id` or `Id` count as categories, not numbers to sum up.

## Arrange the dashboard

In **Edit** mode:

- Drag a chart by its title to move it; the others make room. Drag the corner to resize it.
- The icons in a chart's corner **edit**, **duplicate** and **remove** it.
- **Text** adds a note. Double-click it to write; it takes Markdown (`# Heading`, `**bold**`,
  lists, links).

**View** hides the editing tools.

## Share a dashboard

**Share** at the top right:

- **HTML file** saves the dashboard as one `.html` file to send by email or chat, or put on a
  shared drive. It opens in any browser, on any computer or phone, without FlowLabs and without
  the internet: the charts look as they do here, show their values when you point at them, and
  switch between light and dark. It is a **snapshot**: it holds the numbers the charts show at
  that moment, with the dashboard's filters, and says when it was made. It does not hold your
  rows, queries or database connections, only what the charts draw.
- **Print or PDF** opens your system's print window: the dashboard prints without the toolbars,
  each chart whole on a page. Choose *Save as PDF* there for a PDF.

## Filter every chart

**Filter** under the toolbar adds a dashboard filter. It applies to every chart whose data has a
field of that name, so one filter on `region` narrows charts on different datasets alike. Charts
without that field are left as they are.

Click a bar, slice, point, heatmap cell or table value to filter the **other** charts by it. The
selection shows as an orange chip beside the filters; click the same value again, or the chip's ×,
to clear it.

## Explore in a project

**Analyze → Explore** in a project is the same chart builder on the project's data. The chart you
build stays when you switch tabs.

**Add to dashboard** puts it on the project's own dashboard (made the first time, named after the
project), on another dashboard, or on a new one. **Open** then goes to that dashboard.

## The AI panel

On a dashboard, the [AI panel](guide:sql#the-ai-panel) can add, change and remove charts: ask for
"monthly sales by region as a line" or "make the second chart a donut". Each change shows what the
chart will be, and fields your data does not have are named and left out. **Apply** puts it on the
dashboard and **Undo** takes it back.

It can also write calculations for a chart ("churn rate by contract"); they show in the chart's
field list to check or change. The AI sees the dashboard's charts and your datasets' field names; it
does not see the data.

## Limits

- A chart draws up to 20,000 groups. Scatter plots of more than 5,000 rows draw a random sample of
  5,000, the same one each time; the footer says so. Tables show their first 1,000 rows.
- A chart's query is one `SELECT` statement; it cannot change your datasets or databases.
- Charts on a database need the desktop app or a connected engine: the browser version cannot
  reach databases.
- A dashboard holds up to 60 charts and notes.
