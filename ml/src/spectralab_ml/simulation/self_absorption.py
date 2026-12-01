"""Physical self-absorption correction (Cowan-Dieke model) and Calibration-Free LIBS.

Quantifies optical thickness tau_0 from doublets, restores unabsorbed line intensities,
and estimates relative populations of detected neutral species under the optically thin LTE model.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, replace
from typing import Any

import numpy as np
import scipy.optimize

from spectralab_ml.config import repository_root
from spectralab_ml.data.plasma_reference import (
    ATOMIC_MASS_U,
    BOLTZMANN_EV_PER_K,
    PlasmaReference,
)
from spectralab_ml.data.wavelengths import air_to_vacuum
from spectralab_ml.simulation.diagnostics import (
    BoltzmannFitResult,
    get_default_plasma_reference,
    measure_line_intensity,
)


@dataclass(frozen=True)
class DoubletSpec:
    name: str
    element: str
    ion_stage: int
    line1_wl_vac: float
    line1_aki: float
    line1_gk: float
    line2_wl_vac: float
    line2_aki: float
    line2_gk: float

    @property
    def r_theo(self) -> float:
        return float((self.line1_aki * self.line1_gk) / (self.line2_aki * self.line2_gk))


CURATED_DOUBLETS: tuple[DoubletSpec, ...] = (
    DoubletSpec(
        name="Mg II 279.64 / 280.35",
        element="Mg",
        ion_stage=2,
        line1_wl_vac=279.635,
        line1_aki=2.60e8,
        line1_gk=4.0,
        line2_wl_vac=280.353,
        line2_aki=2.57e8,
        line2_gk=2.0,
    ),
    DoubletSpec(
        name="Ca II 393.48 / 396.96",
        element="Ca",
        ion_stage=2,
        line1_wl_vac=393.477,
        line1_aki=1.47e8,
        line1_gk=4.0,
        line2_wl_vac=396.959,
        line2_aki=1.40e8,
        line2_gk=2.0,
    ),
    DoubletSpec(
        name="Na I 589.16 / 589.76",
        element="Na",
        ion_stage=1,
        line1_wl_vac=589.158,
        line1_aki=6.16e7,
        line1_gk=4.0,
        line2_wl_vac=589.756,
        line2_aki=6.14e7,
        line2_gk=2.0,
    ),
)


def cowan_dieke_sa_factor(tau: float) -> float:
    """Compute self-absorption factor SA = (1 - exp(-tau)) / tau."""
    if tau <= 1e-6:
        return 1.0 - 0.5 * tau + (tau * tau) / 6.0
    return float((1.0 - math.exp(-tau)) / tau)


def solve_cowan_dieke_tau(r_obs: float, r_theo: float) -> float:
    """Solve for line 1 optical depth tau_0 from observed doublet ratio r_obs <= r_theo."""
    if not math.isfinite(r_obs) or r_obs <= 0:
        return 0.0
    if r_obs >= r_theo - 1e-4:
        return 0.0

    # f(tau) = (1 - exp(-tau)) / (1 - exp(-tau / r_theo)) - r_obs
    def objective(tau: float) -> float:
        num = 1.0 - math.exp(-tau)
        den = 1.0 - math.exp(-tau / r_theo)
        if den <= 1e-12:
            return r_theo - r_obs
        return (num / den) - r_obs

    val_at_0 = r_theo - r_obs
    val_at_50 = objective(50.0)

    if val_at_0 * val_at_50 > 0:
        return 50.0 if r_obs < 1.0 else 0.0

    try:
        sol = scipy.optimize.brentq(objective, 1e-4, 50.0, xtol=1e-5)
        return float(sol)
    except (ValueError, RuntimeError):
        return 0.0


@dataclass(frozen=True)
class DoubletAbsorptionResult:
    name: str
    element: str
    ion_stage: int
    status: str
    observed_ratio: float
    theoretical_ratio: float
    tau_line1: float
    tau_line2: float
    sa_factor_line1: float
    sa_factor_line2: float
    line1_wl_nm: float
    line2_wl_nm: float
    line1_i_obs: float
    line2_i_obs: float
    line1_i_corrected: float
    line2_i_corrected: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SelfAbsorptionReport:
    doublets: tuple[DoubletAbsorptionResult, ...]
    mean_self_absorption_factor: float
    summary: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "doublets": [d.to_dict() for d in self.doublets],
            "mean_self_absorption_factor": self.mean_self_absorption_factor,
            "summary": self.summary,
        }


def _extract_net_peak(
    wave: np.ndarray,
    flux: np.ndarray,
    target_wl: float,
    half_width_nm: float = 0.08,
) -> tuple[float, float, bool]:
    mask = np.abs(wave - target_wl) <= half_width_nm
    if not np.any(mask) or np.sum(mask) < 2:
        return 0.0, 0.0, False

    bg_mask = (np.abs(wave - target_wl) >= 0.16) & (np.abs(wave - target_wl) <= 0.30)
    bg = float(np.median(flux[bg_mask])) if np.any(bg_mask) else float(np.min(flux[mask]))
    bg = max(bg, 1e-9)

    peak = float(np.max(flux[mask]))
    net = max(peak - bg, 0.0)
    detected = (peak / bg >= 1.25) and net > 0.05 * bg
    return net, peak, detected


def analyze_self_absorption(
    wavelength_nm: np.ndarray,
    intensity: np.ndarray,
    *,
    medium: str = "vacuum",
) -> SelfAbsorptionReport:
    """Analyze all reference spectroscopic doublets and quantify optical depth tau_0 and SA."""
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    results: list[DoubletAbsorptionResult] = []
    sa_factors: list[float] = []

    for d in CURATED_DOUBLETS:
        # Check wavelength coverage
        if (
            d.line1_wl_vac < wave[0] + 0.3
            or d.line1_wl_vac > wave[-1] - 0.3
            or d.line2_wl_vac < wave[0] + 0.3
            or d.line2_wl_vac > wave[-1] - 0.3
        ):
            results.append(
                DoubletAbsorptionResult(
                    name=d.name,
                    element=d.element,
                    ion_stage=d.ion_stage,
                    status="not_covered",
                    observed_ratio=0.0,
                    theoretical_ratio=d.r_theo,
                    tau_line1=0.0,
                    tau_line2=0.0,
                    sa_factor_line1=1.0,
                    sa_factor_line2=1.0,
                    line1_wl_nm=d.line1_wl_vac,
                    line2_wl_nm=d.line2_wl_vac,
                    line1_i_obs=0.0,
                    line2_i_obs=0.0,
                    line1_i_corrected=0.0,
                    line2_i_corrected=0.0,
                )
            )
            continue

        net1, _peak1, det1 = _extract_net_peak(wave, flux, d.line1_wl_vac)
        net2, _peak2, det2 = _extract_net_peak(wave, flux, d.line2_wl_vac)

        if not (det1 and det2) or net1 <= 0 or net2 <= 0:
            results.append(
                DoubletAbsorptionResult(
                    name=d.name,
                    element=d.element,
                    ion_stage=d.ion_stage,
                    status="not_detected",
                    observed_ratio=0.0,
                    theoretical_ratio=d.r_theo,
                    tau_line1=0.0,
                    tau_line2=0.0,
                    sa_factor_line1=1.0,
                    sa_factor_line2=1.0,
                    line1_wl_nm=d.line1_wl_vac,
                    line2_wl_nm=d.line2_wl_vac,
                    line1_i_obs=net1,
                    line2_i_obs=net2,
                    line1_i_corrected=net1,
                    line2_i_corrected=net2,
                )
            )
            continue

        r_obs = net1 / net2
        r_theo = d.r_theo
        tau1 = solve_cowan_dieke_tau(r_obs, r_theo)
        tau2 = tau1 / r_theo if r_theo > 0 else 0.0

        sa1 = cowan_dieke_sa_factor(tau1)
        sa2 = cowan_dieke_sa_factor(tau2)

        sa_factors.append(sa1)

        i1_corr = net1 / sa1 if sa1 > 0 else net1
        i2_corr = net2 / sa2 if sa2 > 0 else net2

        status = "absorbed" if tau1 >= 0.2 else "thin"

        results.append(
            DoubletAbsorptionResult(
                name=d.name,
                element=d.element,
                ion_stage=d.ion_stage,
                status=status,
                observed_ratio=r_obs,
                theoretical_ratio=r_theo,
                tau_line1=tau1,
                tau_line2=tau2,
                sa_factor_line1=sa1,
                sa_factor_line2=sa2,
                line1_wl_nm=d.line1_wl_vac,
                line2_wl_nm=d.line2_wl_vac,
                line1_i_obs=net1,
                line2_i_obs=net2,
                line1_i_corrected=i1_corr,
                line2_i_corrected=i2_corr,
            )
        )

    mean_sa = float(np.mean(sa_factors)) if sa_factors else 1.0
    detected_count = sum(1 for r in results if r.status in ("absorbed", "thin"))
    absorbed_count = sum(1 for r in results if r.status == "absorbed")

    summary = (
        f"Анализ {len(results)} реперных дублетов: {detected_count} обнаружено, "
        f"{absorbed_count} с оптической толщиной tau_0 >= 0.2 (средний SA={mean_sa:.1%})."
    )

    return SelfAbsorptionReport(
        doublets=tuple(results),
        mean_self_absorption_factor=mean_sa,
        summary=summary,
    )


@dataclass(frozen=True)
class CFLibsElementResult:
    element: str
    atomic_fraction: float
    weight_fraction_wt: float
    intercept_q: float
    lines_used_count: int
    wavelengths_used_nm: tuple[float, ...]
    line_log_scatter: float | None
    uncertainty_wt: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class CFLibsReport:
    temperature_k: float | None
    elements: tuple[CFLibsElementResult, ...]
    normalization_factor_f: float | None
    summary: str
    status: str
    reference_sha256: str | None = None
    temperature_source: str = "provided"
    temperature_element: str | None = None
    temperature_reasons: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "elements": [e.to_dict() for e in self.elements]}


def cf_libs_from_fit(
    wavelength_nm: np.ndarray, intensity: np.ndarray, fit: BoltzmannFitResult, *, medium: str
) -> CFLibsReport:
    if fit.temperature_k is None:
        return CFLibsReport(
            temperature_k=None,
            elements=(),
            normalization_factor_f=None,
            status="temperature_unavailable",
            temperature_source="boltzmann",
            temperature_element=fit.element,
            temperature_reasons=fit.reasons,
            summary=f"Для CF-LIBS нет оценки температуры по {fit.element}. {fit.status_message}",
        )
    report = compute_cf_libs_inversion(wavelength_nm, intensity, fit.temperature_k, medium=medium)
    return replace(report, temperature_source="boltzmann", temperature_element=fit.element)


# Selected neutral transitions from the pinned NIST plasma v3 reference.
# Each tuple is (vacuum nm, A_ki in s^-1, upper energy in eV, upper degeneracy).
CF_LIBS_LINES: dict[str, tuple[tuple[float, float, float, float], ...]] = {
    "Fe": (
        (373.59256, 90100000.0, 4.17769679, 11.0),
        (374.69641, 7320000.0, 3.43018998, 3.0),
        (382.15091, 66700000.0, 4.10337372, 9.0),
        (404.69551, 86200000.0, 4.54850612, 9.0),
    ),
    "Mg": (
        (285.2965, 491000000.0, 4.3458029, 3.0),
        (517.4125, 33700000.0, 5.107827, 3.0),
        (518.50478, 56100000.0, 5.107827, 3.0),
    ),
    "Ca": (
        (422.792, 218000000.0, 2.932512, 3.0),
        (443.621, 67000000.0, 4.680635, 5.0),
        (445.603, 87000000.0, 4.681327, 7.0),
    ),
    "Ti": ((429.6957, 130000000.0, 3.6983385, 1.0),),
    "Si": (
        (288.2424, 217000000.0, 5.0823459, 3.0),
        (390.6629, 13300000.0, 5.0823459, 3.0),
    ),
    "Al": (
        (394.51222, 49900000.0, 3.1427212, 2.0),
        (396.26409, 98500000.0, 3.1427212, 2.0),
    ),
    "Na": (
        (589.1583264, 61600000.0, 2.104429202, 4.0),
        (589.7558147, 61400000.0, 2.102297177, 2.0),
    ),
}


def compute_cf_libs_inversion(
    wavelength_nm: np.ndarray,
    intensity: np.ndarray,
    temperature_k: float,
    *,
    medium: str = "vacuum",
    plasma_ref: PlasmaReference | None = None,
) -> CFLibsReport:
    """Perform multi-element calibration-free LIBS inversion using closure sum sum(C_i) = 1.0."""
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if (
        wave.ndim != 1
        or wave.shape != flux.shape
        or wave.size < 2
        or not np.isfinite(wave).all()
        or not np.isfinite(flux).all()
        or not np.all(np.diff(wave) > 0)
        or medium.lower() not in {"vacuum", "air"}
    ):
        raise ValueError("Expected finite intensities and an increasing air or vacuum axis")
    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    if plasma_ref is None:
        plasma_ref = get_default_plasma_reference(repository_root())

    if not np.isfinite(temperature_k) or temperature_k <= 0:
        raise ValueError("Positive plasma temperature required")
    temp = temperature_k
    kb_t = BOLTZMANN_EV_PER_K * temp

    elem_estimates: dict[str, list[float]] = {}
    wavelengths_used: dict[str, list[float]] = {}

    for elem, lines in CF_LIBS_LINES.items():
        estimates = []
        for wl_vac, aki, ek, gk in lines:
            check, area = measure_line_intensity(
                wave,
                flux,
                wl_vac,
                half_width_nm=0.08,
                side_inner_nm=0.16,
                side_outer_nm=0.30,
                min_snr=3.0,
            )
            if check.status != "accepted":
                continue
            # Integrated energy radiance times wavelength is proportional to photon count.
            y_i = math.log(area) + math.log(wl_vac / (aki * gk)) + ek / kb_t
            estimates.append(y_i)
            wavelengths_used.setdefault(elem, []).append(wl_vac)

        if estimates:
            try:
                partition = plasma_ref.partition_function(elem, 1, temp)
            except KeyError as exc:
                raise ValueError(f"Missing neutral partition function for {elem}") from exc
            log_partition = math.log(partition)
            elem_estimates[elem] = [y + log_partition for y in estimates]

    if len(elem_estimates) < 2:
        return CFLibsReport(
            temperature_k=temp,
            elements=(),
            normalization_factor_f=None,
            status="insufficient_elements",
            reference_sha256=plasma_ref.metadata.get("content_sha256"),
            summary=(
                "Для сравнения нужны линии хотя бы двух элементов. "
                f"Обнаружены: {', '.join(elem_estimates) or 'нет'}."
            ),
        )

    # Median intercept q_alpha for each element
    q_vals: dict[str, float] = {}
    q_stds: dict[str, float | None] = {}
    for elem, est_list in elem_estimates.items():
        q_vals[elem] = float(np.median(est_list))
        q_stds[elem] = float(np.std(est_list, ddof=1)) if len(est_list) > 1 else None

    # Max shift normalization for numeric stability
    max_q = max(q_vals.values())
    exp_q = {elem: math.exp(q - max_q) for elem, q in q_vals.items()}
    sum_exp = sum(exp_q.values())

    # Atomic / molar fractions C_alpha
    atomic_fractions = {elem: exp_q[elem] / sum_exp for elem in exp_q}

    # Convert to weight percent wt% using atomic mass
    mass_factors = {elem: atomic_fractions[elem] * ATOMIC_MASS_U[elem] for elem in atomic_fractions}
    total_mass_factor = sum(mass_factors.values())
    weight_fractions = {
        elem: float((mass_factors[elem] / total_mass_factor) * 100.0) for elem in mass_factors
    }

    elem_results: list[CFLibsElementResult] = []
    for elem in sorted(q_vals.keys()):
        elem_results.append(
            CFLibsElementResult(
                element=elem,
                atomic_fraction=float(atomic_fractions[elem]),
                weight_fraction_wt=float(weight_fractions[elem]),
                intercept_q=float(q_vals[elem]),
                lines_used_count=len(elem_estimates[elem]),
                wavelengths_used_nm=tuple(wavelengths_used[elem]),
                line_log_scatter=q_stds[elem],
            )
        )

    # Sort by weight percent descending
    elem_results.sort(key=lambda x: x.weight_fraction_wt, reverse=True)

    summary_parts = [f"{e.element}: {e.weight_fraction_wt:.1f} wt%" for e in elem_results]
    summary = (
        f"Относительные массовые доли среди обнаруженных нейтральных атомов при {temp:.0f} K: "
        + ", ".join(summary_parts)
        + f" (всего элементов: {len(elem_results)})."
    )

    log_f = max_q + math.log(sum_exp)
    return CFLibsReport(
        status="estimated",
        reference_sha256=plasma_ref.metadata.get("content_sha256"),
        temperature_k=temp,
        elements=tuple(elem_results),
        normalization_factor_f=math.exp(log_f) if log_f < math.log(np.finfo(float).max) else None,
        summary=summary,
    )
