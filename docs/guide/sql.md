# Analyze: table, SQL and Ask AI

Every project has an **Analyze** tab, between Data and Pipeline, for working with the data
directly. Its views are switched with the tabs at its top: **Table**, **Explore** (charts built by
dragging fields, see [Dashboards](guide:dashboards#explore-in-a-project)), **SQL** and **Sheet**.

## Table

The whole dataset as a grid, 100 rows at a time:

- **Sort:** click a column's name for smallest first, again for largest first, and a third time to
  stop sorting.
- **Search:** type in **Search every column**. Rows that contain the text in any column are kept.
- **Page:** the arrows move through the rows. The count says how many rows there are, and how many
  match a search.

The column you predict is tinted orange. **Open in SQL** opens the current view (search and sort
included) as a SQL query you can build on.

## SQL

The SQL view is the same query editor as the [Databases](guide:databases#query) page:

- **Run** (<kbd>Ctrl</kbd>+<kbd>Enter</kbd>; <kbd>⌘</kbd>+<kbd>Enter</kbd> on a Mac) runs the
  selection, or the statement under the cursor.
- **Run all** (<kbd>Shift</kbd>+<kbd>Ctrl</kbd>+<kbd>Enter</kbd>) runs every statement, in order.
  Each result gets its own tab, and **Messages** lists every statement with its row count and time.
  An error marks its line in the editor.
- **Stop** ends a query that takes too long.
- **Explain** shows how the query will run. **Explain and run** runs it and shows the real times.
- **Rows** sets how many rows each result shows (500 at first). **Export** saves the whole result as
  CSV, Excel, JSON or Parquet.
- The clock button lists the queries you ran. Click one to put it back in the editor.

The editor keeps your query when you switch views or close the app.

Inside a project, **`data` is this project's table**. Your other datasets are tables too: each
one's name is the dataset's name in lower case with spaces as underscores, so **Iris flowers** is
`iris_flowers`. The list on the left shows every table and its row count. Click the arrow to see the
columns, and click a name to insert it into the query.

```sql
-- churn rate by plan and contract
select plan_type, contract,
       count(*)                              as customers,
       round(avg(churned::int) * 100, 1)     as churn_pct
from data
group by all
order by churn_pct desc
```

Queries run in [DuckDB](https://duckdb.org/docs/sql/introduction), so the full SQL dialect is
there:

- joins with your other datasets;
- window functions;
- `group by all`;
- `qualify`;
- date functions;
- `pivot`.

The editor completes table names, column names and SQL keywords.

Runs share one session until you leave the SQL view, so a temporary table made in one run is there
in the next:

```sql
create temp table big_spenders as select * from data where total_spend > 1000;
select contract, count(*) from big_spenders group by contract;
```

> **Your files never change.** Queries run on copies of your data, in memory. To keep a result,
> save it as a dataset.

## Ask AI

Type a question in plain English above the editor, such as *churn rate by contract type*, and press
**Write SQL**. A model writes the query, FlowLabs puts it in the editor and runs it, and a sentence
explains what it returns. Check the query, and change it as you like.

When a query fails, **Fix with AI** sends the query and the error message, and gets back a
corrected query.

## The AI panel

For more than one question, open the **AI panel**: the **AI** button in the top bar, or **Ctrl+L**
(also Ctrl+Alt+I). It docks on the right of every page, like the assistant in a code editor, and
remembers the conversation as you move between pages. Drag its left edge to make it wider.

The panel sees what is open on the left, and changes it for you:

- **In a SQL editor** (a project's SQL, or a query on the Databases page) it sees the query, the
  tables and columns, and the last run's error or columns. Ask *rows per region for 2024* or *fix
  the error*, and its query goes into the editor and runs. A query that changes data (INSERT,
  UPDATE, DELETE, CREATE…) goes into the editor without running: check it, then run it yourself.
- **In Sheets** it sees the sheet's names, its first rows, its last row and the cells you select.
  Ask *add a total under the numbers* or *a column with each item's share*, and it writes the
  values and formulas into the cells, selected so you see them. Cells that show an error such as
  #DIV/0! are pointed out, so you can ask it to fix them.
- **In a project** it knows the target, the metric, every step and model with its settings, and the
  last results, and it changes the pipeline the way you would on the Pipeline page: it adds, changes
  or removes steps and models, turns them on or off, sets tuning, the target or the metric, and
  starts training. Ask *drop the ID column*, *try extra trees with more trees and turn off the
  baseline*, or *add the models that fit my data and train them*. Each change shows what it set;
  a setting the step does not have is left out and named. See [The AI panel in a
  project](guide:pipeline#the-ai-panel-in-a-project).

Every change has **Undo** in the panel (in Sheets, Ctrl+Z works too). Turn off **Apply changes
automatically** to see each change first and apply it with **Put in editor** or **Apply**. The line
above the message box says what the panel is working on.

## Set up Ask AI

The first time, click **Set up Ask AI** (later, the gear beside it, or the provider's name at the top
of the AI panel), pick who writes the SQL, and paste that provider's key:

| Provider | Key | Notes |
| --- | --- | --- |
| Groq | [console.groq.com/keys](https://console.groq.com/keys) | Free, fast. Llama and GPT-OSS models. |
| Google Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | A free tier with a Google account. Gemini 2.5 Flash and Pro. |
| OpenAI (GPT) | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | Billed per use. GPT-5 and GPT-4.1 models. |
| Anthropic (Claude) | [console.anthropic.com](https://console.anthropic.com/settings/keys) | Billed per use. Claude Opus, Sonnet and Haiku. The dialog installs Anthropic's Python package the first time. |
| GitHub Models | [a fine-grained token](https://github.com/settings/personal-access-tokens/new) with **Models: read** | GPT, Llama, DeepSeek and others with your GitHub account. Free with limits; Copilot plans get more. |
| FreeLLMAPI (local) | the unified key on its Keys page | [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) running on this computer (`http://localhost:3001`): many providers' free keys behind one endpoint. Model `auto` lets it choose. |
| OmniRoute (local) | if you turned keys on | OmniRoute running on this computer (`http://localhost:20128`): providers you connect in its dashboard, behind one endpoint. |
| Custom endpoint | if the server needs one | Any server with an OpenAI-style `/v1/chat/completions`: a company or reseller gateway, LM Studio, Ollama, vLLM. Give its address (for example `https://llm.example.com/v1`) and the model's name. |

The dialog shows, for each provider, the steps to get a key, with a link to the right page. For
FreeLLMAPI and OmniRoute it also says whether they are running on this computer. **Load models**
asks the endpoint which models it offers.

Each provider keeps its own key, model and address, so you can switch back and forth. Keys are kept in the
system keychain (macOS Keychain, Windows Credential Manager, the Secret Service on Linux). If the
provider's environment variable is set (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`,
`ANTHROPIC_API_KEY`, `GITHUB_TOKEN`), FlowLabs uses it instead.

A ChatGPT Plus, Claude Pro or Max, or GitHub Copilot chat plan is not an API key: these services do
not let other apps use a chat plan. Use an API key, or GitHub Models for a Copilot plan.

**What is sent to the provider:**

- your question;
- the names of the tables and columns, with their types;
- up to three common values of each category column, so the model spells categories right.

Columns where almost every value is different (IDs, names, emails) send no examples. Rows of data
from your tables are never sent. The AI panel also sends your messages and what the page shows: the
query and its error, the names of the columns a query returned, in Sheets the first rows, the
last row and the cells you select (up to 400), and in a project its steps, models and their settings,
and the last training's scores. Python you wrote in code steps is not sent.

Ask AI needs the desktop app or an engine. The browser version cannot reach AI providers.

## Keep a result as a dataset

After a query, open **Export**, choose **Save as a dataset for a project…** and give it a name. The
query under the cursor runs again in full, so every row is saved, not only the ones shown. Then:

- **Use as this project's data** makes the project train on the result. The old dataset is kept.
  Steps that use columns the result lacks are marked on the Pipeline page.
- The dataset is also listed under **Datasets** on the home page, for other projects.

This is the quickest way to prepare training data that needs joins or aggregation. Examples:

- one row per customer from an orders table;
- features computed with window functions;
- a filtered or sampled table.

## Connect a database

Click **Connect a database** and choose what to connect to:

| Kind | Examples |
| --- | --- |
| Databases | PostgreSQL, MySQL or MariaDB, SQL Server, Oracle, a SQLite or DuckDB file |
| Warehouses | Snowflake, BigQuery, Redshift, Databricks |
| Cloud storage | Parquet, CSV and JSON files in Amazon S3 (or S3-compatible), Azure, Google Cloud Storage |

The form asks for what that kind needs: host, port, database, user and password for a server,
the path of a file, or a bucket and keys. Encryption (SSL) and **Connect through SSH** are there
for servers that need them (see [Databases](guide:databases#connect)). If its Python driver is
missing, the dialog installs it.

**Test** checks the connection and shows the server's version. **Save connection** adds it to the
list on the left, in every project. Select it to see its tables and query it the same way, with Ask
AI too. Save a result as a dataset to bring that data into the project.

A database server's query keeps its own connection while you work, like a query tab on the
Databases page. `SET`, `USE`, temporary tables and transactions last from one run to the next. Turn
off **Auto-commit** to make changes wait for **Commit** (or **Roll back**). The database list in
the toolbar switches databases. Cloud storage and DuckDB files use a simpler editor: **Run** shows
the last statement's result.

### Cloud storage

Select an Amazon S3, Azure or Google Cloud Storage connection to browse its folders on the left:
click a folder to open it, and the path above the list to go back up. Files show their size.

- Click a **Parquet, CSV or JSON** file to see its first 100 rows: FlowLabs writes the query
  (`select * from read_parquet('s3://…')`) and runs it. Change it like any query, for example to
  filter or join with your datasets.
- The **code** button beside a file puts the SQL that reads it at the cursor.
- The **download** button imports the whole file as a dataset.
- When a folder's files share a format, **Query all files together** reads them as one table
  (`read_parquet('s3://bucket/sales/*.parquet', union_by_name = true)`); columns are matched by name.

Other files are listed but greyed out. Very large folders count their first 5,000 files.

To browse a server's schemas, edit rows, read query plans or manage users, use the
[Databases](guide:databases) page; it shares these connections.

### Read-only or changes allowed

A new connection is **read-only**:

- statements that change the database (`insert`, `update`, `delete`, `create`, `drop`…) are
  refused;
- anything a query did is rolled back.

To change data, edit the connection and switch on **Allow changes to this database**. Statements
then run and are committed.

### Scripts, triggers and procedures

Run several statements at once, separated by semicolons. They run in order, on the same
connection, so `USE other_database;` changes where the next ones run.

`CREATE TRIGGER`, `PROCEDURE`, `FUNCTION` and `EVENT` bodies can hold semicolons between `BEGIN`
and `END`. Scripts copied from MySQL Workbench or the mysql client work as they are,
`DELIMITER $$` lines included:

```sql
DELIMITER $$
create trigger employee_insert after insert on employee_salary for each row
begin
    insert into employee_demographics(employee_id, first_name, last_name)
    values (new.employee_id, new.first_name, new.last_name);
end $$
DELIMITER ;
```

Creating one changes the database, so it needs **Allow changes to this database**.

### Where connections are kept

Connections are saved in the engine's workspace, in `connections.json`, which only your user
account can read. Passwords, keys and tokens are kept in this computer's keychain (or, without
one, in a second file only you can read), never in `connections.json`, and are never sent back to
the page. Leave a password blank when editing a connection to keep the
current one.

Queries run on the computer the engine runs on. With an [engine](guide:engines) on another
machine, "localhost" means that machine.

## In the browser version

The browser version has the Table and SQL views on your datasets, and loads DuckDB the first time.
It cannot reach database servers or Groq, because browsers do not allow it. Use the desktop app, or
connect the page to a `flowlabs engine`.
