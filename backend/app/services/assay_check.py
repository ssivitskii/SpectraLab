"""Outcome of the one-shot check of the oxide model on ChemCam ``calib_2021``.

Copied from ``reports/chemcam_assay_external_v1/summary.json``, which the API image
does not contain; a test compares the two.
"""

from __future__ import annotations

from typing import Any

CHECKED_VERSION = "4"
# species: (criteria met, mean absolute error in wt%)
CHECKED_OXIDES = {
    "FeOT": (True, 4.44),
    "MgO": (True, 1.87),
    "CaO": (True, 3.23),
    "TiO2": (False, 1.60),
    "SiO2": (False, 11.49),
    "Al2O3": (True, 3.30),
}


def assay_check(model_version: str | None, prediction: dict[str, Any]) -> tuple[bool, float] | None:
    """None when there is no estimate or this model version was not checked."""
    if model_version != CHECKED_VERSION or prediction.get("value_wt_percent") is None:
        return None
    return CHECKED_OXIDES.get(prediction["species"])


def check_code(check: tuple[bool, float] | None) -> str:
    return "" if check is None else "passed" if check[0] else "failed"


def check_label(check: tuple[bool, float] | None) -> str:
    if check is None:
        return "—"
    return f"{'пройдена' if check[0] else 'не пройдена'}, средняя ошибка {check[1]:.1f} мас.%"
