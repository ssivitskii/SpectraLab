import { useCallback, useId, useState } from "react";
import type { PlasmaElement } from "../api/client";
import { CalibrationTransferCard } from "./CalibrationTransferCard";
import { DossierModal } from "./DossierModal";
import { Icon } from "./Icon";
import { PlasmaDiagnosticsCard } from "./PlasmaDiagnosticsCard";
import { QuantitativeAssayCard } from "./QuantitativeAssayCard";
import { SelfAbsorptionCard } from "./SelfAbsorptionCard";
import type { CertifiedSample } from "../lib/realSample";

type SpectrumInput = {
  wavelengthNm: number[];
  intensity: number[];
  medium: "air" | "vacuum";
  spectrumId?: string;
  seriesId?: string;
  certified?: CertifiedSample;
};

export function SpectrumDiagnostics(input: SpectrumInput) {
  const sections = [
    ["plasma", "Плазма"],
    ["absorption", "Самопоглощение"],
    ["assay", "Состав оксидов"],
    ["transfer", "Калибровочный перенос"],
  ] as const;
  const [active, setActive] = useState<(typeof sections)[number][0] | null>(null);
  const sectionId = useId();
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
    <section className="panel spectrum-diagnostics" aria-label="Диагностика спектра">
      <header className="diagnostics-header">
        <h2><Icon name="activity" />Диагностика спектра</h2>
        <button type="button" data-testid="generate-dossier-btn" disabled={!signal} onClick={() => setOpen(true)}>
          <Icon name="file" size={16} />{input.seriesId ? "Досье серии" : "Досье спектра"}
        </button>
      </header>
      <div className="diagnostics-options" role="group" aria-label="Выбор расчёта">
        {sections.map(([key, label]) => (
          <button type="button" key={key} aria-expanded={active === key} aria-controls={sectionId}
            onClick={() => setActive(active === key ? null : key)}>
            {label}<Icon name="chevronDown" size={15} />
          </button>
        ))}
      </div>
      {profile !== "identity" && <p className="muted" role="status">
        {signal ? "Профиль переноса" : "Ожидается результат переноса"} · {profile}
      </p>}
      <div id={sectionId} className="diagnostics-panel" hidden={!active}>
        {(active === "transfer" || profile !== "identity") && (
          <div hidden={active !== "transfer"}>
            <CalibrationTransferCard {...input} onProfileChange={setProfile} onTransferApplied={receive} />
          </div>
        )}
        {signal && active === "plasma" && (
          <PlasmaDiagnosticsCard {...signal} element={element} onElementChange={setElement}
            fwhm={fwhm} onFwhmChange={setFwhm} />
        )}
        {signal && active === "absorption" && <SelfAbsorptionCard {...signal} element={element} fwhm={fwhm} />}
        {signal && active === "assay" && (
          <QuantitativeAssayCard {...signal} certified={input.certified} confidence={confidence} onConfidenceChange={setConfidence} />
        )}
        {!signal && active !== "transfer" && <p>Проверьте выбранный профиль в разделе «Калибровочный перенос».</p>}
      </div>
      <DossierModal spectrumId={input.spectrumId} seriesId={input.seriesId} medium={input.medium}
        transferProfileId={profile} confidenceLevel={confidence} plasmaElement={element}
        plasmaFwhmNm={fwhm} isOpen={open} onClose={() => setOpen(false)} />
    </section>
  );
}
