"""Parent-only SSH stdin entry point. No web listener or file contents in logs."""
import json
import os
from pathlib import Path
import sys
import tempfile

import bobby_school as school
from bobby_local import DIRECTORY, load_directory


def apply(payload):
    kind = payload["kind"]
    if kind == "clear-school":
        for file in ("sources.json", "agenda.json", "done.json", "failed"):
            (school.ROOT / file).unlink(missing_ok=True)
        return 0
    if kind == "clear-places":
        DIRECTORY.unlink(missing_ok=True)
        return 0
    files = payload["files"]
    if not 1 <= len(files) <= 20:
        raise ValueError
    DIRECTORY.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DIRECTORY.parent) as folder:
        paths = []
        for item in files:
            name = item["name"]
            if not name or Path(name).name != name or name in (".", ".."):
                raise ValueError
            path = Path(folder) / name
            with path.open("x", encoding="utf-8") as target:
                target.write(item["text"])
            path.chmod(0o600)
            paths.append(path)
        if kind == "school":
            return school.refresh(paths)
        if kind == "places" and len(paths) == 1:
            directory = load_directory(paths[0])
            os.replace(paths[0], DIRECTORY)
            return len(directory["places"])
        raise ValueError


if __name__ == "__main__":
    try:
        print(apply(json.loads(sys.stdin.buffer.read(6_000_001))))
    except Exception:
        sys.exit(1)
