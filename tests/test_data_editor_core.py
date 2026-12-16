import json
import threading
import subprocess
import tempfile
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from scripts import data_editor, data_editor_ai, data_editor_server
from scripts.data_editor_core import (
    MAX_IMAGE_BYTES, EditorError, apply_changes, image_path_from_url, repository_owner,
    scan_image_branch, with_baseline,
)
from scripts.data_editor_ai import (
    DEFAULT_MODELS, FRAME_SIGNATURE_BYTES, _distinct_frame_indices, _parse_response, _request, _run_ffmpeg,
    _schema, _upload_google_video, annotate,
)
from scripts.data_editor_server import create_handler
from scripts.validate_data import validate_data


class DataEditorCoreTests(unittest.TestCase):
    def test_repository_owner_accepts_github_remote_forms(self):
        self.assertEqual(repository_owner("https://github.com/Contributor/NaiLoong.git"), "Contributor")
        self.assertEqual(repository_owner("git@github.com:Contributor/NaiLoong.git"), "Contributor")
        with self.assertRaises(EditorError):
            repository_owner("https://example.com/user/NaiLoong.git")

    def test_image_path_segment_encoding_matches_preview_rules(self):
        commit = "a" * 40
        cases = {
            "assets/memes/a%2Fb.png": "assets/memes/a%2Fb.png",
            "assets/memes/a%252Fb.png": "assets/memes/a%252Fb.png",
            "assets/memes/a%25b.png": "assets/memes/a%25b.png",
            "assets/memes/a%5Cb.png": "assets/memes/a%5Cb.png",
            "assets/memes/a/b.png": "assets/memes/a/b.png",
            "assets/memes/%E7%8C%AB%20A.gif": "assets/memes/猫 A.gif",
        }
        mapped = {}
        for url_path, expected in cases.items():
            with self.subTest(url_path=url_path):
                result = image_path_from_url(f"Owner/{commit}/{url_path}", "owner", Path("."))
                self.assertEqual(result, expected)
                mapped[url_path] = result
        self.assertNotEqual(mapped["assets/memes/a%2Fb.png"], mapped["assets/memes/a%252Fb.png"])

    def test_tk_editor_rejects_data_root_symlink_before_resolving(self):
        editor = object.__new__(data_editor.DataEditor)
        with patch.object(Path, "is_symlink", return_value=True), \
                patch.object(Path, "resolve") as resolve, \
                patch.object(data_editor, "messagebox", create=True) as messagebox:
            editor.load_directory(Path("data"))
        resolve.assert_not_called()
        messagebox.showerror.assert_called_once()
        self.assertIn("符号链接", messagebox.showerror.call_args.args[1])

    def test_scan_uses_image_ref_and_requires_meme_work_branch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            calls = []

            def fake_git(_root, *args, binary=False):
                calls.append(args)
                if args[:2] == ("branch", "--show-current"):
                    return "meme/test"
                if args[:2] == ("rev-parse", "refs/heads/image"):
                    return "a" * 40
                if args[0] == "rev-parse":
                    return "b" * 40
                if args[0] == "config":
                    return "https://github.com/example-user/NaiLoong.git"
                if args[:2] == ("diff", "--name-status"):
                    return ""
                raise AssertionError(args)

            with patch("scripts.data_editor_core.git", side_effect=fake_git), patch(
                "scripts.data_editor_core.project_metadata", return_value={"roles": []}
            ):
                result = scan_image_branch(root, 3)
            self.assertEqual(result["head"], "a" * 40)
            self.assertEqual(result["base"], "b" * 40)
            self.assertTrue(any("refs/heads/image~3" in call for call in calls))

            with patch("scripts.data_editor_core.git", return_value="image"), self.assertRaisesRegex(
                EditorError, "meme/"
            ):
                scan_image_branch(root, 1)

    def test_scan_count_is_bounded(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaisesRegex(EditorError, "1 到 100"):
                scan_image_branch(Path(temporary), 101)

    def test_git_scan_rename_update_and_delete_review_flow(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)

            def run(*args):
                return subprocess.run(
                    ["git", *args], cwd=root, check=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                ).stdout.decode("utf-8", "replace").strip()

            run("init", "-b", "main")
            run("config", "user.name", "Test Contributor")
            run("config", "user.email", "test@example.invalid")
            run("remote", "add", "origin", "https://github.com/example-user/NaiLoong.git")
            data = root / "data" / "naiwa"
            data.mkdir(parents=True)
            manifest = [{"id": "naiwa", "name": "奶蛙", "subcategories": [
                {"id": "animated", "name": "动图", "file": "naiwa/animated.json"},
                {"id": "static", "name": "静态图", "file": "naiwa/static.json"},
            ]}]
            (root / "data" / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            (root / "data" / "tag-translations.json").write_text(
                json.dumps({"mood": {"en": "Mood", "zh": "心情"}}), encoding="utf-8"
            )
            tags = {"mood": {"0": "开心"}}
            (data / "tags.json").write_text(json.dumps(tags), encoding="utf-8")
            (data / "animated.json").write_text("[]\n", encoding="utf-8")
            (data / "static.json").write_text("[]\n", encoding="utf-8")
            run("add", "data")
            run("commit", "-m", "test: seed data")

            image_dir = root / "assets" / "memes"
            image_dir.mkdir(parents=True)
            (image_dir / "old.gif").write_bytes(b"GIF89a" + b"fake-gif-frame")
            (image_dir / "replace.gif").write_bytes(b"GIF89a" + b"old-frame")
            run("switch", "-c", "image")
            run("add", "assets/memes/old.gif", "assets/memes/replace.gif")
            run("commit", "-m", "test: upload image")
            upload_sha = run("rev-parse", "HEAD")
            run("mv", "assets/memes/old.gif", "assets/memes/new.gif")
            (image_dir / "replace.gif").write_bytes(b"GIF89a" + b"high-resolution-frame")
            (image_dir / "fresh.gif").write_bytes(b"GIF89a" + b"new-image")
            run("add", "assets/memes")
            run("commit", "-m", "test: rename and update images")
            (image_dir / "still.webp").write_bytes(b"RIFF" + b"fake-webp")
            run("add", "assets/memes/still.webp")
            run("commit", "-m", "test: add static image")

            run("switch", "main")
            entries = [
                {"title": "旧标题", "url": f"example-user/{upload_sha}/assets/memes/old.gif", "tags": [0]},
                {"title": "清晰度待更新", "url": f"example-user/{upload_sha}/assets/memes/replace.gif", "tags": [0]},
            ]
            (data / "animated.json").write_text(json.dumps(entries), encoding="utf-8")
            run("add", "data/naiwa/animated.json")
            run("commit", "-m", "test: add old entry")
            run("switch", "-c", "meme/test")

            one_commit_scan = scan_image_branch(root, 1)
            self.assertEqual(len(one_commit_scan["changes"]), 1)
            self.assertEqual(one_commit_scan["changes"][0]["category_hint"], "static")
            scan = with_baseline(root, scan_image_branch(root, 2))
            self.assertEqual(len(scan["changes"]), 4)
            rename = next(item for item in scan["changes"] if item["kind"] == "updated" and item["change_reason"] == "重命名")
            self.assertEqual(rename["old_record"]["entry"]["title"], "旧标题")
            self.assertIn(f"ref={upload_sha}", rename["old_preview"])
            self.assertIn("assets/memes/new.gif", rename["url"])
            replace = next(item for item in scan["changes"] if item["kind"] == "updated" and item["path"].endswith("replace.gif"))
            self.assertEqual(replace["change_reason"], "图片内容更新")
            additions = [item for item in scan["changes"] if item["kind"] == "added"]
            self.assertEqual({item["category_hint"] for item in additions}, {"animated", "static"})
            self.assertTrue(all(item.get("role_id") is None for item in additions))
            decisions = []
            for item in scan["changes"]:
                old_title = (item.get("entry") or {}).get("title", "")
                decisions.append({
                    "id": item["id"], "selected": True, "role_id": "naiwa",
                    "category_id": item["category_hint"],
                    "title": "新标题" if item is rename else old_title or item["path"], "tags": [0],
                })
            apply_changes(root, scan, decisions)
            animated = json.loads((data / "animated.json").read_text(encoding="utf-8"))
            static = json.loads((data / "static.json").read_text(encoding="utf-8"))
            self.assertEqual(len(animated), 3)
            self.assertEqual(len(static), 1)
            self.assertEqual(next(item for item in animated if item["title"] == "新标题")["tags"], [0])

            run("add", "data/naiwa/animated.json")
            run("commit", "-m", "test: apply rename data")
            run("switch", "image")
            run("rm", "assets/memes/new.gif")
            run("commit", "-m", "test: remove image")
            run("switch", "meme/test")
            delete_scan = with_baseline(root, scan_image_branch(root, 1))
            deleted = delete_scan["changes"][0]
            self.assertEqual(deleted["kind"], "deleted")
            self.assertIsNotNone(deleted["old_record"])
            self.assertEqual(run("show", f"{deleted['restore_ref']}:assets/memes/new.gif"), "GIF89a" + "fake-gif-frame")
            apply_changes(root, delete_scan, [{"id": deleted["id"], "selected": False, "remove_record": False}])
            self.assertEqual(len(json.loads((data / "animated.json").read_text(encoding="utf-8"))), 3)
            apply_changes(root, with_baseline(root, delete_scan), [
                {"id": deleted["id"], "selected": False, "remove_record": True}
            ])
            self.assertEqual(len(json.loads((data / "animated.json").read_text(encoding="utf-8"))), 2)

    def test_apply_updates_url_and_preserves_old_tags_transactionally(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            (data / "naiwa").mkdir(parents=True)
            manifest = [{
                "id": "naiwa", "name": "奶蛙", "subcategories": [
                    {"id": "animated", "name": "动图", "file": "naiwa/animated.json"},
                    {"id": "static", "name": "静态图", "file": "naiwa/static.json"},
                ],
            }]
            (data / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            (data / "tag-translations.json").write_text("{}", encoding="utf-8")
            tags = {"mood": {"0": "平静", "1": "开心"}}
            (data / "naiwa" / "tags.json").write_text(json.dumps(tags), encoding="utf-8")
            old_url = "contributor/" + "a" * 40 + "/assets/memes/old.gif"
            entries = [{"title": "旧标题", "url": old_url, "tags": [1],
                        "id": "m-" + "1" * 24, "info": {"caption": "旧说明"}}]
            category = data / "naiwa" / "animated.json"
            category.write_text(json.dumps(entries), encoding="utf-8")
            (data / "naiwa" / "static.json").write_text("[]", encoding="utf-8")
            (data / "tag-translations.json").write_text(json.dumps({"mood": {"en": "Mood", "zh": "心情"}}), encoding="utf-8")
            metadata = {
                "roles": [{
                    "id": "naiwa", "name": "奶蛙", "tags": tags,
                    "categories": [
                        {"id": "animated", "name": "动图", "file": "naiwa/animated.json"},
                        {"id": "static", "name": "静态图", "file": "naiwa/static.json"},
                    ],
                }]
            }
            scan = with_baseline(root, {
                "head": "b" * 40, "metadata": metadata,
                "changes": [{
                    "id": "0", "kind": "updated", "url": "contributor/" + "b" * 40 + "/assets/memes/new.gif",
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": entries[0]},
                }],
            })
            decisions = [{"id": "0", "selected": True, "role_id": "naiwa",
                          "category_id": "animated", "title": "新标题", "tags": [None]}]
            result = apply_changes(root, scan, decisions)
            self.assertEqual(result["written_files"], ["naiwa/animated.json"])
            updated = json.loads(category.read_text(encoding="utf-8"))[0]
            self.assertEqual(updated["url"], "contributor/" + "b" * 40 + "/assets/memes/new.gif")
            self.assertEqual(updated["tags"], [None])
            self.assertEqual(updated["id"], "m-" + "1" * 24)
            self.assertEqual(updated["info"], {"caption": "旧说明"})

            info_scan = with_baseline(root, {
                "head": "e" * 40, "metadata": metadata,
                "changes": [{
                    "id": "info", "kind": "updated", "url": "contributor/" + "e" * 40 + "/assets/memes/new.gif",
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": updated},
                }],
            })
            apply_changes(root, info_scan, [{
                "id": "info", "selected": True, "role_id": "naiwa", "category_id": "animated",
                "title": "新标题", "tags": [None], "info": {"caption": "新说明"},
            }])
            updated = json.loads(category.read_text(encoding="utf-8"))[0]
            self.assertEqual(updated["id"], "m-" + "1" * 24)
            self.assertEqual(updated["info"], {"caption": "新说明"})

            duplicate_info_scan = with_baseline(root, {
                "head": "2" * 40, "metadata": metadata,
                "changes": [{
                    "id": "duplicate-info", "kind": "updated", "url": updated["url"],
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": updated},
                }],
            })
            before_duplicate_info = category.read_bytes()
            with self.assertRaisesRegex(EditorError, "duplicate JSON key 'caption'"):
                apply_changes(root, duplicate_info_scan, [{
                    "id": "duplicate-info", "selected": True, "role_id": "naiwa",
                    "category_id": "animated", "title": "新标题", "tags": [None],
                    "info": {"caption": "后值"},
                    "info_text": '{"caption":"先值","caption":"后值"}',
                }])
            self.assertEqual(category.read_bytes(), before_duplicate_info)

            null_info_scan = with_baseline(root, {
                "head": "3" * 40, "metadata": metadata,
                "changes": [{
                    "id": "null-info", "kind": "updated", "url": updated["url"],
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": updated},
                }],
            })
            with self.assertRaisesRegex(EditorError, "仅留空文本可移除"):
                apply_changes(root, null_info_scan, [{
                    "id": "null-info", "selected": True, "role_id": "naiwa",
                    "category_id": "animated", "title": "新标题", "tags": [None],
                    "info": None, "info_text": "null",
                }])
            self.assertEqual(category.read_bytes(), before_duplicate_info)

            delete_info_scan = with_baseline(root, {
                "head": "4" * 40, "metadata": metadata,
                "changes": [{
                    "id": "delete-info", "kind": "updated", "url": updated["url"],
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": updated},
                }],
            })
            apply_changes(root, delete_info_scan, [{
                "id": "delete-info", "selected": True, "role_id": "naiwa",
                "category_id": "animated", "title": "新标题", "tags": [None],
                "info": None, "info_text": "   ",
            }])
            updated = json.loads(category.read_text(encoding="utf-8"))[0]
            self.assertNotIn("info", updated)

            invalid_info_scan = with_baseline(root, {
                "head": "1" * 40, "metadata": metadata,
                "changes": [{
                    "id": "invalid-info", "kind": "updated", "url": "contributor/" + "1" * 40 + "/assets/memes/new.gif",
                    "old_record": {"file": "naiwa/animated.json", "index": 0,
                                   "role_id": "naiwa", "entry": updated},
                }],
            })
            before_invalid_info = category.read_bytes()
            with self.assertRaisesRegex(EditorError, "数据校验失败"):
                apply_changes(root, invalid_info_scan, [{
                    "id": "invalid-info", "selected": True, "role_id": "naiwa", "category_id": "animated",
                    "title": "新标题", "tags": [None], "info": {"unknownField": "不允许"},
                }])
            self.assertEqual(category.read_bytes(), before_invalid_info)

            added_scan = with_baseline(root, {
                "head": "f" * 40, "metadata": metadata,
                "changes": [{"id": "added", "kind": "added", "url": "contributor/" + "f" * 40 + "/assets/memes/new.png"}],
            })
            apply_changes(root, added_scan, [{
                "id": "added", "selected": True, "role_id": "naiwa", "category_id": "static",
                "title": "新图片", "tags": [None], "info": {"description": "新增记录说明"},
            }])
            new_entry = json.loads((data / "naiwa" / "static.json").read_text(encoding="utf-8"))[0]
            from scripts.migrate_ids_media import persistent_id_for_url
            self.assertEqual(new_entry["id"], persistent_id_for_url(
                "contributor/" + "f" * 40 + "/assets/memes/new.png", root
            ))
            self.assertEqual(new_entry["info"], {"description": "新增记录说明"})

            large_scan = with_baseline(root, {
                "head": "d" * 40, "metadata": metadata,
                "changes": [{
                    "id": "large", "kind": "added", "path": "assets/memes/large.png",
                    "url": "contributor/" + "d" * 40 + "/large.png",
                    "size_bytes": MAX_IMAGE_BYTES + 1,
                }],
            })
            with self.assertRaisesRegex(EditorError, "超过 5 MB"):
                apply_changes(root, large_scan, [{
                    "id": "large", "selected": True, "role_id": "naiwa",
                    "category_id": "static", "title": "过大图片", "tags": [0],
                }])

            broken = with_baseline(root, {
                "head": "c" * 40, "metadata": metadata,
                "changes": [{"id": "1", "kind": "added", "url": "contributor/" + "e" * 40 + "/assets/memes/new.gif"}],
            })
            before = category.read_bytes()
            duplicate = json.loads(before.decode("utf-8"))
            duplicate.append({"title": "重复", "url": "contributor/" + "e" * 40 + "/assets/memes/new.gif", "tags": [0]})
            category.write_text(json.dumps(duplicate), encoding="utf-8")
            self.assertTrue(any("重复" in error for error in validate_data(root)))
            category.write_bytes(before)
            with self.assertRaisesRegex(EditorError, "数据校验失败"):
                apply_changes(root, broken, [{"id": "1", "selected": True, "role_id": "naiwa",
                                              "category_id": "animated", "title": "重复", "tags": [0]}])
            self.assertEqual(category.read_bytes(), before)


class DataEditorAITests(unittest.TestCase):
    def test_supported_provider_defaults_and_schema(self):
        self.assertEqual(set(DEFAULT_MODELS), {"openai", "anthropic", "google"})
        self.assertIn("items", _schema()["properties"])
        self.assertFalse(_schema()["additionalProperties"])

    def test_parse_json_and_reject_invalid_shapes(self):
        self.assertEqual(_parse_response('{"items": []}'), {"items": []})
        self.assertEqual(_parse_response("```json\n{\"items\": []}\n```"), {"items": []})
        with self.assertRaises(EditorError):
            _parse_response("not json")
        with self.assertRaises(EditorError):
            _parse_response("{}")
        with self.assertRaises(EditorError):
            _parse_response("```")

    def test_annotate_rejects_invalid_provider_and_settings_before_network(self):
        with self.assertRaises(EditorError):
            annotate(Path("."), {"changes": [], "metadata": {"roles": []}}, [], "invalid", "x", "m")
        with self.assertRaises(EditorError):
            annotate(Path("."), {"changes": [], "metadata": {"roles": []}}, [], "openai", "x", "m", batch_size=13)

    def test_provider_requests_use_native_vision_and_json_contracts(self):
        class Response:
            def __init__(self, payload, headers=None):
                self.payload = payload
                self.headers = headers or {}

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return json.dumps(self.payload).encode("utf-8")

        inputs = {
            "openai": {"output": [{"content": [{"type": "output_text", "text": '{"items":[]}'}]}]},
            "anthropic": {"content": [{"type": "text", "text": '{"items":[]}'}]},
            "google": {"candidates": [{"content": {"parts": [{"text": '{"items":[]}'}]}}]},
        }
        for provider in inputs:
            with self.subTest(provider=provider), patch.object(
                data_editor_ai, "urlopen", return_value=Response(inputs[provider])
            ) as open_request:
                result = _request(provider, "test-secret", "vision-model", "label each image", [],
                                  [("image/png", "sample.png", b"png")])
                self.assertEqual(_parse_response(result), {"items": []})
                request = open_request.call_args.args[0]
                body = json.loads(request.data.decode("utf-8"))
                if provider == "openai":
                    self.assertEqual(request.full_url, "https://api.openai.com/v1/responses")
                    self.assertIn("Bearer test-secret", request.get_header("Authorization"))
                    self.assertEqual(body["input"][0]["content"][1]["type"], "input_text")
                    self.assertEqual(body["text"]["format"]["type"], "json_schema")
                elif provider == "anthropic":
                    self.assertEqual(request.full_url, "https://api.anthropic.com/v1/messages")
                    self.assertEqual(request.get_header("X-api-key"), "test-secret")
                    self.assertEqual(body["messages"][0]["content"][1]["type"], "image")
                    self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
                else:
                    self.assertNotIn("test-secret", request.full_url)
                    self.assertEqual(request.get_header("X-goog-api-key"), "test-secret")
                    self.assertEqual(body["contents"][0]["parts"][2]["inlineData"]["mimeType"], "image/png")
                    self.assertEqual(body["generationConfig"]["responseMimeType"], "application/json")
                    self.assertEqual(body["generationConfig"]["responseJsonSchema"]["type"], "object")

    def test_frame_selection_removes_noise_and_loops_but_keeps_local_changes(self):
        still = bytes([80]) * FRAME_SIGNATURE_BYTES
        noise = bytes([82]) * FRAME_SIGNATURE_BYTES
        local_change = bytes([160]) * 120 + still[120:]
        other_scene = bytes([200]) * FRAME_SIGNATURE_BYTES
        self.assertEqual(_distinct_frame_indices([still, noise, local_change, still, other_scene, local_change]), [0, 2, 4])
        self.assertEqual(_distinct_frame_indices([still] * 100), [0])
        with self.assertRaisesRegex(EditorError, "不完整"):
            _distinct_frame_indices([b"short frame"])

    def test_frame_limit_covers_first_and_last_distinct_scenes(self):
        frames = [bytes([index * 10]) * FRAME_SIGNATURE_BYTES for index in range(24)]
        selected = _distinct_frame_indices(frames)
        self.assertEqual(len(selected), 12)
        self.assertEqual(selected[0], 0)
        self.assertEqual(selected[-1], 23)
        self.assertEqual(selected, sorted(set(selected)))

    def test_ffmpeg_prefers_current_process_path(self):
        executable = str(Path.cwd() / "tools" / "ffmpeg")
        with patch.object(data_editor_ai.shutil, "which", return_value=executable) as which:
            self.assertEqual(data_editor_ai._find_ffmpeg(), executable)
        which.assert_called_once_with("ffmpeg")

    def test_ffmpeg_rejects_windows_drive_relative_paths(self):
        registry = MagicMock()
        registry.OpenKey.side_effect = OSError("registry unavailable")
        with patch.object(data_editor_ai.sys, "platform", "win32"), \
                patch.dict("sys.modules", {"winreg": registry}), \
                patch.object(data_editor_ai.shutil, "which", return_value=r"C:ffmpeg.exe"), \
                self.assertRaisesRegex(EditorError, "未找到 ffmpeg"):
            data_editor_ai._find_ffmpeg()

    def test_ffmpeg_accepts_explicit_windows_absolute_paths(self):
        executable = r"C:\tools\ffmpeg.exe"
        with patch.object(data_editor_ai.sys, "platform", "win32"), \
                patch.object(data_editor_ai.shutil, "which", return_value=executable):
            self.assertEqual(data_editor_ai._find_ffmpeg(), executable)

    def test_ffmpeg_reads_saved_windows_paths_when_process_path_is_stale(self):
        registry = MagicMock()
        registry.QueryValueEx.side_effect = [
            (r"%SystemRoot%\System32", 2), (r"D:\工具\ffmpeg\bin", 1),
        ]
        registry.ExpandEnvironmentStrings.side_effect = [r"C:\Windows\System32", r"D:\工具\ffmpeg\bin"]
        executable = r"D:\工具\ffmpeg\bin\ffmpeg.exe"
        with patch.object(data_editor_ai.sys, "platform", "win32"), \
                patch.dict("sys.modules", {"winreg": registry}), \
                patch.object(data_editor_ai.shutil, "which", side_effect=[None, executable]) as which:
            self.assertEqual(data_editor_ai._find_ffmpeg(), executable)
        self.assertEqual(registry.OpenKey.call_count, 2)
        which.assert_called_with("ffmpeg", path=r"C:\Windows\System32;D:\工具\ffmpeg\bin")

    def test_ffmpeg_missing_from_windows_paths_explains_how_to_restart(self):
        for unreadable in (False, True):
            registry = MagicMock()
            registry.QueryValueEx.return_value = (r"C:\tools", 1)
            registry.ExpandEnvironmentStrings.return_value = r"C:\tools"
            if unreadable:
                registry.OpenKey.side_effect = OSError("registry unavailable")
            with self.subTest(unreadable=unreadable), \
                    patch.object(data_editor_ai.sys, "platform", "win32"), \
                    patch.dict("sys.modules", {"winreg": registry}), \
                    patch.object(data_editor_ai.shutil, "which", return_value=None), \
                    self.assertRaisesRegex(EditorError, "关闭旧终端.*重启 IDE"):
                data_editor_ai._find_ffmpeg()

    def test_ffmpeg_missing_on_other_platforms_does_not_read_windows_registry(self):
        registry = MagicMock()
        with patch.object(data_editor_ai.sys, "platform", "linux"), \
                patch.dict("sys.modules", {"winreg": registry}), \
                patch.object(data_editor_ai.shutil, "which", return_value=None), \
                self.assertRaisesRegex(EditorError, "未找到 ffmpeg"):
            data_editor_ai._find_ffmpeg()
        registry.OpenKey.assert_not_called()

    def test_gif_conversion_keeps_full_clip_and_extracts_only_distinct_frames(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            source = directory / "sample.gif"
            source.write_bytes(b"gif")

            def run(command, **_kwargs):
                if command[-1].endswith(".mp4"):
                    Path(command[-1]).write_bytes(b"mp4")
                elif command[-1] == "pipe:1":
                    return subprocess.CompletedProcess(command, 0, bytes([80]) * FRAME_SIGNATURE_BYTES * 3 + bytes([200]) * FRAME_SIGNATURE_BYTES, b"")
                elif command[-1].endswith(".jpg"):
                    for index in (1, 2):
                        Path(command[-1].replace("%03d", f"{index:03d}")).write_bytes(f"jpeg-{index}".encode())
                return subprocess.CompletedProcess(command, 0, b"", b"Duration: 00:00:12.00")

            with patch.object(data_editor_ai, "_find_ffmpeg", return_value="/tools/ffmpeg"), \
                    patch.object(data_editor_ai.subprocess, "run", side_effect=run) as mocked:
                video, frames = _run_ffmpeg(source, directory)
            self.assertEqual(video, b"mp4")
            self.assertEqual(frames, [(0, b"jpeg-1"), (.375, b"jpeg-2")])
            conversion = mocked.call_args_list[0].args[0]
            self.assertTrue(all(call.args[0][0] == "/tools/ffmpeg" for call in mocked.call_args_list))
            self.assertNotIn("-t", conversion)
            extraction = mocked.call_args_list[-1].args[0]
            self.assertIn("eq(n\\,0)+eq(n\\,3)", extraction[extraction.index("-vf") + 1])

    def test_google_video_conversion_skips_unused_frame_extraction(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            source = directory / "sample.gif"
            source.write_bytes(b"gif")
            def run(command, **_kwargs):
                Path(command[-1]).write_bytes(b"mp4")
            with patch.object(data_editor_ai, "_find_ffmpeg", return_value="/tools/ffmpeg"), \
                    patch.object(data_editor_ai.subprocess, "run", side_effect=run) as mocked:
                video, frames = _run_ffmpeg(source, directory, extract_frames=False)
            self.assertEqual((video, frames), (b"mp4", []))
            self.assertEqual(mocked.call_count, 1)

    def test_bmp_conversion_uses_resolved_ffmpeg_path(self):
        def run(command, **_kwargs):
            Path(command[-1]).write_bytes(b"jpeg")

        with patch.object(data_editor_ai, "git", return_value=b"bmp"), \
                patch.object(data_editor_ai, "_find_ffmpeg", return_value="/tools/ffmpeg"), \
                patch.object(data_editor_ai.subprocess, "run", side_effect=run) as mocked:
            media = data_editor_ai._media_parts(
                Path("."), {"head": "a" * 40}, {"path": "picture.bmp", "media_type": "static"}, "openai",
            )
        self.assertEqual(media, [("image/jpeg", "picture.bmp", b"jpeg")])
        self.assertEqual(mocked.call_args.args[0][0], "/tools/ffmpeg")

    def test_gemini_video_upload_uses_files_resumable_headers_and_mime(self):
        class Response:
            def __init__(self, payload=b"", headers=None):
                self.payload = payload
                self.headers = headers or {}

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return self.payload

        responses = [
            Response(headers={"X-Goog-Upload-URL": "https://upload.example/session"}),
            Response(json.dumps({"file": {"name": "files/demo", "uri": "https://files.example/demo", "state": "ACTIVE"}}).encode()),
        ]
        with patch.object(data_editor_ai, "urlopen", side_effect=responses) as opened:
            part, name = _upload_google_video("secret", "clip.mp4", b"mp4-data")
        self.assertEqual(name, "files/demo")
        self.assertEqual(part["fileData"]["mimeType"], "video/mp4")
        init = opened.call_args_list[0].args[0]
        upload = opened.call_args_list[1].args[0]
        self.assertNotIn("secret", init.full_url)
        self.assertEqual(init.get_header("X-goog-api-key"), "secret")
        self.assertEqual(upload.get_header("X-goog-upload-command"), "upload, finalize")

    def test_annotate_batches_items_retries_failures_and_validates_suggestions(self):
        items = [{
            "id": str(index), "path": f"assets/memes/{index}.png", "kind": "added",
            "media_type": "static", "selected": True,
        } for index in range(3)]
        role = {
            "id": "naiwa", "name": "奶蛙", "tags": {"mood": {"0": "开心"}},
            "examples": ["奶蛙大笑"], "categories": [], "image": "naiwa/naiwa.png",
        }
        scan = {"head": "a" * 40, "changes": items, "metadata": {"roles": [role]}}
        calls = {"count": 0}

        def request(_provider, _key, _model, _prompt, _references, media):
            calls["count"] += 1
            if calls["count"] == 1:
                raise EditorError("temporary provider error")
            return json.dumps({"items": [{
                "path": path, "title": "模型建议", "role_id": "naiwa",
                "tags": [{"dimension": "mood", "value": 0}, {"dimension": "unknown", "value": 9}],
            } for _mime, path, _content in media]}, ensure_ascii=False)

        media = lambda _root, _scan, item, _provider: [("image/png", item["path"], b"png")]
        with patch("scripts.data_editor_ai._media_parts", side_effect=media), \
                patch("scripts.data_editor_ai._role_reference", return_value=None), \
                patch("scripts.data_editor_ai._request", side_effect=request), \
                patch("scripts.data_editor_ai.time.sleep") as sleep:
            result = annotate(
                Path("."), scan, ["0", "1", "2"], "openai", "local-key",
                "vision-model", batch_size=2, interval=0.5, retries=1,
            )
        self.assertEqual(calls["count"], 3)
        self.assertEqual(len(result["suggestions"]), 3)
        self.assertEqual(result["errors"], [])
        self.assertTrue(all(item["tags"] == [0] for item in result["suggestions"]))
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [1, 0.5])

    def test_untrusted_suggestions_are_sanitized_and_missing_results_are_reported(self):
        role = {"id": "naiwa", "name": "奶蛙", "tags": {
            "mood": {"0": "平静", "1": "开心"}, "rating": {"0": "普通"}, "extra": {"0": "零"},
        }, "examples": []}
        scan = {"changes": [{"id": str(index), "path": f"{index}.png", "kind": "added", "media_type": "static"}
                            for index in range(2)], "metadata": {"roles": [role]}}
        response = json.dumps({"items": [
            {"path": [], "role_id": "naiwa"},
            {"path": "0.png", "title": None, "role_id": "naiwa", "tags": [
                {"dimension": "mood", "value": True}, {"dimension": "rating", "value": "0"},
                {"dimension": "extra", "value": 0}, {"dimension": [], "value": 0},
            ]},
            {"path": "0.png", "title": "duplicate", "role_id": "naiwa", "tags": []},
        ]})
        with patch.object(data_editor_ai, "_media_parts", return_value=[]), \
                patch.object(data_editor_ai, "_role_reference", return_value=None), \
                patch.object(data_editor_ai, "_request", return_value=response):
            result = annotate(Path("."), scan, ["0", "1"], "openai", " key ", "model", retries=0)
        self.assertEqual(len(result["suggestions"]), 1)
        self.assertEqual(result["suggestions"][0]["tags"], [None, None, 0])
        self.assertEqual(result["suggestions"][0]["title"], "")
        self.assertEqual(result["errors"][0]["paths"], ["1.png"])

        with patch.object(data_editor_ai, "_media_parts", return_value=[]), \
                patch.object(data_editor_ai, "_role_reference", return_value=None), \
                patch.object(data_editor_ai, "_request", side_effect=EditorError("failed with test-secret")):
            result = annotate(Path("."), scan, ["0"], "openai", " test-secret ", "model", retries=0)
        self.assertNotIn("test-secret", result["errors"][0]["error"])


class DataEditorServerTests(unittest.TestCase):
    def test_serve_rejects_data_root_symlink_before_resolving(self):
        with patch.object(Path, "is_symlink", return_value=True), \
                patch.object(Path, "resolve") as resolve, \
                patch.object(data_editor_server, "ThreadingHTTPServer") as server:
            with self.assertRaisesRegex(EditorError, "data 目录不能是符号链接"):
                data_editor_server.serve(Path("data"))
        resolve.assert_not_called()
        server.assert_not_called()

    def test_data_directory_validation_rejects_manifest_symlink(self):
        with patch.object(
            Path, "is_symlink", autospec=True,
            side_effect=lambda path: path.name == "manifest.json",
        ):
            with self.assertRaisesRegex(EditorError, "manifest.json 不能是符号链接"):
                data_editor_server._validate_data_dir(Path("data"))

    def test_data_directory_validation_rejects_descendant_symlink(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary) / "data"
            data_dir.mkdir()
            (data_dir / "manifest.json").write_text("[]", encoding="utf-8")
            linked_path = data_dir / "linked.json"
            with patch.object(Path, "rglob", return_value=[linked_path]), \
                    patch.object(
                        Path, "is_symlink", autospec=True,
                        side_effect=lambda path: path == linked_path,
                    ):
                with self.assertRaisesRegex(EditorError, "data/ 中不允许符号链接"):
                    data_editor_server._validate_data_dir(data_dir)

    def test_local_browser_service_serves_tool_and_rejects_cross_origin_posts(self):
        root = Path(__file__).resolve().parents[1]
        scans = {"scan-info": {"head": "a" * 40}}
        server = ThreadingHTTPServer(
            ("127.0.0.1", 0), create_handler(root, scans, threading.RLock())
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        try:
            self.assertEqual(server.server_address[0], "127.0.0.1")
            with urlopen(base + "/") as response:
                self.assertIn("差异编辑器", response.read().decode("utf-8"))
            with urlopen(base + "/api/project") as response:
                project = json.loads(response.read().decode("utf-8"))
            manifest = json.loads((root / "data" / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual({role["id"] for role in project["roles"]}, {role["id"] for role in manifest})
            with urlopen(base + "/assets/js/editor.js") as response:
                self.assertIn("确认并写入数据", response.read().decode("utf-8"))
            with urlopen(base + "/assets/css/docs.css") as response:
                self.assertEqual(response.status, 200)
            with urlopen(base + "/contribute.html") as response:
                self.assertIn("gitDiagramContent", response.read().decode("utf-8"))

            decisions = [{"id": "0", "selected": True, "info": {"caption": "浏览器传入"}}]
            request = Request(
                base + "/api/apply", data=json.dumps({
                    "scan_id": "scan-info", "decisions": decisions,
                }).encode("utf-8"), method="POST",
                headers={"Content-Type": "application/json", "Origin": base},
            )
            with patch("scripts.data_editor_core.apply_changes", return_value={"written_files": []}) as apply:
                with urlopen(request) as response:
                    self.assertEqual(response.status, 200)
            self.assertEqual(apply.call_args.args[2], decisions)

            request = Request(
                base + "/api/apply", data=b"{}", method="POST",
                headers={"Content-Type": "application/json", "Origin": "https://attacker.example"},
            )
            with self.assertRaises(HTTPError) as denied:
                urlopen(request)
            self.assertEqual(denied.exception.code, 403)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
