import json
import tempfile
import unittest
from pathlib import Path

from scripts.validate_data import validate_data


IMAGE_COMMIT = "a" * 40


class ValidateDataTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "data" / "naiwa").mkdir(parents=True)
        self.write_json(
            "data/manifest.json",
            [
                {
                    "id": "naiwa",
                    "name": "奶蛙",
                    "subcategories": [
                        {"id": "animated", "name": "动图", "file": "naiwa/animated.json"},
                        {"id": "static", "name": "静态图", "file": "naiwa/static.json"},
                    ],
                }
            ],
        )
        self.write_json(
            "data/naiwa/tags.json",
            {"smile": {"0": "憋笑", "1": "大笑"}, "safety": {"0": "安全"}},
        )
        self.write_json(
            "data/tag-translations.json",
            {
                "smile": {"en": "Smile strength", "zh": "笑容强度"},
                "safety": {"en": "Safety", "zh": "安全"},
            },
        )
        self.write_json(
            "data/naiwa/animated.json",
            [
                {
                    "title": "奶蛙大笑",
                    "tags": [1, 0],
                    "url": f"https://github.com/contributor/NaiLoong/blob/{IMAGE_COMMIT}/assets/memes/meme.png",
                }
            ],
        )
        self.write_json("data/naiwa/static.json", [])

    def write_json(self, relative_path, value):
        path = self.root / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def test_accepts_manifest_entries_tags_and_fork_urls(self):
        self.assertEqual(validate_data(self.root), [])

    def test_accepts_legacy_entries_without_new_contract_files(self):
        self.assertEqual(validate_data(self.root), [])

    def test_accepts_optional_entry_metadata_and_catalog_relationships(self):
        entry_id = "m-0123456789abcdef01234567"
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0].update({
            "id": entry_id,
            "info": {
                "aliases": ["大笑图"], "keywords": ["奶蛙"], "related": ["偷笑"], "reaction": ["laughing"],
                "form": ["animal"], "topic": ["campus"], "scene": ["study"],
                "caption": "哈哈", "description": "奶蛙大笑。",
            },
        })
        self.write_json("data/naiwa/animated.json", entries)
        self.write_json("data/catalog/facets.json", {
            "version": 1,
            "dimensions": [
                {"id": "reaction", "zh": "反应", "en": "Reaction", "values": [{"id": "laughing", "zh": "大笑", "en": "Laughing", "related": ["开心"], "quick": True}]},
                {"id": "form", "zh": "造型", "en": "Form", "values": [{"id": "animal", "zh": "动物", "en": "Animal"}]},
                {"id": "topic", "zh": "主题", "en": "Topic", "values": [{"id": "campus", "zh": "校园", "en": "Campus"}]},
                {"id": "scene", "zh": "场景", "en": "Scene", "values": [{"id": "study", "zh": "学习", "en": "Study"}]},
            ],
        })
        self.write_json("data/catalog/sets.json", {
            "version": 1,
            "sets": [{"id": "laughing", "kind": "series", "title": "大笑", "cover": entry_id,
                      "members": [{"id": entry_id, "group": "首批", "terms": ["笑"]}]}],
        })
        self.assertEqual(validate_data(self.root), [])

    def test_rejects_duplicate_and_invalid_entry_ids(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["id"] = "M-not-an-id"
        self.write_json("data/naiwa/animated.json", entries)
        errors = validate_data(self.root)
        self.assertTrue(any("id must match m-" in error for error in errors))

        entries[0]["id"] = "m-0123456789abcdef01234567"
        entries.append({**entries[0], "title": "duplicate"})
        self.write_json("data/naiwa/animated.json", entries)
        self.assertTrue(any("duplicate entry id" in error for error in validate_data(self.root)))

        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["id"] = None
        self.write_json("data/naiwa/animated.json", entries[:1])
        self.assertTrue(any("id must match m-" in error for error in validate_data(self.root)))

    def test_rejects_unknown_or_duplicate_info_values_and_missing_catalog(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["info"] = {"reaction": ["missing"], "unknown": True, "aliases": ["x", " X "]}
        self.write_json("data/naiwa/animated.json", entries)
        errors = validate_data(self.root)
        self.assertTrue(any("requires data/catalog/facets.json" in error for error in errors))
        self.assertTrue(any("unknown info key" in error for error in errors))
        self.assertTrue(any("contains duplicate value" in error for error in errors))

        entries[0]["info"] = None
        self.write_json("data/naiwa/animated.json", entries)
        self.assertTrue(any("info must be an object" in error for error in validate_data(self.root)))

    def test_rejects_invalid_media_and_unknown_set_references(self):
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["subcategories"][0]["media"] = "gif"
        self.write_json("data/manifest.json", manifest)
        self.write_json("data/catalog/sets.json", {
            "version": 1,
            "sets": [{"id": "one", "kind": "series", "title": "一个", "cover": "m-aaaaaaaaaaaaaaaaaaaaaaaa",
                      "members": [{"id": "m-aaaaaaaaaaaaaaaaaaaaaaaa"}]}],
        })
        errors = validate_data(self.root)
        self.assertTrue(any("media must be static" in error for error in errors))
        self.assertTrue(any("references unknown entry id" in error for error in errors))

    def test_related_terms_must_be_distinct_and_filter_only_boolean(self):
        path = "data/naiwa/animated.json"
        entries = json.loads((self.root / path).read_text(encoding="utf-8"))
        entries[0]["info"] = {"keywords": ["OK"], "related": [" ＯＫ ", "ok"]}
        self.write_json(path, entries)
        self.write_json("data/tag-translations.json", {
            "smile": {"en": "Smile", "zh": "笑容", "filterOnly": 1},
            "safety": {"en": "Safety", "zh": "安全"},
        })
        self.write_json("data/catalog/facets.json", {
            "version": 1, "dimensions": [{
                "id": "reaction", "en": "Reaction", "zh": "反应", "values": [
                    {"id": "yes", "zh": "收到", "en": "Yes", "synonyms": ["OK"], "related": ["ok"]},
                    {"id": "no", "zh": "拒绝", "en": "No", "related": []},
                ]
            }]
        })
        errors = validate_data(self.root)
        self.assertEqual(sum("related must not repeat" in error for error in errors), 2)
        self.assertTrue(any("info.related contains duplicate" in error for error in errors))
        self.assertTrue(any("related must be a non-empty array" in error for error in errors))
        self.assertTrue(any("filterOnly must be a boolean" in error for error in errors))

    def test_rejects_empty_info_text_and_nfkc_duplicate_arrays(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["info"] = {
            "aliases": ["A", "Ａ"], "keywords": [], "caption": "  ", "description": "\t",
        }
        self.write_json("data/naiwa/animated.json", entries)
        errors = validate_data(self.root)
        self.assertTrue(any("contains duplicate value" in error for error in errors))
        self.assertTrue(any("info.keywords must be a non-empty array" in error for error in errors))
        self.assertTrue(any("info.caption must be a non-empty string" in error for error in errors))
        self.assertTrue(any("info.description must be a non-empty string" in error for error in errors))

    def test_rejects_strict_catalog_schema_and_empty_or_duplicate_terms(self):
        facets = {
            "version": 1,
            "unexpected": 1,
            "dimensions": [{
                "id": "reaction", "zh": "反应", "en": "Reaction", "extra": 1,
                "values": [{
                    "id": "laugh", "zh": "笑", "en": "Laugh", "extra": 1,
                    "synonyms": ["Haha", "Ｈａｈａ"],
                }],
            }],
        }
        self.write_json("data/catalog/facets.json", facets)
        self.write_json("data/catalog/sets.json", {
            "version": 1, "extra": True,
            "sets": [{
                "id": "set-one", "kind": "series", "title": "集合", "cover": "m-aaaaaaaaaaaaaaaaaaaaaaaa",
                "members": [{"id": "m-aaaaaaaaaaaaaaaaaaaaaaaa", "terms": []}],
            }],
        })
        errors = validate_data(self.root)
        self.assertTrue(any("unknown field 'unexpected'" in error for error in errors))
        self.assertTrue(any("unknown field 'extra'" in error for error in errors))
        self.assertTrue(any("synonyms contains duplicate value" in error for error in errors))
        self.assertTrue(any("terms must be a non-empty array" in error for error in errors))

    def test_rejects_catalog_dimensions_outside_the_four_facets(self):
        self.write_json("data/catalog/facets.json", {
            "version": 1,
            "dimensions": [{"id": "keywords", "zh": "词", "en": "Keywords", "values": []}],
        })
        errors = validate_data(self.root)
        self.assertTrue(any("id must be one of form, reaction, scene, topic" in error for error in errors))

    def test_rejects_boolean_catalog_versions_and_invalid_min_count(self):
        self.write_json("data/catalog/facets.json", {"version": True, "dimensions": []})
        self.write_json("data/catalog/sets.json", {"version": True, "sets": []})
        errors = validate_data(self.root)
        self.assertTrue(any("facets.json: expected version 1" in error for error in errors))
        self.assertTrue(any("sets.json: expected version 1" in error for error in errors))

        self.write_json("data/catalog/facets.json", {"version": 1, "minCount": -1, "dimensions": []})
        errors = validate_data(self.root)
        self.assertTrue(any("minCount must be a non-negative integer" in error for error in errors))

    def test_rejects_duplicate_json_keys_in_catalog(self):
        path = self.root / "data/catalog/facets.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"version":1,"version":1,"dimensions":[]}', encoding="utf-8")
        errors = validate_data(self.root)
        self.assertTrue(any("duplicate JSON key 'version'" in error for error in errors))

    def test_malformed_catalog_values_report_errors_without_raising(self):
        self.write_json("data/catalog/sets.json", {
            "version": 1,
            "sets": [{"id": "safe", "kind": [], "title": "x", "cover": "x", "members": [{"id": "x", "group": [], "terms": [None]}]}],
        })
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["subcategories"][0]["media"] = []
        self.write_json("data/manifest.json", manifest)
        errors = validate_data(self.root)
        self.assertTrue(any("kind must be series or collection" in error for error in errors))
        self.assertTrue(any("group must be a non-empty string" in error for error in errors))
        self.assertTrue(any("terms[0] must be a non-empty string" in error for error in errors))
        self.assertTrue(any("media must be static" in error for error in errors))

    def test_accepts_dimension_local_ids_and_labels(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["tags"] = {"smile": "大笑", "safety": 0}
        self.write_json("data/naiwa/animated.json", entries)

        self.assertEqual(validate_data(self.root), [])

    def test_accepts_unknown_dimension_as_null(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["tags"] = [1, None]
        self.write_json("data/naiwa/animated.json", entries)

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_undefined_dimension_local_tag(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["tags"] = [1, 2]
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertTrue(any("tags value for 'safety'" in error for error in errors))

    def test_rejects_missing_manifest_file(self):
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["subcategories"][0]["file"] = "naiwa/missing.json"
        self.write_json("data/manifest.json", manifest)

        errors = validate_data(self.root)
        self.assertTrue(any("referenced file not found" in error for error in errors))

    def test_rejects_role_ids_that_are_not_url_safe_slugs(self):
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["id"] = "Nai Wa"
        self.write_json("data/manifest.json", manifest)

        errors = validate_data(self.root)
        self.assertTrue(any("id must use lowercase letters" in error for error in errors))

    def test_accepts_fork_image_url_without_network_check(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["url"] = f"https://github.com/contributor/NaiLoong/blob/{IMAGE_COMMIT}/assets/memes/not-found.png"
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertEqual(errors, [])

    def test_accepts_compact_commit_image_url(self):
        entries = json.loads(
            (self.root / "data/naiwa/animated.json").read_text(encoding="utf-8")
        )
        entries[0]["url"] = f"contributor/{IMAGE_COMMIT}/assets/memes/meme.png"
        self.write_json("data/naiwa/animated.json", entries)

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_equivalent_compact_and_full_urls_with_mixed_owner_case(self):
        entries = json.loads(
            (self.root / "data/naiwa/animated.json").read_text(encoding="utf-8")
        )
        entries[0]["url"] = f"MixedOwner/{IMAGE_COMMIT.upper()}/assets/memes/meme.png"
        entries.append({
            "title": "Same image", "tags": [0, None],
            "url": f"https://github.com/mixedowner/NaiLoong/blob/{IMAGE_COMMIT}/assets/memes/meme.png",
        })
        self.write_json("data/naiwa/animated.json", entries)
        self.assertTrue(any("图片链接重复" in error for error in validate_data(self.root)))

    def test_requires_bilingual_names_for_tag_dimensions(self):
        self.write_json(
            "data/tag-translations.json",
            {"smile": {"en": "Smile strength", "zh": "笑容强度"}},
        )

        errors = validate_data(self.root)
        self.assertTrue(any("missing bilingual name for dimension 'safety'" in error for error in errors))

    def test_accepts_github_raw_url_formats(self):
        urls = [
            f"https://github.com/contributor/NaiLoong/raw/{IMAGE_COMMIT}/assets/memes/meme.png",
            f"https://raw.githubusercontent.com/contributor/NaiLoong/{IMAGE_COMMIT}/assets/memes/meme.png",
        ]
        for url in urls:
            with self.subTest(url=url):
                entries = json.loads(
                    (self.root / "data/naiwa/animated.json").read_text(encoding="utf-8")
                )
                entries[0]["url"] = url
                self.write_json("data/naiwa/animated.json", entries)
                self.assertEqual(validate_data(self.root), [])

    def test_duplicate_blob_and_raw_urls_are_detected(self):
        entries = json.loads(
            (self.root / "data/naiwa/animated.json").read_text(encoding="utf-8")
        )
        entries.append(
            {
                "title": "同一图片的 RAW 地址",
                "tags": [0, None],
                "url": f"https://raw.githubusercontent.com/contributor/NaiLoong/{IMAGE_COMMIT}/assets/memes/meme.png",
            }
        )
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertTrue(any("图片链接重复" in error for error in errors))

    def test_rejects_tag_array_with_wrong_dimension_count(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["tags"] = [1]
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertTrue(any("one value per tag dimension" in error for error in errors))

    def test_accepts_null_in_dimension_object(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["tags"] = {"smile": 1, "safety": None}
        self.write_json("data/naiwa/animated.json", entries)

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_non_fork_image_url(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries[0]["url"] = "https://github.com/contributor/NaiLoong/blob/main/assets/meme.png"
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertTrue(any("commit SHA" in error for error in errors))

    def test_rejects_duplicate_image_urls(self):
        entries = json.loads((self.root / "data/naiwa/animated.json").read_text(encoding="utf-8"))
        entries.append(
            {
                "title": "重复图片",
                "tags": [0, None],
                "url": entries[0]["url"],
            }
        )
        self.write_json("data/naiwa/animated.json", entries)

        errors = validate_data(self.root)
        self.assertTrue(any("图片链接重复" in error for error in errors))

    def test_rejects_duplicate_json_keys(self):
        path = self.root / "data/naiwa/animated.json"
        path.write_text('[{"title":"first","title":"second","tags":[],"url":"https://example.com/meme.png"}]', encoding="utf-8")

        errors = validate_data(self.root)
        self.assertTrue(any("duplicate JSON key 'title'" in error for error in errors))

    def test_rejects_unreferenced_entry_files(self):
        self.write_json("data/naiwa/unused.json", [])

        errors = validate_data(self.root)
        self.assertTrue(any("entry file is not referenced by manifest" in error for error in errors))

    def write_audio(self, name):
        audio_dir = self.root / "assets" / "audio"
        audio_dir.mkdir(parents=True, exist_ok=True)
        (audio_dir / name).write_bytes(b"\x00")

    def set_manifest_voice(self, value):
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["voice"] = value
        self.write_json("data/manifest.json", manifest)

    def test_accepts_role_voice_file(self):
        self.write_audio("laugh.mp3")
        self.write_audio("dupu.mp3")
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json(
            "data/naiwa/voice.json",
            [
                {"text": "咳哈哈哈哈~", "src": "assets/audio/laugh.mp3"},
                {"text": "嘟噗。", "src": "assets/audio/dupu.mp3"},
            ],
        )

        self.assertEqual(validate_data(self.root), [])

    def test_voice_action(self):
        self.write_audio("test.mp3")
        self.set_manifest_voice("naiwa/voice.json")
        valid = {"pose": "greet", "beatMs": 100, "endMs": 900}
        for action in [valid, dict(valid, onsetMs=40), None, [], {}, dict(valid, pose=[]), dict(valid, pose="unknown"),
                       dict(valid, onsetMs=True), dict(valid, onsetMs=-1), dict(valid, onsetMs=100),
                       dict(valid, onsetMs=0.5), dict(valid, beatMs=True), dict(valid, beatMs=0), dict(valid, endMs=100),
                       dict(valid, endMs=5.5), dict(valid, endMs=60001)]:
            with self.subTest(action=action):
                self.write_json("data/naiwa/voice.json", [
                    {"text": "Hi", "src": "assets/audio/test.mp3", "action": action}
                ])
                errors = validate_data(self.root)
                if action in [valid, dict(valid, onsetMs=40)]:
                    self.assertEqual(errors, [])
                else:
                    self.assertTrue(any("action" in error for error in errors), errors)

    def test_accepts_empty_voice_file(self):
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json("data/naiwa/voice.json", [])

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_voice_file_outside_role_directory(self):
        self.write_audio("laugh.mp3")
        self.set_manifest_voice("naidan/voice.json")
        self.write_json(
            "data/naidan/voice.json",
            [{"text": "安~迪~", "src": "assets/audio/laugh.mp3"}],
        )

        errors = validate_data(self.root)
        self.assertTrue(any("voice file must be inside data/naiwa/" in error for error in errors))

    def test_rejects_missing_voice_file(self):
        self.set_manifest_voice("naiwa/voice.json")

        errors = validate_data(self.root)
        self.assertTrue(any("voice file not found" in error for error in errors))

    def test_rejects_voice_entry_without_text(self):
        self.write_audio("laugh.mp3")
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json(
            "data/naiwa/voice.json",
            [{"text": "   ", "src": "assets/audio/laugh.mp3"}],
        )

        errors = validate_data(self.root)
        self.assertTrue(any('"text" must be a non-empty string' in error for error in errors))

    def test_rejects_voice_src_outside_audio_directory(self):
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json(
            "data/naiwa/voice.json",
            [{"text": "咳哈哈", "src": "assets/placeholders/laugh.mp3"}],
        )

        errors = validate_data(self.root)
        self.assertTrue(any('"src" must point inside assets/audio/' in error for error in errors))

    def test_rejects_voice_src_without_existing_audio_file(self):
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json(
            "data/naiwa/voice.json",
            [{"text": "咳哈哈", "src": "assets/audio/missing.mp3"}],
        )

        errors = validate_data(self.root)
        self.assertTrue(any("src file not found" in error for error in errors))

    def test_rejects_duplicate_voice_src(self):
        self.write_audio("laugh.mp3")
        self.set_manifest_voice("naiwa/voice.json")
        self.write_json(
            "data/naiwa/voice.json",
            [
                {"text": "咳哈哈", "src": "assets/audio/laugh.mp3"},
                {"text": "哈哈哈", "src": "assets/audio/laugh.mp3"},
            ],
        )

        errors = validate_data(self.root)
        self.assertTrue(any("duplicate voice src" in error for error in errors))

    def write_asset(self, relative_path):
        path = self.root / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\x00")

    def pet_config(self, **overrides):
        base = {
            "sheet": "assets/pet/sheet.webp",
            "frameWidth": 192,
            "frameHeight": 208,
            "columns": 8,
            "rows": 9,
            "size": 104,
            "animations": [
                {"id": "idle", "row": 0, "durations": [280, 110, 320]},
                {"id": "walk-right", "row": 1, "durations": [120, 220]},
            ],
        }
        base.update(overrides)
        return base

    def write_pet(self, value):
        self.write_asset("assets/pet/sheet.webp")
        self.write_json("data/pet.json", value)

    def test_accepts_pet_sheet(self):
        self.write_pet(self.pet_config())

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_pet_without_idle_animation(self):
        self.write_pet(
            self.pet_config(animations=[{"id": "walk-right", "row": 1, "durations": [120]}])
        )

        errors = validate_data(self.root)
        self.assertTrue(any("must include an idle animation" in error for error in errors))

    def test_rejects_empty_pet_animations(self):
        self.write_pet(self.pet_config(animations=[]))

        errors = validate_data(self.root)
        self.assertTrue(any('"animations" must be a non-empty array' in error for error in errors))

    def test_rejects_duplicate_pet_animation_id(self):
        self.write_pet(
            self.pet_config(
                animations=[
                    {"id": "idle", "row": 0, "durations": [120]},
                    {"id": "idle", "row": 1, "durations": [120]},
                ]
            )
        )

        errors = validate_data(self.root)
        self.assertTrue(any("duplicate animation id" in error for error in errors))

    def test_rejects_pet_row_outside_sheet(self):
        self.write_pet(
            self.pet_config(animations=[{"id": "idle", "row": 42, "durations": [120]}])
        )

        errors = validate_data(self.root)
        self.assertTrue(any("row 42 is outside the 9-row sheet" in error for error in errors))

    def test_rejects_pet_frames_beyond_columns(self):
        self.write_pet(
            self.pet_config(
                columns=2,
                animations=[{"id": "idle", "row": 0, "durations": [120, 120, 120]}],
            )
        )

        errors = validate_data(self.root)
        self.assertTrue(any("exceed the 2 sheet columns" in error for error in errors))

    def test_rejects_pet_bad_duration(self):
        self.write_pet(
            self.pet_config(animations=[{"id": "idle", "row": 0, "durations": [0]}])
        )

        errors = validate_data(self.root)
        self.assertTrue(
            any("every duration must be 1-3000 milliseconds" in error for error in errors)
        )

    def test_rejects_pet_sheet_outside_assets(self):
        self.write_json("data/pet.json", self.pet_config(sheet="data/naiwa/tags.json"))

        errors = validate_data(self.root)
        self.assertTrue(any('"sheet" must point inside assets/' in error for error in errors))

    def test_rejects_pet_missing_sheet_file(self):
        self.write_json("data/pet.json", self.pet_config())

        errors = validate_data(self.root)
        self.assertTrue(any("sheet file not found" in error for error in errors))

    def test_rejects_out_of_range_pet_size(self):
        self.write_pet(self.pet_config(size=4000))

        errors = validate_data(self.root)
        self.assertTrue(any('"size" must be a number between 24 and 400' in error for error in errors))

    def write_icon_registry(self, *names):
        entries = ",\n".join(f'    "{name}": "<path/>"' for name in names)
        path = self.root / "assets" / "js" / "icons.js"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("var REGISTRY = {\n" + entries + "\n  };\n", encoding="utf-8")

    def set_role_icon(self, value):
        manifest = json.loads((self.root / "data/manifest.json").read_text(encoding="utf-8"))
        manifest[0]["icon"] = value
        self.write_json("data/manifest.json", manifest)

    def test_accepts_registered_role_icon_names(self):
        self.write_icon_registry("tabler:baby-bottle", "lucide-lab:frog-face")
        self.set_role_icon("tabler:baby-bottle lucide-lab:frog-face")

        self.assertEqual(validate_data(self.root), [])

    def test_rejects_unregistered_role_icon_name(self):
        self.write_icon_registry("tabler:baby-bottle")
        self.set_role_icon("tabler:baby-bottle lucide:ghost")

        errors = validate_data(self.root)
        self.assertTrue(any("icon 'lucide:ghost' is not registered" in error for error in errors))

    def test_rejects_non_string_role_icon(self):
        self.write_icon_registry("tabler:baby-bottle")
        self.set_role_icon(["tabler:baby-bottle"])

        errors = validate_data(self.root)
        self.assertTrue(any("icon must be a string of icon names" in error for error in errors))

    def test_skips_icon_name_check_without_registry_file(self):
        self.set_role_icon("tabler:baby-bottle")

        self.assertEqual(validate_data(self.root), [])


if __name__ == "__main__":
    unittest.main()
