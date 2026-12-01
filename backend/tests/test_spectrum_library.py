from __future__ import annotations

import json

from app.services.storage import SpectrumStorage


def test_history_envelope_preserves_signed_extrema_gaps_and_filename(tmp_path):
    store = SpectrumStorage(tmp_path / "spectra")
    wave = [*range(350, 450), *range(700, 801)]
    signal = [3] * len(wave)
    signal[2], signal[3] = 50, -9
    record = store.save(
        {
            "origin": "uploaded",
            "reference_source": "user_upload",
            "parameters": {"original_filename": r"C:\samples\rock.csv"},
            "wavelength_nm": wave,
            "intensity": signal,
        }
    )

    summary = store.list()["items"][0]
    metrics = summary["computed"]
    assert summary["spectrum_id"] == record["spectrum_id"]
    assert "wavelength_nm" not in summary and "intensity" not in summary
    assert metrics["display_name"] == "rock.csv"
    assert metrics["point_count"] == 201
    assert (metrics["wavelength_min_nm"], metrics["wavelength_max_nm"]) == (350, 800)
    assert len(metrics["preview_envelope"]) == 64
    assert metrics["preview_envelope"][0] == [-9, 50]
    assert metrics["preview_envelope"][32] is None
    assert metrics["preview_envelope"][-1] == [3, 3]


def test_legacy_record_and_old_index_rebuild_once_then_track_metadata(tmp_path, monkeypatch):
    store = SpectrumStorage(tmp_path / "spectra")
    sid = "a" * 32
    path = store.directory / f"{sid}.json"
    record = {
        "spectrum_id": sid,
        "origin": "generated",
        "reference_source": "demo_fixture",
        "parameters": {"elements": ["Fe", "H"]},
        "wavelength_nm": [400, 500, 600],
        "intensity": [-2, -2, -2],
    }
    original = json.dumps(record)
    path.write_text(original)
    old_summary = {
        "spectrum_id": sid,
        "created_at": "2026-01-01",
        "origin": record["origin"],
        "reference_source": record["reference_source"],
        "computed": {"point_count": 3},
        "measurement_metadata": {},
    }
    (store.directory / ".history-index").write_text(
        json.dumps(
            {
                sid: {
                    "signature": [path.stat().st_size, path.stat().st_mtime_ns],
                    "summary": old_summary,
                }
            }
        )
    )

    page = store.list()
    metrics = page["items"][0]["computed"]
    assert metrics["display_name"] == "Fe · H"
    assert metrics["wavelength_max_nm"] == 600
    assert metrics["preview_envelope"] == [[-2, -2]] * 3
    assert path.read_text() == original
    with monkeypatch.context() as ctx:

        def unexpected_read(*_args):
            raise AssertionError("Cache hit must not parse the full spectrum")

        ctx.setattr(store, "get", unexpected_read)
        assert store.list() == page

    store.update_metadata(sid, {"sample_id": "sample-renamed"})
    edited = store.list()["items"][0]
    assert edited["measurement_metadata"]["sample_id"] == "sample-renamed"
    assert edited["computed"]["preview_envelope"] == metrics["preview_envelope"]
    store.delete(sid)
    assert store.list()["items"] == []
