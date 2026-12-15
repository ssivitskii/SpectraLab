from __future__ import annotations

import json

import numpy as np
import pytest
from spectralab_ml.evaluation import chemcam_assay_external as external

CRITERIA = {"minimum_answered_fraction": 0.5, "maximum_mae_ratio": 1.5, "coverage_alpha": 0.05}


def rows(errors: list[float | None], margin: float = 2.0) -> list[dict]:
    """Standards with truths 10, 20, ... and the given signed errors; None is a refusal."""
    result = []
    for index, error in enumerate(errors):
        truth = 10.0 * (index + 1)
        value = None if error is None else truth + error
        result.append(
            {
                "group": index,
                "truth": truth,
                "v4_status": "out_of_domain" if value is None else "in_domain",
                "v4_value": value,
                "v4_low": None if value is None else value - margin,
                "v4_high": None if value is None else value + margin,
            }
        )
    return result


def test_refusals_count_as_unanswered_and_do_not_enter_the_error() -> None:
    result = external.describe(rows([1.0, -1.0, None, 3.0]), constant=25.0)
    assert (result["eligible"], result["answered"]) == (4, 3)
    assert result["statuses"] == {"in_domain": 3, "out_of_domain": 1}
    assert result["mae"] == pytest.approx(5 / 3)
    assert result["covered_95"] == 2
    # Constant 25 on truths 10, 20 and 40; the refused standard (30) is left out of both.
    assert result["constant_mae"] == pytest.approx((15 + 5 + 15) / 3)


def test_judge_requires_every_criterion() -> None:
    good = external.describe(rows([0.5, -0.5] * 4), constant=45.0)
    assert external.judge(good, 0.5, CRITERIA)["confirmed"]
    assert not external.judge(good, 0.3, CRITERIA)["accuracy_transfers"]

    uncovered = external.describe(rows([0.5, -0.5] * 4, margin=0.1), constant=45.0)
    assert not external.judge(uncovered, 0.5, CRITERIA)["interval_coverage"]

    refused = external.describe(rows([0.5, -0.5, 0.5, *[None] * 5]), constant=45.0)
    assert not external.judge(refused, 0.5, CRITERIA)["availability"]

    useless = external.describe(rows([0.5, -0.5] * 4, margin=40), constant=45.0)
    useless["versus_constant"]["ci95"] = (-1.0, 0.1)
    assert not external.judge(useless, 0.5, CRITERIA)["better_than_constant"]

    assert not external.judge(external.describe(rows([None]), 1.0), 0.5, CRITERIA)["confirmed"]


def test_blank_and_zero_assays_stay_unknown() -> None:
    composition = dict.fromkeys(external.OXIDE_FACTORS, "") | {"SiO2": "59.3", "MgO": "0"}
    assert external.assay_truth({"composition_row": composition}) == {"SiO2": 59.3}


def test_changed_or_unlisted_frozen_input_stops_the_evaluation(tmp_path, monkeypatch) -> None:
    (tmp_path / external.PROTOCOL).parent.mkdir(parents=True)
    (tmp_path / "model.bin").write_bytes(b"frozen")
    monkeypatch.setattr(external, "REQUIRED_FROZEN", {"model.bin"})
    (tmp_path / external.PROTOCOL).write_text(json.dumps({"frozen_sha256": {}}))
    with pytest.raises(ValueError, match="does not freeze"):
        external.verify_protocol(tmp_path)
    frozen = {"model.bin": external.digest(tmp_path / "model.bin")}
    (tmp_path / external.PROTOCOL).write_text(json.dumps({"frozen_sha256": frozen}))
    assert external.verify_protocol(tmp_path)["frozen_sha256"] == frozen
    (tmp_path / "model.bin").write_bytes(b"tuned")
    with pytest.raises(ValueError, match=r"model\.bin"):
        external.verify_protocol(tmp_path)


def test_group_bootstrap_difference_has_the_sign_of_first_minus_second() -> None:
    result = external.mean_difference(np.full(6, 1.0), np.full(6, 3.0), np.arange(6))
    assert result == {"mean": -2.0, "ci95": (-2.0, -2.0)}
