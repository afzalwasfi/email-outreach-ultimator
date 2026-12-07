"""OAuth 2.0 sign-in for mailboxes (Google, Microsoft, Yahoo) and XOAUTH2 for SMTP / IMAP.

Desktop "installed app" flow: authorization code + PKCE, opened in the user's normal browser (Google refuses
sign-in inside embedded web views), redirected back to a one-shot listener on the loopback interface. Providers
that can't redirect to localhost can use the "paste the code" (oob) mode instead.

Each provider needs a client ID registered by whoever distributes the app (Settings > Sign-in apps, or an
oauth_clients.json next to the program). Nothing here works until that is configured.
"""
import base64
import hashlib
import html
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import db, paths

PROVIDERS = {
    "google": {
        "label": "Google", "long": "Gmail / Google Workspace", "preset": "gmail",
        "auth_url": "https://accounts.google.com/o/oauth2/v2/auth",
        "token_url": "https://oauth2.googleapis.com/token",
        "userinfo_url": "https://openidconnect.googleapis.com/v1/userinfo",
        "scope": "https://mail.google.com/ openid email profile",
        "auth_extra": {"access_type": "offline", "prompt": "consent"},
        "refresh_scope": False, "needs_secret": True, "redirect_host": "127.0.0.1", "mode": "loopback",
        "console": "https://console.cloud.google.com/apis/credentials",
        "setup": [
            "Open Google Cloud Console > APIs & Services and create (or pick) a project.",
            "OAuth consent screen: choose External, fill in the app name, and add the scope https://mail.google.com/.",
            "While the app is in 'Testing', add each Gmail address you will connect as a Test user. "
            "Google expires sign-ins of Testing apps after about 7 days - publish the app to stop that.",
            "Credentials > Create credentials > OAuth client ID > Application type: Desktop app.",
            "Copy the Client ID and Client secret into the boxes here.",
        ],
    },
    "microsoft": {
        "label": "Microsoft", "long": "Outlook.com / Hotmail / Microsoft 365", "preset": "outlook",
        "auth_url": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        "token_url": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        "userinfo_url": None,
        "scope": "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send "
                 "offline_access openid email profile",
        "auth_extra": {"prompt": "select_account"},
        "refresh_scope": True, "needs_secret": False, "redirect_host": "localhost", "mode": "loopback",
        "console": "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
        "setup": [
            "Open Microsoft Entra admin center > App registrations > New registration.",
            "Supported account types: 'Accounts in any organizational directory and personal Microsoft accounts'.",
            "Redirect URI: platform 'Public client/native (mobile & desktop)', value http://localhost",
            "Authentication: set 'Allow public client flows' to Yes.",
            "API permissions > Add a permission > Microsoft Graph > Delegated permissions: offline_access, openid, "
            "email, profile, IMAP.AccessAsUser.All and SMTP.Send.",
            "Copy the Application (client) ID here. No client secret is needed.",
            "Microsoft 365 work mailboxes also need 'Authenticated SMTP' enabled by their admin to send.",
        ],
    },
    "yahoo": {
        "label": "Yahoo", "long": "Yahoo Mail", "preset": "yahoo",
        "auth_url": "https://api.login.yahoo.com/oauth2/request_auth",
        "token_url": "https://api.login.yahoo.com/oauth2/get_token",
        "userinfo_url": "https://api.login.yahoo.com/openid/v1/userinfo",
        "scope": "openid mail-w",
        "auth_extra": {},
        "refresh_scope": False, "needs_secret": True, "redirect_host": "127.0.0.1", "mode": "oob",
        "console": "https://developer.yahoo.com/apps/",
        "setup": [
            "Yahoo only gives Mail access to approved apps: request it on Yahoo's Developer Access page first.",
            "Create an app at developer.yahoo.com/apps with the Mail (Read/Write) permission.",
            "Redirect URI: try 'oob' (you'll paste a code back into this app). If Yahoo won't accept it, register "
            "http://127.0.0.1 and switch the mode below to browser redirect.",
            "Copy the Client ID and Client secret here.",
            "Until then, connect Yahoo with an app password - it works without any setup.",
        ],
    },
}

FLOW_TIMEOUT = 600
_flows = {}
_flows_lock = threading.Lock()
_mb_locks = {}
_mb_locks_lock = threading.Lock()


class OAuthError(Exception):
    def __init__(self, msg, reauth=False):
        super().__init__(msg)
        self.reauth = reauth


# ------------------------------------------------------------------ client configuration
def _bundled_clients():
    import sys
    from pathlib import Path
    dirs = [paths.data_dir(), paths.resource_dir()]
    if getattr(sys, "frozen", False):
        dirs.insert(1, Path(sys.executable).resolve().parent)  # next to EmailOutreachUltimator.exe
    for d in dirs:
        f = d / "oauth_clients.json"
        try:
            if f.exists():
                return json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def client(provider: str) -> dict:
    """Merged client config: bundled oauth_clients.json, overridden by Settings."""
    out = dict(_bundled_clients().get(provider) or {})
    for k, v in ((db.get_setting("oauth_clients", {}) or {}).get(provider) or {}).items():
        if v not in (None, ""):
            out[k] = v
    return out


def configured(provider: str) -> bool:
    c, p = client(provider), PROVIDERS[provider]
    return bool(c.get("client_id")) and (bool(c.get("client_secret")) or not p["needs_secret"])


def public_info():
    """Provider list for the UI: never includes secrets."""
    out = {}
    for k, p in PROVIDERS.items():
        c = client(k)
        out[k] = {"label": p["label"], "long": p["long"], "preset": p["preset"], "configured": configured(k),
                  "needs_secret": p["needs_secret"], "setup": p["setup"], "console": p["console"],
                  "client_id": c.get("client_id", ""), "has_secret": bool(c.get("client_secret")),
                  "mode": c.get("mode") or p["mode"], "redirect_uri": c.get("redirect_uri", "")}
    return out


# ------------------------------------------------------------------ helpers
def _post_form(url, data, timeout=20):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method="POST",
                                 headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read() or b"{}")
        except ValueError:
            body = {}
        err = body.get("error") or f"HTTP {e.code}"
        desc = body.get("error_description") or ""
        raise OAuthError(f"{err}: {desc}".strip(": ")[:300], reauth=err in ("invalid_grant", "unauthorized_client",
                                                                             "invalid_client", "interaction_required"))
    except (urllib.error.URLError, OSError) as e:
        raise OAuthError(f"Could not reach the sign-in server: {e}")


def _jwt_claims(token):
    try:
        part = token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    except Exception:
        return {}


def _identity(provider, tok):
    """(email, name) of the signed-in account, from the id_token or the userinfo endpoint."""
    claims = _jwt_claims(tok.get("id_token") or "")
    email = claims.get("email") or claims.get("preferred_username") or ""
    name = claims.get("name") or ""
    url = PROVIDERS[provider].get("userinfo_url")
    if (not email or "@" not in email) and url and tok.get("access_token"):
        try:
            req = urllib.request.Request(url, headers={"Authorization": f"Bearer {tok['access_token']}"})
            with urllib.request.urlopen(req, timeout=15) as r:
                info = json.loads(r.read() or b"{}")
            email = info.get("email") or email
            name = name or info.get("name") or ""
        except Exception:
            pass
    return (email or "").strip().lower(), name


def xoauth2(user, token) -> str:
    return f"user={user}\x01auth=Bearer {token}\x01\x01"


def _mb_lock(mid):
    with _mb_locks_lock:
        return _mb_locks.setdefault(mid, threading.Lock())


# ------------------------------------------------------------------ tokens
def access_token(mb: dict) -> str:
    """A valid access token for an OAuth mailbox, refreshing (and saving a rotated refresh token) if needed.
    Raises OAuthError(reauth=True) when the user has to sign in again."""
    with _mb_lock(mb["id"]):
        cur = db.get("mailboxes", mb["id"]) or mb  # re-read: another thread may have refreshed already
        if cur.get("oauth_access") and float(cur.get("oauth_expires") or 0) > time.time() + 120:
            return cur["oauth_access"]
        provider = cur.get("oauth_provider")
        if provider not in PROVIDERS:
            raise OAuthError("Unknown sign-in provider for this account", reauth=True)
        if not cur.get("oauth_refresh"):
            raise OAuthError("Sign-in expired. Reconnect this account.", reauth=True)
        c, p = client(provider), PROVIDERS[provider]
        if not c.get("client_id"):
            raise OAuthError(f"{p['label']} sign-in isn't configured (Settings > Sign-in apps)", reauth=True)
        data = {"grant_type": "refresh_token", "refresh_token": cur["oauth_refresh"], "client_id": c["client_id"]}
        if c.get("client_secret"):
            data["client_secret"] = c["client_secret"]
        if p["refresh_scope"]:
            data["scope"] = p["scope"]
        try:
            tok = _post_form(p["token_url"], data)
        except OAuthError as e:
            if e.reauth:
                db.update("mailboxes", cur["id"], {"status": "error",
                                                   "last_error": f"Authentication failed: sign-in expired or revoked - reconnect ({e})"[:300]})
            raise
        upd = {"oauth_access": tok["access_token"], "oauth_expires": time.time() + int(tok.get("expires_in") or 3600)}
        if tok.get("refresh_token"):
            upd["oauth_refresh"] = tok["refresh_token"]
        db.update("mailboxes", cur["id"], upd)
        mb.update(upd)
        return tok["access_token"]


# ------------------------------------------------------------------ sign-in flow
def _page(title, text, ok=True):
    color = "#e10e20"
    return (f"<!DOCTYPE html><html><head><meta charset='utf-8'><title>{html.escape(paths.APP_NAME)}</title></head>"
            f"<body style='margin:0;font-family:Segoe UI,sans-serif;background:#0b0b0d;color:#fff;display:grid;"
            f"place-items:center;height:100vh'><div style='max-width:520px;text-align:center;padding:32px;"
            f"border-top:4px solid {color};background:#16161a;border-radius:14px'>"
            f"<div style='font-size:42px'>{'&#10003;' if ok else '&#10007;'}</div><h2>{html.escape(title)}</h2>"
            f"<p style='color:#b5b5bd'>{html.escape(text)}</p><p style='color:#777;font-size:13px'>"
            f"{html.escape(paths.APP_NAME)} by {html.escape(paths.APP_AUTHOR)}</p></div></body></html>").encode()


def _make_listener(flow_id, host):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            qs = {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}
            if u.path not in ("/", "/callback") or not (qs.get("code") or qs.get("error")):
                self.send_response(404)
                self.end_headers()
                return
            ok, msg = _callback(flow_id, qs)
            body = _page("You're signed in" if ok else "Sign-in didn't finish",
                         "You can close this tab and go back to Email Outreach Ultimator." if ok else msg, ok)
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    servers = []
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    servers.append(srv)
    port = srv.server_address[1]
    if host == "localhost":  # browsers may resolve localhost to ::1 first
        try:
            import socket

            class V6(ThreadingHTTPServer):
                address_family = socket.AF_INET6
            servers.append(V6(("::1", port), H))
        except OSError:
            pass
    for s in servers:
        s.daemon_threads = True
        threading.Thread(target=s.serve_forever, name="oauth-callback", daemon=True).start()
    return servers, port


def _close(flow):
    for s in flow.pop("servers", []) or []:
        threading.Thread(target=s.shutdown, daemon=True).start()


def start(provider, email_hint="", name="", mailbox_id=None, open_browser=True, settings=None):
    if provider not in PROVIDERS:
        raise OAuthError("Unknown provider")
    p, c = PROVIDERS[provider], client(provider)
    if not configured(provider):
        raise OAuthError(f"{p['label']} sign-in isn't set up yet. Add your {p['label']} OAuth client in "
                         f"Settings > Sign-in apps, or connect with an app password instead.")
    _expire_old()
    flow_id = secrets.token_urlsafe(12)
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(24)
    mode = c.get("mode") or p["mode"]
    flow = {"id": flow_id, "provider": provider, "state": state, "verifier": verifier, "status": "waiting",
            "email_hint": (email_hint or "").strip().lower(), "name": name or "", "mailbox_id": mailbox_id,
            "settings": settings or {}, "created": time.time(), "mode": mode, "error": None, "result": None}
    if mode == "oob":
        flow["redirect_uri"] = c.get("redirect_uri") or "oob"
    else:
        host = c.get("redirect_host") or p["redirect_host"]
        servers, port = _make_listener(flow_id, host)
        flow["servers"] = servers
        flow["redirect_uri"] = f"http://{host}:{port}"
    params = {"client_id": c["client_id"], "response_type": "code", "redirect_uri": flow["redirect_uri"],
              "scope": p["scope"], "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
              **p["auth_extra"]}
    if flow["email_hint"]:
        params["login_hint"] = flow["email_hint"]
    url = (c.get("auth_url") or p["auth_url"]) + "?" + urllib.parse.urlencode(params)
    flow["url"] = url
    with _flows_lock:
        _flows[flow_id] = flow
    if open_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    return {"flow_id": flow_id, "url": url, "mode": mode}


def _expire_old():
    now = time.time()
    with _flows_lock:
        for fid, f in list(_flows.items()):
            if now - f["created"] > FLOW_TIMEOUT:
                if f["status"] == "waiting":
                    f["status"], f["error"] = "error", "Sign-in timed out. Please try again."
                _close(f)
            if now - f["created"] > FLOW_TIMEOUT * 3:
                _flows.pop(fid, None)


def _callback(flow_id, qs):
    with _flows_lock:
        flow = _flows.get(flow_id)
    if not flow or flow["status"] != "waiting":
        return False, "This sign-in link has expired. Start again from the app."
    if not secrets.compare_digest(qs.get("state") or "", flow["state"]):
        return False, "Security check failed (state mismatch). Start again from the app."
    if qs.get("error"):
        flow["status"], flow["error"] = "error", f"{qs.get('error')}: {qs.get('error_description') or 'sign-in cancelled'}"
        _close(flow)
        return False, flow["error"]
    try:
        _exchange(flow, qs["code"])
        return True, ""
    except OAuthError as e:
        flow["status"], flow["error"] = "error", str(e)
        return False, str(e)
    finally:
        _close(flow)


def complete_with_code(flow_id, code):
    """For 'paste the code' (oob) mode."""
    with _flows_lock:
        flow = _flows.get(flow_id)
    if not flow or flow["status"] != "waiting":
        raise OAuthError("This sign-in has expired. Start again.")
    code = (code or "").strip()
    if "code=" in code:  # user pasted the whole redirect URL
        code = urllib.parse.parse_qs(urllib.parse.urlparse(code).query).get("code", [code])[-1]
    try:
        _exchange(flow, code)
    except OAuthError as e:
        flow["status"], flow["error"] = "error", str(e)
        raise
    return status(flow_id)


def _exchange(flow, code):
    provider = flow["provider"]
    p, c = PROVIDERS[provider], client(provider)
    data = {"grant_type": "authorization_code", "code": code, "redirect_uri": flow["redirect_uri"],
            "client_id": c["client_id"], "code_verifier": flow["verifier"]}
    if c.get("client_secret"):
        data["client_secret"] = c["client_secret"]
    tok = _post_form(c.get("token_url") or p["token_url"], data)
    if not tok.get("access_token"):
        raise OAuthError("The provider didn't return an access token")
    if not tok.get("refresh_token"):
        raise OAuthError("The provider didn't return a refresh token, so the account can't stay connected. "
                         "Remove this app's access in your account security settings and sign in again.")
    email, name = _identity(provider, tok)
    email = email or flow["email_hint"]
    if not email or "@" not in email:
        raise OAuthError("Couldn't tell which email address you signed in with. Type it in and try again.")
    flow["status"] = "testing"
    mid = save_mailbox(provider, email, name or flow["name"], tok, flow.get("mailbox_id"), flow.get("settings"))
    flow["mailbox_id"] = mid
    flow["note"] = (f"Signed in as {email} (not {flow['email_hint']})."
                    if flow["email_hint"] and flow["email_hint"] != email else "")
    threading.Thread(target=_test_after, args=(flow,), daemon=True).start()


def save_mailbox(provider, email, name, tok, mailbox_id=None, settings=None):
    from .constants import DEFAULT_WARMUP, PROVIDER_PRESETS
    p = PROVIDERS[provider]
    preset = dict(PROVIDER_PRESETS[p["preset"]])
    if provider == "microsoft":
        preset.update(outlook_hosts(email))
    upd = {"auth_type": "oauth", "oauth_provider": provider, "oauth_access": tok["access_token"],
           "oauth_refresh": tok["refresh_token"], "oauth_expires": time.time() + int(tok.get("expires_in") or 3600),
           "status": "active", "last_error": None}
    existing = db.one("SELECT * FROM mailboxes WHERE id=?", (mailbox_id,)) if mailbox_id else None
    existing = existing or db.one("SELECT * FROM mailboxes WHERE lower(email)=?", (email,))
    if existing:  # reconnect: keep its settings, replace credentials
        db.update("mailboxes", existing["id"], upd)
        return existing["id"]
    d = {"name": name or email.split("@")[0], "email": email, "provider": p["preset"],
         "smtp_user": email, "imap_user": email, "smtp_pass": "", "imap_pass": "",
         **{k: preset[k] for k in ("smtp_host", "smtp_port", "smtp_security", "imap_host", "imap_port", "imap_security")},
         "warmup": DEFAULT_WARMUP, "created_at": time.time(), **upd}
    for k in ("daily_limit", "min_gap"):
        if (settings or {}).get(k) not in (None, ""):
            d[k] = int(settings[k])
    return db.insert("mailboxes", d)


CONSUMER_MS = ("outlook.", "hotmail.", "live.", "msn.com", "passport.com")


def outlook_hosts(email):
    dom = email.split("@")[-1].lower()
    if dom.startswith(CONSUMER_MS) or dom in ("msn.com", "passport.com"):
        return {"smtp_host": "smtp-mail.outlook.com", "smtp_port": 587, "smtp_security": "starttls",
                "imap_host": "outlook.office365.com", "imap_port": 993, "imap_security": "ssl"}
    return {"smtp_host": "smtp.office365.com", "smtp_port": 587, "smtp_security": "starttls",
            "imap_host": "outlook.office365.com", "imap_port": 993, "imap_security": "ssl"}


def _test_after(flow):
    from . import mailer
    try:
        flow["test"] = mailer.test_connection(db.get("mailboxes", flow["mailbox_id"]))
    except Exception as e:
        flow["test"] = {"smtp": f"error: {e}", "imap": None}
    flow["status"] = "done"


def status(flow_id):
    _expire_old()
    with _flows_lock:
        f = _flows.get(flow_id)
    if not f:
        return {"status": "error", "error": "Sign-in not found or expired."}
    return {k: f.get(k) for k in ("status", "error", "mailbox_id", "test", "note", "mode", "url", "provider")}


def cancel(flow_id):
    with _flows_lock:
        f = _flows.pop(flow_id, None)
    if f:
        _close(f)
    return {"ok": True}
