from __future__ import annotations

import numpy as np
import pytest
from app.core.config import Settings
from app.main import app
from app.services.container import build_services
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path):
    with TestClient(app) as test_client:
        app.state.services = build_services(Settings(artifacts_dir=tmp_path))
        yield test_client


def ask(client, **params):
    response = client.get("/api/v1/stress", params={"element": ["H", "Na", "Fe"], **params})
    assert response.status_code == 200, response.text
    return response.json()


def answer(body, model_id="builtin-nnls"):
    return next(item["detected"] for item in body["answers"] if item["model_id"] == model_id)


def test_shift_moves_the_peak_and_breaks_template_matching(client):
    calm, shifted = ask(client), ask(client, shift_nm=0.8)
    assert answer(calm) == ["H", "Na", "Fe"]
    assert answer(shifted) == []
    for before, after in zip(calm["lenses"], shifted["lenses"], strict=True):
        # The reference stays; the measured peak moves by exactly the requested shift.
        assert before["reference_nm"] == after["reference_nm"]
        peak = [
            lens["wavelength_nm"][int(np.argmax(lens["intensity"]))] for lens in (before, after)
        ]
        assert peak[1] - peak[0] == pytest.approx(0.8, abs=0.051)
    assert [lens["element"] for lens in calm["lenses"]] == ["H", "Na", "Fe"]


def test_noise_grows_against_a_fixed_scale_and_nothing_is_stored(client, tmp_path):
    calm, noisy = ask(client), ask(client, snr_db=0)
    spread = [
        float(np.median(np.subtract(body["overview"]["high"], body["overview"]["low"])))
        for body in (calm, noisy)
    ]
    assert max(calm["overview"]["high"]) == 1
    assert spread[0] < 0.001 < 0.05 < spread[1]
    assert ask(client, snr_db=0) == noisy
    assert client.get("/api/v1/spectra").json()["items"] == []
    assert not list((tmp_path / "predictions").glob("*.json"))


@pytest.mark.parametrize(
    "params",
    [
        {"element": ["Xx"]},
        {"element": ["H", "H"]},
        {"element": ["H", "He", "Na", "Mg"]},
        {"element": []},
        {"shift_nm": 3},
        {"shift_nm": "nan"},
        {"snr_db": "inf"},
    ],
)
def test_rejects_conditions_outside_the_page(client, params):
    response = client.get("/api/v1/stress", params={"element": ["H"], **params})
    assert response.status_code == 422
