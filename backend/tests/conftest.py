"""Keep tests that use the application's default settings out of the working storage."""

import os
import tempfile

# Set before any test module imports app.main, which reads the settings once.
_storage = tempfile.TemporaryDirectory(prefix="spectralab-tests-")
os.environ["SPECTRALAB_ARTIFACTS_DIR"] = _storage.name
