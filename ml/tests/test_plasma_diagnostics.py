from __future__ import annotations

import numpy as np
import pytest
from spectralab_ml.config import repository_root
from spectralab_ml.data.plasma_reference import PlasmaReference
from spectralab_ml.simulation.diagnostics import (
    analyze_plasma_diagnostics,
    check_mcwhirter_criterion,
    compute_boltzmann_fit,
    compute_stark_density,
    get_default_plasma_reference,
)
from spectralab_ml.simulation.plasma import (
    PlasmaConditions,
    PlasmaModel,
    PlasmaZone,
)


@pytest.fixture(scope="module")
def plasma_ref() -> PlasmaReference:
    return get_default_plasma_reference(repository_root())


def test_boltzmann_temperature_recovery(plasma_ref: PlasmaReference) -> None:
    """Verify Boltzmann plot temperature recovery within 15% on synthetic LTE spectra."""
    model = PlasmaModel(plasma_ref, 280.0, 530.0, fine_step_nm=0.01)

    for true_temp in (8000.0, 10000.0, 12000.0):
        cond = PlasmaConditions(
            zones=(PlasmaZone(temperature_k=true_temp, electron_density_cm3=5e16, weight=1.0),),
            heavy_density_cm3=5e16,
            path_length_cm=0.01,
            stark_fwhm_nm=0.02,
            continuum_factor=0.01,
        )
        fractions = {"Fe": 0.15, "Si": 0.45, "O": 0.40}
        radiance = model.radiance(fractions, cond)
        grid = model.grid_nm

        fit = compute_boltzmann_fit(grid, radiance, element="Fe", medium="vacuum")

        assert fit.status == "valid", f"Fit failed: {fit.status_message}"
        assert fit.r_squared >= 0.85, f"Low R^2={fit.r_squared} for T={true_temp}"
        assert len(fit.points) >= 8, f"Too few points: {len(fit.points)}"

        # Temperature relative error <= 15%
        rel_error = abs(fit.temperature_k - true_temp) / true_temp
        err_msg = f"T_true={true_temp}, T_est={fit.temperature_k}, err={rel_error:.1%}"
        assert rel_error <= 0.15, err_msg


def test_stark_electron_density_recovery(plasma_ref: PlasmaReference) -> None:
    """Verify Stark broadening electron density estimation from H-alpha."""
    model = PlasmaModel(plasma_ref, 645.0, 665.0, fine_step_nm=0.01)
    true_ne = 1e17
    cond = PlasmaConditions(
        zones=(PlasmaZone(temperature_k=11000.0, electron_density_cm3=true_ne, weight=1.0),),
        heavy_density_cm3=true_ne,
        path_length_cm=0.02,
        stark_fwhm_nm=0.05,
        hydrogen_stark_fwhm_nm=1.0,
        continuum_factor=0.01,
    )
    radiance = model.radiance({"H": 0.30, "O": 0.70}, cond)
    grid = model.grid_nm

    res = compute_stark_density(grid, radiance, instrumental_fwhm_nm=0.05, medium="vacuum")
    assert res.status == "detected"
    assert res.electron_density_cm3 is not None
    # Order of magnitude check: within factor of 3
    ratio = res.electron_density_cm3 / true_ne
    assert 0.3 <= ratio <= 3.0, f"n_e ratio {ratio:.2f} out of bounds"


def test_mcwhirter_criterion() -> None:
    """Verify McWhirter threshold calculation and status flags."""
    # Te = 10000 K, dE = 2.5 eV -> min_ne ~ 2.5e15 cm^-3
    res_sat = check_mcwhirter_criterion(10000.0, electron_density_cm3=1e17)
    assert res_sat.criterion_satisfied is True
    assert res_sat.status == "satisfied"
    assert res_sat.min_electron_density_cm3 == pytest.approx(2.5e15, rel=0.1)

    res_unsat = check_mcwhirter_criterion(10000.0, electron_density_cm3=1e14)
    assert res_unsat.criterion_satisfied is False
    assert res_unsat.status == "not_satisfied"

    res_no_ne = check_mcwhirter_criterion(10000.0, electron_density_cm3=None)
    assert res_no_ne.criterion_satisfied is None
    assert res_no_ne.status == "unverified"

    res_invalid_t = check_mcwhirter_criterion(0.0)
    assert res_invalid_t.status == "invalid_temperature"


def test_analyze_plasma_diagnostics_end_to_end(plasma_ref: PlasmaReference) -> None:
    """Verify complete plasma analysis pipeline on a multi-element spectrum."""
    model = PlasmaModel(plasma_ref, 300.0, 670.0, fine_step_nm=0.02)
    cond = PlasmaConditions(
        zones=(PlasmaZone(temperature_k=10500.0, electron_density_cm3=8e16, weight=1.0),),
        heavy_density_cm3=8e16,
        path_length_cm=0.015,
        stark_fwhm_nm=0.03,
        hydrogen_stark_fwhm_nm=1.0,
        continuum_factor=0.02,
    )
    radiance = model.radiance({"Fe": 0.15, "H": 0.20, "Si": 0.25, "O": 0.40}, cond)
    grid = model.grid_nm

    diag = analyze_plasma_diagnostics(grid, radiance, element="auto", instrumental_fwhm_nm=0.05)

    assert diag.boltzmann is not None
    assert diag.boltzmann.status == "valid"
    assert diag.stark is not None
    assert diag.stark.status == "detected"
    assert diag.mcwhirter is not None
    assert diag.mcwhirter.criterion_satisfied is True
    assert diag.summary["diagnostics_ready"] is True
    assert diag.summary["temperature_k"] > 8000.0

    # Serialization test
    as_dict = diag.to_dict()
    assert "boltzmann" in as_dict
    assert "stark" in as_dict
    assert "mcwhirter" in as_dict
    assert len(as_dict["boltzmann"]["points"]) > 0


def test_plasma_diagnostics_graceful_on_noise() -> None:
    """Verify diagnostics handles pure noise or blank data without throwing exceptions."""
    grid = np.linspace(300.0, 500.0, 2000)
    flux = np.random.default_rng(42).normal(0.1, 0.01, size=len(grid))

    fit = compute_boltzmann_fit(grid, flux, element="Fe")
    assert fit.status in ("insufficient_lines", "weak_fit", "unphysical_slope")

    diag = analyze_plasma_diagnostics(grid, flux, element="auto")
    assert diag.summary["diagnostics_ready"] is False


def test_partial_line_coverage_never_supplies_temperature():
    # The second line has a sampled peak but no left background wing.
    wave = np.arange(399, 403, 0.01)
    wave = wave[(wave < 400.76) | (wave > 400.91)]
    flux = np.ones_like(wave)
    for center in (400, 401):
        flux += 20 * np.exp(-(((wave - center) / 0.025) ** 2))
    lines = [(wl, 1e7, energy, 0.0, 3.0) for wl, energy in ((400, 3), (401, 4), (450, 5))]
    fit = compute_boltzmann_fit(wave, flux, reference_lines=lines)
    assert [c.status for c in fit.line_checks] == [
        "accepted",
        "missing_background",
        "no_peak_coverage",
    ]
    assert fit.temperature_k is fit.temperature_uncertainty_k is None
    assert fit.reasons == ("insufficient_lines",)
    assert fit.line_checks[1].snr is None


def test_narrow_energy_span_keeps_line_evidence():
    wave = np.arange(399, 405, 0.01)
    centers = np.arange(400, 404)
    flux = sum(np.exp(-(((wave - center) / 0.025) ** 2)) for center in centers)
    lines = [(wl, 1e7, 3.0, 0.0, 3.0) for wl in centers]
    fit = compute_boltzmann_fit(wave, flux, reference_lines=lines)
    assert fit.reasons == ("narrow_energy_span",)
    assert sum(c.status == "accepted" for c in fit.line_checks) == 4
    assert fit.temperature_k is None


@pytest.mark.parametrize(
    ("ordinates", "reason"),
    [
        ([1, 2, 3, 4], "nonnegative_slope"),
        ([4, 0, 5, 0], "low_r_squared"),
    ],
)
def test_rejected_regression_has_no_reportable_temperature(ordinates, reason):
    wave = np.linspace(399, 404, 2501)
    flux = np.zeros_like(wave)
    lines = []
    for index, ordinate in enumerate(ordinates):
        wl = 400 + index
        lines.append((wl, 1e7, 3 + index, 0.0, 3.0))
        flux += np.exp(ordinate) / wl * np.exp(-(((wave - wl) / 0.02) ** 2))
    fit = compute_boltzmann_fit(wave, flux, reference_lines=lines)
    assert reason in fit.reasons
    assert len(fit.points) == 4
    assert fit.temperature_k is fit.temperature_uncertainty_k is None


def test_stark_interpolates_crossings_above_sloping_background_and_converts_air():
    from spectralab_ml.data.wavelengths import vacuum_to_air

    wave = 656.46 + np.arange(-80, 81) * 0.05
    offset = wave - 656.46
    flux = 17 + 2 * offset + 10 * np.maximum(1 - np.abs(offset) / 0.67, 0)
    for grid, medium in ((wave, "vacuum"), (vacuum_to_air(wave), "air")):
        measured = compute_stark_density(grid, flux, medium=medium)
        assert measured.status == "detected"
        assert measured.left_half_max_nm == pytest.approx(656.46 - 0.335, abs=1e-5)
        assert measured.right_half_max_nm == pytest.approx(656.46 + 0.335, abs=1e-5)
        assert measured.observed_fwhm_nm == pytest.approx(0.67, abs=1e-5)
        assert measured.electron_density_cm3 == pytest.approx(
            1e17 * (0.67 - 0.1**2 / 0.67) ** 1.5, rel=1e-5
        )

    unresolved = compute_stark_density(wave, flux, instrumental_fwhm_nm=0.7)
    assert unresolved.status == "unresolved_instrument"
    assert unresolved.observed_fwhm_nm == pytest.approx(0.67)
    assert unresolved.electron_density_cm3 is unresolved.stark_fwhm_nm is None


@pytest.mark.parametrize(
    ("case", "expected"),
    [
        ("outside", "not_in_range"),
        ("core_gap", "gap_in_profile"),
        ("wing_gap", "missing_background"),
        ("single_pixel", "undersampled"),
        ("neighbor", "peak_not_isolated"),
        ("flat", "below_detection_limit"),
    ],
)
def test_stark_rejects_unmeasurable_profiles(case, expected):
    wave = 656.46 + np.arange(-80, 81) * 0.05
    if case == "outside":
        wave += 10
    if case == "core_gap":
        wave = wave[np.abs(wave - 656.46) > 0.7]
    if case == "wing_gap":
        wave = wave[(wave < 656.55) | (wave > 657.1)]
    width = 0.01 if case == "single_pixel" else 0.4
    center = 657.46 if case == "neighbor" else 656.46
    flux = 1 + np.exp(-0.5 * ((wave - center) / width) ** 2)
    if case == "flat":
        flux[:] = 1
    measured = compute_stark_density(wave, flux)
    assert measured.status == expected
    assert measured.observed_fwhm_nm is measured.electron_density_cm3 is None
    assert measured.left_half_max_nm is measured.right_half_max_nm is None
