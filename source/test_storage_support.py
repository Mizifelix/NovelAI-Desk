"""Close every library opened by an offline fixture before Windows removes it."""
from pathlib import Path
import tempfile

from app import Store


class TemporaryLibrary(tempfile.TemporaryDirectory):
    def cleanup(self):
        root = Path(self.name).resolve()
        for store in list(Store._open):
            if store.root.resolve().is_relative_to(root):
                store.close()
        super().cleanup()
