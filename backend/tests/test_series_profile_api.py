from __future__ import annotations

import hashlib
import io
import json
import zipfile

import numpy as np
import pytest
from app.core.config import Settings
from app.main import app
from app.services.container import build_services
from fastapi.testclient import TestClient
from spectralab_ml.inference.measured import predict_line_arrays
from spectralab_ml.models.line_adapter_v3 import BANDS, GRID

INSTRUMENT = "chemcam-lanl-testbed"


@pytest.fixture
def client(tmp_path):
    with TestClient(app) as client:
        app.state.services = build_services(
            Settings(artifacts_dir=tmp_path / "artifacts", reports_dir=tmp_path / "reports")
        )
        yield client


def ccs_bytes(shots: int = 10) -> tuple[bytes, np.ndarray, np.ndarray]:
    """A ChemCam-format CCS file on the profile grid; the first shots differ on purpose."""
    observed = np.any(np.array([(a <= GRID) & (b >= GRID) for a, b in BANDS]), axis=0)
    wave = GRID[observed]
    rng = np.random.default_rng(7)
    base = 1.0 + (wave - 240.0) / 300.0 + 40.0 * np.exp(-(((wave - 393.48) / 0.2) ** 2))
    # The first five shots carry no Ca line, so using them would change the scores.
    matrix = np.array(
        [
            np.full_like(wave, 3.0) if i < 5 else base * (1.0 + 0.001 * rng.normal(size=len(wave)))
            for i in range(shots)
        ]
    )
    lines = [
        f"# NSHOTS={shots}",
        "# wave," + ",".join([*(f"shot{i}" for i in range(1, shots + 1)), "median", "mean"]),
    ]
    for j, nm in enumerate(wave):
        values = [*matrix[:, j], np.median(matrix[:, j]), np.mean(matrix[:, j])]
        lines.append(",".join(repr(float(v)) for v in [nm, *values]))
    return ("\n".join(lines) + "\n").encode(), wave, matrix[5:].mean(axis=0)


def analyze(client, raw: bytes, metadata: dict | None = None) -> str:
    data = {"discard_first_shots": "5"}
    if metadata is not None:
        data["metadata"] = json.dumps(metadata)
    response = client.post(
        "/api/v1/series/analyze", data=data, files={"file": ("ccs.csv", raw, "text/csv")}
    )
    assert response.status_code == 200, response.text
    return response.json()["series_id"]


def test_profile_runs_on_the_training_aggregation_of_the_original_file(client):
    raw, wave, retained_mean = ccs_bytes()
    series_id = analyze(client, raw)

    response = client.post(
        f"/api/v1/series/{series_id}/measured-profile", json={"instrument_id": INSTRUMENT}
    )
    assert response.status_code == 200, response.text
    record = response.json()

    sha = hashlib.sha256(raw).hexdigest()
    services = app.state.services
    model, profile, _ = services.instrument_profiles.resolve_profile("calcium-v4")
    meta = {
        "schema_version": 1,
        "instrument_id": INSTRUMENT,
        "measurement_id": f"series-{series_id}",
        "axis": {"units": "nm", "medium": "vacuum", "source": "x", "source_sha256": sha},
    }
    direct = predict_line_arrays(model, profile, wave, retained_mean, meta)
    assert [(p["element"], p["score"], p["detected"]) for p in record["predictions"]] == [
        (p["element"], p["score"], p["detected"]) for p in direct["predictions"]
    ]
    # The QC median shown for the series is a different input and gives different scores.
    shown = client.get(f"/api/v1/series/{series_id}").json()["aggregate"]
    median = np.array([point["intensity"] for point in shown])
    on_median = predict_line_arrays(model, profile, wave, median, meta)
    assert [p["score"] for p in on_median["predictions"]] != [
        p["score"] for p in direct["predictions"]
    ]
    provenance = record["input_provenance"]
    assert provenance["format"] == "chemcam-ccs"
    assert provenance["input_sha256"] == sha
    assert provenance["series_id"] == series_id
    assert provenance["aggregation"]["retained_shots"] == 5

    # Asking again returns the stored record instead of a duplicate.
    again = client.post(
        f"/api/v1/series/{series_id}/measured-profile", json={"instrument_id": INSTRUMENT}
    )
    assert again.json()["prediction_id"] == record["prediction_id"]
    stored = client.get(f"/api/v1/measured-predictions/{record['prediction_id']}")
    assert stored.status_code == 200
    export = client.get(
        f"/api/v1/measured-predictions/{record['prediction_id']}/export", params={"format": "zip"}
    )
    assert export.status_code == 200
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        assert archive.read("input.csv") == raw


def test_profile_refuses_other_instruments(client):
    raw, _, _ = ccs_bytes()
    series_id = analyze(client, raw)
    response = client.post(
        f"/api/v1/series/{series_id}/measured-profile", json={"instrument_id": "other-libs"}
    )
    assert response.status_code == 422
    assert "chemcam-lanl-testbed" in response.text


def test_profile_refuses_a_series_recorded_for_another_instrument(client):
    raw, wave, _ = ccs_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    series_id = analyze(
        client,
        raw,
        {
            "schema_version": 1,
            "measurement_id": "m1",
            "physical_sample_id": "s1",
            "family_id": "f1",
            "session_id": "x1",
            "instrument_id": "bench-libs-2",
            "input_sha256": sha,
            "axis": {
                "units": "nm",
                "medium": "vacuum",
                "source": "test",
                "source_sha256": sha,
                "bands_nm": [[float(wave[0]), float(wave[-1])]],
                "max_step_nm": float(np.max(np.diff(wave)) * 1.05),
            },
        },
    )
    response = client.post(
        f"/api/v1/series/{series_id}/measured-profile", json={"instrument_id": INSTRUMENT}
    )
    assert response.status_code == 422
    assert "bench-libs-2" in response.text


def test_profile_for_unknown_series_is_not_found(client):
    response = client.post(
        f"/api/v1/series/{'0' * 32}/measured-profile", json={"instrument_id": INSTRUMENT}
    )
    assert response.status_code == 404
