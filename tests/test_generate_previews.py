"""Exercise resume behavior without contacting GitHub or downloading images."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts import generate_previews as previews


def image(name):
    return f"contributor/{'a' * 40}/{name}.jpg"


def preview(name):
    return previews.preview_relative_path("naiwa", "static", image(name))


MERGED = {"merged": True, "number": 24, "base": {"ref": "main"}}


class PreviewTests(unittest.TestCase):
    def test_only_merged_main_events_run(self):
        github = Mock()
        with patch.object(previews, "_git") as git:
            for event in ({}, {"merged": True, "base": {"ref": "image"}}):
                previews.process_pull_request(github, event)
            git.assert_not_called()
            self.assertEqual(github.mock_calls, [])

    def test_missing_images_use_current_manifest_with_new_additions_first(self):
        wanted = {preview(n): image(n) for n in ("old", "existing", "new")}
        additions = [
            {"role": "naiwa", "category": "static", "entry": {"url": image(n)}}
            for n in ("removed", "new", "existing")
        ]
        with patch.object(previews, "_git", return_value="parent"), \
                patch.object(previews, "published_paths", return_value={preview("existing")}), \
                patch.object(previews, "current_previews", return_value=wanted), \
                patch.object(previews, "new_preview_entries", return_value=additions), \
                patch.object(previews, "generate_missing") as generate:
            previews.process_pull_request(Mock(), MERGED)
            self.assertEqual(list(generate.call_args.args[1]), [preview("new"), preview("old")])

    def test_current_previews_follow_category_after_entry_move(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            data = root / "data"
            data.mkdir()
            (data / "manifest.json").write_text(json.dumps([{
                "id": "naiwa", "subcategories": [
                    {"id": "old-category", "file": "old.json"},
                    {"id": "new-category", "file": "new.json"},
                ],
            }]), encoding="utf-8")
            (data / "old.json").write_text("[]", encoding="utf-8")
            (data / "new.json").write_text(json.dumps([{
                "url": image("moved"), "id": "m-" + "1" * 24, "info": {"caption": "说明"},
            }]), encoding="utf-8")

            wanted = previews.current_previews(root)

        self.assertEqual(wanted, {
            previews.preview_relative_path("naiwa", "new-category", image("moved")): image("moved")
        })

    def test_empty_and_oversize_blobs_are_repaired(self):
        listing = "".join(
            f"100644 blob {'a' * 40} {size}\t{preview(name)}\0"
            for name, size in [("empty", 0), ("valid", 10239), ("large", 10240)]
        )
        with patch.object(previews, "_git", return_value=listing):
            self.assertEqual(previews.published_paths("parent"), {preview("valid")})

    def test_large_backlog_only_downloads_missing_paths(self):
        wanted = {preview(str(i)): image(str(i)) for i in range(1556)}
        existing = set(list(wanted)[:646])
        with patch.object(previews, "_git", return_value="parent"), \
                patch.object(previews, "published_paths", return_value=existing), \
                patch.object(previews, "current_previews", return_value=wanted), \
                patch.object(previews, "new_preview_entries", return_value=[]), \
                patch.object(previews, "fetch_image_bytes", return_value=b"original") as fetch, \
                patch.object(previews, "convert_to_preview", return_value=b"webp") as convert, \
                patch.object(previews, "publish_batch") as publish:
            previews.process_pull_request(Mock(), MERGED)
        self.assertEqual(fetch.call_count, 910)
        self.assertEqual(convert.call_count, 910)
        batches = [args[1] for args, _ in publish.call_args_list]
        self.assertEqual([len(batch) for batch in batches], [50] * 18 + [10])
        self.assertEqual(set().union(*batches), wanted.keys() - existing)

    @patch("builtins.print")
    def test_download_error_does_not_discard_other_images(self, log):
        missing = {preview(n): image(n) for n in ("a", "b", "c")}
        with patch.object(previews, "fetch_image_bytes", side_effect=[
            b"first", previews.BotError("unavailable"), b"last"
        ]), patch.object(previews, "convert_to_preview", side_effect=lambda data: data), \
                patch.object(previews, "publish_batch") as publish, \
                self.assertRaisesRegex(previews.BotError, "1 preview"):
            previews.generate_missing("parent", missing)
        self.assertIn("unavailable", str(log.call_args_list))
        publish.assert_called_once_with("parent", {preview("a"): b"first", preview("c"): b"last"})

    def test_failed_push_stops_before_next_batch(self):
        missing = {preview(n): image(n) for n in ("a", "b")}
        with patch.object(previews, "BATCH_SIZE", 1), \
                patch.object(previews, "fetch_image_bytes", return_value=b"source") as fetch, \
                patch.object(previews, "convert_to_preview", return_value=b"webp"), \
                patch.object(previews, "publish_batch", side_effect=subprocess.CalledProcessError(1, "git")), \
                self.assertRaises(subprocess.CalledProcessError):
            previews.generate_missing("parent", missing)
        self.assertEqual(fetch.call_count, 1)


class PreviewGitTests(unittest.TestCase):
    def test_code_only_merge_resumes_from_last_pushed_batch(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            remote = root / "remote.git"

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=root).decode().strip()

            git("init", "-q", "-b", "main")
            git("init", "--bare", "-q", str(remote))
            git("remote", "add", "origin", str(remote))
            data = root / "data"
            data.mkdir()
            (data / "manifest.json").write_text(json.dumps([{
                "id": "naiwa", "subcategories": [{"id": "static", "file": "images.json"}]
            }]), encoding="utf-8")
            names = ["one", "two", "three%20four"]
            (data / "images.json").write_text(json.dumps([
                {"url": image(name)} for name in names
            ]), encoding="utf-8")
            git("add", "data")
            git("-c", "user.name=Test", "-c", "user.email=test@example.org",
                "commit", "-qm", "main")
            before = git("rev-parse", "HEAD")
            git("push", "-q", "origin", "HEAD:refs/heads/preview")
            (root / "untouched").write_bytes(b"keep my index")
            git("add", "untouched")
            index = git("write-tree")

            with patch.object(previews, "ROOT", root), \
                    patch.object(previews, "PREVIEW_BRANCH", "preview"), \
                    patch.object(previews, "BATCH_SIZE", 2), \
                    patch.object(previews, "new_preview_entries", return_value=[]), \
                    patch.object(previews, "fetch_image_bytes") as fetch, \
                    patch.object(previews, "convert_to_preview", return_value=b"preview") as convert:
                fetch.side_effect = [b"one", b"two", KeyboardInterrupt()]
                with self.assertRaises(KeyboardInterrupt):
                    previews.process_pull_request(Mock(), MERGED)
                first = git("--git-dir", str(remote), "rev-parse", "preview")
                self.assertEqual(previews.published_paths(first), {preview(n) for n in names[:2]})
                fetch.reset_mock()
                convert.reset_mock()
                fetch.side_effect = [b"three"]
                previews.process_pull_request(Mock(), MERGED)
                previews.process_pull_request(Mock(), MERGED)
                fetch.assert_called_once_with(previews.github_image_url(image(names[2])))
                convert.assert_called_once_with(b"three")
                last = git("--git-dir", str(remote), "rev-parse", "preview")
                self.assertEqual(previews.published_paths(last), {preview(n) for n in names})
                self.assertEqual(git("--git-dir", str(remote), "rev-parse", "preview^"), first)
                self.assertEqual(git("rev-parse", "HEAD"), before)
                self.assertEqual(git("write-tree"), index)
                self.assertFalse((root / "previews").exists())
