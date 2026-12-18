"""The assembly must explain the saved result, not a similar one."""

import json

import numpy as np
import pytest
from app.core.config import Settings
from app.main import app
from app.services.container import build_services
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path):
    with TestClient(app) as test_client:
        app.state.services = build_services(
            Settings(artifacts_dir=tmp_path / "artifacts", reports_dir=tmp_path / "reports")
        )
        yield test_client


@pytest.fixture
def prediction(client):
    spectrum = client.post(
        "/api/v1/spectra/generate",
        json={"elements": ["Fe", "H", "Na"], "component_weights": [1, 0.8, 0.5], "seed": 42},
    ).json()
    return client.post(
        "/api/v1/predict",
        json={
            "input_type": "spectrum_id",
            "spectrum_id": spectrum["spectrum_id"],
            "model_id": "builtin-nnls",
        },
    ).json()


def test_assembly_repeats_the_saved_scores_and_adds_up(client, prediction):
    response = client.get(f"/api/v1/predictions/{prediction['prediction_id']}/assembly")
    assert response.status_code == 200, response.text
    assembly = response.json()
    components = assembly["components"]

    assert {c["element"]: c["score"] for c in components} == pytest.approx(
        {row["element"]: row["value"] for row in prediction["scores"]}
    )
    assert [c["element"] for c in components if c["detected"]] == ["Fe", "H", "Na"]
    assert all(
        c["score"] == pytest.approx(c["weight"] * assembly["fit_quality"]) for c in components
    )
    # Each detected element improves the fit, and the last step is the model's own quality.
    steps = [c["fit_quality"] for c in components]
    assert steps[0] < steps[1] < steps[2]
    assert steps[-1] == pytest.approx(assembly["fit_quality"])

    # Templates peak at 1, so a narrow line lost in sampling would lower the contribution.
    for component in components[:3]:
        assert max(component["contribution"]) == pytest.approx(component["weight"], rel=0.02)
    signal = np.array(assembly["signal"])
    total = np.sum([c["contribution"] for c in components], axis=0)
    assert len(assembly["wavelength_nm"]) == signal.size == total.size == 900
    assert np.abs(signal - total).max() < 0.15


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (lambda record: record["scores"][0].update(value=0.9), "result_not_reproduced"),
        # Retraining may move a threshold and leave every score as it was.
        (lambda record: record["thresholds"].update(Na=0.6), "result_not_reproduced"),
        (lambda record: record.pop("input"), "input_not_saved"),
    ],
)
def test_assembly_refuses_a_result_it_cannot_repeat(client, prediction, change, code):
    path = app.state.services.predictions.directory / f"{prediction['prediction_id']}.json"
    record = json.loads(path.read_text())
    change(record)
    path.write_text(json.dumps(record))
    response = client.get(f"/api/v1/predictions/{prediction['prediction_id']}/assembly")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == code


def test_assembly_needs_a_known_result(client):
    assert client.get(f"/api/v1/predictions/{'0' * 32}/assembly").status_code == 404
