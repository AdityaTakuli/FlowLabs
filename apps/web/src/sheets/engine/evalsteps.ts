// Formulas → Evaluate Formula: a formula worked out one part at a time, as Excel's dialog does.
// Each step evaluates the next part whose own parts are done (a cell reference, then an operator
// or function once its arguments have values) and shows the formula with that part replaced by
// its value. A reference to a cell that holds a formula can be stepped into.
import { key } from "./address";
import { evaluate, FUNCTIONS } from "./evaluate";
import { parse, ParseError, plainName, refText, type Node } from "./parser";
import { CellError, isLambda, isMatrix, isRange, Matrix, tidy, type Scalar, type Value } from "./values";
import type { Sheet, Workbook } from "./workbook";

interface Part {
  node: Node;
  kids: Part[];
  /** Shown as written and never a step of its own: literals, ranges given to functions. */
  fixed: boolean;
  value?: Value;
}

export interface EvalView {
  /** The formula as it stands, with the parts worked out so far replaced by their values. */
  text: string;
  /** The part the next step works out (start and end in `text`); empty when done. */
  start: number;
  end: number;
  done: boolean;
  /** The next part is a cell holding a formula, which Step In shows. */
  stepIn: { sheet: number; row: number; col: number } | null;
}

// how tightly operators bind (Excel's order): a part needs brackets inside a looser one
const PREC: Record<string, number> = { ":": 9, " ": 8, "^": 6, "*": 5, "/": 5, "+": 4, "-": 4, "&": 3, "=": 2, "<>": 2, "<": 2, ">": 2, "<=": 2, ">=": 2 };
const NO_STEPS = new Set(["LET", "LAMBDA", "MAP", "REDUCE", "SCAN", "BYROW", "BYCOL", "MAKEARRAY"]);

/** A value as Evaluate Formula shows it. */
export function showValue(v: Value | undefined): string {
  if (v === undefined || v === null) return "0";
  if (typeof v === "number") return String(tidy(v)).replace("e+", "E+").replace("e-", "E-");
  if (typeof v === "string") return `"${v.replace(/"/g, '""')}"`;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof CellError) return v.code;
  if (isMatrix(v)) {
    const rows: string[] = [];
    for (let r = 0; r < Math.min(v.rows, 50); r++) {
      const cells: string[] = [];
      for (let c = 0; c < Math.min(v.cols, 50); c++) cells.push(showValue(v.get(r, c)));
      rows.push(cells.join(",") + (v.cols > 50 ? ",…" : ""));
    }
    return `{${rows.join(";")}${v.rows > 50 ? ";…" : ""}}`;
  }
  if (isLambda(v)) return "LAMBDA";
  return "?";
}

export class FormulaSteps {
  readonly formula: string;
  private root: Part | null;
  private error: string | null = null;

  constructor(private wb: Workbook, readonly sheet: Sheet, readonly row: number, readonly col: number) {
    const f = sheet.cells.get(key(row, col))?.f;
    this.formula = f === undefined ? "" : "=" + f;
    let tree: Node | null = null;
    if (f !== undefined)
      try {
        tree = parse(f);
      } catch (e) {
        this.error = e instanceof ParseError ? "#NAME?" : "#VALUE!";
      }
    this.root = tree ? build(tree, false) : null;
  }

  /** Start again from the formula as written. */
  restart() {
    if (this.root) this.root = build(this.root.node, false);
  }

  private next(): Part | null {
    const walk = (p: Part): Part | null => {
      if (p.fixed || p.value !== undefined) return null;
      for (const k of p.kids) {
        const found = walk(k);
        if (found) return found;
      }
      return p;
    };
    return this.root ? walk(this.root) : null;
  }

  view(): EvalView {
    if (!this.root) return { text: this.error ?? "This cell has no formula.", start: 0, end: 0, done: true, stepIn: null };
    const target = this.next();
    let out = "";
    let start = 0;
    let end = 0;
    const print = (p: Part, outer: number, right = false) => {
      if (p === target) start = out.length;
      if (p.value !== undefined && !p.fixed) out += showValue(p.value);
      else if (!p.kids.length) out += nodeText(p.node, outer, right);
      else {
        const n = p.node;
        const own = n.t === "bin" ? PREC[n.op] ?? 1 : n.t === "un" ? 7 : n.t === "pct" ? 8 : 10;
        const wrap = own < outer || (right && own === outer && n.t === "bin");
        if (wrap) out += "(";
        switch (n.t) {
          case "num": out += showValue(n.v); break;
          case "str": out += showValue(n.v); break;
          case "bool": out += n.v ? "TRUE" : "FALSE"; break;
          case "err": out += n.v; break;
          case "arr": out += showValue(Matrix.of(n.rows)); break;
          case "ref": out += refText(n.ref); break;
          case "struct": out += `${n.table ?? ""}${n.spec.startsWith("[") ? n.spec : `[${n.spec}]`}`; break;
          case "name": out += n.name; break;
          case "un": out += n.op; print(p.kids[0]!, own); break;
          case "pct": print(p.kids[0]!, own); out += "%"; break;
          case "bin": {
            print(p.kids[0]!, own);
            out += n.op;
            print(p.kids[1]!, own, true);
            break;
          }
          case "call": {
            out += n.name + "(";
            let k = 0;
            n.args.forEach((a, i) => {
              if (i) out += ",";
              if (a) print(p.kids[k++]!, 0);
            });
            out += ")";
            break;
          }
          case "invoke": {
            print(p.kids[0]!, 10);
            out += "(";
            let k = 1;
            n.args.forEach((a, i) => {
              if (i) out += ",";
              if (a) print(p.kids[k++]!, 0);
            });
            out += ")";
            break;
          }
          case "union": {
            out += "(";
            p.kids.forEach((k, i) => {
              if (i) out += ",";
              print(k, 0);
            });
            out += ")";
            break;
          }
        }
        if (wrap) out += ")";
      }
      if (p === target) end = out.length;
    };
    print(this.root, 0);
    if (!target) return { text: out, start: 0, end: 0, done: true, stepIn: null };
    return { text: out, start, end, done: false, stepIn: this.cellToStepInto(target) };
  }

  private cellToStepInto(p: Part): EvalView["stepIn"] {
    if (p.node.t !== "ref") return null;
    const ref = p.node.ref;
    if (ref.r1 !== ref.r2 || ref.c1 !== ref.c2) return null;
    const target = ref.sheet === null ? this.sheet : this.wb.sheetByName(ref.sheet);
    if (!target || target.cells.get(key(ref.r1, ref.c1))?.f === undefined) return null;
    return { sheet: target.uid, row: ref.r1, col: ref.c1 };
  }

  /** Work out the next part. */
  step() {
    const p = this.next();
    if (!p) return;
    const ctx = this.wb.context(this.sheet, this.row, this.col);
    let v: Value;
    try {
      v = evaluate(p.node, ctx);
    } catch (e) {
      v = new CellError("#VALUE!", String(e));
    }
    // a reference shows the value(s) it holds
    if (isRange(v)) {
      if (v.r1 === v.r2 && v.c1 === v.c2) v = ctx.value(v.sheet, v.r1, v.c1);
      else {
        const rows = Math.min(v.r2 - v.r1 + 1, 1000);
        const cols = Math.min(v.c2 - v.c1 + 1, 200);
        const data: Scalar[] = [];
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data.push(ctx.value(v.sheet, v.r1 + r, v.c1 + c));
        v = new Matrix(rows, cols, data);
      }
    }
    p.value = v;
  }

  /** Work out everything left (the cell's result). */
  finish() {
    for (let i = 0; i < 10_000 && this.next(); i++) this.step();
  }
}

function fix(p: Part) {
  p.fixed = true;
  p.kids.forEach(fix);
}

/** A part of a formula as written. */
function nodeText(n: Node, outer = 0, right = false): string {
  const own = n.t === "bin" ? PREC[n.op] ?? 1 : n.t === "un" ? 7 : n.t === "pct" ? 8 : 10;
  const wrap = own < outer || (right && own === outer && n.t === "bin");
  const args = (list: (Node | null)[]) => list.map((a) => (a ? nodeText(a) : "")).join(",");
  let text: string;
  switch (n.t) {
    case "num": text = showValue(n.v); break;
    case "str": text = showValue(n.v); break;
    case "bool": text = n.v ? "TRUE" : "FALSE"; break;
    case "err": text = n.v; break;
    case "arr": text = showValue(Matrix.of(n.rows)); break;
    case "ref": text = refText(n.ref); break;
    case "struct": text = `${n.table ?? ""}${n.spec.startsWith("[") ? n.spec : `[${n.spec}]`}`; break;
    case "name": text = n.name; break;
    case "un": text = n.op + nodeText(n.x, own); break;
    case "pct": text = nodeText(n.x, own) + "%"; break;
    case "bin": text = nodeText(n.a, own) + n.op + nodeText(n.b, own, true); break;
    case "call": text = `${n.name}(${args(n.args)})`; break;
    case "invoke": text = `${nodeText(n.fn, 10)}(${args(n.args)})`; break;
    case "union": text = `(${n.items.map((x) => nodeText(x)).join(",")})`; break;
  }
  return wrap ? `(${text})` : text;
}

function build(node: Node, inCall: boolean, spec?: string): Part {
  const part = (kids: Part[], fixed = false): Part => ({ node, kids, fixed });
  switch (node.t) {
    case "num":
    case "str":
    case "bool":
    case "err":
    case "arr":
      return part([], true);
    case "ref": {
      const one = node.ref.kind !== "cols" && node.ref.kind !== "rows" && node.ref.r1 === node.ref.r2 && node.ref.c1 === node.ref.c2;
      // a function given a reference (SUM(A1:A9), ROW(B2)) reads it itself
      if (inCall && (spec === "a" || !one)) return part([], true);
      return part([]);
    }
    case "un":
    case "pct":
      return part([build(node.x, false)]);
    case "bin":
      // A1:B2 and the intersection of two references are references, worked out at once
      if (node.op === ":" || node.op === " ") return part([], inCall);
      return part([build(node.a, false), build(node.b, false)]);
    case "call": {
      const name = plainName(node.name);
      const def = FUNCTIONS[name];
      if (!def || NO_STEPS.has(name)) return part([]);
      const kinds = def.args || "v";
      const kindOf = (i: number) => kinds[Math.min(i, kinds.length - 1)]!;
      const kids = node.args.flatMap((a, i) => (a ? [build(a, true, kindOf(i))] : []));
      // IF, IFERROR and the like: their first argument first, then the whole call (only one branch
      // counts, so the others stay as written)
      if (kinds.includes("l")) kids.slice(1).forEach(fix);
      return part(kids);
    }
    case "struct":
    case "name":
    case "invoke":
    case "union":
      return part([]);
  }
}
