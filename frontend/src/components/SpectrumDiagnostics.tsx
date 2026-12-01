import { useCallback, useState } from "react";
import type { PlasmaElement } from "../api/client";
import { CalibrationTransferCard } from "./CalibrationTransferCard";
import { DossierModal } from "./DossierModal";
import { Icon } from "./Icon";
import { PlasmaDiagnosticsCard } from "./PlasmaDiagnosticsCard";
import { QuantitativeAssayCard } from "./QuantitativeAssayCard";
import { SelfAbsorptionCard } from "./SelfAbsorptionCard";

type SpectrumInput = {
  wavelengthNm: number[];
  intensity: number[];
  medium: "air" | "vacuum";
  spectrumId?: string;
  seriesId?: string;
};

export function SpectrumDiagnostics(input: SpectrumInput) {
  const [profile, setProfile] = useState("identity");
  const [open, setOpen] = useState(false);
  const [confidence, setConfidence] = useState(0.95);
  const [element, setElement] = useState<PlasmaElement>("auto");
  const [fwhm, setFwhm] = useState(0.1);
  const [corrected, setCorrected] = useState<{
    wavelengthNm: number[];
    intensity: number[];
    profile: string;
  }>();
  const receive = useCallback((wavelengthNm: number[], intensity: number[], applied: string) => {
    setCorrected({ wavelengthNm, intensity, profile: applied });
  }, []);

  let signal;
  if (profile === "identity") {
    signal = input;
  } else if (corrected?.profile === profile) {
    signal = { wavelengthNm: corrected.wavelengthNm, intensity: corrected.intensity, medium: "vacuum" };
  }

  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", margin: "12px 0 8px" }}>
        <button type="button" className="primary" data-testid="generate-dossier-btn"
          disabled={!signal} onClick={() => setOpen(true)}>
          <Icon name="file" />
          {input.seriesId ? "Сформировать измерительное досье серии" : "Сформировать измерительное досье"}
        </button>
      </div>
      <DossierModal spectrumId={input.spectrumId} seriesId={input.seriesId} medium={input.medium}
        transferProfileId={profile} confidenceLevel={confidence} plasmaElement={element}
        plasmaFwhmNm={fwhm} isOpen={open} onClose={() => setOpen(false)} />
      <CalibrationTransferCard {...input} onProfileChange={setProfile} onTransferApplied={receive} />
      {signal && (
        <>
          <PlasmaDiagnosticsCard {...signal} element={element} onElementChange={setElement}
            fwhm={fwhm} onFwhmChange={setFwhm} />
          <SelfAbsorptionCard {...signal} element={element} fwhm={fwhm} />
          <QuantitativeAssayCard {...signal} confidence={confidence} onConfidenceChange={setConfidence} />
        </>
      )}
    </>
  );
}
