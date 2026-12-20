"""How the light of one gas mixture changes while it is heated. A calculation, not a measurement."""

from __future__ import annotations

import math

import numpy as np

from spectralab_ml.data.plasma_reference import PlasmaReference
from spectralab_ml.simulation.plasma import (
    InstrumentBand,
    PlasmaConditions,
    PlasmaModel,
    PlasmaZone,
    apply_instrument,
)

ELEMENTS = ("Na", "Ca", "Mg", "Fe")
ATOMS_CM3 = 1e17
# The thinnest layer the model allows: little light is absorbed inside, except by cold Na and Ca.
PATH_LENGTH_CM = 1e-4
# Above 11 000 K much of the calcium loses a second electron, and the model has no such ions.
TEMPERATURES_K = tuple(range(4000, 11001, 250))
DETECTOR_NM = np.linspace(380, 780, 801)
FWHM_NM = 0.8
LINE_HALF_WIDTH_NM = 0.6
# One well separated visible line per particle: element, ion stage, vacuum wavelength.
LINES = (
    ("Na", 1, 589.158),
    ("Ca", 1, 422.792),
    ("Fe", 1, 438.478),
    ("Mg", 1, 518.505),
    ("Ca", 2, 393.478),
)


def electron_density(
    model: PlasmaModel, fractions: dict[str, float], temperature_k: float, atoms_cm3: float
) -> float:
    """Electrons come only from the atoms themselves: as many as there are ions."""

    def ions(density: float) -> float:
        zone = PlasmaZone(temperature_k, density)
        populations = model.species_densities(fractions, zone, atoms_cm3)
        return sum(n for (_, stage), (n, _) in populations.items() if stage == 2)

    # The more electrons, the fewer ions, so there is exactly one crossing.
    low, high = 1e13, atoms_cm3
    for _ in range(60):
        middle = math.sqrt(low * high)
        low, high = (middle, high) if ions(middle) > middle else (low, middle)
    return math.sqrt(low * high)


def heating_series(reference: PlasmaReference) -> dict:
    """Equal numbers of atoms at every temperature: ions, spectrum and the five chosen lines."""
    model = PlasmaModel(reference, DETECTOR_NM[0], DETECTOR_NM[-1])
    fractions = {element: 1 / len(ELEMENTS) for element in ELEMENTS}
    band = (InstrumentBand(DETECTOR_NM[0], DETECTOR_NM[-1], FWHM_NM),)
    densities, ionized, spectra, totals, lines = [], [], [], [], []
    for temperature in TEMPERATURES_K:
        density = electron_density(model, fractions, temperature, ATOMS_CM3)
        zone = PlasmaZone(temperature, density)
        conditions = PlasmaConditions(
            zones=(zone,), heavy_density_cm3=ATOMS_CM3, path_length_cm=PATH_LENGTH_CM
        )
        populations = model.species_densities(fractions, zone, ATOMS_CM3)
        densities.append(density)
        ionized.append(
            [
                populations[(element, 2)][0] / (ATOMS_CM3 * fractions[element])
                for element in ELEMENTS
            ]
        )
        radiance = model.radiance(fractions, conditions)
        spectrum = apply_instrument(model.grid_nm, radiance, DETECTOR_NM, band)
        totals.append(float(spectrum.sum()))
        spectra.append(spectrum / spectrum.max())
        # Each line is taken from its own element alone, so that neighbours do not add to it.
        dark = PlasmaConditions(
            zones=(zone,),
            heavy_density_cm3=ATOMS_CM3,
            path_length_cm=PATH_LENGTH_CM,
            continuum_factor=0,
        )
        alone = {
            element: model.radiance({element: fractions[element]}, dark) for element in ELEMENTS
        }
        lines.append(
            [
                float(
                    alone[element][np.abs(model.grid_nm - wavelength) <= LINE_HALF_WIDTH_NM].sum()
                )
                for element, _, wavelength in LINES
            ]
        )
    curves = np.asarray(lines)
    curves = curves / curves.max(axis=0)
    return {
        "elements": list(ELEMENTS),
        "atoms_cm3": ATOMS_CM3,
        "path_length_cm": PATH_LENGTH_CM,
        "instrumental_fwhm_nm": FWHM_NM,
        "temperatures_k": list(TEMPERATURES_K),
        "electron_density_cm3": [float(f"{value:.3g}") for value in densities],
        "ionized": np.round(ionized, 4).tolist(),
        "brightness": [float(f"{value / totals[0]:.3g}") for value in totals],
        "wavelength_nm": DETECTOR_NM.tolist(),
        "spectra": np.round(spectra, 4).tolist(),
        "lines": [
            {
                "element": element,
                "ion_stage": stage,
                "wavelength_nm": wavelength,
                "brightness": np.round(curves[:, index], 4).tolist(),
            }
            for index, (element, stage, wavelength) in enumerate(LINES)
        ],
    }
