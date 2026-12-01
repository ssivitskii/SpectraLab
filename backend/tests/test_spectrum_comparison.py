from __future__ import annotations

import hashlib

import numpy as np
import pytest
from app.core.config import Settings
from app.main import app
from app.services.container import build_services
from app.services.spectrum_comparison import compare_spectra
from fastapi.testclient import TestClient
from spectralab_ml.data.wavelengths import vacuum_to_air


def record(wave, intensity, *, origin="uploaded", medium="vacuum"):
    return {
        "spectrum_id": "a" * 32,
        "origin": origin,
        "parameters": {"units": "nm", "wavelength_medium": medium},
        "wavelength_nm": np.asarray(wave).tolist(),
        "intensity": np.asarray(intensity).tolist(),
    }


def compare(left, right):
    return compare_spectra(left, right, max_points=100_000)


def test_integrates_two_piecewise_linear_curves_on_uneven_grids():
    # A(t) = t, B(t) = 1-t on [0,1]. Integral of (2t-1)^2 is 1/3.
    a = record([400, 400.25, 401], [0, 0.25, 1])
    b = record([400, 400.8, 401], [2, 0.4, 0])
    result = compare(a, b)
    reverse = compare(b, a)
    assert result.wavelength_nm == [400, 400.25, 400.8, 401]
    assert result.compared_points == 4
    assert result.covered_width_nm == 1
    assert result.normalized_rmse == pytest.approx(1 / np.sqrt(3))
    assert result.correlation == pytest.approx(-1)
    assert reverse.normalized_rmse == result.normalized_rmse
    assert reverse.correlation == result.correlation
    np.testing.assert_array_equal(reverse.difference, -np.asarray(result.difference))
    assert result.left_normalization_scale == 1
    assert result.right_normalization_scale == 2


def test_overlay_preserves_two_real_bands_and_ignores_outside_signal():
    a = record([400, 401, 402, 412, 413, 414], [99, 2, 1, 0, 2, 99])
    b = record(np.arange(401, 414), [2, 1, *([1200] * 9), 0, 2])
    result = compare(a, b)
    assert result.wavelength_nm == [401, 402, 412, 413]
    assert [(s.start_index, s.end_exclusive) for s in result.segments] == [(0, 2), (2, 4)]
    assert result.left_normalization_scale == result.right_normalization_scale == 2
    assert result.covered_width_nm == 2
    assert result.normalized_rmse == 0
    assert result.correlation == pytest.approx(1)
    with pytest.raises(ValueError, match="общего непрерывного участка"):
        compare(a, record([402, 403, 404], [1, 1, 5]))


def test_constant_shape_and_zero_signal_on_shared_part_have_no_correlation():
    a = record([400, 401, 402], [3.7, 3.7, 3.7])
    b = record([400, 400.1, 401.4, 402], [1, 3, 5, 6])
    assert compare(a, b).correlation is None
    zero_on_overlap = record([399, 400, 401, 402], [4, 0, 0, 0])
    result = compare(a, zero_on_overlap)
    assert result.correlation is None
    assert result.right_normalization_scale == 0
    assert result.normalized_rmse == pytest.approx(1)


def test_air_conversion_legacy_generated_and_unknown_axis_handling():
    wave = np.arange(500, 501.01, 0.05)
    flux = np.linspace(1, 2, len(wave))
    generated = record(wave, flux, origin="generated")
    generated["parameters"] = {}
    air = record(vacuum_to_air(wave), flux * 5, medium="air")
    r = compare(generated, air)
    assert r.correlation == pytest.approx(1)
    assert r.normalized_rmse < 1e-10
    assert r.wavelength_medium == "vacuum"
    air["parameters"] = {}
    with pytest.raises(ValueError, match="шкала"):
        compare(generated, air)


def test_decimates_only_the_plot_and_preserves_a_narrow_maximum():
    wave = np.linspace(350.0, 800.0, 18001)
    a = np.ones_like(wave)
    b = np.ones_like(wave)
    a[9327] = 4
    b[3815] = 4
    result = compare(record(wave, a), record(wave, b))
    assert result.compared_points == 18_001
    assert len(result.wavelength_nm) < 2048
    for peak in (wave[3815], wave[9327]):
        assert peak in result.wavelength_nm
    assert result.max_absolute_difference == 0.75
    assert result.max_difference_wavelength_nm == wave[3815]
    assert min(result.difference) == -0.75
    assert max(result.difference) == 0.75
    assert (
        result.left_signal_sha256
        == hashlib.sha256(wave.astype("<f8").tobytes() + a.astype("<f8").tobytes()).hexdigest()
    )
    assert result.right_signal_sha256 != result.left_signal_sha256
    assert result.normalized_rmse == pytest.approx(np.sqrt(4 / 3 * 0.75**2 / 18000))


def test_compare_route_reads_stored_samples_and_reports_invalid_requests(tmp_path):
    with TestClient(app) as client:
        app.state.services = build_services(Settings(artifacts_dir=tmp_path, reports_dir=tmp_path))
        generated = client.post(
            "/api/v1/spectra/generate",
            json={
                "elements": ["H", "Na"],
                "component_weights": [1, 0.6],
                "measurement_metadata": {"sample_id": "Смесь 1"},
            },
        )
        assert generated.status_code == 200
        pair = {
            "left_id": generated.json()["spectrum_id"],
            "right_id": generated.json()["spectrum_id"],
        }
        response = client.post("/api/v1/spectra/compare", json=pair)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["left_label"] == result["right_label"] == "Смесь 1"
        assert result["left_origin"] == "generated"
        assert result["normalized_rmse"] == 0
        assert result["correlation"] == pytest.approx(1)
        assert result["left_signal_sha256"] == result["right_signal_sha256"]
        pair["right_id"] = "0" * 32
        assert client.post("/api/v1/spectra/compare", json=pair).status_code == 404
        pair["right_id"] = "../invalid"
        assert client.post("/api/v1/spectra/compare", json=pair).status_code == 422
