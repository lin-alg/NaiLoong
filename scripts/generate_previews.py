#!/usr/bin/env python3
"""Publish missing WebP previews for main, prioritizing the latest merged PR."""

from __future__ import annotations

import base64
import json
import os
import subprocess
import tempfile
from collections import Counter
from pathlib import Path, PurePosixPath
from urllib.parse import unquote_to_bytes, urlsplit

try:
    from .meme_hash import (
        BotError,
        GitHub,
        GitHubAPIError,
        REPOSITORY,
        fetch_image_bytes,
        github_image_url,
    )
    from .validate_data import _validate_url
except ImportError:
    from meme_hash import (
        BotError,
        GitHub,
        GitHubAPIError,
        REPOSITORY,
        fetch_image_bytes,
        github_image_url,
    )
    from validate_data import _validate_url


ROOT = Path(__file__).resolve().parents[1]
PREVIEW_BRANCH = os.environ.get("PREVIEW_BRANCH", "preview")
PREVIEW_ROOT = "previews"
BATCH_SIZE = 50
MAX_PREVIEW_SIDE = 300
MAX_PREVIEW_BYTES = 10 * 1024
IMAGE_CONVERTER = os.environ.get("IMAGE_CONVERTER", "convert")


def _canonical_entry_url(value, strict=False):
    errors = []
    canonical = _validate_url(value, "PR image URL", ROOT, errors)
    if errors or not canonical:
        if strict:
            raise BotError("; ".join(errors) or f"invalid image URL: {value!r}")
        return None
    if canonical.startswith("assets/placeholders/"):
        return None
    return canonical


def added_preview_entries(base_entries, merged_entries):
    """Return entries whose image URL occurrence was added by the merged PR."""
    base_counts = Counter(
        canonical
        for entry in base_entries
        if isinstance(entry, dict)
        for canonical in [_canonical_entry_url(entry.get("url"))]
        if canonical
    )
    seen_counts = Counter()
    additions = []
    for entry in merged_entries:
        if not isinstance(entry, dict):
            continue
        canonical = _canonical_entry_url(entry.get("url"))
        if not canonical:
            continue
        seen_counts[canonical] += 1
        if seen_counts[canonical] > base_counts[canonical]:
            additions.append(entry)
    return additions


def _manifest_categories(github: GitHub, ref: str):
    text, _ = github.read_contents("data/manifest.json", ref)
    try:
        manifest = json.loads(text or "[]")
    except json.JSONDecodeError as exc:
        raise BotError("Merged manifest is invalid JSON") from exc

    result = {}
    for role in manifest if isinstance(manifest, list) else []:
        if not isinstance(role, dict):
            continue
        role_id = role.get("id")
        for category in role.get("subcategories", []):
            if not isinstance(category, dict):
                continue
            relative = category.get("file")
            if not isinstance(relative, str):
                continue
            path = PurePosixPath("data", relative).as_posix()
            result[path] = (role_id, category.get("id"))
    return result


def new_preview_entries(github: GitHub, pull_request):
    """Find new image records by comparing the base and merged repository trees."""
    base = pull_request.get("base") or {}
    base_sha = base.get("sha")
    merged_sha = pull_request.get("merge_commit_sha")
    if not base_sha or not merged_sha:
        raise BotError("The merged PR is missing base or merge commit SHA")

    categories = _manifest_categories(github, merged_sha)
    result = []
    for item in github.get_pr_files(int(pull_request["number"])):
        filename = PurePosixPath(item.get("filename", "")).as_posix()
        if not filename.startswith("data/") or not filename.endswith(".json"):
            continue
        if PurePosixPath(filename).name in {"manifest.json", "tags.json", "tag-translations.json"}:
            continue
        category = categories.get(filename)
        if not category or item.get("status") == "removed":
            continue

        previous_filename = PurePosixPath(item.get("previous_filename") or filename).as_posix()
        base_entries = github.pr_file_json(
            REPOSITORY, previous_filename, base_sha, allow_missing=item.get("status") == "added"
        )
        merged_entries = github.pr_file_json(REPOSITORY, filename, merged_sha)
        for entry in added_preview_entries(base_entries, merged_entries):
            result.append({"role": category[0], "category": category[1], "entry": entry})
    return result


def _preview_segment(part: str) -> str:
    raw = unquote_to_bytes(part)
    if any(byte < 0x20 or byte == 0x7f for byte in raw):
        raise BotError("Image path contains control characters")
    try:
        decoded = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise BotError("Image path is not valid UTF-8") from exc
    if decoded in {".", ".."}:
        raise BotError("Image path contains a dot segment")
    # An encoded slash is part of the source identity, not a directory
    # separator. Keep it as literal text in the preview filename so two
    # distinct sources cannot collapse onto the same preview path.
    return decoded.replace("%", "%25").replace("/", "%2F").replace("\\", "%5C")


def _source_parts(url: str):
    raw_url = github_image_url(url)
    if not raw_url:
        return None
    parts = urlsplit(raw_url).path.strip("/").split("/")
    if len(parts) < 4 or len(parts[2]) != 40 or not all(c in "0123456789abcdefABCDEF" for c in parts[2]):
        raise BotError(f"Image URL does not contain a commit SHA: {url}")
    if not parts[0] or not parts[1] or not parts[3:]:
        raise BotError(f"Image URL has no usable source path: {url}")
    return {
        "owner": parts[0].lower(),
        "commit": parts[2].lower(),
        "path": [_preview_segment(part) for part in parts[3:]],
    }


def preview_relative_path(role_id: str, category_id: str, url: str) -> str:
    source = _source_parts(url)
    if not source:
        raise BotError(f"Cannot create a preview path for {url}")
    source_path = list(source["path"])
    filename = source_path.pop()
    preview_name = (filename or "image") + ".webp"
    return PurePosixPath(
        PREVIEW_ROOT,
        role_id,
        category_id,
        source["owner"],
        source["commit"],
        *source_path,
        preview_name,
    ).as_posix()


def _convert_once(source_path: Path, output_path: Path, side: int, quality: int):
    command = [
        IMAGE_CONVERTER,
        "-y",
        "-limit", "memory", "256MiB",
        "-limit", "map", "512MiB",
        "-limit", "disk", "1GiB",
        f"{source_path}[0]",
        "-auto-orient",
        "-thumbnail",
        f"{side}x{side}>",
        "-colorspace",
        "sRGB",
        "-strip",
        "-quality",
        str(quality),
        str(output_path),
    ]
    env = {
        key: os.environ[key]
        for key in ("PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL")
        if key in os.environ
    }
    return subprocess.run(command, check=True, capture_output=True, text=True, timeout=30, env=env)


def convert_to_preview(data: bytes) -> bytes:
    """Convert an image's first frame to a transparent WebP below the byte limit."""
    sides = [
        MAX_PREVIEW_SIDE,
        270,
        240,
        210,
        180,
        150,
        120,
        96,
        72,
        64,
        48,
        32,
        24,
        16,
        8,
        4,
        2,
        1,
    ]
    qualities = [85, 75, 65, 55, 45, 35, 25, 15, 8, 3]
    with tempfile.TemporaryDirectory(prefix="nailoong-preview-") as directory:
        source_path = Path(directory) / "source-image"
        output_path = Path(directory) / "preview.webp"
        source_path.write_bytes(data)
        for side in sides:
            for quality in qualities:
                try:
                    _convert_once(source_path, output_path, side, quality)
                    result = output_path.read_bytes()
                except subprocess.TimeoutExpired as exc:
                    raise BotError("ImageMagick conversion timed out") from exc
                except (OSError, subprocess.CalledProcessError) as exc:
                    detail = getattr(exc, "stderr", "") or str(exc)
                    if isinstance(detail, bytes):
                        detail = detail.decode("utf-8", "replace")
                    raise BotError(f"ImageMagick could not decode the image: {detail.strip()}") from exc
                if len(result) < MAX_PREVIEW_BYTES:
                    return result
        raise BotError("ImageMagick could not create a preview below 10 KiB")


def ensure_preview_branch(github: GitHub):
    ref_name = f"heads/{PREVIEW_BRANCH}"
    existing = github.get_ref(ref_name)
    if existing:
        return existing
    main_ref = github.get_ref("heads/main")
    if not main_ref or not main_ref.get("object", {}).get("sha"):
        raise BotError("The main branch ref is unavailable")
    try:
        return github.create_ref(ref_name, main_ref["object"]["sha"])
    except GitHubAPIError as exc:
        if exc.status != 422:
            raise
        return github.get_ref(ref_name)


def current_previews(root: Path) -> dict[str, str]:
    """Only the trusted main checkout determines which previews are still needed."""
    data = root / "data"
    wanted = {}
    for role in json.loads((data / "manifest.json").read_text(encoding="utf-8")):
        for category in role["subcategories"]:
            entries = json.loads((data / category["file"]).read_text(encoding="utf-8"))
            for entry_index, entry in enumerate(entries):
                original_url = entry.get("url")
                try:
                    url = _canonical_entry_url(original_url, strict=True)
                except BotError as exc:
                    raise BotError(f"{role['id']}/{category['id']} entry #{entry_index}: {exc}") from exc
                if not url:
                    continue
                path = preview_relative_path(role["id"], category["id"], url)
                if path:
                    wanted[path] = original_url
    return wanted


def _git(*args, stdin=None, index=None):
    env = os.environ.copy()
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    if args and args[0] == "push" and os.environ.get("GITHUB_TOKEN"):
        credentials = base64.b64encode(
            f"x-access-token:{os.environ['GITHUB_TOKEN']}".encode("utf-8")
        ).decode("ascii")
        env["GIT_CONFIG_COUNT"] = "1"
        env["GIT_CONFIG_KEY_0"] = "http.https://github.com/.extraheader"
        env["GIT_CONFIG_VALUE_0"] = "AUTHORIZATION: basic " + credentials
    result = subprocess.run(
        ["git", *args], cwd=ROOT, env=env, input=stdin, stdout=subprocess.PIPE, check=True, timeout=120,
    )
    return result.stdout.decode("utf-8")


def published_paths(parent: str) -> set[str]:
    listing = _git("ls-tree", "-rlz", parent, "--", PREVIEW_ROOT)
    paths = set()
    for item in listing.split("\0"):
        if not item:
            continue
        meta, path = item.split("\t", 1)
        mode, _, _, size = meta.split()
        if mode == "100644" and 0 < int(size) < MAX_PREVIEW_BYTES:
            paths.add(path)
    return paths


def publish_batch(parent: str, batch: dict[str, bytes]) -> str:
    """Build a fast-forward commit without checking out preview or touching main's index."""
    with tempfile.TemporaryDirectory(prefix="preview-index-") as directory:
        index = Path(directory) / "index"
        _git("read-tree", parent, index=index)
        updates = []
        for path, content in batch.items():
            if (not path.startswith(PREVIEW_ROOT + "/") or not path.endswith(".webp")
                    or any(part in {"", ".", ".."} for part in path.split("/"))
                    or "\0" in path or "\\" in path):
                raise BotError(f"Invalid preview path: {path!r}")
            blob = _git("hash-object", "-w", "--stdin", stdin=content).strip()
            updates.append(f"100644 {blob}\t{path}\0")
        _git("update-index", "--add", "-z", "--index-info",
             stdin="".join(updates).encode("utf-8"), index=index)
        tree = _git("write-tree", index=index).strip()
    commit = _git(
        "-c", "user.name=github-actions[bot]",
        "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "commit-tree", tree, "-p", parent, "-m", f"chore: add {len(batch)} meme previews",
    ).strip()
    _git("push", "origin", f"{commit}:refs/heads/{PREVIEW_BRANCH}")
    return commit


def generate_missing(parent: str, missing: dict[str, str]):
    batch = {}
    failures = 0
    written = 0
    for path, url in missing.items():
        try:
            batch[path] = convert_to_preview(fetch_image_bytes(github_image_url(url)))
        except BotError as exc:
            failures += 1
            print(f"::error::Failed to generate {path!r}: {exc}")
            continue
        if len(batch) == BATCH_SIZE:
            parent = publish_batch(parent, batch)
            written += len(batch)
            batch = {}
            print(f"Published {written}/{len(missing)} missing previews")
    if batch:
        publish_batch(parent, batch)
        written += len(batch)
    print(f"Published {written} previews; {failures} failed")
    if failures:
        raise BotError(f"{failures} preview(s) failed; re-run to retry missing files")


def process_pull_request(github: GitHub, pull_request):
    if not pull_request.get("merged") or (pull_request.get("base") or {}).get("ref") != "main":
        print("PR is not a merged PR targeting main; preview generation is skipped.")
        return

    ensure_preview_branch(github)
    _git("fetch", "--no-tags", "--depth=1", "origin", f"refs/heads/{PREVIEW_BRANCH}")
    parent = _git("rev-parse", "FETCH_HEAD").strip()
    existing = published_paths(parent)
    wanted = current_previews(ROOT)
    missing = {path: url for path, url in wanted.items() if path not in existing}
    print(f"Already published: {len(wanted) - len(missing)}; missing: {len(missing)}")
    if not missing:
        return

    # Prioritize this PR, then repair interrupted runs, even on a code-only merge.
    first = {}
    for item in new_preview_entries(github, pull_request):
        path = preview_relative_path(item["role"], item["category"], item["entry"]["url"])
        if path in missing:
            first[path] = missing.pop(path)
    generate_missing(parent, {**first, **missing})


def main():
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise BotError("GITHUB_EVENT_PATH is required")
    with open(event_path, "r", encoding="utf-8") as event_file:
        event = json.load(event_file)
    process_pull_request(GitHub(), event.get("pull_request") or {})
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BotError as exc:
        print(f"::error::{exc}")
        raise SystemExit(1)
