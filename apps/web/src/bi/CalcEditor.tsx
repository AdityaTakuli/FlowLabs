// A calculated field: a name and a formula over the data's fields (core/calc.py reads it). The
// formula is checked as it is typed; click a field or a function to put it in at the cursor.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import { Icon } from "../components/Icon";
import { Modal, Spinner } from "../components/ui";
import { TypeGlyph } from "./glyphs";
import type { Calc, ChartSource, FieldInfo, SourceFields } from "./spec";

export const FUNCTION_GROUPS: { title: string; items: [string, string][] }[] = [
  { title: "Sum up", items: [["sum([x])", "Total"], ["avg([x])", "Average"], ["median([x])", "Middle value"], ["min([x])", "Smallest"], ["max([x])", "Largest"], ["count([x])", "Rows with a value"], ["countd([x])", "Distinct values"], ["count()", "Rows"]] },
  { title: "Logic", items: [["if(test, then, else)", "One value or another"], ["ifnull([x], other)", "Another value where empty"], ["isnull([x])", "Is it empty?"], ["a and b", ""], ["a or b", ""], ["not a", ""]] },
  { title: "Numbers", items: [["round([x], 2)", "Round to digits"], ["abs([x])", "Without its sign"], ["floor([x])", "Round down"], ["ceil([x])", "Round up"], ["power([x], 2)", "x to a power (or x ^ 2)"], ["sqrt([x])", "Square root"], ["ln([x])", "Natural log"], ["log([x])", "Log base 10"], ["least(a, b)", "The smaller"], ["greatest(a, b)", "The larger"]] },
  { title: "Text", items: [["lower([x])", "Lower case"], ["upper([x])", "Upper case"], ["trim([x])", "Without spaces at the ends"], ["length([x])", "Characters"], ["left([x], 3)", "The first characters"], ["right([x], 3)", "The last characters"], ["replace([x], 'a', 'b')", "Swap text"], ["contains([x], 'part')", "Has the text?"], ["startswith([x], 'a')", ""], ["endswith([x], 'z')", ""], ["a & b", "Join text"]] },
  { title: "Dates", items: [["year([d])", ""], ["quarter([d])", ""], ["month([d])", ""], ["day([d])", ""], ["weekday([d])", "1 is Monday"], ["hour([d])", ""], ["datetrunc('month', [d])", "Start of its month"], ["datediff('day', [a], [b])", "Days from a to b"], ["dateadd('day', 7, [d])", "A week later"], ["today()", ""], ["now()", ""]] },
  { title: "Change type", items: [["number([x])", "Read as a number"], ["text([x])", "As text"], ["date([x])", "Read as a date"]] },
];

/** A field's name as a formula writes it. */
export function fieldToken(name: string): string {
  return `[${name.replace(/]/g, "]]")}]`;
}

const TYPE_WORDS: Record<FieldInfo["type"], string> = { integer: "A whole number", number: "A number", text: "Text", date: "A date", boolean: "Yes or no" };

function describe(field: FieldInfo): string {
  if (field.aggregate) return `${TYPE_WORDS[field.type]}, summed up already: it goes on Y as it is`;
  return `${TYPE_WORDS[field.type]} for each row: ${field.role === "measure" ? "a number to sum up" : "a category"}`;
}

export function CalcEditor({ source, calcs, editing, fields, onSave, onDelete, onClose }: { source: ChartSource; calcs: Calc[]; editing?: string; fields: FieldInfo[]; onSave: (calc: Calc, previous?: string) => void; onDelete?: () => void; onClose: () => void }) {
  const { engine } = useApp();
  const at = editing === undefined ? -1 : calcs.findIndex((c) => c.name === editing);
  const [name, setName] = useState(at >= 0 ? calcs[at]!.name : "");
  const [formula, setFormula] = useState(at >= 0 ? calcs[at]!.formula : "");
  const [check, setCheck] = useState<{ key: string; field?: FieldInfo; error?: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  // the calculations before this one: a calculation can use only those
  const before = useMemo(() => (at >= 0 ? calcs.slice(0, at) : calcs), [calcs, at]);
  const usable = useMemo(() => {
    const later = new Set((at >= 0 ? calcs.slice(at) : []).map((c) => c.name));
    return fields.filter((f) => !later.has(f.name));
  }, [fields, calcs, at]);
  const cleanName = name.trim().replace(/\s+/g, " ");
  const key = JSON.stringify([cleanName, formula]);

  useEffect(() => {
    if (!cleanName || !formula.trim()) return;
    let live = true;
    const timer = setTimeout(() => {
      engine.call<SourceFields>("bi.fields", { source, calcs: [...before, { name: cleanName, formula }] }).then(
        (found) => {
          if (!live) return;
          const error = found.calc_errors?.[cleanName];
          const field = found.fields.find((f) => f.name === cleanName && f.formula !== undefined);
          setCheck({ key, field, error: error ?? (field ? undefined : "This calculation does not work") });
        },
        (e: Error) => live && setCheck({ key, error: e.message }),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the source's identity is its content
  }, [engine, JSON.stringify(source), JSON.stringify(before), key]);

  // the cursor goes after what was put in, once the box shows it
  useLayoutEffect(() => {
    if (caret.current === null || !box.current) return;
    box.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [formula]);
  const insert = (text: string) => {
    const el = box.current;
    const start = el?.selectionStart ?? formula.length;
    const end = el?.selectionEnd ?? formula.length;
    caret.current = start + text.length;
    el?.focus(); // typing goes on in the formula
    setFormula(formula.slice(0, start) + text + formula.slice(end));
  };
  const keepFocus = (e: React.MouseEvent) => e.preventDefault(); // a click on a field or function leaves the cursor where it is
  const current = check?.key === key ? check : null;
  const ready = Boolean(cleanName && formula.trim() && current?.field && !current.error);
  const save = () => ready && onSave({ name: cleanName, formula: formula.trim() }, editing);

  return (
    <Modal
      title={editing === undefined ? "New calculation" : "Edit calculation"}
      onClose={onClose}
      wide
      footer={
        <>
          {onDelete && (
            <button className="ghost" onClick={onDelete}>
              <span className="error-text">Delete</span>
            </button>
          )}
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" onClick={save} disabled={!ready}>
            {editing === undefined ? "Add" : "Save"}
          </button>
        </>
      }
    >
      <div className="bi-calc">
        <div className="bi-calc-main">
          <div className="field">
            <label htmlFor="calc-name">Name</label>
            <input id="calc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Profit margin" maxLength={64} autoFocus spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor="calc-formula">Formula</label>
            <textarea
              id="calc-formula"
              ref={box}
              className="bi-calc-formula"
              value={formula}
              onChange={(e) => setFormula(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
              }}
              placeholder="sum([profit]) / sum([sales])"
              rows={5}
              spellCheck={false}
              aria-describedby="calc-check"
            />
            <div id="calc-check" className="bi-calc-check small" aria-live="polite">
              {!cleanName || !formula.trim() ? (
                <span className="faint">Write fields in [brackets]. Text goes in 'quotes'. Ctrl+Enter saves.</span>
              ) : !current ? (
                <Spinner />
              ) : current.error ? (
                <span className="error-text">{current.error}</span>
              ) : current.field ? (
                <span className="row">
                  <TypeGlyph type={current.field.type} />
                  <span>{describe(current.field)}</span>
                </span>
              ) : null}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Fields</span>
            <div className="bi-calc-fields">
              {usable.map((f) => (
                <button key={f.name} className="bi-calc-chip" onMouseDown={keepFocus} onClick={() => insert(fieldToken(f.name))} title={`Put ${fieldToken(f.name)} in the formula`}>
                  <TypeGlyph type={f.type} />
                  <span className="ellipsis">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="bi-calc-ref" aria-label="Functions">
          {FUNCTION_GROUPS.map((group) => (
            <div key={group.title}>
              <h4 className="bi-group">{group.title}</h4>
              {group.items.map(([text, help]) => (
                <button key={text} className="bi-calc-fn" onMouseDown={keepFocus} onClick={() => insert(text)} title={help || text}>
                  <code>{text}</code>
                  {help && <span className="faint">{help}</span>}
                </button>
              ))}
            </div>
          ))}
          <p className="faint small">
            <Icon name="info" size={11} /> + − × ÷ are <code>+ - * /</code>; <code>%</code> is the remainder. Dividing by zero gives an empty value.
          </p>
        </div>
      </div>
    </Modal>
  );
}
