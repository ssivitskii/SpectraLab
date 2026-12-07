from __future__ import annotations

import numpy as np
import pytest
from spectralab_ml.models.quantitative import (
    QuantitativeAssayRegressor,
    get_default_quantitative_regressor,
)


def test_quantitative_prediction_defaults() -> None:
    """Verify quantitative prediction returns valid oxide targets with conformal bounds."""
    regressor = get_default_quantitative_regressor()

    # Generate synthetic emission spectrum
    grid = np.linspace(250.0, 550.0, 15000)
    flux = np.full_like(grid, 1.0)
    # Add synthetic peaks for Fe and Mg
    flux[np.abs(grid - 404.696) < 0.05] += 0.03
    flux[np.abs(grid - 285.296) < 0.05] += 8.0

    report = regressor.predict(grid, flux, confidence_level=0.95)

    assert report.model_id == "chemcam-assay-development"
    assert len(report.predictions) >= 6
    assert report.confidence_level == 0.95

    # Check each prediction
    species_found = {p.species for p in report.predictions}
    assert "FeOT" in species_found
    assert "MgO" in species_found

    assert any(p.value_wt_percent is not None for p in report.predictions)
    for p in report.predictions:
        if p.status in {"no_signal", "out_of_domain", "not_covered"}:
            assert p.value_wt_percent is p.lower_wt_percent is p.upper_wt_percent is None
            continue
        assert p.lower_wt_percent <= p.value_wt_percent or p.status == "below_lod"
        assert p.value_wt_percent <= p.upper_wt_percent
        assert p.lower_wt_percent >= 0.0
        assert p.status in ("in_domain", "near_boundary", "out_of_domain", "below_lod")
        assert p.unit == "wt_percent"

    # Serialization test
    as_dict = report.to_dict()
    assert "predictions" in as_dict
    assert len(as_dict["predictions"]) == len(report.predictions)


def test_conformal_interval_scaling_with_confidence() -> None:
    """Verify higher confidence levels yield wider conformal prediction intervals."""
    regressor = QuantitativeAssayRegressor()
    grid = np.linspace(250.0, 550.0, 6000)
    flux = np.ones_like(grid)
    flux[np.abs(grid - 404.696) < 0.05] += 0.03

    rep_90 = regressor.predict(grid, flux, confidence_level=0.90)
    rep_95 = regressor.predict(grid, flux, confidence_level=0.95)
    rep_99 = regressor.predict(grid, flux, confidence_level=0.99)

    fe_90 = next(p for p in rep_90.predictions if p.species == "FeOT")
    fe_95 = next(p for p in rep_95.predictions if p.species == "FeOT")
    fe_99 = next(p for p in rep_99.predictions if p.species == "FeOT")

    width_90 = fe_90.upper_wt_percent - fe_90.lower_wt_percent
    width_95 = fe_95.upper_wt_percent - fe_95.lower_wt_percent
    assert fe_99.status == "insufficient_calibration"
    assert fe_99.value_wt_percent is None

    assert width_90 <= width_95 + 1e-6
    assert width_95 > 0


def test_applicability_domain_ood_detection() -> None:
    """Verify OOD detection triggers on extreme feature inputs."""
    regressor = QuantitativeAssayRegressor()
    grid = np.linspace(250.0, 550.0, 5000)

    # An extreme non-physical uncalibrated peak 10000x normal
    flux = np.ones_like(grid)
    flux[np.abs(grid - 404.696) < 0.05] += 1e6

    report = regressor.predict(grid, flux)
    fe_pred = next(p for p in report.predictions if p.species == "FeOT")

    assert fe_pred.status in ("out_of_domain", "near_boundary")
    assert fe_pred.leverage > 0.0
    if fe_pred.status == "out_of_domain":
        assert fe_pred.warning is not None


def test_air_to_vacuum_consistency() -> None:
    """Verify medium='air' automatically converts wavelengths properly."""
    regressor = QuantitativeAssayRegressor()
    from spectralab_ml.data.wavelengths import vacuum_to_air

    vac_grid = np.linspace(250.0, 550.0, 5000)
    flux = np.ones_like(vac_grid)
    flux[np.abs(vac_grid - 404.696) < 0.05] += 0.03

    air_grid = vacuum_to_air(vac_grid)

    rep_vac = regressor.predict(vac_grid, flux, medium="vacuum")
    rep_air = regressor.predict(air_grid, flux, medium="air")

    fe_vac = next(p for p in rep_vac.predictions if p.species == "FeOT")
    fe_air = next(p for p in rep_air.predictions if p.species == "FeOT")

    assert fe_vac.value_wt_percent is not None
    assert fe_vac.value_wt_percent == pytest.approx(fe_air.value_wt_percent, rel=1e-3)


def test_unobserved_windows_are_not_assay_values():
    model = get_default_quantitative_regressor()
    wave = np.linspace(700, 710, 201)
    report = model.predict(wave, np.ones_like(wave))
    assert report.total_detected_mass_wt_percent is None
    assert all(p.status == "not_covered" and p.value_wt_percent is None for p in report.predictions)
    wave = np.concatenate([np.arange(250, 403, 0.05), np.arange(406, 550, 0.05)])
    assert (
        model.predict(wave, np.ones_like(wave), targets=["FeOT"]).predictions[0].status
        == "not_covered"
    )


def test_v3_silica_matrix_requires_context_coverage_and_direct_signal():
    model = QuantitativeAssayRegressor(pls_file=None)
    wave = np.arange(270.0, 450.0, 0.02)
    flux = np.ones_like(wave)
    flux[np.abs(wave - 404.696) < 0.05] += 1.0
    # A clear iron peak cannot substitute for either silicon line.
    report = model.predict(wave, flux, targets=["SiO2"])
    assert report.model_version == "3"
    assert report.predictions[0].status == "no_signal"
    # Both Si lines remain observed, but an auxiliary Fe line is absent.
    flux[np.abs(wave - 288.238) < 0.05] += 1.0
    keep = np.abs(wave - 404.696) > 1.0
    prediction = model.predict(wave[keep], flux[keep], targets=["SiO2"]).predictions[0]
    assert prediction.status == "not_covered"
    assert prediction.value_wt_percent is None
