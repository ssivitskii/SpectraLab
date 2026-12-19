"""How far noise and a wavelength shift can go before each recognition model fails.

Synthetic stress only: the mixtures come from the generator the models were trained on,
so the result describes robustness to two known distortions, not accuracy on real samples.
"""

from __future__ import annotations

from itertools import combinations
from typing import Any

import numpy as np

from spectralab_ml.config import ProjectConfig
from spectralab_ml.data.reference import ReferenceCatalog, SpectralLine
from spectralab_ml.inference import ModelRegistry
from spectralab_ml.simulation import GenerationConfig, Spectrum, generate_spectrum

SHIFTS_NM = tuple(round(0.1 * step, 1) for step in range(11))
SNR_DB = (None, 20.0, 10.0, 0.0, -5.0, -10.0)
NOISE_SEEDS = (7, 17, 29, 43, 71)


def stressed_spectrum(
    project: ProjectConfig,
    catalog: ReferenceCatalog,
    elements: tuple[str, ...],
    *,
    shift_nm: float,
    snr_db: float | None,
    seed: int,
) -> Spectrum:
    """Equal parts of the elements; width and grid as in the published drift benchmark."""
    return generate_spectrum(
        GenerationConfig(
            elements=elements,
            component_weights=(1.0,) * len(elements),
            wavelength_start_nm=project.wavelength_start_nm,
            wavelength_end_nm=project.wavelength_end_nm,
            instrumental_fwhm_nm=0.5,
            sampling_step_nm=0.05,
            amplitude_variation=0.08,
            calibration_shift_nm=shift_nm,
            snr_db=snr_db,
            ion_stage=project.ion_stage,
            seed=seed,
        ),
        catalog,
        class_order=project.elements,
    )


def strongest_line(project: ProjectConfig, catalog: ReferenceCatalog, element: str) -> SpectralLine:
    lines = [
        line
        for line in catalog.for_elements((element,))
        if line.ion_stage == project.ion_stage
        and project.wavelength_start_nm <= line.wavelength_nm <= project.wavelength_end_nm
    ]
    return max(lines, key=lambda line: line.relative_intensity or 0)


def stress_map(
    project: ProjectConfig,
    catalog: ReferenceCatalog,
    registry: ModelRegistry,
    model_ids: tuple[str, ...],
    *,
    shifts_nm: tuple[float, ...] = SHIFTS_NM,
    snr_db: tuple[float | None, ...] = SNR_DB,
    seeds: tuple[int, ...] = NOISE_SEEDS,
) -> dict[str, Any]:
    """Every mixture of one to three elements at every noise level and shift."""
    mixtures = [mixture for size in (1, 2, 3) for mixture in combinations(project.elements, size)]
    shape = (len(snr_db), len(shifts_nm))
    counts = {
        model_id: {
            name: np.zeros(shape, dtype=int) for name in ("exact", "with_missed", "with_extra")
        }
        for model_id in model_ids
    }
    for row, noise in enumerate(snr_db):
        for column, shift in enumerate(shifts_nm):
            for mixture in mixtures:
                for seed in seeds:
                    spectrum = stressed_spectrum(
                        project, catalog, mixture, shift_nm=shift, snr_db=noise, seed=seed
                    )
                    for model_id in model_ids:
                        found = set(
                            registry.predict(
                                model_id, spectrum.wavelength_nm, spectrum.intensity
                            ).detected_elements
                        )
                        cell = counts[model_id]
                        cell["exact"][row, column] += found == set(mixture)
                        cell["with_missed"][row, column] += bool(set(mixture) - found)
                        cell["with_extra"][row, column] += bool(found - set(mixture))
    return {
        "shifts_nm": list(shifts_nm),
        "snr_db": list(snr_db),
        "noise_seeds": list(seeds),
        "mixtures": len(mixtures),
        "spectra_per_cell": len(mixtures) * len(seeds),
        "models": {
            model_id: {name: values.tolist() for name, values in cell.items()}
            for model_id, cell in counts.items()
        },
    }
