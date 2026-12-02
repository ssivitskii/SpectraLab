import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { demoLines } from "../lib/demoLines";

describe("demoLines", () => {
  it("matches data/fixtures/demo_lines.csv", () => {
    const csv = readFileSync(resolve(__dirname, "../../../data/fixtures/demo_lines.csv"), "utf8").trim().split("\n");
    const header = csv[0].split(",");
    const rows = csv.slice(1).map((row) => Object.fromEntries(row.split(",").map((value, i) => [header[i], value])));
    expect(demoLines).toEqual(rows.map((row) => ({
      element: row.element, nm: Number(row.wavelength_nm), relative: Number(row.relative_intensity),
    })));
  });
});
