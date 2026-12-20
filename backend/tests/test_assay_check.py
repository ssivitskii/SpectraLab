"""The exports must say which oxide estimates failed the one-shot ChemCam check."""

import csv
import gzip
import hashlib
import io
import json
from pathlib import Path

import pytest
from app.core.config import Settings
from app.main import app
from app.services.assay_check import CHECKED_OXIDES, assay_check
from app.services.container import build_services
from fastapi.testclient import TestClient
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs

ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = next((ROOT / "frontend/public/examples").glob("*_ccs.csv.gz"))


@pytest.fixture
def client(tmp_path):
    with TestClient(app) as test_client:
        app.state.services = build_services(
            Settings(artifacts_dir=tmp_path / "artifacts", reports_dir=tmp_path / "reports")
        )
        yield test_client


@pytest.fixture(scope="module")
def spectrum(tmp_path_factory):
    path = tmp_path_factory.mktemp("ccs") / "example.csv"
    raw = gzip.decompress(EXAMPLE.read_bytes())
    path.write_bytes(raw)
    return read_chemcam_ccs(path, hashlib.sha256(raw).hexdigest())[:2]


def test_constants_match_the_report():
    report = json.loads((ROOT / "reports/chemcam_assay_external_v1/summary.json").read_text())
    assert {
        species: (entry["verdict"]["confirmed"], round(entry["v4"]["mae"], 2))
        for species, entry in report["oxides"].items()
    } == CHECKED_OXIDES


def test_only_the_checked_version_and_present_estimates_are_marked():
    estimate = {"species": "SiO2", "value_wt_percent": 50.0}
    assert assay_check("4", estimate) == (False, 11.49)
    assert assay_check("5", estimate) is None
    assert assay_check("4", {**estimate, "value_wt_percent": None}) is None
    assert assay_check("4", {}) is None


def test_dossier_exports_carry_the_check(client, spectrum):
    wave, flux = spectrum
    response = client.post(
        "/api/v1/dossier/generate",
        json={"wavelength_nm": wave.tolist(), "intensity": flux.tolist(), "medium": "vacuum"},
    )
    assert response.status_code == 200, response.text
    dossier = response.json()
    assert all(p["value_wt_percent"] is not None for p in dossier["quantitative"]["predictions"])
    assert "Не прошли проверку на ChemCam: TiO2, SiO2." in dossier["executive_summary"]

    url = f"/api/v1/dossier/{dossier['dossier_id']}/download?format="
    html = client.get(url + "html").text
    for text in (dossier["markdown_report"], html):
        rows = {
            species: next(
                line
                for line in text.splitlines()
                if f"**{species}**" in line or f">{species}</td>" in line
            )
            for species in CHECKED_OXIDES
        }
        assert "не пройдена, средняя ошибка 11.5 мас.%" in rows["SiO2"]
        assert "не пройдена, средняя ошибка 1.6 мас.%" in rows["TiO2"]
        assert "не пройдена" not in rows["MgO"] and "пройдена" in rows["MgO"]

    checks = {
        row["target_oxide"]: row["assay_check"]
        for row in csv.DictReader(io.StringIO(client.get(url + "csv").text))
    }
    assert checks["SiO2"] == checks["TiO2"] == "failed"
    assert checks["MgO"] == checks["FeOT"] == "passed"


def test_batch_matrix_carries_the_check(client, spectrum):
    wave, flux = spectrum
    points = zip(wave.tolist(), flux.tolist(), strict=True)
    raw = "\n".join(["wavelength_nm,intensity", *(f"{w!r},{i!r}" for w, i in points)]).encode()
    batch = client.post(
        "/api/v1/batches",
        json={
            "name": "SaA1",
            "model_ids": ["builtin-nnls"],
            "idempotency_key": "assay-check",
            "expected_files": [
                {
                    "relative_path": "saa1.csv",
                    "size_bytes": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                }
            ],
        },
    ).json()
    uploaded = client.post(
        f"/api/v1/batches/{batch['batch_id']}/files",
        data={"relative_path": "saa1.csv"},
        files={"file": ("saa1.csv", raw, "text/csv")},
    )
    assert uploaded.status_code == 200, uploaded.text

    url = f"/api/v1/batches/{batch['batch_id']}/assay-matrix"
    assert client.get(url).json()["model_version"] == "4"
    (row,) = csv.DictReader(io.StringIO(client.get(url + "/download").text))
    assert row["SiO2_wt"] and row["TiO2_wt"]
    assert row["SiO2_check"] == row["TiO2_check"] == "failed"
    assert row["MgO_check"] == row["Al2O3_check"] == "passed"
