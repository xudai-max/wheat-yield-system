"""Zip one experiment directory for download from AutoDL; excludes smoke runs and caches."""

from __future__ import annotations

import argparse
import hashlib
import zipfile
from pathlib import Path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--experiment-dir", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()
    exp = args.experiment_dir.resolve()
    if not exp.is_dir():
        raise SystemExit(f"experiment dir not found: {exp}")
    out = args.out or (Path("/root/autodl-tmp") / f"results-{exp.name}.zip")
    out.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for path in sorted(exp.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(exp)
            parts = rel.parts
            if "__pycache__" in parts or ".cache" in parts:
                continue
            if len(parts) >= 2 and parts[0] == "runs" and parts[1].startswith("smoke_"):
                continue
            zf.write(path, arcname=f"{exp.name}/{rel.as_posix()}")
            count += 1
    digest = sha256(out)
    out.with_name(out.name + ".sha256").write_text(f"{digest}  {out.name}\n", encoding="utf-8")
    print(f"PACKED {count} files -> {out}")
    print(f"SIZE_BYTES {out.stat().st_size}")
    print(f"SHA256 {digest}")


if __name__ == "__main__":
    main()
