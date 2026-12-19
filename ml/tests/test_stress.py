from __future__ import annotations

from types import SimpleNamespace

import pytest
from spectralab_ml.config import load_project_config, load_reference_catalog
from spectralab_ml.evaluation.stress import stress_map, strongest_line
from spectralab_ml.inference import ModelRegistry


def test_map_counts_every_mixture_and_separates_misses_from_extras(tmp_path):
    project = load_project_config()
    catalog = load_reference_catalog(project)
    registry = ModelRegistry(tmp_path, catalog, project.elements)
    result = stress_map(
        project,
        catalog,
        registry,
        ("builtin-nnls",),
        shifts_nm=(0.0, 1.0),
        snr_db=(None,),
        seeds=(7,),
    )
    # Six elements: 6 singles, 15 pairs and 20 triples.
    assert result["mixtures"] == result["spectra_per_cell"] == 41
    assert result["models"]["builtin-nnls"] == {
        "exact": [[41, 0]],
        "with_missed": [[0, 41]],
        "with_extra": [[0, 0]],
    }


def test_map_counts_invented_elements():
    project = load_project_config()
    always_everything = SimpleNamespace(
        predict=lambda *_: SimpleNamespace(detected_elements=list(project.elements))
    )
    result = stress_map(
        project,
        load_reference_catalog(project),
        always_everything,
        ("any",),
        shifts_nm=(0.0,),
        snr_db=(None,),
        seeds=(7,),
    )
    assert result["models"]["any"] == {"exact": [[0]], "with_missed": [[0]], "with_extra": [[41]]}


@pytest.mark.parametrize(("element", "line"), [("H", 656.281), ("Na", 589.0), ("Fe", 438.354)])
def test_lens_follows_the_strongest_reference_line(element, line):
    project = load_project_config()
    catalog = load_reference_catalog(project)
    assert strongest_line(project, catalog, element).wavelength_nm == line
