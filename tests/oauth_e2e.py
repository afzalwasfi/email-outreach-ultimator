"""OAuth sign-in end-to-end test against a simulated provider (no real Google/Microsoft/Yahoo account is used).

Fake authorize + token endpoints, a fake SMTP and a fake IMAP server that accept XOAUTH2, then the real app code:
PKCE, state check, loopback callback, mailbox creation, token refresh + rotation, concurrent refresh,
revoked grant, reconnect, paste-the-code (oob) mode, token masking and the schema migration.

usage: python tests/oauth_e2e.py
"""
import base64
import hashlib
import json
import os
import shutil
import socketserver
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA = tempfile.mkdtemp(prefix="eou-oauth-")
os.environ["EOU_DATA_DIR"] = DATA
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import api, constants, db, dnscheck, mailer, oauth  # noqa: E402

dnscheck.check_sender_domain = lambda *a, **k: {"domain": "x", "checked_at": time.time()}

FAILED = [0]


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        FAILED[0] += 1


# ---------------------------------------------------------------- fake OAuth provider
STATE = {"challenge": None, "codes": {}, "refreshes": 0, "rt_seq": 1, "user": "afzal.signin@fakeprovider.test"}


def jwt(claims):
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return f"{b({'alg': 'none'})}.{b(claims)}.sig"


class OAuthH(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}
        if u.path != "/authorize":
            return self._json(404, {})
        assert q.get("code_challenge_method") == "S256" and q.get("code_challenge")
        code = "CODE-" + str(len(STATE["codes"]) + 1)
        STATE["codes"][code] = q["code_challenge"]
        STATE["last_auth_query"] = q
        if q["redirect_uri"] == "oob":
            body = f"Your code: {code}".encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        loc = q["redirect_uri"] + "?" + urllib.parse.urlencode({"code": code, "state": q["state"]})
        self.send_response(302)
        self.send_header("Location", loc)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        form = {k: v[-1] for k, v in urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode()).items()}
        if form.get("client_id") != "fake-client":
            return self._json(401, {"error": "invalid_client"})
        if form["grant_type"] == "authorization_code":
            ch = STATE["codes"].pop(form.get("code"), None)
            calc = base64.urlsafe_b64encode(hashlib.sha256(form.get("code_verifier", "").encode()).digest()).decode().rstrip("=")
            if not ch or ch != calc:
                return self._json(400, {"error": "invalid_grant", "error_description": "bad code or PKCE verifier"})
            return self._json(200, {"access_token": "AT-1", "refresh_token": "RT-1", "expires_in": 3600,
                                    "id_token": jwt({"email": STATE["user"], "name": "Afzal Signin"})})
        if form["grant_type"] == "refresh_token":
            time.sleep(0.3)  # widen the race window for the concurrency check
            if form["refresh_token"] == "REVOKED":
                return self._json(400, {"error": "invalid_grant", "error_description": "Token has been revoked."})
            STATE["refreshes"] += 1
            STATE["rt_seq"] += 1
            n = STATE["rt_seq"]
            return self._json(200, {"access_token": f"AT-{n}", "refresh_token": f"RT-{n}", "expires_in": 3600})
        return self._json(400, {"error": "unsupported_grant_type"})


# ---------------------------------------------------------------- fake SMTP / IMAP with XOAUTH2
AUTHS = {"smtp": [], "imap": []}


class SMTPH(socketserver.StreamRequestHandler):
    def handle(self):
        w = lambda s: self.wfile.write((s + "\r\n").encode())
        w("220 fake ready")
        authed = False
        while True:
            line = self.rfile.readline()
            if not line:
                return
            cmd = line.decode().strip()
            up = cmd.upper()
            if up.startswith(("EHLO", "HELO")):
                w("250-fake\r\n250 AUTH XOAUTH2")
            elif up.startswith("AUTH XOAUTH2"):
                raw = base64.b64decode(cmd.split(" ", 2)[2]).decode()
                AUTHS["smtp"].append(raw)
                authed = True
                w("235 2.7.0 Accepted")
            elif up.startswith("MAIL FROM"):
                w("250 OK" if authed else "530 5.7.0 Authentication required")
            elif up.startswith("RCPT TO"):
                w("250 OK")
            elif up == "DATA":
                w("354 go")
                while self.rfile.readline() not in (b".\r\n", b""):
                    pass
                w("250 queued")
            elif up == "QUIT":
                w("221 bye")
                return
            else:
                w("250 OK")


class IMAPH(socketserver.StreamRequestHandler):
    def handle(self):
        w = lambda s: self.wfile.write((s + "\r\n").encode())
        w("* OK IMAP4rev1 fake ready")
        while True:
            line = self.rfile.readline()
            if not line:
                return
            tag, _, rest = line.decode().strip().partition(" ")
            up = rest.upper()
            if up.startswith("CAPABILITY"):
                w("* CAPABILITY IMAP4rev1 AUTH=XOAUTH2")
                w(f"{tag} OK done")
            elif up.startswith("AUTHENTICATE XOAUTH2"):
                w("+ ")
                AUTHS["imap"].append(base64.b64decode(self.rfile.readline().strip()).decode())
                w(f"{tag} OK authenticated")
            elif up.startswith("LOGOUT"):
                w("* BYE")
                w(f"{tag} OK bye")
                return
            else:
                w(f"{tag} OK")


def serve(server_cls, handler):
    srv = server_cls(("127.0.0.1", 0), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def get(url):
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            return r.status, r.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")


def wait_status(flow_id, want=("done", "error"), secs=30):
    end = time.time() + secs
    while time.time() < end:
        st = api.oauth_status({"id": flow_id}, {}, {})
        if st["status"] in want:
            return st
        time.sleep(0.2)
    return st


def main():
    osrv = serve(ThreadingHTTPServer, OAuthH)
    base = f"http://127.0.0.1:{osrv.server_address[1]}"
    smtp = serve(socketserver.ThreadingTCPServer, SMTPH)
    imap = serve(socketserver.ThreadingTCPServer, IMAPH)
    constants.PROVIDER_PRESETS["fakeprov"] = {
        "label": "Fake", "smtp_host": "127.0.0.1", "smtp_port": smtp.server_address[1], "smtp_security": "none",
        "imap_host": "127.0.0.1", "imap_port": imap.server_address[1], "imap_security": "none", "help": ""}
    oauth.PROVIDERS["fake"] = {
        "label": "Fake", "long": "Fake provider", "preset": "fakeprov", "auth_url": base + "/authorize",
        "token_url": base + "/token", "userinfo_url": None, "scope": "mail openid email", "auth_extra": {},
        "refresh_scope": False, "needs_secret": False, "redirect_host": "127.0.0.1", "mode": "loopback",
        "console": "", "setup": []}
    db.conn()

    # --- not configured: clear message, nothing started
    try:
        api.oauth_start({}, {}, {"provider": "fake", "open_browser": False})
        check(False, "unconfigured provider refused")
    except api.ApiError as e:
        check("isn't set up" in str(e), "unconfigured provider gives a clear 'set it up' message")
    check(api.oauth_providers({}, {}, {})["google"]["configured"] is False, "Google shows as not set up by default")

    # --- configure; secret never returned
    api.oauth_save_client({}, {}, {"provider": "google", "client_id": "g-id", "client_secret": "g-secret-123"})
    info = api.oauth_providers({}, {}, {})["google"]
    check(info["configured"] and info["has_secret"] and "g-secret-123" not in json.dumps(info), "client secret saved but never sent to the UI")
    api.oauth_save_client({}, {}, {"provider": "google", "client_id": "g-id", "client_secret": "••••••••"})
    check(oauth.client("google")["client_secret"] == "g-secret-123", "saving with the masked placeholder keeps the secret")
    api.oauth_save_client({}, {}, {"provider": "fake", "client_id": "fake-client"})

    # --- full loopback sign-in
    flow = api.oauth_start({}, {}, {"provider": "fake", "open_browser": False, "daily_limit": 25})
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(flow["url"]).query))
    check(q["code_challenge_method"] == "S256" and q["redirect_uri"].startswith("http://127.0.0.1:"), "PKCE + loopback redirect in the sign-in URL")
    code, body = get(q["redirect_uri"] + "?" + urllib.parse.urlencode({"code": "CODE-x", "state": "wrong-state"}))
    check(code == 400 and "state mismatch" in body, "callback with a forged state rejected")
    check(api.oauth_status({"id": flow["flow_id"]}, {}, {})["status"] == "waiting", "forged callback doesn't end the real sign-in")
    code, body = get(flow["url"])  # follows the provider's redirect back to the app's loopback listener
    check(code == 200 and "signed in" in body.lower(), "browser lands on the 'You're signed in' page")
    st = wait_status(flow["flow_id"])
    check(st["status"] == "done", f"sign-in flow completes ({st.get('status')} {st.get('error')})")
    mb = db.get("mailboxes", st["mailbox_id"])
    check(mb["email"] == STATE["user"] and mb["auth_type"] == "oauth" and mb["oauth_provider"] == "fake", "mailbox created from the signed-in identity")
    check(mb["oauth_refresh"] == "RT-1" and mb["daily_limit"] == 25 and not mb["smtp_pass"], "tokens stored, no password, wizard limits applied")
    check(st["test"]["smtp"] == "ok" and st["test"]["imap"] == "ok", f"post-sign-in connection test ({st['test']})")
    check(any("auth=Bearer AT-1" in a and f"user={STATE['user']}" in a for a in AUTHS["smtp"]), "SMTP authenticated with XOAUTH2 bearer token")
    check(any("auth=Bearer AT-1" in a for a in AUTHS["imap"]), "IMAP authenticated with XOAUTH2 bearer token")
    out = api.get_mailbox({"id": mb["id"]}, {}, {})
    check("oauth_access" not in out and "oauth_refresh" not in out and out["signed_in_with"] == "Fake", "tokens never sent to the UI")
    listed = json.dumps(api.list_mailboxes({}, {}, {}))
    check("AT-1" not in listed and "RT-1" not in listed, "mailbox list contains no tokens")

    # --- expiry -> refresh -> rotated token saved and used
    db.update("mailboxes", mb["id"], {"oauth_expires": 0})
    msg = mailer.build_message(db.get("mailboxes", mb["id"]), "lead@example.org", "Hi", "<p>Hello</p>")
    mailer.send(db.get("mailboxes", mb["id"]), msg)
    mb = db.get("mailboxes", mb["id"])
    check(STATE["refreshes"] == 1 and mb["oauth_access"] == "AT-2" and mb["oauth_refresh"] == "RT-2", "expired token refreshed; rotated refresh token saved")
    check("auth=Bearer AT-2" in AUTHS["smtp"][-1], "send used the refreshed token")

    # --- concurrent refreshes collapse into one
    db.update("mailboxes", mb["id"], {"oauth_expires": 0})
    before = STATE["refreshes"]
    snap = db.get("mailboxes", mb["id"])
    got = []
    ts = [threading.Thread(target=lambda: got.append(oauth.access_token(dict(snap)))) for _ in range(5)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    check(STATE["refreshes"] - before == 1 and len(set(got)) == 1, f"5 simultaneous senders -> 1 refresh ({STATE['refreshes'] - before})")

    # --- revoked grant -> auth error, mailbox flagged for reconnect
    db.update("mailboxes", mb["id"], {"oauth_expires": 0, "oauth_refresh": "REVOKED"})
    try:
        mailer.send(db.get("mailboxes", mb["id"]), msg)
        check(False, "revoked sign-in fails")
    except mailer.SendError as e:
        check(e.kind == "auth", f"revoked sign-in -> 'auth' send error ({e.kind})")
    mb = db.get("mailboxes", mb["id"])
    check(mb["status"] == "error" and "reconnect" in (mb["last_error"] or "").lower(), "mailbox marked 'reconnect needed'")

    # --- reconnect updates the same mailbox
    n_before = db.val("SELECT COUNT(*) FROM mailboxes")
    flow2 = api.oauth_start({}, {}, {"provider": "fake", "open_browser": False, "mailbox_id": mb["id"]})
    get(flow2["url"])
    st2 = wait_status(flow2["flow_id"])
    mb2 = db.get("mailboxes", mb["id"])
    check(st2["status"] == "done" and st2["mailbox_id"] == mb["id"] and db.val("SELECT COUNT(*) FROM mailboxes") == n_before,
          "reconnect reuses the existing mailbox")
    check(mb2["status"] == "active" and not mb2["last_error"] and mb2["oauth_refresh"] == "RT-1", "reconnect clears the error and stores new tokens")

    # --- sign-in server outage during refresh: temporary, mailbox not parked as disconnected, recovers by itself
    good_url = oauth.PROVIDERS["fake"]["token_url"]
    oauth.PROVIDERS["fake"]["token_url"] = "http://127.0.0.1:9/token"
    db.update("mailboxes", mb["id"], {"oauth_expires": 0})
    try:
        mailer.send(db.get("mailboxes", mb["id"]), msg)
        check(False, "refresh outage fails the send")
    except mailer.SendError as e:
        check(e.kind == "temporary" and "auth" not in str(e).lower(), f"sign-in server outage -> 'temporary', not 'auth' ({e.kind}: {e})")
    mbo = db.get("mailboxes", mb["id"])
    check(mbo["status"] == "active" and "auth" not in (mbo["last_error"] or "").lower(), "outage doesn't mark the mailbox disconnected")
    oauth.PROVIDERS["fake"]["token_url"] = good_url
    n_auth = len(AUTHS["smtp"])
    mailer.send(db.get("mailboxes", mb["id"]), msg)
    check(len(AUTHS["smtp"]) == n_auth + 1 and "auth=Bearer AT-" in AUTHS["smtp"][-1], "next send after the outage refreshes and succeeds")

    # --- paste-the-code (oob) mode
    api.oauth_save_client({}, {}, {"provider": "fake", "client_id": "fake-client", "mode": "oob"})
    STATE["user"] = "second.account@fakeprovider.test"
    flow3 = api.oauth_start({}, {}, {"provider": "fake", "open_browser": False})
    check(flow3["mode"] == "oob" and "redirect_uri=oob" in flow3["url"], "oob mode uses redirect_uri=oob")
    _, page = get(flow3["url"])
    code3 = page.split(": ")[-1].strip()
    try:
        api.oauth_code({}, {}, {"flow_id": flow3["flow_id"], "code": "not-the-code"})
        check(False, "wrong pasted code rejected")
    except api.ApiError:
        check(True, "wrong pasted code rejected")
    flow3 = api.oauth_start({}, {}, {"provider": "fake", "open_browser": False})
    _, page = get(flow3["url"])
    api.oauth_code({}, {}, {"flow_id": flow3["flow_id"], "code": page.split(": ")[-1].strip()})
    st3 = wait_status(flow3["flow_id"])
    check(st3["status"] == "done" and db.get("mailboxes", st3["mailbox_id"])["email"] == STATE["user"], "pasted code connects a second account")

    # --- password accounts unchanged
    pw = api.create_mailbox({}, {}, {"name": "Pw", "email": "pw@example.org", "provider": "yahoo", "smtp_host": "smtp.mail.yahoo.com",
                                    "smtp_port": 465, "smtp_security": "ssl", "smtp_pass": "app-pass"})
    check(pw["auth_type"] == "password" and pw["smtp_pass"].startswith("•"), "app-password accounts still work and stay masked")
    check(all(k in constants.PROVIDER_PRESETS for k in ("yahoo", "aol", "icloud", "fastmail", "gmx", "yandex", "proton")), "extra provider presets present")

    # --- schema migration of a 1.0.0 database
    old = Path(DATA) / "old.db"
    real = Path(os.environ.get("LOCALAPPDATA", "")) / "Email Outreach Ultimator" / "ultimator.db"
    if real.exists():  # copy the user's real database with the backup API (safe while the app is running)
        src = sqlite3.connect(f"file:{real}?mode=ro", uri=True)
        dst = sqlite3.connect(old)
        src.backup(dst)
        src.close()
    else:
        dst = sqlite3.connect(old)
        dst.execute("CREATE TABLE mailboxes (id INTEGER PRIMARY KEY, email TEXT, smtp_pass TEXT)")
    n_rows = dst.execute("SELECT COUNT(*) FROM mailboxes").fetchone()[0]
    db._migrate(dst)
    db._migrate(dst)  # idempotent
    cols = {r[1] for r in dst.execute("PRAGMA table_info(mailboxes)")}
    check({"auth_type", "oauth_provider", "oauth_access", "oauth_refresh", "oauth_expires"} <= cols,
          f"{'copy of the installed database' if real.exists() else '1.0.0-style database'} migrates (new columns added)")
    check(dst.execute("SELECT COUNT(*) FROM mailboxes WHERE auth_type='password'").fetchone()[0] == n_rows,
          f"existing mailboxes default to password sign-in ({n_rows} rows kept)")
    dst.close()

    print(f"\n{FAILED[0]} failure(s).")
    for s in (osrv, smtp, imap):
        s.shutdown()
    db.conn().close()
    shutil.rmtree(DATA, ignore_errors=True)
    return 1 if FAILED[0] else 0


if __name__ == "__main__":
    sys.exit(main())
