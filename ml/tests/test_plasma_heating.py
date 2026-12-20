from __future__ import annotations

import math

import numpy as np
import pytest
from spectralab_ml.data.plasma_reference import BOLTZMANN_EV_PER_K
from spectralab_ml.simulation.diagnostics import get_default_plasma_reference
from spectralab_ml.simulation.heating import LINES, heating_series
from spectralab_ml.simulation.plasma import SAHA_CM3, debye_lowering_ev


@pytest.fixture(scope="module")
def reference():
    return get_default_plasma_reference()


@pytest.fixture(scope="module")
def series(reference):
    return heating_series(reference)


def test_ions_follow_saha_and_every_free_electron_left_an_atom(reference, series):
    ionized = np.asarray(series["ionized"])
    for row, temperature in enumerate(series["temperatures_k"]):
        density = series["electron_density_cm3"][row]
        assert density == pytest.approx(series["atoms_cm3"] * ionized[row].mean(), rel=0.01)
        lowering = debye_lowering_ev(temperature, density, 1)
        for column, element in enumerate(series["elements"]):
            u1, u2 = (
                reference.partition_function(
                    element, stage, temperature, lowering_ev=stage * lowering
                )
                for stage in (1, 2)
            )
            gap = reference.ionization_energy_ev(element, 1) - lowering
            ratio = (2 * SAHA_CM3 * temperature**1.5 * u2 / u1 / density) * math.exp(
                -gap / (BOLTZMANN_EV_PER_K * temperature)
            )
            # Four decimals are published, so the rarest ions are compared by value, not by ratio.
            assert ionized[row, column] == pytest.approx(ratio / (1 + ratio), rel=0.01, abs=1e-4)
    # The weaker an atom holds its electron, the earlier it starts losing it.
    assert np.all(np.diff(ionized, axis=0) > 0)
    assert np.all(np.diff(ionized[series["temperatures_k"].index(6000)]) < 0)


def test_atom_lines_rise_and_fade_while_the_ion_line_keeps_growing(series):
    temperatures = series["temperatures_k"]
    best = {
        (line["element"], line["ion_stage"]): temperatures[int(np.argmax(line["brightness"]))]
        for line in series["lines"]
    }
    assert best == {
        ("Na", 1): 6000,
        ("Ca", 1): 6250,
        ("Fe", 1): 8250,
        ("Mg", 1): 8250,
        ("Ca", 2): 11000,
    }
    wavelength = np.asarray(series["wavelength_nm"])
    brightest = [wavelength[int(np.argmax(spectrum))] for spectrum in series["spectra"]]
    assert brightest[0] == pytest.approx(589.2, abs=0.5)
    assert brightest[-1] == pytest.approx(393.5, abs=0.5)
    assert np.all(np.diff(series["brightness"]) > 0)


def test_chosen_lines_exist_and_belong_to_their_element(reference, series):
    for element, stage, wavelength in LINES:
        own = (reference.element == element) & (reference.ion_stage == stage)
        assert np.min(np.abs(reference.wavelength_nm[own] - wavelength)) < 0.002


def test_second_ionization_left_out_of_the_model_stays_small(reference, series):
    """Calcium is the first to lose a second electron; this is what limits the range."""
    temperature, density = series["temperatures_k"][-1], series["electron_density_cm3"][-1]
    lowering = 2 * debye_lowering_ev(temperature, density, 1)
    for element in series["elements"]:
        gap = reference.ionization_energy_ev(element, 2) - lowering
        # Statistical weight of the ground term of the double ion; Ca and Mg have a closed shell.
        weight = {"Fe": 25, "Na": 6}.get(element, 1)
        u2 = reference.partition_function(element, 2, temperature, lowering_ev=lowering)
        ratio = (2 * SAHA_CM3 * temperature**1.5 * weight / u2 / density) * math.exp(
            -gap / (BOLTZMANN_EV_PER_K * temperature)
        )
        assert ratio < 0.07
