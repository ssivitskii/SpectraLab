/**
 * Real ChemCam measurement bundled for the "Серии" page: the original NASA PDS file, gzip only.
 * Metadata and composition repeat the record in data/reference/chemcam_adaptation_intake.json.
 */
export const realSample = {
  name: "SaA1",
  filename: "2019_06_28_152901_ccs.csv",
  asset: "examples/saa1_2019_06_28_152901_ccs.csv.gz",
  inputSha256: "aa69e43e6331f92e0dc295c124a652fa2362b9ee07ed576b19666632b440296f",
  sourceUrl:
    "https://pds-geosciences.wustl.edu/msl/msl-m-chemcam-libs-4_5-rdr-v1/mslccm_1xxx/calib/calib_2021/1600mm/saa1/2019_06_28_152901_ccs.csv",
  metadata: {
    measurement_id: "test:saa1:2019_06_28_152901_ccs",
    physical_sample_id: "saa1",
    family_id: "saa1",
    session_id: "chemcam-testbed-2019-06-28",
    instrument_id: "chemcam-lanl-testbed",
  },
  composition: { FeOT: 9.99, MgO: 10.42, CaO: 10.25, TiO2: 0.83, SiO2: 45.99, Al2O3: 12.76 },
};

export type CertifiedSample = { name: string; composition: Record<string, number> };

export async function loadRealSample(): Promise<File> {
  const response = await fetch(`${import.meta.env.BASE_URL}${realSample.asset}`);
  if (!response.ok) throw new Error("Не удалось загрузить файл реального образца.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some servers mark .gz files with Content-Encoding, then the browser has already unpacked them.
  const packed = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const csv = packed
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
    : bytes;
  return new File([csv], realSample.filename, { type: "text/csv" });
}
