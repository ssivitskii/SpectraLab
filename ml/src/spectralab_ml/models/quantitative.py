"""Quantitative LIBS regression with conformal intervals and applicability domain."""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from spectralab_ml.data.wavelengths import air_to_vacuum
from spectralab_ml.preprocessing.spectrometer_norm import norm3, resample

# Conversion factors from pure element mass to stoichiometric oxide equivalent
OXIDE_FACTORS: dict[str, tuple[str, float, float]] = {
    # species: (element, factor_to_oxide, lod_wt_percent)
    "FeOT": ("Fe", 1.2865, 0.05),
    "MgO": ("Mg", 1.6583, 0.03),
    "CaO": ("Ca", 1.3992, 0.04),
    "TiO2": ("Ti", 1.6681, 0.02),
    "SiO2": ("Si", 2.1392, 0.10),
    "Al2O3": ("Al", 1.8895, 0.05),
}

# Key analytical lines (vacuum nm) for each target species
SPECIES_LINES: dict[str, tuple[float, ...]] = {
    "FeOT": (373.593, 382.151, 404.696, 426.167, 438.478),
    "MgO": (285.296, 383.339, 383.938, 517.413, 518.505),
    "CaO": (393.477, 396.959, 422.792, 443.621, 445.603),
    "TiO2": (378.712, 429.696, 445.039, 485.737, 501.567),
    "SiO2": (288.238, 390.663),
    "Al2O3": (394.512, 396.264),
}


@dataclass(frozen=True)
class QuantitativePrediction:
    species: str
    element: str
    value_wt_percent: float | None
    lower_wt_percent: float | None
    upper_wt_percent: float | None
    confidence_level: float
    unit: str
    status: str
    lod_wt_percent: float | None
    leverage: float | None
    warning: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class QuantitativeReport:
    predictions: tuple[QuantitativePrediction, ...]
    model_id: str
    model_version: str
    confidence_level: float
    total_detected_mass_wt_percent: float | None
    applicability_domain_summary: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "predictions": [p.to_dict() for p in self.predictions],
            "model_id": self.model_id,
            "model_version": self.model_version,
            "confidence_level": self.confidence_level,
            "total_detected_mass_wt_percent": self.total_detected_mass_wt_percent,
            "applicability_domain_summary": self.applicability_domain_summary,
        }


def extract_species_line_features(
    grid_nm: np.ndarray,
    radiance: np.ndarray,
    species: str,
    *,
    half_width_nm: float = 0.06,
    side_inner_nm: float = 0.12,
    side_outer_nm: float = 0.22,
    unavailable: float = 0.0,
) -> np.ndarray:
    """Extract normalized line intensities for a target oxide species."""
    lines = SPECIES_LINES.get(species, ())
    if not lines:
        return np.zeros(1, dtype=float)

    steps = np.diff(grid_nm)
    positive = np.maximum(radiance, 0.0)
    # Integrate observed bands only. A detector gap carries no measured flux.
    total_spectral_area = float(
        np.sum((positive[:-1] + positive[1:]) * 0.5 * np.where(steps <= 0.5, steps, 0.0))
    )
    norm_factor = 1e4 / max(total_spectral_area, 1e-12)

    step_est = float(np.median(np.diff(grid_nm))) if len(grid_nm) > 1 else 0.05
    hw = max(half_width_nm, step_est * 1.25)
    inner = max(side_inner_nm, hw + step_est * 0.5)
    outer = max(side_outer_nm, inner + step_est * 2.0)

    features = []
    for wl in lines:
        delta = np.abs(grid_nm - wl)
        peak_mask = delta <= hw
        side_mask = (delta >= inner) & (delta <= outer)

        if (
            step_est > 0.25
            or not np.any(peak_mask)
            or not np.any(side_mask & (grid_nm < wl))
            or not np.any(side_mask & (grid_nm > wl))
        ):
            features.append(unavailable)
            continue

        base = float(np.median(radiance[side_mask])) if np.any(side_mask) else 0.0
        net_curve = np.maximum(radiance[peak_mask] - base, 0.0)
        if np.sum(peak_mask) >= 2:
            net_area = float(np.trapezoid(net_curve, grid_nm[peak_mask]))
        else:
            net_area = float(net_curve[0] * step_est)
        features.append(net_area * norm_factor)

    return np.asarray(features, dtype=float)


@dataclass
class SpeciesCalibrationData:
    indices: list[int]
    coef: np.ndarray
    intercept: float
    conformal_residuals: np.ndarray
    mean_features: np.ndarray
    inv_cov: np.ndarray
    h_star: float
    context_species: tuple[str, ...] = ()
    # "lines": linear model on line-window features (v3).
    # "norm3": PLS on the per-spectrometer normalised full spectrum (v4); inv_cov and
    # h_star then live in PLS score space and q_star bounds the residual outside it.
    representation: str = "lines"
    axis: np.ndarray | None = None
    rotations: np.ndarray | None = None
    loadings: np.ndarray | None = None
    q_star: float | None = None


@dataclass(frozen=True)
class PLSAssessment:
    status: str
    value: float | None
    leverage: float | None
    residual_q: float | None
    raw_value: float | None = None


DOMAIN_FACTOR = 1.8


def clipped_warning(raw: float | None, element: str) -> str | None:
    """A negative linear estimate is reported as 0; say so instead of implying absence."""
    if raw is None or raw >= 0:
        return None
    return (
        f"Модель дала отрицательную оценку ({raw:.2f} мас.%), показан 0. Это не означает "
        f"отсутствия {element}: ориентируйтесь на интервал."
    )


def norm3_on_axis(axis: np.ndarray, wave: np.ndarray, flux: np.ndarray) -> np.ndarray:
    """Spectrum on the calibration axis, normalised per spectrometer; NaN where unmeasured."""
    if len(wave) == len(axis) and np.allclose(wave, axis):
        on_axis = flux
    else:
        on_axis = resample(axis, wave, flux)
    if not np.isfinite(on_axis).all():
        return np.full(len(axis), np.nan)
    return norm3(axis, on_axis)


def assess_pls(
    cal: SpeciesCalibrationData, x: np.ndarray, target_lines: np.ndarray
) -> PLSAssessment:
    """Coverage, direct line signal and score-space domain check for one PLS species."""
    if not np.isfinite(x).all() or not np.isfinite(target_lines).any():
        return PLSAssessment("not_covered", None, None, None)
    if not np.any(np.nan_to_num(target_lines, nan=0.0) > 0):
        return PLSAssessment("no_signal", None, None, None)
    centred = x - cal.mean_features
    scores = centred @ cal.rotations
    leverage = float(scores @ cal.inv_cov @ scores)
    residual_q = float(np.sum((centred - scores @ cal.loadings.T) ** 2))
    raw = float(x @ cal.coef + cal.intercept)
    value = float(np.clip(raw, 0, 100))
    if leverage > DOMAIN_FACTOR * cal.h_star or residual_q > DOMAIN_FACTOR * cal.q_star:
        return PLSAssessment("out_of_domain", value, leverage, residual_q, raw)
    boundary = leverage > cal.h_star or residual_q > cal.q_star
    status = "near_boundary" if boundary else "in_domain"
    return PLSAssessment(status, value, leverage, residual_q, raw)


CALIBRATION_FILE = Path(__file__).with_name("chemcam_assay_v3.json")
PLS_FILE = Path(__file__).with_name("chemcam_assay_v4_pls.npz")
PLS_FIELDS = (
    "coef",
    "intercept",
    "mean",
    "rotations",
    "loadings",
    "inv_cov",
    "h_star",
    "q_star",
    "residuals",
)


def load_pls_calibrations(path: Path) -> tuple[dict[str, SpeciesCalibrationData], str]:
    raw = path.read_bytes()
    with np.load(path, allow_pickle=False) as archive:
        axis = archive["axis"]
        calibrations = {}
        for sp in archive["species"].tolist():
            item = {field: archive[f"{sp}/{field}"] for field in PLS_FIELDS}
            calibrations[sp] = SpeciesCalibrationData(
                indices=[],
                coef=item["coef"],
                intercept=float(item["intercept"]),
                conformal_residuals=item["residuals"],
                mean_features=item["mean"],
                inv_cov=item["inv_cov"],
                h_star=float(item["h_star"]),
                representation="norm3",
                axis=axis,
                rotations=item["rotations"],
                loadings=item["loadings"],
                q_star=float(item["q_star"]),
            )
    return calibrations, hashlib.sha256(raw).hexdigest()


class QuantitativeAssayRegressor:
    """Development calibration for the ChemCam LANL testbed."""

    model_id = "chemcam-assay-development"

    def __init__(
        self,
        calibrations: dict[str, SpeciesCalibrationData] | None = None,
        *,
        pls_file: Path | None = PLS_FILE,
    ) -> None:
        self.calibration_sha256 = None
        self.pls_sha256 = None
        explicit = calibrations is not None
        if calibrations is None:
            raw = CALIBRATION_FILE.read_bytes()
            self.calibration_sha256 = hashlib.sha256(raw).hexdigest()
            artifact = json.loads(raw)
            calibrations = {
                sp: SpeciesCalibrationData(
                    **{
                        key: np.asarray(value)
                        if key in {"coef", "conformal_residuals", "mean_features", "inv_cov"}
                        else value
                        for key, value in calibration.items()
                    }
                )
                for sp, calibration in artifact["species"].items()
            }
        if not explicit and pls_file is not None and pls_file.exists():
            pls, self.pls_sha256 = load_pls_calibrations(pls_file)
            calibrations = {**calibrations, **pls}
        self.calibrations = calibrations
        self.model_version = (
            "4" if any(c.representation == "norm3" for c in calibrations.values()) else "3"
        )

    def predict(
        self,
        wavelength_nm: Sequence[float] | np.ndarray,
        intensity: Sequence[float] | np.ndarray,
        *,
        targets: Sequence[str] | None = None,
        confidence_level: float = 0.95,
        medium: str = "vacuum",
    ) -> QuantitativeReport:
        """Predict quantitative mass fraction with conformal intervals and domain check."""
        wave = np.asarray(wavelength_nm, dtype=float)
        flux = np.asarray(intensity, dtype=float)

        if (
            wave.ndim != 1
            or wave.shape != flux.shape
            or len(wave) < 2
            or not np.isfinite(wave).all()
            or not np.isfinite(flux).all()
            or not np.all(np.diff(wave) > 0)
        ):
            raise ValueError("Required finite intensity and strictly increasing wavelength axis")
        if not 0 < confidence_level < 1 or medium not in {"air", "vacuum"}:
            raise ValueError("Invalid confidence level or wavelength medium")
        if medium == "air":
            wave = air_to_vacuum(wave)

        lines = {}

        def features_for(species: str) -> np.ndarray:
            if species not in lines:
                lines[species] = extract_species_line_features(
                    wave, flux, species, unavailable=np.nan
                )
            return lines[species]

        spectra = {}

        def spectrum_on(axis: np.ndarray) -> np.ndarray:
            key = id(axis)
            if key not in spectra:
                spectra[key] = norm3_on_axis(axis, wave, flux)
            return spectra[key]

        predictions = []
        for sp in dict.fromkeys(targets or OXIDE_FACTORS):
            if sp not in self.calibrations:
                raise ValueError(f"Unknown assay component: {sp}")
            cal = self.calibrations[sp]
            target_lines = features_for(sp)
            rank = math.ceil((len(cal.conformal_residuals) + 1) * confidence_level)
            if cal.representation == "norm3":
                predictions.append(
                    self._predict_pls(
                        sp, cal, spectrum_on(cal.axis), target_lines, rank, confidence_level
                    )
                )
                continue
            if cal.context_species:
                full = np.concatenate([features_for(name) for name in cal.context_species])
                features = full[cal.indices]
            else:
                features = target_lines[cal.indices]
            value = lower = upper = leverage = warning = None
            if not np.isfinite(features).all():
                status = "not_covered"
                warning = "Недостаточное покрытие аналитических линий или локального фона."
            elif not np.any((target_lines if cal.context_species else features) > 0):
                status = "no_signal"
                warning = "В измеренных окнах нет положительного сигнала над фоном."
            else:
                diff = features - cal.mean_features
                leverage = float(diff @ cal.inv_cov @ diff)
                if leverage > 1.8 * cal.h_star:
                    status = "out_of_domain"
                    warning = "Оценка недоступна вне области калибровки ChemCam."
                elif rank > len(cal.conformal_residuals):
                    status = "insufficient_calibration"
                    warning = "Недостаточно калибровочных образцов для выбранного интервала."
                else:
                    status = "near_boundary" if leverage > cal.h_star else "in_domain"
                    raw = float(features @ cal.coef + cal.intercept)
                    value = float(np.clip(raw, 0, 100))
                    warning = clipped_warning(raw, OXIDE_FACTORS[sp][0])
                    margin = cal.conformal_residuals[rank - 1]
                    lower, upper = max(0.0, value - margin), min(100.0, value + margin)
            predictions.append(
                QuantitativePrediction(
                    species=sp,
                    element=OXIDE_FACTORS[sp][0],
                    value_wt_percent=value,
                    lower_wt_percent=lower,
                    upper_wt_percent=upper,
                    leverage=leverage,
                    confidence_level=confidence_level,
                    unit="wt_percent",
                    status=status,
                    lod_wt_percent=None,
                    warning=warning,
                )
            )

        reported = [p.value_wt_percent for p in predictions if p.value_wt_percent is not None]
        return QuantitativeReport(
            predictions=tuple(predictions),
            model_id=self.model_id,
            model_version=self.model_version,
            confidence_level=confidence_level,
            total_detected_mass_wt_percent=sum(reported) if reported else None,
            applicability_domain_summary=(
                f"Исследовательская калибровка ChemCam LANL. Оценено оксидов: "
                f"{len(reported)} из {len(predictions)}. Перенос на другие приборы не проверен."
            ),
        )

    def _predict_pls(
        self,
        sp: str,
        cal: SpeciesCalibrationData,
        x: np.ndarray,
        target_lines: np.ndarray,
        rank: int,
        confidence_level: float,
    ) -> QuantitativePrediction:
        """PLS on the full normalised spectrum (needs the whole ChemCam range)."""
        assessment = assess_pls(cal, x, target_lines)
        status, value, lower, upper = assessment.status, None, None, None
        warning = None
        if status in {"in_domain", "near_boundary"}:
            if rank > len(cal.conformal_residuals):
                status = "insufficient_calibration"
            else:
                value = assessment.value
                margin = float(cal.conformal_residuals[rank - 1])
                lower, upper = max(0.0, value - margin), min(100.0, value + margin)
                warning = clipped_warning(assessment.raw_value, OXIDE_FACTORS[sp][0])
        return QuantitativePrediction(
            species=sp,
            element=OXIDE_FACTORS[sp][0],
            value_wt_percent=value,
            lower_wt_percent=lower,
            upper_wt_percent=upper,
            leverage=assessment.leverage,
            confidence_level=confidence_level,
            unit="wt_percent",
            status=status,
            lod_wt_percent=None,
            warning=warning or _WARNINGS.get(status),
        )


_WARNINGS = {
    "not_covered": "Недостаточное покрытие аналитических линий или локального фона.",
    "no_signal": "В измеренных окнах нет положительного сигнала над фоном.",
    "out_of_domain": "Оценка недоступна вне области калибровки ChemCam.",
    "insufficient_calibration": "Недостаточно калибровочных образцов для выбранного интервала.",
}


_QUANTITATIVE_REGRESSOR: QuantitativeAssayRegressor | None = None


def get_default_quantitative_regressor() -> QuantitativeAssayRegressor:
    global _QUANTITATIVE_REGRESSOR
    if _QUANTITATIVE_REGRESSOR is None:
        _QUANTITATIVE_REGRESSOR = QuantitativeAssayRegressor()
    return _QUANTITATIVE_REGRESSOR
