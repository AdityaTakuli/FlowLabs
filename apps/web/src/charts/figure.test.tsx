import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { figure } from "./charts";

const html = (text: string) => renderToStaticMarkup(<>{figure(text)}</>);

describe("figure", () => {
  it("sets a unit smaller beside its number", () => {
    expect(html("1.2M")).toBe('1.2<span class="figure-unit">M</span>');
    expect(html("84.5%")).toBe('84.5<span class="figure-unit">%</span>');
    expect(html("12 ms")).toBe('12<span class="figure-unit">ms</span>');
  });

  it("leaves plain numbers and words alone", () => {
    expect(html("33,592")).toBe("33,592");
    expect(html("0.842")).toBe("0.842");
    expect(html("–")).toBe("–");
    expect(html("Mar 2025")).toBe("Mar 2025");
  });
});
