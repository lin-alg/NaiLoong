#!/usr/bin/env python3
"""Idempotently add persistent meme IDs and standard media mappings."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote_from_bytes, unquote_to_bytes

try:
    from .validate_data import _loads_strict, _validate_url, validate_data
except ImportError:  # pragma: no cover - direct script execution
    from validate_data import _loads_strict, _validate_url, validate_data


ID_PATTERN = re.compile(r"m-[0-9a-f]{24}\Z")
MEDIA_BY_SUBCATEGORY = {"static": "static", "animated": "animated"}
MEDIA_VALUES = {"static", "animated", "unknown"}


class MigrationError(ValueError):
    """Raised when source data cannot be migrated without guessing."""


def _load_json(path: Path):
    return _loads_strict(path.read_text(encoding="utf-8"))


def _atomic_write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    temporary_path = Path(temporary)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        if path.exists():
            os.chmod(temporary_path, path.stat().st_mode)
        os.replace(temporary_path, path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()


def _source_key(url: str, owner: str, root: Path) -> str:
    errors: list[str] = []
    canonical = _validate_url(url, owner, root, errors)
    if errors or canonical is None:
        raise MigrationError("; ".join(errors) or f"{owner}: invalid URL")
    if canonical.startswith("assets/placeholders/"):
        relative = PurePosixPath(canonical)
        return "local/" + relative.as_posix()
    # _validate_url normalizes owner, commit and URL representation while
    # preserving the case-sensitive encoded path.
    parts = canonical.split("/", 7)
    if len(parts) != 8:
        raise MigrationError(f"{owner}: cannot parse normalized source URL")
    normalized_path = "/".join(
        quote_from_bytes(unquote_to_bytes(segment), safe="!$&'()*+,;=:@-._~")
        for segment in parts[7].split("/")
    )
    return f"{parts[3]}/{parts[6]}/{normalized_path}"


def persistent_id_for_url(value: str, root: Path | str, owner: str = "image URL") -> str:
    """Return the first-assignment ID derived from the normalized source URL."""
    source = _source_key(value, owner, Path(root).resolve())
    return "m-" + hashlib.sha256(source.encode("utf-8")).hexdigest()[:24]


def plan_migration(root: Path | str) -> dict[Path, object]:
    """Return changed JSON values without writing any files."""
    root = Path(root).resolve()
    data_dir = root / "data"
    if data_dir.is_symlink():
        raise MigrationError("data/ must be a regular directory, not a symbolic link")
    if any(path.is_symlink() for path in data_dir.rglob("*")):
        raise MigrationError("data/ must not contain symbolic links")
    manifest_path = data_dir / "manifest.json"
    if manifest_path.is_symlink():
        raise MigrationError("data/manifest.json must be a regular file, not a symbolic link")
    manifest = _load_json(manifest_path)
    if not isinstance(manifest, list):
        raise MigrationError("data/manifest.json: expected an array")

    changes: dict[Path, object] = {}
    owners: dict[str, str] = {}
    entries_by_file: dict[Path, list[tuple[str, int, dict]]] = {}
    updated_manifest = json.loads(json.dumps(manifest, ensure_ascii=False))

    for role_index, role in enumerate(updated_manifest):
        if not isinstance(role, dict) or not isinstance(role.get("subcategories"), list):
            raise MigrationError(f"data/manifest.json: role #{role_index} has invalid subcategories")
        for sub_index, subcategory in enumerate(role["subcategories"]):
            if not isinstance(subcategory, dict) or not isinstance(subcategory.get("file"), str):
                raise MigrationError(f"data/manifest.json: role #{role_index} subcategory #{sub_index} has no file")
            subcategory.setdefault("media", MEDIA_BY_SUBCATEGORY.get(subcategory.get("id"), "unknown"))
            if subcategory["media"] not in MEDIA_VALUES:
                raise MigrationError(f"data/manifest.json: role #{role_index} subcategory #{sub_index} has invalid media")
            raw_path = data_dir / subcategory["file"]
            if raw_path.is_symlink():
                raise MigrationError(f"{subcategory['file']}: symbolic links are not supported")
            path = raw_path.resolve()
            try:
                path.relative_to(data_dir.resolve())
            except ValueError as exc:
                raise MigrationError(f"data/manifest.json: subcategory path escapes data/: {subcategory['file']}") from exc
            entries = _load_json(path)
            if not isinstance(entries, list):
                raise MigrationError(f"{subcategory['file']}: expected an array")
            entries_by_file[path] = entries

    for path, entries in entries_by_file.items():
        for index, entry in enumerate(entries):
            owner = f"{path.relative_to(root).as_posix()} entry #{index}"
            if not isinstance(entry, dict):
                raise MigrationError(f"{owner}: expected an object")
            has_existing_id = "id" in entry
            existing_id = entry.get("id")
            if has_existing_id:
                if not isinstance(existing_id, str) or not ID_PATTERN.fullmatch(existing_id):
                    raise MigrationError(f"{owner}: invalid persistent id {existing_id!r}")
                source_id = existing_id
            else:
                source_id = persistent_id_for_url(entry.get("url"), root, owner)
            previous = owners.get(source_id)
            if previous is not None:
                raise MigrationError(f"duplicate ID {source_id}: {previous} and {owner}")
            owners[source_id] = owner
            if not has_existing_id:
                entry["id"] = source_id
        changes[path] = entries

    if updated_manifest != manifest:
        changes[manifest_path] = updated_manifest
    return {path: value for path, value in changes.items() if _load_json(path) != value}


def validate_planned_data(root: Path | str, changes: dict[Path, object]) -> None:
    """Run the full offline validator against a temporary migrated snapshot."""
    root = Path(root).resolve()
    if not changes:
        errors = validate_data(root)
        if errors:
            raise MigrationError("current data does not pass offline validation:\n" + "\n".join(errors))
        return
    with tempfile.TemporaryDirectory(prefix="nailoong-migration-") as temporary:
        validation_root = Path(temporary)
        shutil.copytree(root / "data", validation_root / "data", symlinks=True)
        if (root / "assets").is_dir():
            shutil.copytree(root / "assets", validation_root / "assets")
        for path, value in changes.items():
            staged_path = validation_root / path.relative_to(root)
            staged_path.write_text(
                json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8"
            )
        validation_errors = validate_data(validation_root)
    if validation_errors:
        raise MigrationError(
            "planned data does not pass offline validation:\n" + "\n".join(validation_errors)
        )


def apply_migration(root: Path | str) -> int:
    root = Path(root).resolve()
    changes = plan_migration(root)
    validate_planned_data(root, changes)
    if not changes:
        return 0

    original_bytes = {path: path.read_bytes() for path in changes}
    try:
        for path, value in changes.items():
            _atomic_write(path, (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8"))
        validation_errors = validate_data(root)
        if validation_errors:
            raise MigrationError(
                "migrated data does not pass offline validation:\n" + "\n".join(validation_errors)
            )
    except BaseException as exc:
        restore_errors = []
        for path, content in original_bytes.items():
            try:
                _atomic_write(path, content)
            except OSError as restore_error:  # pragma: no cover - filesystem failure
                restore_errors.append(f"{path}: {restore_error}")
        if restore_errors:
            raise MigrationError(
                f"migration failed ({exc}); rollback also failed: " + "; ".join(restore_errors)
            ) from exc
        raise
    return len(changes)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--apply", action="store_true", help="write the migration (default: dry run)")
    args = parser.parse_args(argv)
    try:
        changes = plan_migration(args.root)
        if args.apply:
            count = apply_migration(args.root)
            print(f"Updated {count} JSON file(s).")
        else:
            validate_planned_data(args.root, changes)
            print(f"Dry run: {len(changes)} JSON file(s) would change.")
            print("Offline data validation passed.")
            for path in changes:
                print(path.relative_to(Path(args.root).resolve()).as_posix())
    except (OSError, UnicodeError, ValueError) as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
