from __future__ import annotations

import csv
import datetime
import hashlib
import io
import json
import uuid
from html import escape
from pathlib import Path
from typing import Any

import numpy as np
from spectralab_ml.models.calibration_transfer import CalibrationTransferResult
from spectralab_ml.models.explainability import (
    ExplainabilityReport,
    analyze_spectral_explainability,
)
from spectralab_ml.models.quantitative import get_default_quantitative_regressor
from spectralab_ml.simulation.diagnostics import analyze_plasma_diagnostics
from spectralab_ml.simulation.self_absorption import cf_libs_from_fit

from app.services.assay_check import assay_check, check_code, check_label


def mcwhirter_label(value: bool | None) -> str:
    return {
        True: "Критерий МакВиртера выполнен",
        False: "Критерий МакВиртера не выполнен",
        None: "Недостаточно данных для проверки критерия МакВиртера",
    }[value]


DOMAIN_LABELS = {
    "in_domain": "в калибровке",
    "near_boundary": "на границе калибровки",
    "out_of_domain": "вне калибровки",
    "below_lod": "ниже предела обнаружения",
    "not_covered": "нет оценки: не хватает диапазона спектра",
    "no_signal": "нет оценки: нет сигнала линий",
    "insufficient_calibration": "нет оценки: мало образцов для интервала",
}


def domain_label(status: str) -> str:
    return DOMAIN_LABELS.get(status, "нет оценки")


def display_number(value: float | None, digits: int = 3) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


class DossierStorage:
    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True)
        self._cache: dict[str, dict[str, Any]] = {}

    def generate_dossier(
        self,
        wave: np.ndarray,
        flux: np.ndarray,
        *,
        spectrum_id: str | None = None,
        transfer_profile_id: str = "identity",
        plasma_element: str = "auto",
        plasma_fwhm_nm: float = 0.10,
        quantitative_targets: list[str] | None = None,
        confidence_level: float = 0.95,
        medium: str = "vacuum",
        provenance: dict | None = None,
        transfer_result: CalibrationTransferResult | None = None,
    ) -> dict[str, Any]:
        """Generate comprehensive measurement dossier covering provenance, assay, and lines."""
        dossier_id = f"dos_{uuid.uuid4().hex[:12]}"
        now_utc = datetime.datetime.now(datetime.UTC).isoformat()

        # SHA-256 of processed spectral arrays
        sha = hashlib.sha256()
        sha.update(wave.tobytes())
        sha.update(flux.tobytes())
        spectrum_sha256 = sha.hexdigest()

        # 1. Calibration transfer diagnostics
        transfer_dto = None
        if transfer_result is not None:
            diag = transfer_result.diagnostics
            transfer_dto = {
                "shift_detected_nm": diag.shift_detected_nm,
                "rmsd_change": diag.rmsd_change,
                "mean_correction_factor": diag.mean_correction_factor,
                "window_half_width": diag.window_half_width,
                "alpha": diag.alpha,
                "applied_method": diag.applied_method,
                "condition_number": diag.condition_number,
            }

        # 2. Spectral Explainability & NIST line attribution
        explain_report: ExplainabilityReport = analyze_spectral_explainability(
            wave, flux, medium=medium
        )
        explain_dto = explain_report.to_dict()

        # 3. Plasma Diagnostics (LTE & Boltzmann)
        plasma_diag = analyze_plasma_diagnostics(
            wave,
            flux,
            element=plasma_element,
            instrumental_fwhm_nm=plasma_fwhm_nm,
            medium=medium,
        )
        plasma_summary = {**plasma_diag.summary, "stark": plasma_diag.stark.to_dict()}
        cf_report = cf_libs_from_fit(wave, flux, plasma_diag.boltzmann, medium=medium)
        density_message = plasma_diag.stark.status_message
        # 4. Quantitative Composition Assay (v4: PLS and line Ridge, conformal intervals)
        regressor = get_default_quantitative_regressor()
        quant_report = regressor.predict(
            wave,
            flux,
            targets=quantitative_targets,
            confidence_level=confidence_level,
            medium=medium,
        )
        quant_dto = quant_report.to_dict()
        provenance = dict(provenance or {})
        provenance["assay_sha256"] = regressor.calibration_sha256
        # v4 takes SiO2, Al2O3 and MgO from the PLS artifact; record its bytes too.
        provenance["assay_pls_sha256"] = regressor.pls_sha256

        # 5. Executive summary synthesis
        t_val = plasma_summary["temperature_k"]
        t_err = plasma_summary["temperature_uncertainty_k"]
        te_str = (
            f"Te = {t_val:.0f} ± {t_err:.0f} K"
            if plasma_summary["diagnostics_ready"]
            else "Te не определена"
        )
        density = plasma_summary["electron_density_cm3"]
        density_text = "нет оценки" if density is None else f"{density:.2e} см⁻³"
        ne_str = f", ne = {density_text}" if density is not None else ""
        lte_str = mcwhirter_label(plasma_summary["lte_valid"])
        quant_mass = display_number(quant_report.total_detected_mass_wt_percent, 2)

        checks = {
            p["species"]: assay_check(quant_report.model_version, p)
            for p in quant_dto["predictions"]
        }
        failed = [species for species, check in checks.items() if check and not check[0]]
        failed_text = (
            f" Не прошли проверку на ChemCam: {', '.join(failed)}. Эти оценки — только ориентир."
            if failed
            else ""
        )

        exec_summary = (
            f"{explain_report.summary} "
            f"Параметры плазмы: {te_str}{ne_str} ({lte_str}). "
            "Исследовательская калибровка ChemCam LANL. "
            f"Сумма оценённых оксидов: {quant_mass} мас.%. Уровень {confidence_level:.0%}."
            f"{failed_text}"
        )

        # 6. Markdown Report Generation
        quant_header = (
            f"**Модель:** `{quant_report.model_id}` | "
            f"**Доверие:** {confidence_level:.0%} | "
            f"**Сумма оксидов:** {quant_mass} мас.%"
        )
        elements_str = (
            ", ".join(explain_report.detected_elements)
            if explain_report.detected_elements
            else "нет"
        )

        md_lines = [
            f"# Измерительное досье спектра {dossier_id}",
            "",
            f"**Дата генерации (UTC):** `{now_utc}`  ",
            f"**Идентификатор спектра:** `{spectrum_id or 'Прямой массив'}`  ",
            f"**Криптографический хэш (SHA-256):** `{spectrum_sha256}`  ",
            f"**Спектральный диапазон:** {wave[0]:.2f} – {wave[-1]:.2f} нм ({len(wave)} точек)  ",
            f"**Происхождение:** {json.dumps(provenance, ensure_ascii=False)}",
            f"**Профиль переноса калибровки:** `{transfer_profile_id}`  ",
            "",
            "## 1. Резюме измерения",
            exec_summary,
            "",
            "## 2. Физическое состояние плазмы (LTE)",
            f"- **Температура электронов Te:** {te_str}",
            f"- **Плотность электронов ne:** {density_text}",
            f"- Hα: {density_message}",
            f"- **Критерий МакВиртера (LTE):** {lte_str}",
            f"- **Согласие точек с прямой Больцмана, R²:** "
            f"{display_number(plasma_summary['boltzmann_r_squared'], 4)}",
            f"- {plasma_summary['temperature_message']}",
            "",
            f"### CF-LIBS · температура по {cf_report.temperature_element}",
            cf_report.summary,
            "",
            "## 3. Состав: оксиды",
            quant_header,
            "",
            "| Оксид | Содержание (мас.%) | Доверительный интервал | Область применимости | "
            "Отклонение h | Проверка на ChemCam |",
            "| :--- | :---: | :---: | :---: | :---: | :--- |",
        ]
        for pred in quant_report.predictions:
            md_lines.append(
                f"| **{pred.species}** | {display_number(pred.value_wt_percent)} | "
                f"[{display_number(pred.lower_wt_percent)} – "
                f"{display_number(pred.upper_wt_percent)}] | "
                f"{domain_label(pred.status)} | {display_number(pred.leverage, 2)} | "
                f"{check_label(checks[pred.species])} |"
            )

        md_lines.extend(
            [
                "",
                "## 4. Линии элементов",
                f"- **Чистота спектра:** {explain_report.spectral_purity_score:.1%}",
                f"- **Обнаруженные элементы:** {elements_str}",
                f"- **Число обнаруженных спектральных наложений:** {explain_report.blend_count}",
                "",
                "| Линия (NIST) | λ в вакууме (нм) | λ измеренная (нм) | Пик | "
                "Фон | Пик − фон | Сигнал/фон | Наложение |",
                "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
            ]
        )
        for line in explain_report.lines:
            if line.detected:
                blend_str = (
                    f"Да ({', '.join(line.interfering_elements)})" if line.is_blend else "Нет"
                )
                md_lines.append(
                    f"| {line.line_name} | {line.wavelength_vacuum_nm:.2f} | "
                    f"{line.measured_wavelength_nm:.2f} | {line.peak_intensity:.1f} | "
                    f"{line.background_intensity:.1f} | {line.net_intensity:.1f} | "
                    f"{line.signal_to_background_ratio:.2f} | {blend_str} |"
                )

        markdown_report = "\n".join(md_lines)

        dossier_data: dict[str, Any] = {
            "dossier_id": dossier_id,
            "provenance": provenance,
            "spectrum_id": spectrum_id,
            "created_at_utc": now_utc,
            "sha256": spectrum_sha256,
            "point_count": len(wave),
            "wavelength_range_nm": [float(wave[0]), float(wave[-1])],
            "transfer": transfer_dto,
            "plasma": plasma_summary,
            "cf_libs": cf_report.to_dict(),
            "quantitative": quant_dto,
            "explainability": explain_dto,
            "executive_summary": exec_summary,
            "markdown_report": markdown_report,
        }

        # Cache in memory and write to disk
        self._cache[dossier_id] = dossier_data
        out_file = self.directory / f"{dossier_id}.json"
        out_file.write_text(
            json.dumps(dossier_data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

        return dossier_data

    def get(self, dossier_id: str) -> dict[str, Any] | None:
        if dossier_id in self._cache:
            return self._cache[dossier_id]
        path = self.directory / f"{dossier_id}.json"
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            self._cache[dossier_id] = data
            return data
        except (OSError, json.JSONDecodeError):
            return None

    def render_html(self, dossier: dict[str, Any]) -> str:
        """Render a clean HTML document suitable for browser preview or PDF printing."""
        title = f"Измерительное досье — {dossier['dossier_id']}"
        now = dossier["created_at_utc"]
        sha = dossier["sha256"]
        wl_range = dossier["wavelength_range_nm"]
        exec_sum = dossier["executive_summary"]
        plasma = dossier.get("plasma") or {}
        quant = dossier.get("quantitative") or {}
        explain = dossier.get("explainability") or {}

        # Quant table rows
        quant_rows = []
        for p in quant.get("predictions", []):
            check = assay_check(quant.get("model_version"), p)
            check_style = "color:#b45309;font-weight:600;" if check and not check[0] else ""
            st_color = (
                "#10b981"
                if p["status"] == "in_domain"
                else ("#f59e0b" if p["status"] == "near_boundary" else "#ef4444")
            )
            val = p["value_wt_percent"]
            low = p["lower_wt_percent"]
            high = p["upper_wt_percent"]
            st = p["status"]
            lev = p["leverage"]
            badge_style = (
                f"background:{st_color}22;color:{st_color};padding:2px 6px;"
                "border-radius:4px;font-size:12px;font-weight:600;"
            )
            quant_rows.append(
                f"<tr>"
                f"<td style='font-weight:600;'>{p['species']}</td>"
                f"<td>{display_number(val)}</td>"
                f"<td>[{display_number(low)} – {display_number(high)}]</td>"
                f"<td><span style='{badge_style}'>{domain_label(st)}</span></td>"
                f"<td>{display_number(lev, 2)}</td>"
                f"<td style='{check_style}'>{check_label(check)}</td>"
                f"</tr>"
            )
        quant_table = "\n".join(quant_rows)

        # Lines table rows
        line_rows = []
        for line in explain.get("lines", []):
            if line.get("detected"):
                is_blend = line.get("is_blend", False)
                interf = ", ".join(line.get("interfering_elements", []))
                blend_badge = (
                    f"<span style='color:#ef4444;font-weight:600;'>Да ({interf})</span>"
                    if is_blend
                    else "<span style='color:#10b981;'>Нет</span>"
                )
                line_rows.append(
                    f"<tr>"
                    f"<td>{line['line_name']}</td>"
                    f"<td>{line['wavelength_vacuum_nm']:.2f}</td>"
                    f"<td>{line['measured_wavelength_nm']:.2f}</td>"
                    f"<td>{line['peak_intensity']:.1f}</td>"
                    f"<td>{line['background_intensity']:.1f}</td>"
                    f"<td>{line['net_intensity']:.1f}</td>"
                    f"<td style='font-weight:600;'>{line['signal_to_background_ratio']:.2f}</td>"
                    f"<td>{blend_badge}</td>"
                    f"</tr>"
                )
        lines_table = "\n".join(line_rows)

        t_k = plasma.get("temperature_k", 0)
        t_u = plasma.get("temperature_uncertainty_k", 0)
        density = plasma.get("electron_density_cm3")
        ne_val = "нет оценки" if density is None else f"{density:.2e} см⁻³"
        stark_message = escape((plasma.get("stark") or {}).get("status_message") or "")
        lte_txt = mcwhirter_label(plasma.get("lte_valid"))
        r2_text = display_number(plasma.get("boltzmann_r_squared"), 4)
        message = escape(plasma.get("temperature_message") or "")
        cf_section = ""
        if cf := dossier.get("cf_libs"):
            cf_section = (
                f"<h3>CF-LIBS · температура по {escape(cf['temperature_element'] or '')}</h3>"
                f"<p>{escape(cf['summary'])}</p>"
            )
        purity_val = explain.get("spectral_purity_score", 1.0)
        blend_num = explain.get("blend_count", 0)

        css = (
            "body { font-family: -apple-system, sans-serif; margin: 40px auto; "
            "max-width: 960px; color: #1e293b; background: #fff; line-height: 1.5; }\n"
            "h1 { color: #0f172a; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; }\n"
            "h2 { color: #1e293b; margin-top: 32px; border-bottom: 1px solid #e2e8f0; }\n"
            ".provenance { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; "
            "padding: 16px; margin-bottom: 24px; font-size: 14px; }\n"
            ".summary-box { background: #eff6ff; border-left: 4px solid #3b82f6; "
            "padding: 12px 16px; margin-bottom: 24px; font-size: 15px; color: #1e3a8a; }\n"
            "table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 14px; }\n"
            "th, td { padding: 8px 12px; border: 1px solid #e2e8f0; text-align: left; }\n"
            "th { background: #f8fafc; font-weight: 600; color: #475569; }\n"
            "tr:nth-child(even) { background: #fcfcfd; }\n"
        )
        sample_str = dossier.get("spectrum_id") or "Прямой спектральный массив"
        provenance_text = escape(json.dumps(dossier.get("provenance") or {}, ensure_ascii=False))
        temperature = (
            f"{t_k:.0f} ± {t_u:.0f} K" if plasma.get("diagnostics_ready") else "нет оценки"
        )
        n_pts = dossier["point_count"]
        wl_str = f"{wl_range[0]:.2f} – {wl_range[1]:.2f} нм ({n_pts} точек)"
        purity_str = (
            f"<strong>Чистота спектра:</strong> {purity_val:.1%} | "
            f"<strong>Наложения линий:</strong> {blend_num}"
        )
        html = f"""<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>{title}</title>
  <style>{css}</style>
</head>
<body>
  <h1>{title}</h1>
  <div class="provenance">
    <div><strong>Дата генерации (UTC):</strong> {now}</div>
    <div><strong>Хэш спектра (SHA-256):</strong> <code>{sha}</code></div>
    <div><strong>Диапазон длин волн:</strong> {wl_str}</div>
    <div><strong>Идентификатор образца:</strong> {escape(sample_str)}</div>
    <div><strong>Происхождение:</strong> {provenance_text}</div>
  </div>

  <h2>1. Резюме измерения</h2>
  <div class="summary-box">{exec_sum}</div>

  <h2>2. Физическое состояние плазмы (LTE)</h2>
  <ul>
    <li><strong>Температура электронов T<sub>e</sub>:</strong> {temperature}</li>
    <li>{message}</li>
    <li><strong>Плотность электронов n<sub>e</sub>:</strong> {ne_val} {stark_message}</li>
    <li><strong>Критерий МакВиртера:</strong> {lte_txt}</li>
    <li><strong>Согласие точек с прямой Больцмана, R²:</strong> {r2_text}</li>
  </ul>

  {cf_section}

  <h2>3. Состав: оксиды</h2>
  <table>
    <thead>
      <tr>
        <th>Оксид</th>
        <th>Содержание (мас.%)</th>
        <th>Доверительный интервал</th>
        <th>Область применимости</th>
        <th>Отклонение h</th>
        <th>Проверка на ChemCam</th>
      </tr>
    </thead>
    <tbody>
      {quant_table}
    </tbody>
  </table>

  <h2>4. Линии элементов по справочнику NIST</h2>
  <p>{purity_str}</p>
  <table>
    <thead>
      <tr>
        <th>Переход NIST</th>
        <th>λ в вакууме (нм)</th>
        <th>λ измеренная (нм)</th>
        <th>Пик</th>
        <th>Фон</th>
        <th>Пик − фон</th>
        <th>Сигнал/фон</th>
        <th>Наложение</th>
      </tr>
    </thead>
    <tbody>
      {lines_table}
    </tbody>
  </table>
</body>
</html>
"""
        return html

    def render_csv(self, dossier: dict[str, Any]) -> str:
        """Render CSV string with all cataloged line measurements and attribution."""
        output = io.StringIO()
        fieldnames = [
            "element",
            "ion_stage",
            "line_name",
            "target_oxide",
            "wavelength_vacuum_nm",
            "measured_wavelength_nm",
            "peak_intensity",
            "background_intensity",
            "net_intensity",
            "signal_to_background_ratio",
            "detected",
            "is_blend",
            "interfering_elements",
            "relative_contribution_score",
            "series_id",
            "input_sha256",
            "transfer_profile_id",
            "accepted_shot_numbers",
            "assay_status",
            "assay_wt_percent",
            "assay_warning",
            "assay_check",
        ]
        writer = csv.DictWriter(output, fieldnames=fieldnames)
        writer.writeheader()

        lines = (dossier.get("explainability") or {}).get("lines", [])
        provenance = dossier.get("provenance") or {}
        quantitative = dossier.get("quantitative") or {}
        predictions = {p["species"]: p for p in quantitative.get("predictions", [])}
        for line in lines:
            row = dict(line)
            for key in ("series_id", "input_sha256", "transfer_profile_id"):
                row[key] = provenance.get(key)
            row["accepted_shot_numbers"] = ",".join(
                map(str, provenance.get("accepted_shot_numbers", []))
            )
            pred = predictions.get(row["target_oxide"], {})
            row.update(
                assay_status=pred.get("status"),
                assay_wt_percent=pred.get("value_wt_percent"),
                assay_warning=pred.get("warning"),
                assay_check=check_code(assay_check(quantitative.get("model_version"), pred)),
            )
            row["interfering_elements"] = ";".join(row.get("interfering_elements", []))
            writer.writerow(row)

        return output.getvalue()
