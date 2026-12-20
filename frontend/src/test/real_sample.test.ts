// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { loadRealSample, loadRealSampleMean, realSample } from "../lib/realSample";

const packed = readFileSync(`public/${realSample.asset}`);
const { records } = JSON.parse(readFileSync("../data/reference/chemcam_adaptation_intake.json", "utf8"));
const record = records.find(
  (item: { measurement_id: string }) => item.measurement_id === realSample.metadata.measurement_id,
);

afterEach(() => vi.unstubAllGlobals());

it("unpacks the bundled file to the exact original measurement", async () => {
  vi.stubGlobal("fetch", async () => new Response(packed));
  const file = await loadRealSample();
  const csv = new Uint8Array(await file.arrayBuffer());
  expect(createHash("sha256").update(csv).digest("hex")).toBe(record.input_sha256);
  expect(realSample.inputSha256).toBe(record.input_sha256);

  // A server that sends Content-Encoding: gzip hands over the CSV already unpacked.
  vi.stubGlobal("fetch", async () => new Response(csv));
  expect((await loadRealSample()).size).toBe(record.input_bytes);
});

it("repeats the metadata and certified composition of the intake record", () => {
  expect(record).toMatchObject({ ...realSample.metadata, filename: realSample.filename, url: realSample.sourceUrl });
  for (const [oxide, value] of Object.entries(realSample.composition)) {
    expect(Number(record.composition_row[oxide])).toBe(value);
  }
});

it("averages shots 6 to 50 for the two-column file, as the profile was trained", async () => {
  vi.stubGlobal("fetch", async () => new Response(packed));
  const [header, ...rows] = (await (await loadRealSampleMean()).text()).split("\n");
  expect(header).toBe("wavelength_nm,intensity");
  const source = gunzipSync(packed).toString().split(/\r?\n/).filter((line) => /^\s*\d/.test(line)).map((line) => line.split(",").map(Number));
  expect(rows).toHaveLength(source.length);
  for (const index of [0, 3000, source.length - 1]) {
    const [nm, value] = rows[index].split(",").map(Number);
    const shots = source[index].slice(6, 51);
    expect(nm).toBe(source[index][0]);
    expect(value / (shots.reduce((sum, item) => sum + item, 0) / 45)).toBeCloseTo(1, 10);
  }
});
