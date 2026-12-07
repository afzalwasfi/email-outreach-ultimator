"""Local HTTP server: serves the UI, the JSON API, and open/click/unsubscribe tracking endpoints."""
import json
import mimetypes
import socket
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

from . import api, paths
from .engine import ENGINE

PIXEL = bytes.fromhex("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b")
SESSION_TOKEN = None  # set by main; required on /api calls so other local apps/websites can't drive the API


class Handler(BaseHTTPRequestHandler):
    server_version = "EOU/1.0"
    ALLOW_TRACKING = False

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body: bytes, ctype="application/json", headers=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, api.to_json(obj).encode())

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_DELETE(self):
        self._handle("DELETE")

    def _handle(self, method):
        u = urlparse(self.path)
        path = u.path
        query = {k: v[-1] for k, v in parse_qs(u.query).items()}
        try:
            if path == "/health":
                return self._json(200, {"ok": True, "app": paths.APP_NAME, "version": paths.APP_VERSION})
            if self.ALLOW_TRACKING and path.startswith("/t/o/"):
                ENGINE.on_open(path[5:].split(".")[0])
                return self._send(200, PIXEL, "image/gif")
            if self.ALLOW_TRACKING and path.startswith("/t/c/"):
                url = query.get("u") or ""
                if not ENGINE.on_click(path[5:], url):
                    return self._send(404, b"Link not found", "text/plain")
                if not url.startswith(("http://", "https://", "mailto:")):
                    url = "https://" + url.lstrip("/")
                return self._send(302, b"", "text/plain", {"Location": url})
            if self.ALLOW_TRACKING and path.startswith("/u/"):
                ok = ENGINE.on_unsubscribe(path[3:])
                msg = "You have been unsubscribed and won't receive further emails." if ok else "This link is no longer valid."
                html = f"<!DOCTYPE html><html><body style='font-family:sans-serif;padding:40px'><h3>{msg}</h3></body></html>"
                return self._send(200, html.encode(), "text/html; charset=utf-8")
            if path.startswith("/api/"):
                if SESSION_TOKEN and self.headers.get("X-EOU-Token") != SESSION_TOKEN:
                    return self._json(403, {"error": "Forbidden"})
                body = {}
                n = int(self.headers.get("Content-Length") or 0)
                if n:
                    body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                try:
                    return self._json(200, api.dispatch(method, path, query, body))
                except api.ApiError as e:
                    return self._json(e.status, {"error": str(e)})
            return self._static(path)
        except (ConnectionAbortedError, BrokenPipeError):
            pass
        except Exception as e:
            traceback.print_exc()
            try:
                self._json(500, {"error": f"{e.__class__.__name__}: {e}"})
            except Exception:
                pass

    def _static(self, path):
        root = paths.web_dir().resolve()
        rel = unquote(path).lstrip("/") or "index.html"
        f = (root / rel).resolve()
        if root not in f.parents and f != root or not f.is_file():
            f = root / "index.html"
        data = f.read_bytes()
        if f.name == "index.html" and SESSION_TOKEN:
            data = data.replace(b"__EOU_TOKEN__", SESSION_TOKEN.encode())
        ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        self._send(200, data, ctype)


class TrackingHandler(Handler):
    """Public-facing listener: ONLY open/click/unsubscribe endpoints. Safe to expose through a tunnel."""
    ALLOW_TRACKING = True

    def _handle(self, method):
        path = urlparse(self.path).path
        if method == "GET" and (path.startswith(("/t/o/", "/t/c/", "/u/")) or path == "/health"):
            return super()._handle(method)
        self._send(404, b"Not found", "text/plain")


def start_tracking(port):
    srv = ThreadingHTTPServer(("127.0.0.1", port), TrackingHandler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, name="tracking", daemon=True).start()
    return srv


TRACKING_PORT = None


def free_port(preferred=47821):
    for port in [preferred] + list(range(preferred + 1, preferred + 30)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start(port):
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("text/css", ".css")
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, name="http", daemon=True).start()
    return srv
