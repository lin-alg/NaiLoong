import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.migrate_ids_media import (
    MigrationError, apply_migration, persistent_id_for_url, plan_migration,
)


COMMIT = "a" * 40


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "data").mkdir()
        self.manifest = [
            {"id": "naiwa", "name": "测试角色", "subcategories": [
                {"id": "static", "name": "静图", "file": "naiwa/static.json"},
                {"id": "animated", "name": "动图", "file": "naiwa/animated.json"},
                {"id": "custom", "name": "其他", "file": "naiwa/custom.json"},
            ]},
        ]
        (self.root / "data/naiwa").mkdir()
        self.write_json("data/manifest.json", self.manifest)
        self.write_json("data/tag-translations.json", {"smile": {"en": "Smile", "zh": "笑容"}})
        self.write_json("data/naiwa/tags.json", {"smile": {"0": "笑"}})
        self.write_json("data/naiwa/static.json", [self.entry(f"Musemantic/{COMMIT}/assets/memes/a.png")])
        self.write_json("data/naiwa/animated.json", [self.entry(
            f"https://raw.githubusercontent.com/Other/NaiLoong/{COMMIT}/assets/memes/猫%20A.gif")])
        self.write_json("data/naiwa/custom.json", [self.entry(
            f"other/{COMMIT}/assets/memes/Unknown.png", id="m-111111111111111111111111")])

    def tearDown(self):
        self.temp.cleanup()

    def write_json(self, relative, value):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")

    @staticmethod
    def entry(url, **extra):
        return {"title": "示例", "url": url, "tags": [0], **extra}

    def test_assigns_deterministic_ids_and_explicit_media_mapping(self):
        self.assertEqual(apply_migration(self.root), 3)
        static = json.loads((self.root / "data/naiwa/static.json").read_text(encoding="utf-8"))[0]
        source = f"musemantic/{COMMIT}/assets/memes/a.png"
        self.assertEqual(static["id"], "m-" + hashlib.sha256(source.encode("utf-8")).hexdigest()[:24])
        animated = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))[0]
        self.assertRegex(animated["id"], r"^m-[0-9a-f]{24}$")
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        mapped = [item["media"] for item in manifest[0]["subcategories"]]
        self.assertEqual(mapped, ["static", "animated", "unknown"])
        custom = json.loads((self.root / "data/naiwa/custom.json").read_text(encoding="utf-8"))[0]
        self.assertEqual(custom["id"], "m-111111111111111111111111")
        self.assertEqual(custom["tags"], [0])

    def test_second_run_is_zero_diff(self):
        apply_migration(self.root)
        self.assertEqual(plan_migration(self.root), {})
        self.assertEqual(apply_migration(self.root), 0)

    def test_existing_media_value_is_preserved(self):
        manifest = self.manifest
        manifest[0]["subcategories"][0]["media"] = "unknown"
        self.write_json("data/manifest.json", manifest)
        apply_migration(self.root)
        updated = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(updated[0]["subcategories"][0]["media"], "unknown")

    def test_normalized_blob_and_raw_urls_share_id(self):
        left = self.root / "data/naiwa/static.json"
        right = self.root / "data/naiwa/animated.json"
        self.write_json("data/naiwa/static.json", [self.entry(
            f"MixedOwner/{COMMIT.upper()}/assets/memes/Case%20One.png")])
        self.write_json("data/naiwa/animated.json", [self.entry(
            f"https://github.com/mixedowner/NaiLoong/blob/{COMMIT}/assets/memes/Case%20One.png")])
        with self.assertRaisesRegex(MigrationError, "duplicate ID.*data/naiwa/static.json entry #0.*data/naiwa/animated.json entry #0"):
            plan_migration(self.root)

    def test_chinese_path_and_percent_encoding_have_one_stable_id(self):
        compact = f"MixedOwner/{COMMIT.upper()}/assets/memes/猫%20A.gif"
        escaped = (
            f"https://raw.githubusercontent.com/mixedowner/NaiLoong/{COMMIT}/"
            "assets/memes/%E7%8C%AB%20A.gif"
        )
        self.assertEqual(
            persistent_id_for_url(compact, self.root),
            persistent_id_for_url(escaped, self.root),
        )

    def test_encoded_slash_remains_distinct_from_a_path_separator(self):
        encoded = f"owner/{COMMIT}/assets/memes/dir%2Ffile.png"
        separated = f"owner/{COMMIT}/assets/memes/dir/file.png"
        self.assertNotEqual(
            persistent_id_for_url(encoded, self.root),
            persistent_id_for_url(separated, self.root),
        )

    def test_duplicate_persistent_ids_report_both_records(self):
        duplicate = "m-abcdefabcdefabcdefabcdef"
        self.write_json("data/naiwa/static.json", [self.entry(f"one/{COMMIT}/a.png", id=duplicate)])
        self.write_json("data/naiwa/animated.json", [self.entry(f"two/{COMMIT}/b.gif", id=duplicate)])
        with self.assertRaisesRegex(MigrationError, "duplicate ID"):
            plan_migration(self.root)

    def test_explicit_null_id_is_invalid_instead_of_being_reassigned(self):
        self.write_json("data/naiwa/static.json", [self.entry(f"one/{COMMIT}/a.png", id=None)])
        with self.assertRaisesRegex(MigrationError, "invalid persistent id None"):
            apply_migration(self.root)
        entry = json.loads((self.root / "data/naiwa/static.json").read_text(encoding="utf-8"))[0]
        self.assertIsNone(entry["id"])

    def test_local_placeholder_uses_stable_local_source_namespace(self):
        placeholder = self.root / "assets/placeholders/card.png"
        placeholder.parent.mkdir(parents=True)
        placeholder.write_bytes(b"fixture")
        self.write_json("data/naiwa/static.json", [self.entry("assets/placeholders/card.png")])
        apply_migration(self.root)
        result = json.loads((self.root / "data/naiwa/static.json").read_text(encoding="utf-8"))[0]
        source = "local/assets/placeholders/card.png"
        self.assertEqual(result["id"], "m-" + hashlib.sha256(source.encode()).hexdigest()[:24])

    def test_invalid_media_value_stops_before_writing(self):
        manifest = self.manifest
        manifest[0]["subcategories"][0]["media"] = "video"
        self.write_json("data/manifest.json", manifest)
        with self.assertRaises(MigrationError):
            apply_migration(self.root)
        entry = json.loads((self.root / "data/naiwa/static.json").read_text(encoding="utf-8"))[0]
        self.assertNotIn("id", entry)

    def test_atomic_write_uses_original_fd_and_preserves_permissions(self):
        from scripts import migrate_ids_media

        path = self.root / "data" / "mode.json"
        path.write_bytes(b"old")
        original_mode = path.stat().st_mode
        with patch.object(
            migrate_ids_media.os, "fdopen", wraps=migrate_ids_media.os.fdopen,
        ) as fdopen, patch.object(
            migrate_ids_media.os, "close",
            side_effect=AssertionError("descriptor must remain open for fdopen"),
        ):
            migrate_ids_media._atomic_write(path, b"new")
        self.assertEqual(path.read_bytes(), b"new")
        self.assertEqual(path.stat().st_mode, original_mode)
        fdopen.assert_called_once()
        self.assertEqual(fdopen.call_args.args[1], "wb")

    def test_keyboard_interrupt_during_write_restores_every_original_byte(self):
        changes = plan_migration(self.root)
        originals = {path: path.read_bytes() for path in changes}
        interrupted_path = next(reversed(changes))
        from scripts import migrate_ids_media

        original_atomic_write = migrate_ids_media._atomic_write
        state = {"interrupted": False}

        def interrupt_once(path, content):
            if path == interrupted_path and not state["interrupted"]:
                state["interrupted"] = True
                raise KeyboardInterrupt()
            return original_atomic_write(path, content)

        with patch("scripts.migrate_ids_media._atomic_write", interrupt_once):
            with self.assertRaises(KeyboardInterrupt):
                apply_migration(self.root)
        self.assertTrue(state["interrupted"])
        self.assertEqual({path: path.read_bytes() for path in originals}, originals)

    def test_final_validation_failure_restores_every_original_byte(self):
        changes = plan_migration(self.root)
        originals = {path: path.read_bytes() for path in changes}
        with patch("scripts.migrate_ids_media.validate_data", side_effect=[[], ["injected error"]]):
            with self.assertRaisesRegex(MigrationError, "migrated data does not pass offline validation"):
                apply_migration(self.root)
        self.assertEqual({path: path.read_bytes() for path in originals}, originals)


if __name__ == "__main__":
    unittest.main()
