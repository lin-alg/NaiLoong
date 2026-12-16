"""Loopback-only HTTP service for the zero-dependency browser data editor."""

from __future__ import annotations

import json
import mimetypes
import secrets
import re
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from urllib.parse import parse_qs, urlencode, urlsplit

try:
    from .data_editor_ai import annotate
    from .data_editor_core import EditorError, git, project_metadata, scan_image_branch, with_baseline
    from .meme_hash import MAX_IMAGE_BYTES, BotError, ImageTooLargeError, validate_image_payload
    from .validate_data import _loads_strict, validate_data
except ImportError:
    from data_editor_ai import annotate
    from data_editor_core import EditorError, git, project_metadata, scan_image_branch, with_baseline
    from meme_hash import MAX_IMAGE_BYTES, BotError, ImageTooLargeError, validate_image_payload
    from validate_data import _loads_strict, validate_data


TOOL_DIR = Path(__file__).resolve().parent.parent / "tools" / "data-editor"
SHA1 = re.compile(r"[0-9a-f]{40}\Z", re.IGNORECASE)
RASTER_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".apng"}
ROOT_STATIC = {
    "contribute.html", "docs.html", "assets/css/style.css", "assets/css/contribute.css", "assets/css/docs.css",
    "assets/js/contribute.js", "assets/js/docs.js", "assets/js/md.js",
    "assets/icons/favicon.svg", "assets/placeholders/naiwa_laugh.gif",
}


def create_handler(root: Path, scans: dict, lock: threading.RLock, session_token: str | None = None):
    root = root.resolve()

    class Handler(BaseHTTPRequestHandler):
        server_version = "NaiLoongDataEditor/1"

        def log_message(self, _format, *_args):
            return

        def send_json(self, status: int, value: dict):
            body = json.dumps(value, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.security_headers()
            self.end_headers()
            self.wfile.write(body)

        def request_json(self):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError as exc:
                raise EditorError("请求长度无效。") from exc
            if length < 0 or length > 24 * 1024 * 1024:
                raise EditorError("请求超过本地工具允许的大小。")
            try:
                return _loads_strict(self.rfile.read(length).decode("utf-8"))
            except (UnicodeError, ValueError) as exc:
                raise EditorError("请求 JSON 格式无效。") from exc

        def same_origin(self):
            host = self.headers.get("Host", "")
            if host != self.server.server_address[0] + ":" + str(self.server.server_address[1]):
                return False
            origin = self.headers.get("Origin")
            return not origin or origin == f"http://{host}"

        def has_token(self):
            if session_token is None:
                return True
            supplied = self.headers.get("X-NaiLoong-Editor-Token", "")
            return bool(supplied) and secrets.compare_digest(supplied, session_token)

        def authorized(self):
            return self.same_origin() and self.has_token()

        def authorized_image(self, parsed):
            if session_token is None:
                return self.same_origin()
            supplied = parse_qs(parsed.query).get("token", [""])[0]
            return self.same_origin() and bool(supplied) and secrets.compare_digest(supplied, session_token)

        def with_session_token(self, url):
            if not session_token or not isinstance(url, str) or not url:
                return url
            separator = "&" if "?" in url else "?"
            return url + separator + urlencode({"token": session_token})

        def security_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Referrer-Policy", "no-referrer")

        def do_GET(self):
            parsed = urlsplit(self.path)
            injected_token = None
            if parsed.path in {"/", "/index.html"}:
                supplied = parse_qs(parsed.query).get("token", [""])[0]
                if supplied:
                    if not session_token or not secrets.compare_digest(supplied, session_token):
                        self.send_error(403, "本地编辑器会话无效，请使用启动时打印的地址。")
                        return
                    injected_token = supplied
                relative = "index.html"
            elif parsed.path == "/api/project":
                if not self.authorized():
                    self.send_error(403)
                    return
                try:
                    result = project_metadata(root)
                    try:
                        result["work_branch"] = git(root, "branch", "--show-current")
                        result["image_head"] = git(root, "rev-parse", "refs/heads/image")
                    except EditorError:
                        result["image_head"] = ""
                    self.send_json(200, result)
                except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
                    self.send_json(400, {"error": str(exc)})
                return
            if parsed.path == "/api/image":
                if not self.authorized_image(parsed):
                    self.send_error(403)
                    return
                query = parse_qs(parsed.query)
                path = query.get("path", [""])[0]
                ref = query.get("ref", [""])[0]
                if not ref:
                    try:
                        ref = git(root, "rev-parse", "HEAD")
                    except EditorError as exc:
                        self.send_json(400, {"error": str(exc)})
                        return
                posix_path = PurePosixPath(path)
                if (not SHA1.fullmatch(ref) or not path or "\\" in path or ".." in posix_path.parts
                        or not path.startswith("assets/memes/") or posix_path.suffix.lower() not in RASTER_EXTENSIONS):
                    self.send_json(400, {"error": "图片路径无效。"})
                    return
                try:
                    blob_size = int(git(root, "cat-file", "-s", f"{ref}:{posix_path.as_posix()}"))
                except (EditorError, ValueError):
                    self.send_error(404)
                    return
                if blob_size > MAX_IMAGE_BYTES:
                    self.send_json(400, {"error": "图片超过 5 MB 上限。"})
                    return
                try:
                    content = git(root, "show", f"{ref}:{posix_path.as_posix()}", binary=True)
                except EditorError:
                    self.send_error(404)
                    return
                mime = "image/apng" if posix_path.suffix.lower() == ".apng" else (
                    mimetypes.guess_type(path)[0] or "application/octet-stream"
                )
                try:
                    validate_image_payload(content, mime)
                except (BotError, ImageTooLargeError) as exc:
                    self.send_json(400, {"error": str(exc)})
                    return
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(content)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Security-Policy", "sandbox; default-src 'none'")
                self.security_headers()
                self.end_headers()
                self.wfile.write(content)
                return
            relative = "index.html" if parsed.path in {"/", ""} else parsed.path.lstrip("/")
            relative_parts = PurePosixPath(relative).parts
            if ".." in relative_parts or "\\" in relative or relative.startswith("\\"):
                self.send_error(404)
                return
            if relative in {"assets/css/style.css", "assets/js/editor.js"}:
                target = root / relative
            elif relative in ROOT_STATIC or relative.startswith("docs/") or relative == "CONTRIBUTING.md":
                if relative.startswith("docs/") and not (
                    relative.endswith(".md") or relative.startswith("docs/images/") and relative.endswith(".png")
                ):
                    self.send_error(404)
                    return
                target = root / relative
            else:
                target = TOOL_DIR / relative
            target = target.resolve()
            try:
                target.relative_to(root if relative in ROOT_STATIC or relative.startswith("docs/")
                                   or relative in {"CONTRIBUTING.md", "assets/css/style.css", "assets/js/editor.js"}
                                   else TOOL_DIR.resolve())
            except ValueError:
                self.send_error(404)
                return
            if not target.is_file():
                self.send_error(404)
                return
            content = target.read_bytes()
            if relative == "index.html" and injected_token:
                text = content.decode("utf-8")
                token_meta = '<meta name="nai-editor-token" content="' + injected_token + '">\n'
                text = text.replace("</head>", token_meta + "</head>")
                content = text.encode("utf-8")
            mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if mime in {"text/html", "text/css", "application/javascript", "text/javascript"}:
                mime += "; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.security_headers()
            self.end_headers()
            self.wfile.write(content)

        def do_POST(self):
            if not self.authorized():
                self.send_json(403, {"error": "本地工具只接受本站页面发出的请求。"})
                return
            try:
                body = self.request_json()
                if not isinstance(body, dict):
                    raise EditorError("请求格式无效。")
                if self.path == "/api/scan":
                    result = with_baseline(root, scan_image_branch(root, body.get("commit_count", 1)))
                    token = secrets.token_urlsafe(24)
                    with lock:
                        scans[token] = result
                        if len(scans) > 8:
                            scans.pop(next(iter(scans)))
                    public = {key: value for key, value in result.items() if key != "baseline"}
                    public["scan_id"] = token
                    for item in public.get("changes", []):
                        for key in ("preview", "old_preview"):
                            if isinstance(item.get(key), str):
                                item[key] = self.with_session_token(item[key])
                    self.send_json(200, public)
                    return
                scan_id = str(body.get("scan_id", ""))
                with lock:
                    scan = scans.get(scan_id)
                if scan is None:
                    raise EditorError("扫描已过期，请重新扫描。")
                if self.path == "/api/annotate":
                    result = annotate(
                        root, scan, body.get("item_ids", []), body.get("provider", ""),
                        body.get("api_key", ""), body.get("model", ""),
                        body.get("batch_size", 4), body.get("interval", 1), body.get("retries", 2),
                    )
                    self.send_json(200, result)
                    return
                if self.path == "/api/apply":
                    with lock:
                        result = _apply_locked(root, scan, body.get("decisions", []))
                        scans.pop(scan_id, None)
                    self.send_json(200, {"result": result, "validation": "passed"})
                    return
                self.send_json(404, {"error": "未知的本地 API。"})
            except (EditorError, OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
                self.send_json(400, {"error": str(exc)})

    return Handler


def _apply_locked(root: Path, scan: dict, decisions: list):
    try:
        from .data_editor_core import apply_changes
    except ImportError:
        from data_editor_core import apply_changes
    if not isinstance(decisions, list):
        raise EditorError("变更列表格式无效。")
    return apply_changes(root, scan, decisions)


def _validate_data_dir(data_dir: Path) -> Path:
    data_dir = data_dir.expanduser()
    if data_dir.is_symlink():
        raise EditorError("data 目录不能是符号链接。")
    manifest_path = data_dir / "manifest.json"
    if manifest_path.is_symlink():
        raise EditorError("data/manifest.json 不能是符号链接。")
    if data_dir.name != "data" or not data_dir.is_dir() or not manifest_path.is_file():
        raise EditorError("数据目录中没有 manifest.json，请传入仓库的 data 文件夹。")
    if any(path.is_symlink() for path in data_dir.rglob("*")):
        raise EditorError("data/ 中不允许符号链接。")
    return data_dir.resolve()


def serve(data_dir: Path, port: int = 8765, open_browser: bool = True) -> int:
    data_dir = _validate_data_dir(data_dir)
    root = data_dir.parent
    scans = {}
    lock = threading.RLock()
    session_token = secrets.token_urlsafe(32)
    Handler = create_handler(root, scans, lock, session_token)
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = False
    url = f"http://127.0.0.1:{server.server_address[1]}/?token={session_token}"
    print(f"奶-hub 数据编辑器：{url}")
    print("仅监听本机；按 Ctrl+C 关闭。API 密钥不会保存到磁盘。")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


def main(argv=None) -> int:
    argv = argv or sys.argv[1:]
    data_dir = Path(argv[0]) if argv else Path("data")
    try:
        return serve(data_dir)
    except (EditorError, OSError) as exc:
        print(f"无法启动浏览器编辑器：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
