import type { CSSProperties } from "react";
import type { PeakSelection } from "./peakExamples";
import { useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Prediction, Spectrum } from "../api/client";
import { SpectrumChart } from "./Chart";
import { ErrorNotice } from "./Feedback";
import { Icon, SpectrumMark } from "./Icon";
import "./SpectrumPresentation.css";
import { elementNames } from "../elementNames";
import { elementColor } from "./peakExamples";
import { ElementBarcode } from "./ElementBarcode";

type PresentationProps = {
  spectrum: Spectrum;
  prediction?: Prediction;
  modelId?: string;
  busy: boolean;
  error: Error | null;
  selectedLine: PeakSelection | null;
  onSelectLine: (selection: PeakSelection | null) => void;
  onRecognize: () => void;
  onExit: () => void;
};

const wavelength = new Intl.NumberFormat("ru", { maximumFractionDigits: 3 });

export function SpectrumSource({ spectrum }: { spectrum: Spectrum }) {
  return (
    <span className="spectrum-source">
      <Icon name={spectrum.origin === "uploaded" ? "file" : "flask"} size={16} />
      {spectrum.origin === "uploaded" ? "Загруженный CSV" : "Синтетический образец"}
    </span>
  );
}

export function SpectrumPresentation({
  spectrum, prediction, modelId, busy, error, selectedLine, onSelectLine, onRecognize, onExit,
}: PresentationProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const x = spectrum.wavelength_nm;
  return (
    <dialog
      className="spectrum-presentation"
      ref={ref}
      aria-labelledby="presentation-title"
      onCancel={event => { event.preventDefault(); onExit(); }}
    >
      <div className="presentation-frame">
        <header className="presentation-bar">
          <span className="presentation-brand"><SpectrumMark />SpectraLab</span>
          <button type="button" className="presentation-exit" onClick={onExit}>
            <Icon name="close" size={17} />Выйти из показа<kbd aria-hidden="true">Esc</kbd>
          </button>
        </header>
        <section className="presentation-instrument">
          <div className="presentation-heading">
            <div>
              <SpectrumSource spectrum={spectrum} />
              <h2 id="presentation-title">{spectrum.measurement_metadata?.sample_id || "Эмиссионный спектр"}</h2>
            </div>
            <dl className="presentation-readings">
              {x.length > 0 && <div>
                <dt>Диапазон, нм</dt>
                <dd>{wavelength.format(x[0])}–{wavelength.format(x[x.length - 1])}</dd>
              </div>}
              <div><dt>Отсчёты</dt><dd>{x.length.toLocaleString("ru")}</dd></div>
            </dl>
          </div>
          {!prediction && (
            <div className="presentation-recognize">
              <button type="button" className="primary" disabled={!modelId || busy} onClick={onRecognize}>
                <Icon name="play" size={18} />
                {busy ? "Распознавание…" : error ? "Повторить распознавание" : "Распознать элементы"}
              </button>
              {!modelId && <span>Выберите доступную модель на экране анализа.</span>}
            </div>
          )}
          <ErrorNotice error={error} />
          <SpectrumChart spectrum={spectrum} prediction={prediction} presentation
            selectedLine={selectedLine} onSelectLine={onSelectLine} />
          {prediction && spectrum.reference_source === "demo_fixture" && prediction.detected_elements.length > 0 && (
            <ul className="presentation-barcodes" aria-label="Справочные линии найденных элементов">
              {prediction.detected_elements.map((symbol) => (
                <li key={symbol} style={{ "--peak-color": elementColor(symbol) } as CSSProperties}>
                  <span className="presentation-barcode-symbol">{symbol}</span>
                  <span className="presentation-barcode-name">{elementNames[symbol] ?? symbol}</span>
                  <ElementBarcode element={symbol} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <footer className="presentation-footer">
          <span>Справочник <b>{spectrum.reference_source}</b></span>
          {modelId && <span>Метод <Link to={`/methods?model=${encodeURIComponent(modelId)}`}
            state={{returnTo: location.pathname + location.search}}
            aria-label={`Как работает метод ${modelId}`}>{modelId} <Icon name="arrowRight" size={14} /></Link></span>}
        </footer>
      </div>
    </dialog>
  );
}
