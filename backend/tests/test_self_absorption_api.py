from __future__ import annotations

import numpy as np
import pytest
from app.main import app
from fastapi.testclient import TestClient


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def _generate_test_doublet_spectrum() -> tuple[list[float], list[float]]:
    # Generate spectrum covering Mg II (279.64/280.35), Ca II (393.48/396.96), Na I (589.16/589.76)
    wave = np.linspace(250.0, 650.0, 4000)
    flux = np.ones_like(wave) * 0.5  # flat baseline

    # Add Mg II doublet lines
    flux += 10.0 * np.exp(-0.5 * ((wave - 279.635) / 0.04) ** 2)
    flux += 6.0 * np.exp(-0.5 * ((wave - 280.353) / 0.04) ** 2)

    # Add Ca II doublet lines
    flux += 8.0 * np.exp(-0.5 * ((wave - 393.477) / 0.04) ** 2)
    flux += 5.0 * np.exp(-0.5 * ((wave - 396.959) / 0.04) ** 2)

    # Add Na I doublet lines
    flux += 12.0 * np.exp(-0.5 * ((wave - 589.158) / 0.04) ** 2)
    flux += 7.0 * np.exp(-0.5 * ((wave - 589.756) / 0.04) ** 2)

    return wave.tolist(), flux.tolist()


def test_self_absorption_api_success(client):
    wave, flux = _generate_test_doublet_spectrum()
    resp = client.post(
        "/api/v1/plasma/self-absorption",
        json={
            "wavelength_nm": wave,
            "intensity": flux,
            "medium": "vacuum",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert "doublets" in data
    assert len(data["doublets"]) == 3
    assert "mean_self_absorption_factor" in data
    assert 0.0 < data["mean_self_absorption_factor"] <= 1.0

    # Coarse sampling biases the Mg peak ratio above the optically thin limit.
    mg = next(d for d in data["doublets"] if d["element"] == "Mg")
    assert mg["status"] == "ratio_out_of_model"
    assert mg["observed_ratio"] > mg["theoretical_ratio"]
    assert mg["line1_i_obs"] > 0
    assert mg["line2_i_obs"] > 0
    assert mg["tau_line1"] is mg["line1_i_corrected"] is None
    ca = next(d for d in data["doublets"] if d["element"] == "Ca")
    assert ca["status"] == "absorbed"
    assert ca["line1_i_corrected"] > ca["line1_i_obs"]


def test_cf_libs_api_success(client):
    axis = np.arange(280, 400, 0.02)
    flux = (
        1
        + 3 * np.exp(-(((axis - 285.296) / 0.02) ** 2))
        + 4 * np.exp(-(((axis - 373.593) / 0.02) ** 2))
    ).tolist()
    wave = axis.tolist()
    resp = client.post(
        "/api/v1/plasma/cf-libs",
        json={
            "wavelength_nm": wave,
            "intensity": flux,
            "temperature_k": 9000.0,
            "medium": "vacuum",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["temperature_source"] == "provided"
    assert data["temperature_element"] is None
    assert data["status"] == "estimated"
    assert len(data["elements"]) == 2
    assert abs(sum(e["atomic_fraction"] for e in data["elements"]) - 1.0) < 1e-3
    assert abs(sum(e["weight_fraction_wt"] for e in data["elements"]) - 100.0) < 1e-2


def test_self_absorption_api_stored_spectrum(client):
    gen_resp = client.post(
        "/api/v1/spectra/generate",
        json={
            "elements": ["Fe", "Mg", "Ca"],
            "component_weights": [1.0, 0.5, 0.3],
            "seed": 42,
        },
    )
    assert gen_resp.status_code == 200, gen_resp.text
    spectrum_id = gen_resp.json()["spectrum_id"]

    resp = client.post(
        "/api/v1/plasma/self-absorption",
        json={"spectrum_id": spectrum_id},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["doublets"]) >= 1


def test_self_absorption_validation_errors(client):
    # Missing all data
    resp = client.post("/api/v1/plasma/self-absorption", json={})
    assert resp.status_code == 422

    # Length mismatch
    resp = client.post(
        "/api/v1/plasma/self-absorption",
        json={"wavelength_nm": [300.0, 400.0], "intensity": [1.0]},
    )
    assert resp.status_code == 422

    # Invalid spectrum_id format
    resp = client.post(
        "/api/v1/plasma/self-absorption",
        json={"spectrum_id": "invalid_id_format"},
    )
    assert resp.status_code == 422

    # Nonexistent valid spectrum_id
    resp = client.post(
        "/api/v1/plasma/self-absorption",
        json={"spectrum_id": "00000000000000000000000000000000"},
    )
    assert resp.status_code == 404


def test_cf_libs_uses_selected_temperature_in_analysis_and_dossier(client):
    from spectralab_ml.data.plasma_reference import BOLTZMANN_EV_PER_K
    from spectralab_ml.simulation.diagnostics import CURATED_BOLTZMANN_LINES

    wave = np.arange(280, 450, 0.02)
    flux = np.ones_like(wave)
    for wl, aki, ek, _, g in CURATED_BOLTZMANN_LINES["Fe"]:
        height = aki * g / wl * np.exp(-ek / (BOLTZMANN_EV_PER_K * 9000))
        flux += height * np.exp(-(((wave - wl) / 0.025) ** 2))
    flux += 10 * np.exp(-(((wave - 285.296) / 0.025) ** 2))
    signal = {"wavelength_nm": wave.tolist(), "intensity": flux.tolist()}
    for element in ("auto", "Ti"):
        settings = {"element": element, "instrumental_fwhm_nm": 0.2}
        plasma = client.post("/api/v1/plasma/diagnostics", json={**signal, **settings}).json()[
            "summary"
        ]
        cf = client.post("/api/v1/plasma/cf-libs", json={**signal, **settings}).json()
        dossier = client.post(
            "/api/v1/dossier/generate",
            json={
                **signal,
                "plasma_element": element,
                "plasma_fwhm_nm": 0.2,
            },
        ).json()
        assert cf["temperature_source"] == "boltzmann"
        assert cf["temperature_element"] == plasma["element"]
        assert cf["temperature_k"] == plasma["temperature_k"]
        assert dossier["cf_libs"] == cf
        assert cf["summary"] in dossier["markdown_report"]
        html = client.get(f"/api/v1/dossier/{dossier['dossier_id']}/download?format=html")
        assert cf["summary"] in html.text
        if element == "auto":
            assert cf["temperature_element"] == "Fe" and cf["status"] == "estimated"
        else:
            assert cf["status"] == "temperature_unavailable"
            assert not cf["elements"] and cf["normalization_factor_f"] is None
            assert cf["temperature_reasons"] == plasma["temperature_reasons"]
