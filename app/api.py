"""JSON API used by the web UI. Each handler gets (params, query, body) and returns a JSON-able object."""
import csv
import io
import json
import re
import threading
import time
from zoneinfo import available_timezones

from . import ai, db, dnscheck, events, mailer, metrics, oauth, paths, render
from .constants import (DEFAULT_CAMPAIGN_SETTINGS, DEFAULT_SCHEDULE, DEFAULT_WARMUP, LEAD_CATEGORIES,
                        POSITIVE_CATEGORIES, PROVIDER_PRESETS, WEBHOOK_EVENTS)
from .engine import (ENGINE, campaign_mailbox_ids, campaign_schedule, csettings, sent_today, set_campaign_status, slot_minutes,
                     steps_for, upcoming_slots)

ROUTES = []


class ApiError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def route(method, pattern):
    rx = re.compile("^" + re.sub(r":(\w+)", r"(?P<\1>[^/]+)", pattern) + "$")

    def deco(fn):
        ROUTES.append((method, rx, fn))
        return fn
    return deco


def dispatch(method, path, query, body):
    for m, rx, fn in ROUTES:
        if m != method:
            continue
        mt = rx.match(path)
        if mt:
            params = {k: (int(v) if v.isdigit() else v) for k, v in mt.groupdict().items()}
            return fn(params, query, body or {})
    raise ApiError("Not found", 404)


def need(obj, what="Item"):
    if not obj:
        raise ApiError(f"{what} not found", 404)
    return obj


def qint(query, key, default=None):
    v = query.get(key)
    try:
        return int(v) if v not in (None, "") else default
    except ValueError:
        return default


# ================================================================== meta / settings
_TZS = None


@route("GET", "/api/meta")
def meta(p, q, b):
    global _TZS
    if _TZS is None:
        _TZS = sorted(t for t in available_timezones() if "/" in t and not t.startswith(("Etc/", "SystemV/", "posix/", "right/"))) + ["UTC"]
    return {"name": paths.APP_NAME, "version": paths.APP_VERSION, "author": paths.APP_AUTHOR,
            "categories": LEAD_CATEGORIES, "positive_categories": sorted(POSITIVE_CATEGORIES),
            "webhook_events": WEBHOOK_EVENTS, "timezones": _TZS, "providers": PROVIDER_PRESETS,
            "default_settings": DEFAULT_CAMPAIGN_SETTINGS, "default_schedule": DEFAULT_SCHEDULE,
            "default_warmup": DEFAULT_WARMUP, "data_dir": str(paths.data_dir()),
            "tracking_port": __import__("app.server", fromlist=["TRACKING_PORT"]).TRACKING_PORT}


SETTING_KEYS = ["workspace_name", "user_name", "user_email", "anthropic_api_key", "tracking_base_url", "default_tz",
                "bounce_threshold", "sync_interval", "engine_enabled", "close_to_tray"]


@route("GET", "/api/settings")
def get_settings(p, q, b):
    out = {k: db.get_setting(k) for k in SETTING_KEYS}
    key = out.get("anthropic_api_key") or ""
    out["anthropic_api_key_set"] = bool(key)
    out["anthropic_api_key"] = ("•" * 8 + key[-4:]) if key else ""
    return out


@route("PUT", "/api/settings")
def put_settings(p, q, b):
    for k in SETTING_KEYS:
        if k in b:
            if k == "anthropic_api_key" and str(b[k]).startswith("•"):
                continue
            db.set_setting(k, b[k])
    return get_settings(p, q, b)


@route("GET", "/api/engine")
def engine_status(p, q, b):
    return ENGINE.status()


@route("POST", "/api/engine/tick")
def engine_tick(p, q, b):
    ENGINE.tick()
    return ENGINE.status()


@route("POST", "/api/ai/test")
def ai_test(p, q, b):
    cat, src = ai.classify(b.get("subject", "Re: quick question"), b.get("text", "Sounds interesting, can we set up a call next Tuesday?"),
                           db.get_setting("anthropic_api_key", ""))
    return {"category": cat, "source": src}


# ================================================================== mailboxes
def mailbox_out(mb, with_secrets=False):
    if not mb:
        return None
    d = dict(mb)
    # OAuth tokens never leave the backend.
    for k in ("oauth_access", "oauth_refresh"):
        d.pop(k, None)
    d["auth_type"] = mb.get("auth_type") or "password"
    if d["auth_type"] == "oauth":
        d["signed_in_with"] = oauth.PROVIDERS.get(mb.get("oauth_provider") or "", {}).get("label", "OAuth")
    if not with_secrets:
        d["smtp_pass"] = "•••••••• " if mb.get("smtp_pass") else ""
        d["imap_pass"] = "•••••••• " if mb.get("imap_pass") else ""
    d["sent_today"] = sent_today(mb["id"], time.time())
    camps = db.q("SELECT id,status,mailbox_ids FROM campaigns")
    mine = [c for c in camps if mb["id"] in [int(x) for x in (c.get("mailbox_ids") or [])]]
    d["campaigns_total"] = len(mine)
    d["campaigns_active"] = len([c for c in mine if c["status"] == "active"])
    return d


MB_FIELDS = ["name", "email", "provider", "smtp_host", "smtp_port", "smtp_security", "smtp_user", "smtp_pass", "imap_host",
             "imap_port", "imap_security", "imap_user", "imap_pass", "daily_limit", "min_gap", "reply_to", "signature",
             "bcc_crm", "tracking_domain", "tags", "warmup", "status"]


def _mb_clean(b, existing=None):
    d = {k: b[k] for k in MB_FIELDS if k in b}
    for k in ("smtp_pass", "imap_pass"):
        if k in d and (d[k] or "").startswith("•"):
            d.pop(k)
    for k in ("smtp_port", "imap_port", "daily_limit", "min_gap"):
        if k in d and d[k] not in (None, ""):
            d[k] = int(d[k])
    if "email" in d:
        d["email"] = d["email"].strip().lower()
    return d


@route("GET", "/api/mailboxes")
def list_mailboxes(p, q, b):
    rows = db.q("SELECT * FROM mailboxes ORDER BY id")
    out = [mailbox_out(r) for r in rows]
    s = (q.get("q") or "").lower()
    if s:
        out = [r for r in out if s in (r["email"] or "").lower() or s in (r["name"] or "").lower()]
    tag = q.get("tag")
    if tag:
        out = [r for r in out if tag in (r.get("tags") or [])]
    return out


@route("POST", "/api/mailboxes/test")
def test_mailbox(p, q, b):
    d = _mb_clean(b)
    if b.get("id"):
        existing = need(db.get("mailboxes", int(b["id"])), "Mailbox")
        existing.update(d)
        d = existing
    return mailer.test_connection(d)


@route("POST", "/api/mailboxes")
def create_mailbox(p, q, b):
    d = _mb_clean(b)
    if not d.get("email") or not dnscheck.EMAIL_RE.match(d["email"]):
        raise ApiError("A valid email address is required")
    if db.val("SELECT COUNT(*) FROM mailboxes WHERE email=?", (d["email"],)):
        raise ApiError("This email account is already connected")
    if not d.get("smtp_host"):
        raise ApiError("SMTP host is required")
    d.setdefault("name", d["email"].split("@")[0])
    d.setdefault("smtp_user", d["email"])
    d.setdefault("imap_user", d.get("smtp_user") or d["email"])
    if not d.get("imap_pass"):
        d["imap_pass"] = d.get("smtp_pass")
    d.setdefault("warmup", DEFAULT_WARMUP)
    d["created_at"] = time.time()
    mid = db.insert("mailboxes", d)
    threading.Thread(target=_dns_check_mailbox, args=(mid,), daemon=True).start()
    return mailbox_out(db.get("mailboxes", mid))


# ---------------------------------------------------------------- OAuth sign-in
def _oauth_err(fn):
    try:
        return fn()
    except oauth.OAuthError as e:
        raise ApiError(str(e))


@route("GET", "/api/oauth/providers")
def oauth_providers(p, q, b):
    return oauth.public_info()


@route("PUT", "/api/oauth/clients")
def oauth_save_client(p, q, b):
    prov = b.get("provider")
    if prov not in oauth.PROVIDERS:
        raise ApiError("Unknown provider")
    allc = db.get_setting("oauth_clients", {}) or {}
    cur = dict(allc.get(prov) or {})
    for k in ("client_id", "mode", "redirect_uri"):
        if k in b:
            cur[k] = (b.get(k) or "").strip()
    sec = (b.get("client_secret") or "").strip()
    if "client_secret" in b and not sec.startswith("•"):
        cur["client_secret"] = sec
    if cur.get("mode") not in ("", None, "loopback", "oob"):
        raise ApiError("Mode must be 'loopback' or 'oob'")
    allc[prov] = cur
    db.set_setting("oauth_clients", allc)
    return oauth.public_info()[prov]


@route("POST", "/api/oauth/start")
def oauth_start(p, q, b):
    return _oauth_err(lambda: oauth.start(b.get("provider"), b.get("email") or "", b.get("name") or "",
                                          b.get("mailbox_id"), open_browser=b.get("open_browser", True),
                                          settings={k: b.get(k) for k in ("daily_limit", "min_gap")}))


@route("GET", "/api/oauth/status/:id")
def oauth_status(p, q, b):
    st = oauth.status(p["id"])
    flow = oauth._flows.get(p["id"]) or {}
    if st.get("mailbox_id") and st.get("status") == "done" and flow and not flow.get("dns_started"):
        flow["dns_started"] = True
        threading.Thread(target=_dns_check_mailbox, args=(st["mailbox_id"],), daemon=True).start()
    if st.get("mailbox_id"):
        st["mailbox"] = mailbox_out(db.get("mailboxes", st["mailbox_id"]))
    return st


@route("POST", "/api/oauth/code")
def oauth_code(p, q, b):
    return _oauth_err(lambda: oauth.complete_with_code(b.get("flow_id"), b.get("code")))


@route("POST", "/api/oauth/cancel")
def oauth_cancel(p, q, b):
    return oauth.cancel(b.get("flow_id"))


@route("POST", "/api/open-url")
def open_url(p, q, b):
    """Open a link in the user's normal browser (the app window is an embedded web view)."""
    url = b.get("url") or ""
    if not re.match(r"^https://", url):
        raise ApiError("Only https links can be opened")
    import webbrowser
    webbrowser.open(url)
    return {"ok": True}


@route("POST", "/api/mailboxes/bulk")
def bulk_mailboxes(p, q, b):
    rows = list(csv.DictReader(io.StringIO(b.get("text") or "")))
    created, errors = 0, []
    for i, r in enumerate(rows, 2):
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        try:
            prov = (r.get("provider") or "smtp").lower()
            preset = PROVIDER_PRESETS.get(prov, PROVIDER_PRESETS["smtp"])
            create_mailbox({}, {}, {
                "name": r.get("name") or r.get("from_name"), "email": r.get("email"), "provider": prov,
                "smtp_host": r.get("smtp_host") or preset["smtp_host"], "smtp_port": r.get("smtp_port") or preset["smtp_port"],
                "smtp_security": r.get("smtp_security") or preset["smtp_security"], "smtp_user": r.get("smtp_user") or r.get("email"),
                "smtp_pass": r.get("smtp_pass") or r.get("password"), "imap_host": r.get("imap_host") or preset["imap_host"],
                "imap_port": r.get("imap_port") or preset["imap_port"], "imap_security": r.get("imap_security") or preset["imap_security"],
                "imap_user": r.get("imap_user") or r.get("email"), "imap_pass": r.get("imap_pass") or r.get("smtp_pass") or r.get("password"),
                "daily_limit": r.get("daily_limit") or 40, "min_gap": r.get("min_gap") or 10,
            })
            created += 1
        except ApiError as e:
            errors.append(f"Row {i}: {e}")
    return {"created": created, "errors": errors}


@route("GET", "/api/mailboxes/sample.csv")
def sample_csv(p, q, b):
    return {"text": "name,email,provider,smtp_host,smtp_port,smtp_security,smtp_user,smtp_pass,imap_host,imap_port,imap_security,imap_user,imap_pass,daily_limit,min_gap\n"
                    "Jane Doe,jane@yourdomain.com,gmail,smtp.gmail.com,465,ssl,jane@yourdomain.com,app-password,imap.gmail.com,993,ssl,jane@yourdomain.com,app-password,40,10\n"}


@route("GET", "/api/mailboxes/:id")
def get_mailbox(p, q, b):
    return mailbox_out(need(db.get("mailboxes", p["id"]), "Mailbox"))


@route("PUT", "/api/mailboxes/:id")
def put_mailbox(p, q, b):
    need(db.get("mailboxes", p["id"]), "Mailbox")
    d = _mb_clean(b)
    d.pop("email", None) if not d.get("email") else None
    db.update("mailboxes", p["id"], d)
    return mailbox_out(db.get("mailboxes", p["id"]))


@route("DELETE", "/api/mailboxes/:id")
def del_mailbox(p, q, b):
    db.run("DELETE FROM mailboxes WHERE id=?", (p["id"],))
    return {"ok": True}


def _dns_check_mailbox(mid):
    mb = db.get("mailboxes", mid)
    if mb:
        try:
            db.update("mailboxes", mid, {"dns": dnscheck.check_sender_domain(mb["email"], mb.get("tracking_domain"))})
        except Exception as e:
            db.update("mailboxes", mid, {"dns": {"error": str(e)}})


@route("POST", "/api/mailboxes/:id/dns")
def dns_mailbox(p, q, b):
    _dns_check_mailbox(p["id"])
    return mailbox_out(db.get("mailboxes", p["id"]))


@route("POST", "/api/mailboxes/dns-all")
def dns_all(p, q, b):
    ids = b.get("ids") or [r["id"] for r in db.q("SELECT id FROM mailboxes")]
    for i in ids:
        _dns_check_mailbox(int(i))
    return list_mailboxes({}, {}, {})


@route("POST", "/api/mailboxes/reconnect-all")
def reconnect_all(p, q, b):
    ids = b.get("ids") or [r["id"] for r in db.q("SELECT id FROM mailboxes")]
    res = []
    for i in ids:
        mb = db.get("mailboxes", int(i))
        if not mb:
            continue
        r = mailer.test_connection(mb)
        ok = r["smtp"] == "ok" and r["imap"] in ("ok", "not configured")
        db.update("mailboxes", mb["id"], {"status": "active" if ok else "error",
                                          "last_error": None if ok else f"SMTP: {r['smtp']} / IMAP: {r['imap']}"[:300]})
        res.append({"email": mb["email"], **r})
    return res


@route("POST", "/api/mailboxes/:id/sync")
def sync_mailbox(p, q, b):
    return ENGINE.sync_mailbox(p["id"])


@route("GET", "/api/mailboxes/:id/campaigns")
def mailbox_campaigns(p, q, b):
    out = []
    for c in db.q("SELECT id,name,status,mailbox_ids,created_at,launched_at FROM campaigns ORDER BY id DESC"):
        if p["id"] in [int(x) for x in (c.get("mailbox_ids") or [])]:
            out.append({"id": c["id"], "name": c["name"], "status": c["status"], "added_at": c["launched_at"] or c["created_at"]})
    return out


@route("GET", "/api/mailboxes/:id/overview")
def mailbox_overview(p, q, b):
    mb = need(db.get("mailboxes", p["id"]), "Mailbox")
    since = time.time() - 7 * 86400
    days = []
    for i in range(6, -1, -1):
        a = metrics_day_start(i)
        days.append({"label": time.strftime("%d %b", time.localtime(a)),
                     "sent": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND direction='out' AND status IN ('sent','bounced') AND sent_at>=? AND sent_at<?", (mb["id"], a, a + 86400)),
                     "received": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND direction='in' AND received_at>=? AND received_at<?", (mb["id"], a, a + 86400))})
    return {
        "warmup_enabled": (mb.get("warmup") or {}).get("enabled", False),
        "warmup_engine": False,
        "sent_7d": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND direction='out' AND status IN ('sent','bounced') AND sent_at>=?", (mb["id"], since)),
        "received_7d": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND direction='in' AND received_at>=?", (mb["id"], since)),
        "bounced_7d": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND bounce IS NOT NULL AND sent_at>=?", (mb["id"], since)),
        "days": days, "dns": mb.get("dns") or {},
    }


def metrics_day_start(days_ago):
    lt = time.localtime(time.time() - days_ago * 86400)
    return time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))


# ================================================================== folders / tags
@route("GET", "/api/folders")
def list_folders(p, q, b):
    rows = db.q("SELECT * FROM folders ORDER BY name")
    for r in rows:
        r["count"] = db.val("SELECT COUNT(*) FROM campaigns WHERE folder_id=? AND parent_id IS NULL", (r["id"],))
    return rows


@route("POST", "/api/folders")
def create_folder(p, q, b):
    name = (b.get("name") or "").strip()
    if not name:
        raise ApiError("Folder name is required")
    return db.get("folders", db.insert("folders", {"name": name, "created_at": time.time()}))


@route("PUT", "/api/folders/:id")
def rename_folder(p, q, b):
    db.update("folders", p["id"], {"name": (b.get("name") or "").strip()})
    return db.get("folders", p["id"])


@route("DELETE", "/api/folders/:id")
def delete_folder(p, q, b):
    db.run("UPDATE campaigns SET folder_id=NULL WHERE folder_id=?", (p["id"],))
    db.run("DELETE FROM folders WHERE id=?", (p["id"],))
    return {"ok": True}


@route("GET", "/api/tags")
def list_tags(p, q, b):
    tags = set()
    for c in db.q("SELECT tags FROM campaigns"):
        tags.update(c.get("tags") or [])
    mtags = set()
    for m in db.q("SELECT tags FROM mailboxes"):
        mtags.update(m.get("tags") or [])
    return {"campaign": sorted(tags), "mailbox": sorted(mtags)}


# ================================================================== campaigns
def campaign_summary(c):
    d = {k: c[k] for k in ("id", "name", "status", "folder_id", "parent_id", "tags", "warning", "created_at", "launched_at")}
    d["steps"] = db.val("SELECT COUNT(*) FROM steps WHERE campaign_id=?", (c["id"],))
    d["metrics"] = metrics.campaign_metrics([c["id"]])
    return d


@route("GET", "/api/campaigns")
def list_campaigns(p, q, b):
    sql = "SELECT * FROM campaigns WHERE parent_id IS NULL"
    args = []
    status = q.get("status")
    if status:
        sql += " AND status=?"
        args.append(status)
    elif q.get("include_archived") != "1":
        sql += " AND status!='archived'"
    if q.get("folder"):
        sql += " AND folder_id=?"
        args.append(int(q["folder"]))
    if q.get("q"):
        sql += " AND lower(name) LIKE ?"
        args.append("%" + q["q"].lower() + "%")
    rows = db.q(sql + " ORDER BY id DESC", args)
    tag = q.get("tag")
    if tag:
        rows = [r for r in rows if tag in (r.get("tags") or [])]
    if q.get("light") == "1":
        return [{"id": r["id"], "name": r["name"], "status": r["status"]} for r in rows]
    return [campaign_summary(r) for r in rows]


@route("POST", "/api/campaigns")
def create_campaign(p, q, b):
    parent = b.get("parent_id")
    sched = dict(DEFAULT_SCHEDULE, tz=db.get_setting("default_tz", "UTC") or "UTC")
    data = {"name": b.get("name") or ("Untitled Subsequence" if parent else "Untitled Campaign"), "status": "draft",
            "settings": dict(DEFAULT_CAMPAIGN_SETTINGS), "schedule": {} if parent else sched,
            "mailbox_ids": [], "tags": [], "created_at": time.time(), "parent_id": parent,
            "sub_condition": {"type": "category", "categories": [], "delay_days": 0} if parent else {}}
    cid = db.insert("campaigns", data)
    db.insert("steps", {"campaign_id": cid, "ord": 0, "type": "email", "wait_days": 0, "variants": [{"subject": "", "body": ""}]})
    return get_campaign({"id": cid}, {}, {})


@route("GET", "/api/campaigns/:id")
def get_campaign(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    c["steps"] = steps_for(c["id"])
    c["settings"] = csettings(c)
    c["schedule_effective"] = campaign_schedule(c)
    c["lead_counts"] = metrics.lead_status_counts(c["id"])
    c["mailboxes"] = [mailbox_out(db.get("mailboxes", i)) for i in campaign_mailbox_ids(c) if db.get("mailboxes", i)]
    c["subsequences"] = [campaign_summary(s) for s in db.q("SELECT * FROM campaigns WHERE parent_id=? ORDER BY id", (c["id"],))]
    c["parent"] = db.one("SELECT id,name FROM campaigns WHERE id=?", (c["parent_id"],)) if c.get("parent_id") else None
    nxt = upcoming_slots(c["schedule_effective"], time.time(), 1) if c["status"] == "active" else []
    c["next_trigger"] = nxt[0] if nxt else None
    c["field_names"] = sorted({k for r in db.q("SELECT fields FROM leads WHERE campaign_id=? LIMIT 200", (c["id"],)) for k in (r.get("fields") or {})})
    return c


@route("PUT", "/api/campaigns/:id")
def put_campaign(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    d = {}
    for k in ("name", "folder_id", "tags", "mailbox_ids", "sub_condition"):
        if k in b:
            d[k] = b[k]
    if "settings" in b:
        s = csettings(c)
        if c["status"] == "active" and b["settings"].get("variant_mode", s["variant_mode"]) != s["variant_mode"]:
            raise ApiError("Variant distribution mode can't be changed while the campaign is active")
        s.update(b["settings"])
        d["settings"] = s
    if "schedule" in b:
        s = dict(c.get("schedule") or {})
        s.update(b["schedule"])
        d["schedule"] = s
    db.update("campaigns", p["id"], d)
    return get_campaign(p, q, b)


@route("PUT", "/api/campaigns/:id/steps")
def put_steps(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    steps = b.get("steps") or []
    with db.transaction():
        old = {s["id"]: s for s in steps_for(c["id"])}
        keep = set()
        for i, s in enumerate(steps):
            data = {"campaign_id": c["id"], "ord": i, "type": s.get("type") or "email", "wait_days": int(s.get("wait_days") or 0),
                    "title": s.get("title"), "description": s.get("description"),
                    "variants": s.get("variants") or [{"subject": "", "body": ""}]}
            if s.get("id") in old:
                db.update("steps", s["id"], data)
                keep.add(s["id"])
            else:
                keep.add(db.insert("steps", data))
        for sid in old:
            if sid not in keep:
                db.run("DELETE FROM steps WHERE id=?", (sid,))
    return steps_for(c["id"])


def validate_launch(c):
    problems = []
    steps = steps_for(c["id"])
    email_steps = [s for s in steps if s["type"] == "email"]
    if not email_steps:
        problems.append("Add at least one email step.")
    for i, s in enumerate(steps):
        if s["type"] == "email":
            for vi, v in enumerate(s.get("variants") or []):
                if not render.html_to_text(v.get("body") or "").strip():
                    problems.append(f"Step {i + 1}{' variant ' + chr(65 + vi) if len(s['variants']) > 1 else ''} has an empty email body.")
            if i == 0 and not any((v.get("subject") or "").strip() for v in s.get("variants") or []) and not c.get("parent_id"):
                problems.append("The first email needs a subject line.")
    if not campaign_mailbox_ids(c):
        problems.append("Select at least one sender account.")
    if not c.get("parent_id") and not db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=?", (c["id"],)):
        problems.append("Import at least one lead.")
    s = campaign_schedule(c)
    if not s.get("days"):
        problems.append("Choose at least one sending day.")
    return problems


@route("GET", "/api/campaigns/:id/validate")
def validate(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    return {"problems": validate_launch(c)}


@route("POST", "/api/campaigns/:id/action")
def campaign_action(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    a = b.get("action")
    if a in ("launch", "resume"):
        probs = validate_launch(c)
        if probs:
            raise ApiError(" ".join(probs))
        if not c.get("launched_at"):
            db.update("campaigns", c["id"], {"launched_at": time.time()})
        set_campaign_status(c["id"], "active")
    elif a == "pause":
        set_campaign_status(c["id"], "paused", "Paused by user")
    elif a == "stop":
        set_campaign_status(c["id"], "stopped", "Stopped by user")
        db.run("UPDATE messages SET status='skipped' WHERE campaign_id=? AND status='queued'", (c["id"],))
    elif a == "archive":
        set_campaign_status(c["id"], "archived")
    elif a == "unarchive":
        set_campaign_status(c["id"], "paused", "Restored from archive")
    elif a == "duplicate":
        return duplicate_campaign(c)
    elif a == "reschedule_failed":
        n = db.val("""SELECT COUNT(DISTINCT lead_id) FROM messages WHERE campaign_id=? AND status='failed'""", (c["id"],))
        db.run("""UPDATE leads SET pending=0, next_due_at=0 WHERE campaign_id=? AND id IN
                  (SELECT lead_id FROM messages WHERE campaign_id=? AND status='failed') AND status IN ('not_started','in_progress')""",
               (c["id"], c["id"]))
        db.run("UPDATE messages SET status='failed_rescheduled' WHERE campaign_id=? AND status='failed'", (c["id"],))
        return {"ok": True, "message": f"{n} lead(s) rescheduled."}
    elif a == "resync":
        db.run("""UPDATE leads SET pending=0 WHERE campaign_id=? AND pending=1 AND id NOT IN
                  (SELECT lead_id FROM messages WHERE status='queued' AND lead_id IS NOT NULL)""", (c["id"],))
        db.run("UPDATE messages SET status='skipped' WHERE campaign_id=? AND status='queued' AND scheduled_at<?", (c["id"], time.time() - 3600))
        return {"ok": True, "message": "Stale leads resynced."}
    elif a == "reallocate":
        ids = campaign_mailbox_ids(c)
        if not ids:
            raise ApiError("Select sender accounts first")
        rows = db.q("SELECT id FROM leads WHERE campaign_id=? AND status IN ('not_started','in_progress') AND pending=0 "
                    "AND (mailbox_id IS NULL OR mailbox_id NOT IN (" + ",".join(str(i) for i in ids) + "))", (c["id"],))
        for i, r in enumerate(rows):
            db.update("leads", r["id"], {"mailbox_id": ids[i % len(ids)]})
        return {"ok": True, "message": f"{len(rows)} lead(s) reallocated across {len(ids)} mailbox(es)."}
    elif a == "send_now":
        if c["status"] != "active":
            raise ApiError("Campaign must be active")
        with ENGINE.lock:
            ENGINE.process_campaign(db.get("campaigns", c["id"]), time.time(), force=True)
        return {"ok": True, "message": "Trigger fired. Emails will go out within a minute."}
    else:
        raise ApiError("Unknown action")
    return get_campaign(p, q, b)


def duplicate_campaign(c):
    data = {k: c[k] for k in ("settings", "schedule", "mailbox_ids", "tags", "folder_id", "parent_id", "sub_condition")}
    data.update({"name": c["name"] + " (copy)", "status": "draft", "created_at": time.time()})
    nid = db.insert("campaigns", data)
    for s in steps_for(c["id"]):
        db.insert("steps", {k: s[k] for k in ("ord", "type", "wait_days", "title", "description", "variants")} | {"campaign_id": nid})
    return get_campaign({"id": nid}, {}, {})


@route("DELETE", "/api/campaigns/:id")
def delete_campaign(p, q, b):
    ids = [p["id"]] + [r["id"] for r in db.q("SELECT id FROM campaigns WHERE parent_id=?", (p["id"],))]
    for cid in ids:
        lead_ids = [r["id"] for r in db.q("SELECT id FROM leads WHERE campaign_id=?", (cid,))]
        db.run("DELETE FROM messages WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM events WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM triggers WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM steps WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM webhooks WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM tasks WHERE campaign_id=?", (cid,))
        if lead_ids:
            db.run(f"DELETE FROM notes WHERE lead_id IN ({','.join(str(i) for i in lead_ids)})")
        db.run("DELETE FROM leads WHERE campaign_id=?", (cid,))
        db.run("DELETE FROM campaigns WHERE id=?", (cid,))
    return {"ok": True}


# ---------------------------------------------------------------- CSV import
STD_FIELDS = ["email", "first_name", "last_name", "company", "linkedin", "website"]


def _guess(h):
    k = re.sub(r"[^a-z]", "", h.lower())
    if k in ("email", "emailaddress", "mail", "workemail", "businessemail"):
        return "email"
    if k in ("firstname", "first", "fname", "givenname"):
        return "first_name"
    if k in ("lastname", "last", "lname", "surname", "familyname"):
        return "last_name"
    if k in ("company", "companyname", "organization", "organisation", "account"):
        return "company"
    if "linkedin" in k:
        return "linkedin"
    if k in ("website", "url", "companywebsite", "domain", "site"):
        return "website"
    return "custom"


@route("POST", "/api/csv/parse")
def csv_parse(p, q, b):
    text = b.get("text") or ""
    try:
        dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.reader(io.StringIO(text), dialect))
    rows = [r for r in rows if any(x.strip() for x in r)]
    if not rows:
        raise ApiError("The CSV file is empty")
    headers = [h.strip() or f"column_{i + 1}" for i, h in enumerate(rows[0])]
    mapping = {h: _guess(h) for h in headers}
    return {"headers": headers, "rows": len(rows) - 1, "preview": rows[1:6], "mapping": mapping,
            "delimiter": getattr(dialect, "delimiter", ",")}


@route("POST", "/api/campaigns/:id/leads/import")
def import_leads(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    text, mapping = b.get("text") or "", b.get("mapping") or {}
    if "email" not in mapping.values():
        raise ApiError("Map one column to Email")
    dialect = csv.excel
    try:
        dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t|")
    except csv.Error:
        pass
    reader = list(csv.reader(io.StringIO(text), dialect))
    headers = [h.strip() or f"column_{i + 1}" for i, h in enumerate(reader[0])] if reader else []
    existing = {r["email"] for r in db.q("SELECT lower(email) email FROM leads WHERE campaign_id=?", (c["id"],))}
    block_global = {r["email"] for r in db.q("SELECT DISTINCT lower(email) email FROM leads WHERE unsubscribed=1")}
    added = dup = invalid = blocked = 0
    now = time.time()
    with db.transaction():
        for row in reader[1:]:
            if not any(x.strip() for x in row):
                continue
            rec, fields = {}, {}
            for i, h in enumerate(headers):
                v = row[i].strip() if i < len(row) else ""
                tgt = mapping.get(h, "custom")
                if tgt == "skip":
                    continue
                if tgt in STD_FIELDS:
                    rec[tgt] = v
                else:
                    fields[h] = v
            em = (rec.get("email") or "").lower()
            if not dnscheck.EMAIL_RE.match(em):
                invalid += 1
                continue
            if em in existing:
                dup += 1
                continue
            existing.add(em)
            rec["email"] = em
            status = "not_started"
            if em in block_global:
                status = "blocked"
                blocked += 1
            db.insert("leads", dict(rec, campaign_id=c["id"], fields=fields, status=status, created_at=now,
                                    unsubscribed=1 if status == "blocked" else 0))
            added += 1
    threading.Thread(target=dnscheck.enrich_campaign_leads, args=(c["id"],), daemon=True).start()
    return {"added": added, "duplicates": dup, "invalid": invalid, "blocked": blocked}


@route("POST", "/api/campaigns/:id/leads/add")
def add_lead(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    em = (b.get("email") or "").strip().lower()
    if not dnscheck.EMAIL_RE.match(em):
        raise ApiError("Invalid email address")
    if db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND lower(email)=?", (c["id"], em)):
        raise ApiError("Lead already in this campaign")
    lid = db.insert("leads", {"campaign_id": c["id"], "email": em, "first_name": b.get("first_name"), "last_name": b.get("last_name"),
                              "company": b.get("company"), "fields": b.get("fields") or {}, "created_at": time.time()})
    threading.Thread(target=dnscheck.enrich_campaign_leads, args=(c["id"],), daemon=True).start()
    return db.get("leads", lid)


def lead_filters(cid, q):
    sql, args = "WHERE l.campaign_id=?", [cid]
    for key, col in (("status", "l.status"), ("category", "l.category"), ("email_status", "l.email_status"),
                     ("mailbox", "l.mailbox_id"), ("esp", "l.esp"), ("gateway", "l.gateway")):
        v = q.get(key)
        if v:
            if v == "__none__":
                sql += f" AND {col} IS NULL"
            else:
                sql += f" AND {col}=?"
                args.append(int(v) if key == "mailbox" else v)
    if q.get("q"):
        sql += " AND (lower(l.email) LIKE ? OR lower(COALESCE(l.first_name,'')||' '||COALESCE(l.last_name,'')) LIKE ? OR lower(COALESCE(l.company,'')) LIKE ?)"
        s = "%" + q["q"].lower() + "%"
        args += [s, s, s]
    return sql, args


@route("GET", "/api/campaigns/:id/leads")
def list_leads(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    where, args = lead_filters(c["id"], q)
    limit, offset = qint(q, "limit", 100), qint(q, "offset", 0)
    total = db.val(f"SELECT COUNT(*) FROM leads l {where}", args)
    rows = db.q(f"""SELECT l.*, mb.email mailbox_email FROM leads l LEFT JOIN mailboxes mb ON mb.id=l.mailbox_id
                    {where} ORDER BY l.id LIMIT ? OFFSET ?""", args + [limit, offset])
    steps = [{"type": s["type"]} for s in steps_for(c["id"])]
    return {"total": total, "rows": rows, "steps": steps}


@route("DELETE", "/api/campaigns/:id/leads")
def delete_all_leads(p, q, b):
    ids = [r["id"] for r in db.q("SELECT id FROM leads WHERE campaign_id=?", (p["id"],))]
    _delete_leads(ids)
    return {"deleted": len(ids)}


@route("POST", "/api/leads/delete")
def delete_leads(p, q, b):
    ids = [int(i) for i in b.get("ids") or []]
    _delete_leads(ids)
    return {"deleted": len(ids)}


def _delete_leads(ids):
    if not ids:
        return
    s = ",".join(str(i) for i in ids)
    for t in ("messages", "events", "tasks", "notes"):
        db.run(f"DELETE FROM {t} WHERE lead_id IN ({s})")
    db.run(f"DELETE FROM leads WHERE id IN ({s})")


@route("GET", "/api/campaigns/:id/verification")
def verification(p, q, b):
    rows = db.q("SELECT COALESCE(email_status,'pending') s, COUNT(*) n FROM leads WHERE campaign_id=? GROUP BY s", (p["id"],))
    gw = db.q("SELECT COALESCE(gateway,'None') g, COUNT(*) n FROM leads WHERE campaign_id=? GROUP BY g", (p["id"],))
    esp = db.q("SELECT COALESCE(esp,'Unknown') e, COUNT(*) n FROM leads WHERE campaign_id=? GROUP BY e", (p["id"],))
    return {"status": {r["s"]: r["n"] for r in rows}, "gateways": {r["g"]: r["n"] for r in gw}, "esp": {r["e"]: r["n"] for r in esp}}


# ---------------------------------------------------------------- preview / test
def _preview_lead(c, b):
    if b.get("lead_id"):
        return need(db.get("leads", int(b["lead_id"])), "Lead")
    em = (b.get("email") or "").strip().lower()
    if em:
        ld = db.one("SELECT * FROM leads WHERE campaign_id=? AND lower(email)=?", (c["id"], em))
        if ld:
            return ld
    return {"id": 0, "email": em or "jane@example.com", "first_name": b.get("first_name") or "Jane", "last_name": "Doe",
            "company": "Example Co", "fields": {}}


@route("POST", "/api/campaigns/:id/preview")
def preview(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    lead = _preview_lead(c, b)
    variant = b.get("variant") or {}
    mbs = campaign_mailbox_ids(c)
    mb = db.get("mailboxes", int(b.get("mailbox_id") or (mbs[0] if mbs else 0))) or {"signature": "", "email": "you@example.com", "name": "You"}
    seed = (lead.get("id") or 0) + int(b.get("step_index") or 0)
    subj, body = render.render_step(variant, lead, mb, c, seed)
    st = csettings(c)
    if st.get("unsubscribe_footer"):
        body += render.unsubscribe_footer("preview", render.tracking_base(db.get_setting("tracking_base_url", ""), mb))
    return {"subject": subj or "(reply in same thread)", "body": body, "plain": render.html_to_text(body) if st.get("plain_text") else None,
            "lead": {"email": lead.get("email"), "first_name": lead.get("first_name")}, "from": mb.get("email")}


@route("POST", "/api/campaigns/:id/test-email")
def test_email(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    to = (b.get("to") or "").strip()
    if not dnscheck.EMAIL_RE.match(to):
        raise ApiError("Enter a valid recipient address")
    mbs = campaign_mailbox_ids(c)
    mb = db.get("mailboxes", int(b.get("mailbox_id") or (mbs[0] if mbs else 0)))
    if not mb:
        mb = db.one("SELECT * FROM mailboxes ORDER BY id LIMIT 1")
    if not mb:
        raise ApiError("Connect a sender account first")
    lead = _preview_lead(c, b)
    subj, body = render.render_step(b.get("variant") or {}, lead, mb, c, (lead.get("id") or 0))
    msg = mailer.build_message(mb, to, "[TEST] " + (subj or "Follow-up"), body, plain_only=csettings(c).get("plain_text"))
    try:
        mailer.send(mb, msg)
    except mailer.SendError as e:
        raise ApiError(f"Test email failed: {e}")
    return {"ok": True, "from": mb["email"]}


# ---------------------------------------------------------------- campaign pages
@route("GET", "/api/campaigns/:id/performance")
def performance(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    lc = metrics.lead_status_counts(c["id"])
    s = campaign_schedule(c)
    st = csettings(c)
    nxt = upcoming_slots(s, time.time(), 1) if c["status"] == "active" else []
    eff = metrics.efficiency(c)
    mbs = []
    for i in campaign_mailbox_ids(c):
        mb = db.get("mailboxes", i)
        if not mb:
            continue
        mbs.append({"id": mb["id"], "name": mb["name"], "email": mb["email"], "daily_limit": mb["daily_limit"],
                    "sent_today": sent_today(mb["id"], time.time()), "min_gap": mb["min_gap"], "status": mb["status"],
                    "campaign_used": db.val("SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND campaign_id=? AND direction='out' AND status='sent'", (mb["id"], c["id"])),
                    "associated_leads": db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND mailbox_id=?", (c["id"], mb["id"])),
                    "disconnected": mb["id"] in eff["disconnected_ids"], "cname": mb["id"] in eff["cname_ids"],
                    "dns": mb["id"] in eff["dns_ids"], "last_error": mb.get("last_error")})
    return {"leads": lc, "progress": metrics.pct(lc["completed"] + lc["blocked"], lc["total"]),
            "next_trigger": nxt[0] if nxt else None, "tz": s.get("tz"),
            "priority": {"followup": st["followup_priority"], "new": 100 - int(st["followup_priority"])},
            "efficiency": eff, "mailboxes": mbs, "triggers_per_day": len(slot_minutes(s))}


@route("GET", "/api/campaigns/:id/analytics")
def campaign_analytics(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    tz = q.get("tz") or campaign_schedule(c).get("tz") or "UTC"
    m = metrics.campaign_metrics([c["id"]])
    deal = db.val("SELECT COALESCE(SUM(deal_value),0) FROM leads WHERE campaign_id=?", (c["id"],))
    mbs = [db.get("mailboxes", i) for i in campaign_mailbox_ids(c)]
    rep = [x.get("warmup_reputation") for x in mbs if x and x.get("warmup_reputation") is not None]
    return {
        "metrics": m, "deal_total": deal,
        "daily": metrics.daily_series([c["id"]], int(q.get("back") or 14), int(q.get("fwd") or 7), tz, c),
        "sequence": metrics.sequence_breakup(c["id"]),
        "categories": metrics.category_counts([c["id"]]),
        "health": {"total": len([x for x in mbs if x]), "b90": len([r for r in rep if r >= 90]),
                   "b70": len([r for r in rep if 70 <= r < 90]), "b0": len([r for r in rep if r < 70]),
                   "unknown": len([x for x in mbs if x and x.get("warmup_reputation") is None])},
        "quality": {"bounced": m["bounced"], "bounce_rate": m["bounce_rate"], "unsubscribed": m["unsubscribed"],
                    "unsub_rate": m["unsub_rate"], "reached": m["contacted"]},
        "tz": tz,
    }


@route("GET", "/api/campaigns/:id/sequence-mailboxes")
def seq_mailboxes(p, q, b):
    return metrics.mailbox_health([p["id"]])


@route("GET", "/api/campaigns/:id/messages")
def campaign_messages(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    sql = """SELECT m.*, l.first_name, l.last_name, l.email lead_email, l.category,
             (SELECT r.body FROM messages r WHERE r.lead_id=m.lead_id AND r.direction='in' ORDER BY r.id DESC LIMIT 1) reply_body,
             (SELECT r.received_at FROM messages r WHERE r.lead_id=m.lead_id AND r.direction='in' ORDER BY r.id DESC LIMIT 1) reply_at
             FROM messages m JOIN leads l ON l.id=m.lead_id WHERE m.campaign_id=? AND m.direction='out' AND m.kind='sequence'"""
    args = [c["id"]]
    if q.get("step") not in (None, ""):
        sql += " AND m.step_index=?"
        args.append(int(q["step"]))
    s = q.get("status")
    if s == "opened":
        sql += " AND m.opened_at IS NOT NULL"
    elif s == "clicked":
        sql += " AND m.clicked_at IS NOT NULL"
    elif s == "bounced":
        sql += " AND m.bounce='bounce'"
    elif s == "sender_bounce":
        sql += " AND m.bounce='sender_bounce'"
    elif s == "skipped":
        sql += " AND m.status='skipped'"
    elif s == "unsubscribed":
        sql += " AND l.unsubscribed=1"
    elif s == "replied":
        sql += " AND m.replied_at IS NOT NULL"
    elif s == "queued":
        sql += " AND m.status='queued'"
    elif s == "failed":
        sql += " AND m.status IN ('failed','failed_rescheduled')"
    total = db.val(f"SELECT COUNT(*) FROM ({sql})", args)
    rows = db.q(sql + " ORDER BY COALESCE(m.sent_at, m.scheduled_at) DESC LIMIT ? OFFSET ?", args + [qint(q, "limit", 50), qint(q, "offset", 0)])
    return {"total": total, "rows": rows}


@route("GET", "/api/campaigns/:id/triggers")
def campaign_triggers(p, q, b):
    c = need(db.get("campaigns", p["id"]), "Campaign")
    s = campaign_schedule(c)
    up = upcoming_slots(s, time.time(), 10) if c["status"] in ("active", "draft", "paused") else []
    last = db.q("SELECT * FROM triggers WHERE campaign_id=? ORDER BY id DESC LIMIT 20", (c["id"],))
    return {"upcoming": [{"at": t, "status": "Scheduled" if c["status"] == "active" else "Waiting for launch"} for t in up],
            "last": last, "tz": s.get("tz"), "per_day": len(slot_minutes(s))}


# ---------------------------------------------------------------- webhooks
@route("GET", "/api/campaigns/:id/webhooks")
def list_webhooks(p, q, b):
    return db.q("SELECT * FROM webhooks WHERE campaign_id=? ORDER BY id", (p["id"],))


@route("POST", "/api/campaigns/:id/webhooks")
def add_webhook(p, q, b):
    if not (b.get("name") and re.match(r"^https?://", b.get("url") or "") and b.get("event_type") in WEBHOOK_EVENTS):
        raise ApiError("Name, a valid URL and an event type are required")
    wid = db.insert("webhooks", {"campaign_id": p["id"], "name": b["name"], "url": b["url"], "event_type": b["event_type"],
                                 "created_at": time.time()})
    return db.get("webhooks", wid)


@route("DELETE", "/api/webhooks/:id")
def del_webhook(p, q, b):
    db.run("DELETE FROM webhooks WHERE id=?", (p["id"],))
    return {"ok": True}


@route("POST", "/api/webhooks/test")
def test_webhook(p, q, b):
    if not re.match(r"^https?://", b.get("url") or ""):
        raise ApiError("Enter a valid URL")
    return events.post(b["url"], events.sample_payload(b.get("event_type") or "Email Sent"))


# ================================================================== templates
@route("GET", "/api/templates")
def list_templates(p, q, b):
    return db.q("SELECT * FROM templates ORDER BY builtin DESC, category, id")


@route("POST", "/api/templates")
def add_template(p, q, b):
    if not (b.get("name") or "").strip():
        raise ApiError("Template name is required")
    tid = db.insert("templates", {"category": b.get("category") or "My Templates", "name": b["name"].strip(),
                                  "subject": b.get("subject") or "", "body": b.get("body") or "", "builtin": 0, "created_at": time.time()})
    return db.get("templates", tid)


@route("DELETE", "/api/templates/:id")
def del_template(p, q, b):
    db.run("DELETE FROM templates WHERE id=? AND builtin=0", (p["id"],))
    return {"ok": True}


# ================================================================== master inbox
INBOX_BASE = """FROM leads l JOIN campaigns c ON c.id=l.campaign_id
               WHERE l.id IN (SELECT lead_id FROM messages WHERE direction='in' AND ignored=0)"""


def inbox_where(q):
    now = time.time()
    folder = q.get("folder") or "inbox"
    sql, args = INBOX_BASE, []
    if folder == "inbox":
        sql += " AND l.archived=0 AND (l.snoozed_until IS NULL OR l.snoozed_until<=?)"
        args.append(now)
    elif folder == "unread":
        sql += " AND l.is_read=0 AND l.archived=0"
    elif folder == "sent":
        sql = """FROM leads l JOIN campaigns c ON c.id=l.campaign_id
                 WHERE l.id IN (SELECT lead_id FROM messages WHERE direction='out' AND status='sent')"""
    elif folder == "important":
        sql += " AND l.starred=1"
    elif folder == "snoozed":
        sql += " AND l.snoozed_until>?"
        args.append(now)
    elif folder == "reminders":
        sql = """FROM leads l JOIN campaigns c ON c.id=l.campaign_id WHERE l.reminder_at IS NOT NULL"""
    elif folder == "scheduled":
        sql = """FROM leads l JOIN campaigns c ON c.id=l.campaign_id
                 WHERE l.id IN (SELECT lead_id FROM messages WHERE status='scheduled')"""
    elif folder == "archived":
        sql += " AND l.archived=1"
    f = dict(q)
    if q.get("view"):
        v = db.get("views", int(q["view"]))
        if v:
            f.update({k: vv for k, vv in (v.get("filters") or {}).items() if vv not in (None, "", [])})
    cats = f.get("categories")
    if isinstance(cats, str):
        cats = [x for x in cats.split("|") if x]
    if cats:
        sql += f" AND COALESCE(l.category,'Not assigned') IN ({','.join('?' * len(cats))})"
        args += cats
    if f.get("campaign"):
        sql += " AND (l.campaign_id=? OR c.parent_id=?)"
        args += [int(f["campaign"]), int(f["campaign"])]
    if f.get("subsequence"):
        sql += " AND l.campaign_id=?"
        args.append(int(f["subsequence"]))
    if f.get("mailbox"):
        sql += " AND l.mailbox_id=?"
        args.append(int(f["mailbox"]))
    if f.get("lead_status"):
        sql += " AND l.status=?"
        args.append(f["lead_status"])
    if f.get("tag"):
        sql += " AND c.tags LIKE ?"
        args.append(f'%"{f["tag"]}"%')
    if f.get("from"):
        sql += " AND l.last_reply_at>=?"
        args.append(float(f["from"]))
    if f.get("to"):
        sql += " AND l.last_reply_at<=?"
        args.append(float(f["to"]))
    if f.get("q"):
        s = "%" + f["q"].lower() + "%"
        sql += " AND (lower(l.email) LIKE ? OR lower(COALESCE(l.first_name,'')||' '||COALESCE(l.last_name,'')) LIKE ?)"
        args += [s, s]
    return sql, args


@route("GET", "/api/inbox")
def inbox(p, q, b):
    sql, args = inbox_where(q)
    order = "ASC" if q.get("sort") == "oldest" else "DESC"
    rows = db.q(f"""SELECT l.id, l.email, l.first_name, l.last_name, l.company, l.category, l.status, l.is_read, l.starred,
                    l.archived, l.snoozed_until, l.reminder_at, l.last_reply_at, l.last_activity_at, l.campaign_id,
                    c.name campaign_name, c.parent_id,
                    (SELECT m.body FROM messages m WHERE m.lead_id=l.id AND m.direction='in' ORDER BY m.id DESC LIMIT 1) last_body,
                    (SELECT m.subject FROM messages m WHERE m.lead_id=l.id ORDER BY m.id DESC LIMIT 1) last_subject
                    {sql} ORDER BY COALESCE(l.last_reply_at, l.last_activity_at, 0) {order} LIMIT ? OFFSET ?""",
                args + [qint(q, "limit", 100), qint(q, "offset", 0)])
    for r in rows:
        r["snippet"] = render.html_to_text(ai.strip_quoted(render.html_to_text(r.pop("last_body") or "")) or "")[:160]
    return {"rows": rows, "total": db.val(f"SELECT COUNT(*) {sql}", args)}


@route("GET", "/api/inbox/counts")
def inbox_counts(p, q, b):
    out = {}
    for f in ("inbox", "unread", "important", "snoozed", "reminders", "scheduled", "archived"):
        sql, args = inbox_where({"folder": f})
        out[f] = db.val(f"SELECT COUNT(*) {sql}", args)
    out["tasks_open"] = db.val("SELECT COUNT(*) FROM tasks WHERE done=0")
    return out


@route("GET", "/api/leads/:id")
def get_lead(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    camp = db.get("campaigns", lead["campaign_id"])
    lead["campaign"] = {"id": camp["id"], "name": camp["name"], "status": camp["status"], "parent_id": camp.get("parent_id")} if camp else None
    lead["mailbox"] = mailbox_out(db.get("mailboxes", lead["mailbox_id"])) if lead.get("mailbox_id") else None
    lead["messages"] = db.q("SELECT * FROM messages WHERE lead_id=? ORDER BY COALESCE(sent_at, received_at, scheduled_at) DESC, id DESC", (lead["id"],))
    lead["events"] = db.q("SELECT * FROM events WHERE lead_id=? ORDER BY ts DESC LIMIT 200", (lead["id"],))
    lead["tasks"] = db.q("SELECT * FROM tasks WHERE lead_id=? ORDER BY done, due", (lead["id"],))
    lead["notes"] = db.q("SELECT * FROM notes WHERE lead_id=? ORDER BY created_at DESC", (lead["id"],))
    lead["steps"] = [{"type": s["type"]} for s in steps_for(lead["campaign_id"])]
    lead["subsequences"] = db.q("SELECT id,name,status FROM campaigns WHERE parent_id=?", (camp["parent_id"] or camp["id"],)) if camp else []
    if not q.get("no_read"):
        db.update("leads", lead["id"], {"is_read": 1})
    return lead


@route("PUT", "/api/leads/:id")
def put_lead(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    d = {}
    for k in ("starred", "is_read", "archived", "snoozed_until", "reminder_at", "deal_value", "first_name", "last_name", "company"):
        if k in b:
            d[k] = b[k]
    if "paused" in b:
        d["paused"] = 1 if b["paused"] else 0
    if b.get("block"):
        d.update({"status": "blocked", "unsubscribed": 1, "pending": 0})
        db.run("UPDATE messages SET status='skipped' WHERE lead_id=? AND status='queued'", (lead["id"],))
    db.update("leads", lead["id"], d)
    if "category" in b:
        if b["category"]:
            ENGINE.set_category(lead["id"], b["category"])
        else:
            db.update("leads", lead["id"], {"category": None})
    return db.get("leads", lead["id"])


@route("POST", "/api/leads/:id/reply")
def reply_lead(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    if lead["unsubscribed"]:
        raise ApiError("This address is marked Do Not Contact. Replies are disabled.")
    mb = db.get("mailboxes", int(b.get("mailbox_id") or lead.get("mailbox_id") or 0))
    if not mb:
        raise ApiError("This lead has no sender account. Choose one to reply from.")
    body = b.get("body") or ""
    if not render.html_to_text(body).strip():
        raise ApiError("Write a message first")
    last_in = db.one("SELECT * FROM messages WHERE lead_id=? AND direction='in' ORDER BY id DESC LIMIT 1", (lead["id"],))
    subj = b.get("subject") or (last_in["subject"] if last_in else lead.get("thread_subject")) or ""
    if subj and not subj.lower().startswith("re:"):
        subj = "Re: " + subj
    in_reply_to = (last_in or {}).get("message_id") or lead.get("thread_msgid")
    refs = ((last_in or {}).get("refs") or lead.get("thread_refs") or "") + " " + (in_reply_to or "")
    if b.get("include_signature", True):
        body = render.add_signature(body, mb.get("signature") or "")
    if b.get("quote") and last_in:
        body += f'<br><blockquote style="border-left:2px solid #ccc;margin:0;padding-left:10px;color:#555">{last_in["body"]}</blockquote>'
    import email.utils as eu
    when = float(b["schedule_at"]) if b.get("schedule_at") else time.time()
    mid = db.insert("messages", {
        "lead_id": lead["id"], "campaign_id": lead["campaign_id"], "mailbox_id": mb["id"], "direction": "out", "kind": "reply",
        "subject": subj, "body": body, "from_addr": mb["email"], "to_addr": lead["email"], "cc": b.get("cc") or None,
        "bcc": b.get("bcc") or None, "message_id": eu.make_msgid(domain=mb["email"].split("@")[-1]),
        "in_reply_to": in_reply_to, "refs": refs.strip(), "status": "scheduled" if b.get("schedule_at") else "sending",
        "scheduled_at": when,
    })
    upd = {"is_read": 1}
    if b.get("reminder_at"):
        upd["reminder_at"] = float(b["reminder_at"])
    db.update("leads", lead["id"], upd)
    if not b.get("schedule_at"):
        with ENGINE.lock:
            ENGINE.dispatch(db.get("messages", mid), time.time())
    m = db.get("messages", mid)
    if m["status"] == "failed":
        raise ApiError(f"Sending failed: {m.get('error')}")
    return m


@route("POST", "/api/leads/:id/forward")
def forward(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    msg = need(db.get("messages", int(b.get("message_id") or 0)), "Message")
    mb = db.get("mailboxes", int(b.get("mailbox_id") or lead.get("mailbox_id") or msg.get("mailbox_id") or 0))
    to = (b.get("to") or "").strip()
    if not mb or not dnscheck.EMAIL_RE.match(to):
        raise ApiError("Choose a valid recipient")
    body = (b.get("body") or "") + f"<br><br>---------- Forwarded message ----------<br>From: {msg['from_addr']}<br>Subject: {msg['subject']}<br><br>{msg['body']}"
    em = mailer.build_message(mb, to, "Fwd: " + (msg["subject"] or ""), body)
    try:
        mailer.send(mb, em)
    except mailer.SendError as e:
        raise ApiError(str(e))
    return {"ok": True}


@route("POST", "/api/leads/:id/push")
def push_lead(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    target = need(db.get("campaigns", int(b.get("campaign_id") or 0)), "Campaign")
    if db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND lower(email)=?", (target["id"], lead["email"].lower())):
        raise ApiError("Lead already exists in that campaign")
    keep_mb = b.get("keep_mailbox", True)
    nid = db.insert("leads", {"campaign_id": target["id"], "email": lead["email"], "first_name": lead["first_name"],
                              "last_name": lead["last_name"], "company": lead["company"], "fields": lead.get("fields") or {},
                              "linkedin": lead.get("linkedin"), "website": lead.get("website"), "esp": lead.get("esp"),
                              "gateway": lead.get("gateway"), "email_status": lead.get("email_status"),
                              "mailbox_id": lead.get("mailbox_id") if keep_mb else None, "source_lead_id": lead["id"],
                              "created_at": time.time(),
                              "next_due_at": time.time() + float(b.get("delay_days") or 0) * 86400})
    if b.get("stop_current", True) and lead["status"] in ("not_started", "in_progress"):
        db.update("leads", lead["id"], {"status": "stopped", "pending": 0})
    return db.get("leads", nid)


@route("POST", "/api/leads/:id/subsequence")
def push_sub(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    sub = need(db.get("campaigns", int(b.get("campaign_id") or 0)), "Subsequence")
    ENGINE._copy_to_sub(lead, sub, time.time())
    return {"ok": True}


@route("POST", "/api/leads/:id/replace")
def replace_lead(p, q, b):
    lead = need(db.get("leads", p["id"]), "Lead")
    em = (b.get("email") or "").strip().lower()
    if not dnscheck.EMAIL_RE.match(em):
        raise ApiError("Enter a valid email")
    nid = db.insert("leads", {"campaign_id": lead["campaign_id"], "email": em, "first_name": b.get("first_name"),
                              "last_name": b.get("last_name"), "company": lead.get("company"), "fields": lead.get("fields") or {},
                              "mailbox_id": lead.get("mailbox_id"), "source_lead_id": lead["id"], "created_at": time.time()})
    db.update("leads", lead["id"], {"status": "stopped", "pending": 0, "category": lead.get("category") or "Wrong Person"})
    threading.Thread(target=dnscheck.enrich_campaign_leads, args=(lead["campaign_id"],), daemon=True).start()
    return db.get("leads", nid)


@route("POST", "/api/messages/:id/ignore")
def ignore_msg(p, q, b):
    db.update("messages", p["id"], {"ignored": 1 if b.get("ignored", True) else 0})
    return {"ok": True}


@route("DELETE", "/api/messages/:id")
def cancel_scheduled(p, q, b):
    db.run("UPDATE messages SET status='cancelled' WHERE id=? AND status IN ('scheduled','queued')", (p["id"],))
    return {"ok": True}


# ---------------------------------------------------------------- tasks / notes / views
@route("GET", "/api/tasks")
def list_tasks(p, q, b):
    sql = """SELECT t.*, l.email lead_email, l.first_name, c.name campaign_name FROM tasks t
             LEFT JOIN leads l ON l.id=t.lead_id LEFT JOIN campaigns c ON c.id=t.campaign_id WHERE 1=1"""
    args = []
    if q.get("lead_id"):
        sql += " AND t.lead_id=?"
        args.append(int(q["lead_id"]))
    if q.get("open") == "1":
        sql += " AND t.done=0"
    return db.q(sql + " ORDER BY t.done, t.due", args)


@route("POST", "/api/tasks")
def add_task(p, q, b):
    if not (b.get("name") or "").strip():
        raise ApiError("Task name is required")
    tid = db.insert("tasks", {"lead_id": b.get("lead_id"), "campaign_id": b.get("campaign_id"), "name": b["name"],
                              "description": b.get("description") or "", "due": b.get("due"),
                              "priority": b.get("priority") or "Medium", "created_at": time.time()})
    return db.get("tasks", tid)


@route("PUT", "/api/tasks/:id")
def put_task(p, q, b):
    db.update("tasks", p["id"], {k: b[k] for k in ("name", "description", "due", "priority", "done") if k in b})
    return db.get("tasks", p["id"])


@route("DELETE", "/api/tasks/:id")
def del_task(p, q, b):
    db.run("DELETE FROM tasks WHERE id=?", (p["id"],))
    return {"ok": True}


@route("POST", "/api/leads/:id/notes")
def add_note(p, q, b):
    if not (b.get("body") or "").strip():
        raise ApiError("Note is empty")
    nid = db.insert("notes", {"lead_id": p["id"], "body": b["body"], "created_at": time.time()})
    return db.get("notes", nid)


@route("DELETE", "/api/notes/:id")
def del_note(p, q, b):
    db.run("DELETE FROM notes WHERE id=?", (p["id"],))
    return {"ok": True}


@route("GET", "/api/views")
def list_views(p, q, b):
    return db.q("SELECT * FROM views ORDER BY name")


@route("POST", "/api/views")
def add_view(p, q, b):
    if not (b.get("name") or "").strip():
        raise ApiError("View name is required")
    vid = db.insert("views", {"name": b["name"].strip(), "filters": b.get("filters") or {}, "created_at": time.time()})
    return db.get("views", vid)


@route("DELETE", "/api/views/:id")
def del_view(p, q, b):
    db.run("DELETE FROM views WHERE id=?", (p["id"],))
    return {"ok": True}


# ================================================================== global analytics
@route("GET", "/api/analytics")
def analytics(p, q, b):
    t1 = float(q.get("to") or time.time())
    t0 = float(q.get("from") or (t1 - 30 * 86400))
    if q.get("campaign"):
        cids = [int(q["campaign"])] + [r["id"] for r in db.q("SELECT id FROM campaigns WHERE parent_id=?", (int(q["campaign"]),))]
    else:
        cids = [r["id"] for r in db.q("SELECT id FROM campaigns")]
    m = metrics.campaign_metrics(cids, t0, t1)
    days = max(1, min(92, int((t1 - t0) / 86400) + 1))
    daily = metrics.daily_series(cids, days, 0, "UTC")
    new_reached = db.val(f"SELECT COUNT(*) FROM leads WHERE campaign_id IN ({metrics._in(cids)}) AND first_sent_at BETWEEN ? AND ?", (t0, t1))
    fu = db.val(f"""SELECT COUNT(DISTINCT lead_id) FROM messages WHERE campaign_id IN ({metrics._in(cids)}) AND direction='out'
                    AND kind='sequence' AND step_index>0 AND status='sent' AND sent_at BETWEEN ? AND ?""", (t0, t1))
    cats = metrics.category_counts(cids)
    for c in cats:
        c["sentiment"] = metrics.sentiment(c["category"])
    camp_rows = []
    for c in db.q(f"SELECT * FROM campaigns WHERE id IN ({metrics._in(cids)}) AND parent_id IS NULL"):
        mm = metrics.campaign_metrics([c["id"]] + [r["id"] for r in db.q("SELECT id FROM campaigns WHERE parent_id=?", (c["id"],))], t0, t1)
        cc = metrics.category_counts([c["id"]])
        sent_by = {"Positive": 0, "Negative": 0, "Neutral": 0, "Uncategorized": 0}
        for x in cc:
            if x["category"] != "Not assigned":
                sent_by[metrics.sentiment(x["category"])] += x["count"]
        camp_rows.append({"id": c["id"], "name": c["name"], "status": c["status"], "contacted": mm["contacted"], "sent": mm["sent"],
                          "open_rate": mm["open_rate"], "reply_rate": mm["reply_rate"], "positive": mm["positive"],
                          "bounce_rate": mm["bounce_rate"], "replied": mm["replied"], **{k.lower(): v for k, v in sent_by.items()}})
    mrows = metrics.mailbox_health(cids, t0, t1)
    return {"metrics": m, "daily": daily, "lead_stats": {"contacted": m["contacted"], "new": new_reached, "followup": fu,
                                                          "new_pct": metrics.pct(new_reached, m["contacted"]),
                                                          "followup_pct": metrics.pct(fu, m["contacted"])},
            "categories": cats, "campaigns": camp_rows, "providers": metrics.provider_performance(cids, t0, t1),
            "mailboxes": mrows, "domains": metrics.domain_health(mrows), "from": t0, "to": t1}


# ================================================================== exports
def _csv_cell(value):
    # Spreadsheet apps may evaluate imported text, even inside CSV quotes.
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _write_csv(name, header, rows):
    path = paths.downloads_dir() / f"{re.sub(r'[^A-Za-z0-9_-]+', '_', name)}_{time.strftime('%Y%m%d_%H%M%S')}.csv"
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(map(_csv_cell, header))
        w.writerows(map(_csv_cell, row) for row in rows)
    return {"path": str(path)}


def _ts(t):
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(t)) if t else ""


@route("POST", "/api/export")
def export(p, q, b):
    kind, cid = b.get("kind"), b.get("campaign_id")
    c = db.get("campaigns", int(cid)) if cid else None
    if kind == "leads":
        data = list_leads({"id": c["id"]}, dict(b.get("filters") or {}, limit=1000000), {})
        fields = sorted({k for r in data["rows"] for k in (r.get("fields") or {})})
        return _write_csv(f"{c['name']}_leads", ["email", "first_name", "last_name", "company", "status", "category", "email_status",
                                                 "esp", "gateway", "mailbox", "current_step"] + fields,
                          [[r["email"], r["first_name"], r["last_name"], r["company"], r["status"], r["category"], r["email_status"],
                            r["esp"], r["gateway"], r.get("mailbox_email"), r["current_step"]] + [(r.get("fields") or {}).get(f, "") for f in fields]
                           for r in data["rows"]])
    if kind == "sequence":
        rows = metrics.sequence_breakup(c["id"])
        return _write_csv(f"{c['name']}_sequence", ["step", "sent", "opened", "open_rate", "clicked", "click_rate", "replied", "reply_rate",
                                                    "positive", "bounced", "bounce_rate", "sender_bounced", "unsubscribed"],
                          [[r["label"], r["sent"], r["opened"], r["open_rate"], r["clicked"], r["click_rate"], r["replied"], r["reply_rate"],
                            r["positive"], r["bounced"], r["bounce_rate"], r["sender_bounced"], r["unsubscribed"]] for r in rows])
    if kind == "messages":
        data = campaign_messages({"id": c["id"]}, dict(b.get("filters") or {}, limit=1000000), {})
        return _write_csv(f"{c['name']}_messages", ["lead", "step", "from", "to", "subject", "status", "sent_at", "opened_at", "clicked_at",
                                                    "replied_at", "bounce"],
                          [[r["lead_email"], (r["step_index"] or 0) + 1, r["from_addr"], r["to_addr"], r["subject"], r["status"], _ts(r["sent_at"]),
                            _ts(r["opened_at"]), _ts(r["clicked_at"]), _ts(r["replied_at"]), r["bounce"] or ""] for r in data["rows"]])
    raise ApiError("Unknown export")


WINDOW_HOOKS = {}


@route("POST", "/api/window/show")
def window_show(p, q, b):
    fn = WINDOW_HOOKS.get("show")
    return {"ok": bool(fn and fn())}


@route("POST", "/api/save-text")
def save_text(p, q, b):
    """Save a text file (e.g. the sample accounts CSV) into the user's Downloads folder."""
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", b.get("name") or "file.txt")
    path = paths.downloads_dir() / name
    path.write_text(b.get("text") or "", encoding="utf-8")
    return {"path": str(path)}


@route("POST", "/api/open-path")
def open_path(p, q, b):
    import os
    path = b.get("path") or ""
    if path and os.path.exists(path):
        os.startfile(os.path.dirname(path) if os.path.isfile(path) else path)
    return {"ok": True}


@route("POST", "/api/open-url")
def open_url(p, q, b):
    import webbrowser
    url = b.get("url") or ""
    if re.match(r"^https?://", url):
        webbrowser.open(url)
    return {"ok": True}


def to_json(obj):
    return json.dumps(obj, default=str)
