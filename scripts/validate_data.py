#!/usr/bin/env python3
"""Validate the repository's manifest and meme data using only the stdlib."""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path, PurePosixPath
from urllib.parse import parse_qsl, quote_from_bytes, unquote_to_bytes, urlsplit

if __package__:
    from .new_data_contract import validate_facets, validate_new_contract
else:
    from new_data_contract import validate_facets, validate_new_contract


MARKDOWN_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
COMMIT_SHA = re.compile(r"[0-9a-f]{40}\Z", re.IGNORECASE)
COMPACT_IMAGE_URL = re.compile(r"([A-Za-z0-9-]+)/([0-9a-f]{40})/(.+)\Z", re.IGNORECASE)
ICON_KEY = re.compile(r'^\s*"([a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*)"\s*:', re.MULTILINE)
ICON_SPLIT = re.compile(r"[\s,]+")
ICONS_SOURCE = "assets/js/icons.js"
INVALID = object()


def _pairs_without_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_json_constant(value):
    raise ValueError(f"non-standard JSON constant {value!r}")


def _finite_json_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"non-finite JSON number {value!r}")
    return number


def _loads_strict(text: str):
    return json.loads(
        text,
        object_pairs_hook=_pairs_without_duplicates,
        parse_constant=_reject_json_constant,
        parse_float=_finite_json_float,
    )


def _display_path(path: Path, root: Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.as_posix()


def _icon_names(root: Path) -> set[str]:
    """Read the registered icon names from the frontend icon registry."""
    try:
        source = (root / ICONS_SOURCE).read_text(encoding="utf-8")
    except OSError:
        return set()
    return set(ICON_KEY.findall(source))


def validate_data(root: Path | str) -> list[str]:
    root = Path(root).resolve()
    data_dir = root / "data"
    errors: list[str] = []

    if data_dir.is_symlink():
        return ["data/: symbolic links are not allowed"]
    if not data_dir.is_dir():
        return ["data/: directory not found"]

    json_files = sorted(data_dir.rglob("*.json"))
    if not json_files:
        return ["data/: no JSON files found"]

    loaded = {}
    for path in json_files:
        relative = _display_path(path, root)
        if path.is_symlink() or not path.is_file():
            errors.append(f"{relative}: symbolic links and non-regular files are not allowed")
            continue
        try:
            if path.stat().st_size > 10 * 1024 * 1024:
                errors.append(f"{relative}: JSON file exceeds the 10 MiB safety limit")
                continue
            text = path.read_text(encoding="utf-8")
            value = _loads_strict(text)
        except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as exc:
            errors.append(f"{relative}: invalid JSON: {exc}")
            continue

        loaded[path.resolve()] = value
        if MARKDOWN_IMAGE.search(text):
            errors.append(
                f'{relative}: found Markdown image syntax; store a plain URL in "url"'
            )

    manifest_path = (data_dir / "manifest.json").resolve()
    manifest = loaded.get(manifest_path, INVALID)
    if manifest is INVALID:
        if not manifest_path.is_file():
            errors.append("data/manifest.json: file not found")
        return errors
    if not isinstance(manifest, list) or not manifest:
        errors.append("data/manifest.json: expected a non-empty JSON array")
        return errors

    dimension_names_path = (data_dir / "tag-translations.json").resolve()
    dimension_names = loaded.get(dimension_names_path, INVALID)
    if dimension_names is INVALID:
        errors.append("data/tag-translations.json: file not found or invalid JSON")
        dimension_names = {}
    elif not isinstance(dimension_names, dict):
        errors.append("data/tag-translations.json: expected an object of bilingual dimension names")
        dimension_names = {}
    else:
        for dimension, names in dimension_names.items():
            if isinstance(names, dict) and "filterOnly" in names and type(names["filterOnly"]) is not bool:
                errors.append(f"data/tag-translations.json: {dimension!r} filterOnly must be a boolean")
            if not isinstance(names, dict) or any(
                not isinstance(names.get(language), str) or not names[language].strip()
                for language in ("en", "zh")
            ):
                errors.append(
                    f"data/tag-translations.json: {dimension!r} needs non-empty en and zh names"
                )

    role_ids = set()
    referenced_entries = set()
    contract_entries = []
    seen_urls = {}
    data_root = data_dir.resolve()

    def resolve_data_file(value, owner, field):
        if not isinstance(value, str) or not value.strip():
            errors.append(f"{owner}: {field} must be a non-empty path relative to data/")
            return None
        posix_path = PurePosixPath(value)
        if posix_path.is_absolute() or ".." in posix_path.parts or "\\" in value:
            errors.append(f"{owner}: {field} must stay inside data/: {value!r}")
            return None
        path = (data_dir / Path(*posix_path.parts)).resolve()
        try:
            path.relative_to(data_root)
        except ValueError:
            errors.append(f"{owner}: {field} must stay inside data/: {value!r}")
            return None
        if path.suffix != ".json":
            errors.append(f"{owner}: {field} must reference a .json file: {value!r}")
            return None
        return path

    registered_icons = _icon_names(root)

    for role_index, role in enumerate(manifest):
        owner = f"data/manifest.json role #{role_index}"
        if not isinstance(role, dict):
            errors.append(f"{owner}: expected an object")
            continue

        role_id = role.get("id")
        if not isinstance(role_id, str) or not role_id.strip():
            errors.append(f"{owner}: needs a non-empty string id")
            role_id = None
        elif not SLUG.fullmatch(role_id):
            errors.append(f"{owner}: id must use lowercase letters, digits, and single hyphens")
        elif role_id in role_ids:
            errors.append(f"{owner}: duplicate role id {role_id!r}")
        else:
            role_ids.add(role_id)

        if not isinstance(role.get("name"), str) or not role["name"].strip():
            errors.append(f"{owner}: needs a non-empty string name")

        icon = role.get("icon")
        if icon is not None and not isinstance(icon, str):
            errors.append(f"{owner}: icon must be a string of icon names")
        elif isinstance(icon, str) and icon.strip() and registered_icons:
            for token in ICON_SPLIT.split(icon.strip()):
                if token and token not in registered_icons:
                    errors.append(
                        f"{owner}: icon {token!r} is not registered in {ICONS_SOURCE}"
                    )

        categories = role.get("subcategories")
        if not isinstance(categories, list) or not categories:
            errors.append(f"{owner}: subcategories must be a non-empty array")
            continue

        category_ids = set()
        category_paths = []
        for category_index, category in enumerate(categories):
            category_owner = f"{owner} subcategory #{category_index}"
            if not isinstance(category, dict):
                errors.append(f"{category_owner}: expected an object")
                continue

            media = category.get("media")
            if "media" in category and media not in ("static", "animated", "unknown"):
                errors.append(f"{category_owner}: media must be static, animated, or unknown")

            category_id = category.get("id")
            if not isinstance(category_id, str) or not category_id.strip():
                errors.append(f"{category_owner}: needs a non-empty string id")
            elif not SLUG.fullmatch(category_id):
                errors.append(
                    f"{category_owner}: id must use lowercase letters, digits, and single hyphens"
                )
            elif category_id in category_ids:
                errors.append(f"{category_owner}: duplicate category id {category_id!r}")
            else:
                category_ids.add(category_id)

            if not isinstance(category.get("name"), str) or not category["name"].strip():
                errors.append(f"{category_owner}: needs a non-empty string name")

            relative_file = category.get("file")
            entry_path = resolve_data_file(relative_file, category_owner, "file")
            if entry_path is None:
                continue
            category_paths.append(entry_path)
            if role_id and entry_path.parent.name != role_id:
                errors.append(
                    f"{category_owner}: file must be inside data/{role_id}/; "
                    f"found data/{entry_path.parent.name}/"
                )
            if entry_path.name == "manifest.json" or entry_path.name == "tags.json":
                errors.append(f"{category_owner}: file must be an entry array, not {entry_path.name}")
            if not entry_path.is_file():
                errors.append(f"{category_owner}: referenced file not found: {relative_file}")
                continue

            referenced_entries.add(entry_path)
            entries = loaded.get(entry_path, INVALID)
            if entries is INVALID:
                errors.append(f"{_display_path(entry_path, root)}: referenced JSON was not loaded")
                continue
            if not isinstance(entries, list):
                errors.append(f"{_display_path(entry_path, root)}: expected a JSON array")
                continue

            for entry_index, entry in enumerate(entries):
                entry_owner = f"{_display_path(entry_path, root)} entry #{entry_index}"
                if not isinstance(entry, dict):
                    errors.append(f"{entry_owner}: expected an object")
                    continue

                contract_entries.append(
                    (_display_path(entry_path, root), entry_index, role_id, entry)
                )

                title = entry.get("title")
                if not isinstance(title, str) or not title.strip():
                    errors.append(f"{entry_owner}: title must be a non-empty string")

                normalized_url = _validate_url(entry.get("url"), entry_owner, root, errors)
                if normalized_url:
                    previous = seen_urls.get(normalized_url)
                    if previous:
                        errors.append(
                            f'{entry_owner}: 与 {previous}: '
                            f'{entry.get("url")} 的图片链接重复。'
                        )
                    else:
                        seen_urls[normalized_url] = entry_owner

        voice_value = role.get("voice")
        if voice_value is not None:
            voice_path = resolve_data_file(voice_value, owner, "voice")
            if voice_path is not None:
                if role_id and voice_path.parent.name != role_id:
                    errors.append(
                        f"{owner}: voice file must be inside data/{role_id}/; "
                        f"found data/{voice_path.parent.name}/"
                    )
                if not voice_path.is_file():
                    errors.append(
                        f"{owner}: voice file not found: {_display_path(voice_path, root)}"
                    )
                else:
                    referenced_entries.add(voice_path)
                    voice_value = loaded.get(voice_path, INVALID)
                    if voice_value is INVALID:
                        errors.append(f"{_display_path(voice_path, root)}: referenced JSON was not loaded")
                    else:
                        _validate_voice_entries(
                            voice_value,
                            _display_path(voice_path, root),
                            root,
                            errors,
                        )

        if role_id and category_paths:
            tags_value = role.get("tags")
            if tags_value is None:
                tags_path = category_paths[0].parent / "tags.json"
            else:
                tags_path = resolve_data_file(tags_value, owner, "tags")
            if tags_path is not None:
                if not tags_path.is_file():
                    errors.append(f"{owner}: tags file not found: {_display_path(tags_path, root)}")
                else:
                    tag_definitions = loaded.get(tags_path, INVALID)
                    if tag_definitions is INVALID:
                        errors.append(f"{_display_path(tags_path, root)}: referenced JSON was not loaded")
                        continue
                    local_ids, labels = _validate_tag_definitions(
                        tag_definitions, _display_path(tags_path, root), errors
                    )
                    for dimension in local_ids:
                        if dimension not in dimension_names:
                            errors.append(
                                f"data/tag-translations.json: missing bilingual name for "
                                f"dimension {dimension!r}"
                            )
                    for category in categories:
                        if not isinstance(category, dict):
                            continue
                        entry_path = resolve_data_file(
                            category.get("file"), owner, "subcategory file"
                        )
                        if entry_path is None:
                            continue
                        entries = loaded.get(entry_path, INVALID)
                        if not isinstance(entries, list):
                            continue
                        for entry_index, entry in enumerate(entries):
                            if isinstance(entry, dict):
                                _validate_tags(
                                    entry.get("tags"),
                                    f"{_display_path(entry_path, root)} entry #{entry_index}",
                                    local_ids,
                                    labels,
                                    errors,
                                )

    facets_path = (data_dir / "catalog" / "facets.json").resolve()
    facets_value = loaded.get(facets_path, INVALID)
    facets = None
    if facets_path.is_file():
        if facets_value is INVALID:
            errors.append("data/catalog/facets.json: file not found or invalid JSON")
        else:
            facets = validate_facets(facets_value, errors)

    sets_path = (data_dir / "catalog" / "sets.json").resolve()
    sets_value = loaded.get(sets_path, INVALID)
    sets = None
    if sets_path.is_file():
        if sets_value is INVALID:
            errors.append("data/catalog/sets.json: file not found or invalid JSON")
        else:
            if not isinstance(sets_value, dict) or type(sets_value.get("version")) is not int or sets_value.get("version") != 1 or not isinstance(sets_value.get("sets"), list):
                errors.append("data/catalog/sets.json: expected version 1 and a sets array")
            else:
                sets = sets_value

    validate_new_contract(contract_entries, role_ids, facets, sets, errors)

    pet_path = (data_dir / "pet.json").resolve()
    if pet_path.is_file():
        _validate_pet(loaded.get(pet_path, INVALID), root, errors)

    for path in json_files:
        resolved = path.resolve()
        if path.name in {"manifest.json", "tags.json", "tag-translations.json", "pet.json"}:
            continue
        if resolved in {facets_path, sets_path}:
            continue
        if resolved not in referenced_entries:
            errors.append(f"{_display_path(path, root)}: entry file is not referenced by manifest")

    return errors


def _validate_url(value, owner, root, errors):
    if not isinstance(value, str) or not value.strip():
        errors.append(f'{owner}: "url" must be a non-empty string')
        return None

    value = value.strip()
    if MARKDOWN_IMAGE.search(value):
        errors.append(f'{owner}: "url" must be a plain URL, not Markdown image syntax')
        return None

    compact = COMPACT_IMAGE_URL.fullmatch(value)
    if compact:
        owner_name, commit, compact_path = compact.groups()
        file_parts = compact_path.split("/")
        if (
            owner_name.lower() == "lin-alg"
            or any(part in {"", ".", ".."} for part in file_parts)
            or any("\\" in part for part in file_parts)
            or any(character in compact_path for character in "?#")
            or any(character.isspace() for character in value)
        ):
            errors.append(f'{owner}: compact image URL has an invalid owner, commit, or path')
            return None
        normalized_segments = []
        for part in file_parts:
            if re.search(r"%(?![0-9A-Fa-f]{2})", part):
                errors.append(f'{owner}: image path contains malformed percent encoding')
                return None
            raw = unquote_to_bytes(part)
            if any(byte < 0x20 or byte == 0x7f for byte in raw):
                errors.append(f'{owner}: image path contains control characters')
                return None
            try:
                decoded = raw.decode("utf-8")
            except UnicodeDecodeError:
                errors.append(f'{owner}: image path is not valid UTF-8')
                return None
            if decoded in {".", ".."}:
                errors.append(f'{owner}: image path must stay inside the fork image commit')
                return None
            if decoded.lower().endswith((".svg", ".svgz")):
                errors.append(f'{owner}: SVG images are not accepted')
                return None
            normalized_segments.append(quote_from_bytes(raw, safe="!$&'()*+,;=:@-._~"))
        return f"https://github.com/{owner_name.lower()}/NaiLoong/blob/{commit.lower()}/{'/'.join(normalized_segments)}"

    if value.startswith("assets/placeholders/"):
        local_path = PurePosixPath(value)
        if ".." in local_path.parts or "\\" in value:
            errors.append(f'{owner}: placeholder path must stay inside assets/placeholders/: {value!r}')
            return None
        target = (root / Path(*local_path.parts)).resolve()
        try:
            target.relative_to((root / "assets" / "placeholders").resolve())
        except ValueError:
            errors.append(f'{owner}: placeholder path must stay inside assets/placeholders/: {value!r}')
            return None
        if not target.is_file():
            errors.append(f'{owner}: placeholder file not found: {value}')
            return None
        return value

    if any(character.isspace() for character in value):
        errors.append(f'{owner}: "url" must not contain whitespace')
        return None
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        errors.append(f'{owner}: "url" is not a valid GitHub image URL')
        return None
    if (
        parsed.scheme != "https"
        or parsed.username
        or parsed.password
        or parsed.fragment
        or port not in (None, 443)
    ):
        errors.append(f'{owner}: "url" must be an HTTPS GitHub image URL without a fragment')
        return None

    segments = parsed.path.split("/")
    host = (parsed.hostname or "").lower()
    if host == "github.com":
        if len(segments) < 6 or segments[3].lower() not in {"blob", "raw"}:
            errors.append(
                f'{owner}: "url" must point to a commit-specific '
                "NaiLoong/blob/<commit>/<path> or equivalent RAW URL"
            )
            return None
        owner_name, repo_name, link_type = segments[1:4]
        ref_parts = segments[4:]
        query = parse_qsl(parsed.query, keep_blank_values=True)
        if query and not (link_type.lower() == "blob" and query == [("raw", "1")]):
            errors.append(f'{owner}: "url" has an unsupported query string')
            return None
    elif host == "raw.githubusercontent.com":
        if len(segments) < 5 or parsed.query:
            errors.append(f'{owner}: "url" must be a direct GitHub RAW image URL')
            return None
        owner_name, repo_name = segments[1:3]
        link_type = "raw"
        ref_parts = segments[3:]
    else:
        errors.append(
            f'{owner}: "url" must use github.com or raw.githubusercontent.com'
        )
        return None

    if not re.fullmatch(r"[A-Za-z0-9-]+", owner_name) or not repo_name or repo_name.lower() != "nailoong":
        errors.append(f'{owner}: "url" must point to a NaiLoong fork')
        return None

    if len(ref_parts) < 2 or not COMMIT_SHA.fullmatch(ref_parts[0]):
        errors.append(
            f'{owner}: image URL must include the 40-character commit SHA used for the image'
        )
        return None
    commit = ref_parts[0].lower()
    file_parts = ref_parts[1:]

    if (
        not file_parts
        or any(part in {"", ".", ".."} for part in file_parts)
        or any("\\" in part for part in file_parts)
    ):
        errors.append(f'{owner}: image path must stay inside the fork image commit')
        return None
    normalized_segments = []
    for part in file_parts:
        if re.search(r"%(?![0-9A-Fa-f]{2})", part):
            errors.append(f'{owner}: image path contains malformed percent encoding')
            return None
        raw = unquote_to_bytes(part)
        if any(byte < 0x20 or byte == 0x7f for byte in raw):
            errors.append(f'{owner}: image path contains control characters')
            return None
        try:
            decoded = raw.decode("utf-8")
        except UnicodeDecodeError:
            errors.append(f'{owner}: image path is not valid UTF-8')
            return None
        if decoded in {".", ".."}:
            errors.append(f'{owner}: image path must stay inside the fork image commit')
            return None
        if decoded.lower().endswith((".svg", ".svgz")):
            errors.append(f'{owner}: SVG images are not accepted')
            return None
        # Keep encoded separators inside a segment distinct from real path
        # separators, matching the stable-ID source-key rules.
        normalized_segments.append(quote_from_bytes(raw, safe="!$&'()*+,;=:@-._~"))
    if owner_name.lower() == "lin-alg":
        errors.append(f'{owner}: image URL must point to a fork, not the source repository')
        return None

    return f"https://github.com/{owner_name.lower()}/NaiLoong/blob/{commit}/{'/'.join(normalized_segments)}"


def _validate_pet(value, root, errors):
    owner = "data/pet.json"
    if value is INVALID:
        return
    if not isinstance(value, dict):
        errors.append(f"{owner}: expected a JSON object")
        return

    size = value.get("size")
    if size is not None and (
        isinstance(size, bool) or not isinstance(size, (int, float)) or not 24 <= size <= 400
    ):
        errors.append(f'{owner}: "size" must be a number between 24 and 400')

    sheet = value.get("sheet")
    if not isinstance(sheet, str) or not sheet.strip():
        errors.append(f'{owner}: "sheet" must be a non-empty path inside assets/')
    else:
        _validate_asset_src(sheet, owner, root, errors, "sheet", "assets/")

    def positive_int(field):
        number = value.get(field)
        if isinstance(number, bool) or not isinstance(number, int) or number < 1:
            errors.append(f'{owner}: "{field}" must be a positive integer')
            return None
        return number

    columns = positive_int("columns")
    rows = positive_int("rows")
    positive_int("frameWidth")
    positive_int("frameHeight")

    animations = value.get("animations")
    if not isinstance(animations, list) or not animations:
        errors.append(f'{owner}: "animations" must be a non-empty array')
        return

    seen = set()
    for index, animation in enumerate(animations):
        entry_owner = f"{owner} animation #{index}"
        if not isinstance(animation, dict):
            errors.append(f"{entry_owner}: expected an object")
            continue

        anim_id = animation.get("id")
        if not isinstance(anim_id, str) or not SLUG.fullmatch(anim_id):
            errors.append(f"{entry_owner}: id must be a lowercase slug")
        elif anim_id in seen:
            errors.append(f"{entry_owner}: duplicate animation id {anim_id!r}")
        else:
            seen.add(anim_id)

        row = animation.get("row")
        if isinstance(row, bool) or not isinstance(row, int) or row < 0:
            errors.append(f'{entry_owner}: "row" must be a non-negative integer')
        elif rows is not None and row >= rows:
            errors.append(f"{entry_owner}: row {row} is outside the {rows}-row sheet")

        durations = animation.get("durations")
        if not isinstance(durations, list) or not durations:
            errors.append(f'{entry_owner}: "durations" must be a non-empty array of milliseconds')
            continue
        if any(
            isinstance(item, bool) or not isinstance(item, int) or item < 1 or item > 3000
            for item in durations
        ):
            errors.append(f'{entry_owner}: every duration must be 1-3000 milliseconds')
        if columns is not None and len(durations) > columns:
            errors.append(
                f"{entry_owner}: {len(durations)} frames exceed the {columns} sheet columns"
            )

    if "idle" not in seen:
        errors.append(f'{owner}: "animations" must include an idle animation')


def _validate_voice_entries(value, owner, root, errors):
    if value is INVALID:
        return
    if not isinstance(value, list):
        errors.append(f"{owner}: voice file must contain a JSON array")
        return

    seen_sources = set()
    for entry_index, entry in enumerate(value):
        entry_owner = f"{owner} voice #{entry_index}"
        if not isinstance(entry, dict):
            errors.append(f"{entry_owner}: expected an object")
            continue

        text = entry.get("text")
        if not isinstance(text, str) or not text.strip():
            errors.append(f'{entry_owner}: "text" must be a non-empty string')

        if "action" in entry:
            action = entry["action"]
            if not isinstance(action, dict):
                errors.append(f"{entry_owner}: action must be an object")
            else:
                if action.get("pose") not in ("laugh", "greet", "slap", "sway", "puff"):
                    errors.append(f"{entry_owner}: unknown action pose")
                beat, end = action.get("beatMs"), action.get("endMs")
                if type(beat) is not int or type(end) is not int or not 0 < beat < end <= 60000:
                    errors.append(f"{entry_owner}: action requires integer 0 < beatMs < endMs <= 60000")
                onset = action.get("onsetMs", 0)
                if type(onset) is not int or type(beat) is not int or not 0 <= onset < beat:
                    errors.append(f"{entry_owner}: action requires integer 0 <= onsetMs < beatMs")

        source = entry.get("src")
        if not isinstance(source, str) or not source.strip():
            errors.append(f'{entry_owner}: "src" must be a non-empty path inside assets/audio/')
            continue
        source_key = PurePosixPath(source).as_posix()
        if source_key in seen_sources:
            errors.append(f"{entry_owner}: duplicate voice src {source!r}")
            continue
        seen_sources.add(source_key)
        _validate_asset_src(source, entry_owner, root, errors, "src", "assets/audio/")


def _validate_asset_src(value, owner, root, errors, field, prefix):
    """Check a repo-relative path under `prefix` and confirm the file exists."""
    if not value.startswith(prefix):
        errors.append(f'{owner}: "{field}" must point inside {prefix}: {value!r}')
        return
    local_path = PurePosixPath(value)
    if ".." in local_path.parts or "\\" in value:
        errors.append(f'{owner}: {field} path must stay inside {prefix}: {value!r}')
        return
    target = (root / Path(*local_path.parts)).resolve()
    try:
        target.relative_to((root / Path(*PurePosixPath(prefix).parts)).resolve())
    except ValueError:
        errors.append(f'{owner}: {field} path must stay inside {prefix}: {value!r}')
        return
    if not target.is_file():
        errors.append(f"{owner}: {field} file not found: {value}")


def _validate_tag_definitions(value, owner, errors):
    local_ids = {}
    labels = {}
    if not isinstance(value, dict):
        errors.append(f"{owner}: tag definitions must be a JSON object")
        return local_ids, labels

    for dimension, items in value.items():
        if not isinstance(dimension, str) or not dimension.strip():
            errors.append(f"{owner}: tag dimension names must be non-empty strings")
            continue
        if not isinstance(items, dict):
            errors.append(f"{owner}: dimension {dimension!r} must map local ids to labels")
            continue

        dimension_ids = set()
        dimension_labels = {}
        local_ids[dimension] = dimension_ids
        labels[dimension] = dimension_labels
        for local_id, label in sorted(items.items(), key=lambda pair: pair[0]):
            if not isinstance(local_id, str) or not re.fullmatch(r"0|[1-9][0-9]*", local_id):
                errors.append(f"{owner}: {dimension!r} has invalid local tag id {local_id!r}")
                continue
            if not isinstance(label, str) or not label.strip():
                errors.append(f"{owner}: {dimension!r} tag {local_id} needs a non-empty label")
                continue
            if label in dimension_labels.values():
                errors.append(f"{owner}: {dimension!r} has duplicate label {label!r}")
            try:
                local_number = int(local_id)
            except ValueError:
                errors.append(f"{owner}: {dimension!r} has invalid local tag id {local_id!r}")
                continue
            if local_number > 9007199254740991:
                errors.append(f"{owner}: {dimension!r} tag id exceeds JavaScript safe integer range")
                continue
            dimension_ids.add(local_number)
            dimension_labels[local_number] = label
    return local_ids, labels


def _validate_tags(value, owner, local_ids, labels, errors):
    if isinstance(value, list):
        dimensions = list(local_ids)
        if len(value) != len(dimensions):
            errors.append(
                f"{owner}: tags array must have one value per tag dimension "
                f"({len(dimensions)} expected, {len(value)} found)"
            )
            return
        for dimension, tag in zip(dimensions, value):
            if tag is None:
                continue
            if isinstance(tag, bool) or not isinstance(tag, int) or tag not in local_ids[dimension]:
                errors.append(
                    f"{owner}: tags value for {dimension!r} must be a defined local id or null"
                )
                return
    elif isinstance(value, dict):
        for dimension, tag in value.items():
            if dimension not in local_ids:
                errors.append(f"{owner}: unknown tag dimension {dimension!r}")
                return
            if tag is None:
                continue
            if isinstance(tag, bool):
                errors.append(f"{owner}: tag value for {dimension!r} must be a local id or label")
                return
            if isinstance(tag, int):
                if tag not in local_ids[dimension]:
                    errors.append(f"{owner}: undefined local tag id {tag} in {dimension!r}")
                    return
            elif isinstance(tag, str) and tag in labels[dimension].values():
                continue
            else:
                errors.append(f"{owner}: unknown tag value {tag!r} in {dimension!r}")
                return
    else:
        errors.append(f"{owner}: tags must be a dimension-ordered array or dimension-to-value object")


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    errors = validate_data(root)
    if errors:
        for error in errors:
            print(f"::error::{error}", file=sys.stderr)
        return 1
    print("Data validation passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
