"""The sending engine: schedule triggers, pick leads, send, sync replies, apply stop rules, run subsequences."""
import email.utils
import html as html_mod
import random
import re
import secrets
import threading
import time
import traceback
from datetime import datetime, timedelta
from urllib.parse import quote
from zoneinfo import ZoneInfo

from . import ai, db, dnscheck, events, mailer, render
from .constants import DEFAULT_CAMPAIGN_SETTINGS, DEFAULT_SCHEDULE

FREE_DOMAINS = {"gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com",
                "aol.com", "proton.me", "protonmail.com", "msn.com", "gmx.com", "zoho.com", "yandex.com", "mail.com"}
ACTIVE_LEAD = ("not_started", "in_progress")
BOUNCE_MIN_SAMPLE = 20  # emails sent before bounce auto-protection can trigger


# ---------------------------------------------------------------- schedule helpers
def zone(tz):
    try:
        return ZoneInfo(tz or "UTC")
    except Exception:
        return ZoneInfo("UTC")


def sched(c):
    s = dict(DEFAULT_SCHEDULE)
    s.update({k: v for k, v in (c.get("schedule") or {}).items() if v is not None})
    return s


def csettings(c):
    s = dict(DEFAULT_CAMPAIGN_SETTINGS)
    s.update(c.get("settings") or {})
    return s


def _hm(s, default):
    try:
        h, m = str(s or default).split(":")
        return int(h) * 60 + int(m)
    except ValueError:
        h, m = default.split(":")
        return int(h) * 60 + int(m)


def slot_minutes(s):
    start, end, iv = _hm(s["start"], "09:00"), _hm(s["end"], "18:00"), max(1, int(s.get("interval") or 20))
    return list(range(start, end, iv))


def day_ok(s, d):
    sun_based = (d.weekday() + 1) % 7
    if sun_based not in [int(x) for x in s.get("days") or []]:
        return False
    if s.get("start_date"):
        try:
            if d < datetime.strptime(s["start_date"], "%Y-%m-%d").date():
                return False
        except ValueError:
            pass
    return True


def current_slot(s, now):
    z = zone(s.get("tz"))
    lt = datetime.fromtimestamp(now, z)
    if not day_ok(s, lt.date()):
        return None
    mins = lt.hour * 60 + lt.minute
    iv = max(1, int(s.get("interval") or 20))
    for sm in slot_minutes(s):
        if sm <= mins < sm + iv:
            slot_dt = lt.replace(hour=sm // 60, minute=sm % 60, second=0, microsecond=0)
            return f"{lt.date()} {sm}", slot_dt.timestamp()
    return None


def upcoming_slots(s, now, n=10, days=60):
    z = zone(s.get("tz"))
    lt = datetime.fromtimestamp(now, z)
    out = []
    mins = slot_minutes(s)
    for i in range(days):
        d = (lt + timedelta(days=i)).date()
        if not day_ok(s, d):
            continue
        for sm in mins:
            dt = datetime(d.year, d.month, d.day, sm // 60, sm % 60, tzinfo=z)
            if dt.timestamp() > now:
                out.append(dt.timestamp())
                if len(out) >= n:
                    return out
    return out


def local_midnight(now, tz=None):
    z = zone(tz) if tz else None
    lt = datetime.fromtimestamp(now, z) if z else datetime.fromtimestamp(now)
    return lt.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def campaign_mailbox_ids(c):
    ids = c.get("mailbox_ids") or []
    if not ids and c.get("parent_id"):
        p = db.get("campaigns", c["parent_id"])
        ids = (p or {}).get("mailbox_ids") or []
    return [int(i) for i in ids]


def campaign_schedule(c):
    if c.get("parent_id") and not (c.get("schedule") or {}).get("days"):
        p = db.get("campaigns", c["parent_id"])
        if p:
            return sched(p)
    return sched(c)


def steps_for(cid):
    return db.q("SELECT * FROM steps WHERE campaign_id=? ORDER BY ord", (cid,))


def sent_today(mailbox_id, now):
    return db.val("""SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND direction='out'
                     AND status IN ('sent','queued','bounced') AND COALESCE(sent_at, scheduled_at)>=?""",
                  (mailbox_id, local_midnight(now)))


def set_campaign_status(cid, status, warning=None):
    old = db.get("campaigns", cid)
    db.update("campaigns", cid, {"status": status, "warning": warning})
    if old and old["status"] != status:
        events.log("status", cid, data={"from": old["status"], "to": status, "reason": warning})


# ---------------------------------------------------------------- engine
class Engine:
    def __init__(self, clock=time.time):
        self.clock = clock
        self._stop = threading.Event()
        self._thread = None
        self._sync_lock = threading.Lock()
        self._syncing = set()
        self.lock = threading.RLock()
        self.last_tick = 0
        self.last_sync = 0
        self.errors = []

    # lifecycle
    def start(self):
        if self._thread:
            return
        self._thread = threading.Thread(target=self._loop, name="engine", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()

    def _loop(self):
        while not self._stop.is_set():
            try:
                if db.get_setting("engine_enabled", True):
                    self.tick()
            except Exception:
                self._err(traceback.format_exc())
            self._stop.wait(10)

    def _err(self, msg):
        print(msg)
        self.errors = (self.errors + [{"ts": time.time(), "error": msg[-2000:]}])[-20:]

    def status(self):
        return {"running": bool(self._thread and self._thread.is_alive()), "last_tick": self.last_tick,
                "last_sync": self.last_sync, "errors": self.errors[-5:],
                "enabled": db.get_setting("engine_enabled", True)}

    # main tick
    def tick(self, now=None):
        now = now or self.clock()
        self.last_tick = now
        with self.lock:
            self._tick_locked(now)
        interval = int(db.get_setting("sync_interval", 120) or 120)
        if now - self.last_sync >= interval:
            self.last_sync = now
            threading.Thread(target=self.sync_all, daemon=True).start()

    def _tick_locked(self, now):
        for c in db.q("SELECT * FROM campaigns WHERE status='active'"):
            try:
                if c.get("parent_id"):
                    parent = db.get("campaigns", c["parent_id"])
                    if not parent or parent["status"] not in ("active", "completed"):
                        continue
                self.process_campaign(c, now)
            except Exception:
                self._err(traceback.format_exc())
        self.dispatch_due(now)
        self.housekeeping(now)


    # ------------------------------------------------------------ triggers
    def process_campaign(self, c, now, force=False):
        steps = steps_for(c["id"])
        self.process_manual_steps(c, steps, now)
        s = campaign_schedule(c)
        cur = current_slot(s, now)
        if not cur and not force:
            return None
        key, slot_ts = cur if cur else (f"manual {now}", now)
        rt = c.get("runtime") or {}
        if rt.get("last_slot") == key and not force:
            return None
        rt["last_slot"] = key
        db.update("campaigns", c["id"], {"runtime": rt})
        return self.fire_trigger(c, steps, s, slot_ts, now)

    def fire_trigger(self, c, steps, s, slot_ts, now):
        st = csettings(c)
        log = []
        tid = db.insert("triggers", {"campaign_id": c["id"], "scheduled_at": slot_ts, "status": "running",
                                     "tz": s.get("tz"), "log": []})
        email_steps = [x for x in steps if x["type"] == "email"]
        if not email_steps:
            log.append("No email steps in this campaign.")
        mbs = [db.get("mailboxes", i) for i in campaign_mailbox_ids(c)]
        mbs = [m for m in mbs if m]
        if not mbs:
            log.append("No sender accounts selected.")
        random.shuffle(mbs)
        start_day = local_midnight(now, s.get("tz"))
        new_today = db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND first_sent_at>=?", (c["id"], start_day))
        new_today += db.val("""SELECT COUNT(*) FROM messages m JOIN leads l ON l.id=m.lead_id WHERE m.campaign_id=?
                               AND m.status='queued' AND l.first_sent_at IS NULL""", (c["id"],))
        max_new = int(s.get("max_new_per_day") or 100)
        used_domains = set()
        queued = 0
        for mb in mbs if email_steps else []:
            label = mb["email"]
            if mb.get("status") == "disabled":
                log.append(f"{label}: paused, skipped.")
                continue
            if mb.get("status") == "error" and "auth" in (mb.get("last_error") or "").lower():
                log.append(f"{label}: disconnected ({mb.get('last_error')}).")
                continue
            today = sent_today(mb["id"], now)
            if today >= int(mb.get("daily_limit") or 40):
                log.append(f"{label}: daily limit reached ({today}/{mb.get('daily_limit')}).")
                continue
            gap = int(mb.get("min_gap") or 0) * 60
            if now - (mb.get("last_sent_at") or 0) < gap:
                log.append(f"{label}: minimum time gap not reached.")
                continue
            lead, is_new = self.pick_lead(c, mb, st, steps, now, new_today < max_new, used_domains)
            if not lead:
                log.append(f"{label}: no eligible lead.")
                continue
            if is_new:
                new_today += 1
            when = now + random.uniform(30, 60)
            mid = self.queue_send(c, lead, steps, mb, st, when, tid)
            if mid:
                queued += 1
                db.update("mailboxes", mb["id"], {"last_sent_at": now})
                log.append(f"{label}: queued step {lead['current_step'] + 1} to {lead['email']} "
                           f"at +{int(when - now)}s ({'new lead' if is_new else 'follow-up'}).")
                if st.get("domain_rate_limit"):
                    used_domains.add(lead["email"].split("@")[-1].lower())
        db.update("triggers", tid, {"status": "completed", "log": log + [f"{queued} email(s) queued."]})
        return tid

    def pick_lead(self, c, mb, st, steps, now, new_allowed, used_domains):
        base = ("campaign_id=? AND pending=0 AND paused=0 AND unsubscribed=0 AND next_due_at<=? "
                "AND (email_status IS NULL OR email_status!='invalid')")
        n_steps = len(steps)
        email_idx = [i for i, x in enumerate(steps) if x["type"] == "email"]
        if not email_idx:
            return None, False
        idx_sql = ",".join(str(i) for i in email_idx)
        followups = db.q(f"SELECT * FROM leads WHERE {base} AND status='in_progress' AND mailbox_id=? "
                         f"AND current_step IN ({idx_sql}) ORDER BY next_due_at LIMIT 100", (c["id"], now, mb["id"]))
        news = []
        if new_allowed:
            news = db.q(f"SELECT * FROM leads WHERE {base} AND status='not_started' AND (mailbox_id IS NULL OR mailbox_id=?) "
                        f"AND current_step IN ({idx_sql}) ORDER BY id LIMIT 300", (c["id"], now, mb["id"]))
        iso = st.get("isolated_esp") or "all"
        if iso != "all" or st.get("esp_match"):
            for ld in news:
                if not ld.get("esp") and "@" in (ld["email"] or ""):
                    try:
                        info = dnscheck.domain_info(ld["email"].split("@")[1])
                        ld["esp"] = info.get("esp") or "Others"
                        if info.get("has_mx") is not None:  # don't persist a guess made while DNS was unreachable
                            db.update("leads", ld["id"], {"esp": ld["esp"], "gateway": info.get("gateway")})
                    except Exception:
                        ld["esp"] = "Others"
        if iso != "all":
            want = {"gmail": "Gmail", "outlook": "Outlook", "others": "Others"}[iso]
            news = [x for x in news if (x.get("esp") or "Others") == want]
        if st.get("esp_match") and mb.get("provider") in ("gmail", "outlook"):
            mine = "Gmail" if mb["provider"] == "gmail" else "Outlook"
            news.sort(key=lambda x: 0 if x.get("esp") == mine else 1)
        if used_domains:
            followups = [x for x in followups if x["email"].split("@")[-1].lower() not in used_domains]
            news = [x for x in news if x["email"].split("@")[-1].lower() not in used_domains]
        followups = [x for x in followups if x["current_step"] < n_steps]
        p = int(st.get("followup_priority", 100))
        if followups and (not news or random.random() * 100 < p):
            return followups[0], False
        if news:
            return news[0], True
        return None, False

    def queue_send(self, c, lead, steps, mb, st, when, tid=None):
        idx = lead["current_step"]
        if idx >= len(steps):
            return None
        step = steps[idx]
        variants = step.get("variants") or [{"subject": "", "body": ""}]
        mode = st.get("variant_mode") or "pattern"
        vi = render.pick_variant(variants, lead["id"], mode)
        seed = None if mode == "random" else lead["id"] + idx
        subject, body = render.render_step(variants[vi], lead, mb, c, seed, when)
        in_reply_to, refs = None, None
        if not subject:
            if lead.get("thread_msgid"):
                in_reply_to, refs = lead["thread_msgid"], lead.get("thread_refs")
                ts = lead.get("thread_subject") or ""
                subject = ts if ts.lower().startswith("re:") else f"Re: {ts}"
            else:
                subject = lead.get("thread_subject") or f"Hello {lead.get('first_name') or ''}".strip()
        token = secrets.token_urlsafe(12)
        base = render.tracking_base(db.get_setting("tracking_base_url", ""), mb)
        if st.get("unsubscribe_footer"):
            body += render.unsubscribe_footer(token, base)
        if not st.get("plain_text"):
            body = render.add_tracking(body, token, base, st.get("track_opens", True), st.get("track_clicks", True))
        msgid = email.utils.make_msgid(domain=mb["email"].split("@")[-1])
        mid = db.insert("messages", {
            "lead_id": lead["id"], "campaign_id": c["id"], "step_index": idx, "variant_index": vi,
            "mailbox_id": mb["id"], "direction": "out", "kind": "sequence", "subject": subject, "body": body,
            "from_addr": mb["email"], "to_addr": lead["email"], "message_id": msgid, "in_reply_to": in_reply_to,
            "refs": refs, "token": token, "status": "queued", "scheduled_at": when, "trigger_id": tid,
        })
        db.update("leads", lead["id"], {"pending": 1, "mailbox_id": mb["id"]})
        return mid

    def process_manual_steps(self, c, steps, now):
        manual = [i for i, x in enumerate(steps) if x["type"] == "manual"]
        if not manual:
            return
        idx_sql = ",".join(str(i) for i in manual)
        rows = db.q(f"""SELECT * FROM leads WHERE campaign_id=? AND status IN ('not_started','in_progress') AND pending=0
                        AND paused=0 AND next_due_at<=? AND current_step IN ({idx_sql})""", (c["id"], now))
        for ld in rows:
            step = steps[ld["current_step"]]
            db.insert("tasks", {"lead_id": ld["id"], "campaign_id": c["id"], "name": step.get("title") or "Manual follow up",
                                "description": step.get("description") or "", "due": now, "priority": "Medium",
                                "kind": "manual_step", "created_at": now})
            events.log("manual_step", c["id"], ld["id"], data={"step": ld["current_step"] + 1, "title": step.get("title")})
            ss = ld.get("step_status") or {}
            ss[str(ld["current_step"])] = "task"
            nxt = ld["current_step"] + 1
            upd = {"current_step": nxt, "step_status": ss, "status": "in_progress", "last_activity_at": now}
            if nxt >= len(steps):
                upd.update({"status": "completed", "next_due_at": 0})
            else:
                upd["next_due_at"] = now + int(steps[nxt].get("wait_days") or 0) * 86400
            db.update("leads", ld["id"], upd)

    # ------------------------------------------------------------ dispatch
    def dispatch_due(self, now):
        for m in db.q("""SELECT * FROM messages WHERE status IN ('queued','scheduled') AND scheduled_at<=?
                         ORDER BY scheduled_at LIMIT 50""", (now,)):
            try:
                self.dispatch(m, now)
            except Exception:
                self._err(traceback.format_exc())
                db.update("messages", m["id"], {"status": "failed", "error": "internal error"})
                if m.get("lead_id"):
                    db.update("leads", m["lead_id"], {"pending": 0})

    def dispatch(self, m, now):
        mb = db.get("mailboxes", m["mailbox_id"]) if m.get("mailbox_id") else None
        lead = db.get("leads", m["lead_id"]) if m.get("lead_id") else None
        camp = db.get("campaigns", m["campaign_id"]) if m.get("campaign_id") else None
        if not mb or not lead:
            db.update("messages", m["id"], {"status": "failed", "error": "mailbox or lead no longer exists"})
            return
        st = csettings(camp or {})
        if lead["unsubscribed"] and m["kind"] in ("sequence", "reply"):
            db.update("messages", m["id"], {"status": "skipped", "error": "recipient opted out"})
            return
        if m["kind"] == "sequence":
            if (not camp or camp["status"] != "active" or lead["status"] not in ACTIVE_LEAD
                    or lead["paused"]):
                db.update("messages", m["id"], {"status": "skipped", "error": "lead or campaign no longer active"})
                db.update("leads", lead["id"], {"pending": 0})
                return
        bcc = [x for x in [mb.get("bcc_crm")] + (m.get("bcc") or "").split(",") if x and x.strip()]
        msg = mailer.build_message(mb, lead["email"], m["subject"] or "", m["body"] or "",
                                   plain_only=bool(st.get("plain_text")) and m["kind"] == "sequence",
                                   message_id=m["message_id"], in_reply_to=m.get("in_reply_to"), references=m.get("refs"),
                                   cc=m.get("cc"), list_unsub=f"<mailto:{mb['email']}?subject=unsubscribe>")
        try:
            mailer.send(mb, msg, extra_bcc=bcc)
        except mailer.SendError as e:
            self.on_send_error(m, mb, lead, camp, e, now)
            return
        db.update("messages", m["id"], {"status": "sent", "sent_at": now, "error": None})
        mbupd = {"last_sent_at": now}
        if mb.get("status") == "error":
            mbupd.update({"status": "active", "last_error": None})
        db.update("mailboxes", mb["id"], mbupd)
        thread = {}
        if m.get("in_reply_to"):
            thread = {"thread_msgid": m["message_id"], "thread_refs": ((m.get("refs") or "") + " " + m["message_id"]).strip()}
        else:
            thread = {"thread_msgid": m["message_id"], "thread_refs": m["message_id"], "thread_subject": m["subject"]}
        if m["kind"] == "sequence":
            steps = steps_for(camp["id"])
            idx = m["step_index"]
            ss = lead.get("step_status") or {}
            ss[str(idx)] = "sent"
            nxt = idx + 1
            upd = dict(thread, pending=0, current_step=nxt, last_sent_at=now, last_activity_at=now,
                       status="in_progress", step_status=ss)
            if not lead.get("first_sent_at"):
                upd["first_sent_at"] = now
            if nxt >= len(steps):
                upd.update({"status": "completed", "next_due_at": 0})
            else:
                upd["next_due_at"] = now + int(steps[nxt].get("wait_days") or 0) * 86400
            db.update("leads", lead["id"], upd)
            if not lead.get("first_sent_at"):
                events.log("first_sent", camp["id"], lead["id"], m["id"])
            events.log("sent", camp["id"], lead["id"], m["id"], {"step": idx + 1, "mailbox": mb["email"]})
        else:
            db.update("leads", lead["id"], dict(thread, last_activity_at=now))
            events.log("manual_reply", m.get("campaign_id"), lead["id"], m["id"], {"mailbox": mb["email"]})

    def on_send_error(self, m, mb, lead, camp, e, now):
        if e.kind == "bounce":
            db.update("messages", m["id"], {"status": "bounced", "bounce": "bounce", "error": str(e), "sent_at": now})
            ss = lead.get("step_status") or {}
            ss[str(m.get("step_index"))] = "bounced"
            db.update("leads", lead["id"], {"status": "bounced", "pending": 0, "step_status": ss, "last_activity_at": now})
            events.log("bounce", m.get("campaign_id"), lead["id"], m["id"], {"type": "bounce", "error": str(e)})
            if camp:
                self.check_bounce_protection(camp)
                self.apply_subsequences(db.get("leads", lead["id"]), "bounced")
        elif e.kind == "sender_bounce":
            db.update("messages", m["id"], {"status": "failed", "bounce": "sender_bounce", "error": str(e), "sent_at": now})
            n = db.val("SELECT COUNT(*) FROM messages WHERE lead_id=? AND bounce='sender_bounce'", (lead["id"],))
            upd = {"pending": 0, "category": "Sender Originated Bounce"}
            if n >= 2:
                upd["status"] = "blocked"
            db.update("leads", lead["id"], upd)
            events.log("bounce", m.get("campaign_id"), lead["id"], m["id"], {"type": "sender_bounce", "error": str(e)})
        else:
            db.update("messages", m["id"], {"status": "failed", "error": str(e)})
            db.update("leads", lead["id"], {"pending": 0})
            db.update("mailboxes", mb["id"], {"status": "error", "last_error": str(e)[:300]})

    def check_bounce_protection(self, camp):
        st = csettings(camp)
        if not st.get("bounce_autopause") or camp["status"] != "active":
            return
        sent = db.val("SELECT COUNT(*) FROM messages WHERE campaign_id=? AND direction='out' AND kind='sequence' "
                      "AND status IN ('sent','bounced')", (camp["id"],))
        bounced = db.val("SELECT COUNT(*) FROM messages WHERE campaign_id=? AND bounce='bounce'", (camp["id"],))
        threshold = float(db.get_setting("bounce_threshold", 10) or 10)
        if sent >= BOUNCE_MIN_SAMPLE and bounced * 100.0 / sent > threshold:
            set_campaign_status(camp["id"], "paused",
                                f"Auto-paused: bounce rate {bounced * 100.0 / sent:.1f}% is above {threshold:g}%")

    # ------------------------------------------------------------ housekeeping
    def housekeeping(self, now):
        self._retry_verification(now)
        db.run("UPDATE leads SET snoozed_until=NULL, is_read=0 WHERE snoozed_until IS NOT NULL AND snoozed_until<=?", (now,))
        db.run("UPDATE leads SET is_read=0 WHERE reminder_at IS NOT NULL AND reminder_at<=? AND is_read=1 "
               "AND (last_activity_at IS NULL OR last_activity_at<reminder_at)", (now,))
        db.run("""UPDATE leads SET pending=0 WHERE pending=1 AND id NOT IN
                  (SELECT lead_id FROM messages WHERE status='queued' AND lead_id IS NOT NULL)""")
        # finished campaigns
        for c in db.q("SELECT id FROM campaigns WHERE status='active'"):
            left = db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND status IN ('not_started','in_progress')", (c["id"],))
            total = db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=?", (c["id"],))
            if total and not left:
                set_campaign_status(c["id"], "completed")
        # re-engagement subsequences
        for sub in db.q("SELECT * FROM campaigns WHERE parent_id IS NOT NULL AND status='active'"):
            cond = sub.get("sub_condition") or {}
            if cond.get("type") != "reengage":
                continue
            delay = float(cond.get("delay_days") or 0) * 86400
            rows = db.q("""SELECT * FROM leads WHERE campaign_id=? AND status='completed' AND last_reply_at IS NULL
                           AND last_sent_at<=? AND id NOT IN (SELECT source_lead_id FROM leads WHERE campaign_id=?
                           AND source_lead_id IS NOT NULL)""", (sub["parent_id"], now - delay, sub["id"]))
            for ld in rows:
                self._copy_to_sub(ld, sub, now)

    _last_verify_retry = 0.0
    _verify_thread = None

    def _retry_verification(self, now):
        """Leads whose email couldn't be verified (e.g. DNS was offline) stay pending; retry them every 15 minutes
        in the background so the engine lock is never held during DNS lookups."""
        if time.time() - self._last_verify_retry < 900 or (self._verify_thread and self._verify_thread.is_alive()):
            return
        self._last_verify_retry = time.time()
        ids = [r["campaign_id"] for r in db.q("SELECT DISTINCT campaign_id FROM leads WHERE email_status IS NULL "
                                               "AND campaign_id IS NOT NULL")]
        if ids:
            def run():
                for cid in ids:
                    try:
                        dnscheck.enrich_campaign_leads(cid)
                    except Exception:
                        traceback.print_exc()
            self._verify_thread = threading.Thread(target=run, name="verify-retry", daemon=True)
            self._verify_thread.start()

    # ------------------------------------------------------------ subsequences
    def apply_subsequences(self, lead, trigger, text=""):
        if not lead:
            return
        now = self.clock()
        for sub in db.q("SELECT * FROM campaigns WHERE parent_id=? AND status IN ('active','draft','paused')",
                        (lead["campaign_id"],)):
            cond = sub.get("sub_condition") or {}
            t = cond.get("type")
            ok = False
            if t == "category" and trigger == "category":
                ok = lead.get("category") in (cond.get("categories") or [])
            elif t == "text" and trigger == "reply":
                kws = [k.strip().lower() for k in (cond.get("text") or "").split(",") if k.strip()]
                ok = any(k in (text or "").lower() for k in kws)
            elif t == "bounced" and trigger == "bounced":
                ok = True
            if ok:
                self._copy_to_sub(lead, sub, now + float(cond.get("delay_days") or 0) * 86400)

    def _copy_to_sub(self, lead, sub, due):
        if lead.get("unsubscribed") or db.val(
                "SELECT 1 FROM leads WHERE email=? COLLATE NOCASE AND unsubscribed=1 LIMIT 1", (lead["email"],)):
            return
        if db.val("SELECT COUNT(*) FROM leads WHERE campaign_id=? AND source_lead_id=?", (sub["id"], lead["id"])):
            return
        db.insert("leads", {
            "campaign_id": sub["id"], "email": lead["email"], "first_name": lead.get("first_name"),
            "last_name": lead.get("last_name"), "company": lead.get("company"), "fields": lead.get("fields") or {},
            "linkedin": lead.get("linkedin"), "website": lead.get("website"), "email_status": lead.get("email_status"),
            "esp": lead.get("esp"), "gateway": lead.get("gateway"), "mailbox_id": lead.get("mailbox_id"),
            "status": "not_started", "next_due_at": due, "thread_subject": lead.get("thread_subject"),
            "thread_msgid": lead.get("thread_msgid"), "thread_refs": lead.get("thread_refs"),
            "source_lead_id": lead["id"], "category": lead.get("category"), "created_at": time.time(),
        })

    # ------------------------------------------------------------ tracking
    def on_open(self, token):
        m = db.one("SELECT * FROM messages WHERE token=?", (token,))
        if not m:
            return
        now = time.time()
        db.update("messages", m["id"], {"open_count": (m["open_count"] or 0) + 1, "opened_at": m["opened_at"] or now})
        db.update("leads", m["lead_id"], {"last_activity_at": now})
        events.log("open", m["campaign_id"], m["lead_id"], m["id"])
        self._stop_on(m, "open")

    def on_click(self, token, url) -> bool:
        """Records a click. Returns False (and the server answers 404) unless `url` is a link that really appears in
        that message, so the public tracking port can't be used as an open redirect."""
        m = db.one("SELECT * FROM messages WHERE token=?", (token,))
        if not m or not url:
            return False
        body = html_mod.unescape(m.get("body") or "")
        if quote(url, safe="") not in body and f'"{url}"' not in body and f"'{url}'" not in body:
            return False
        now = time.time()
        links = (m.get("links") or []) + [{"url": url, "ts": now}]
        db.update("messages", m["id"], {"click_count": (m["click_count"] or 0) + 1, "clicked_at": m["clicked_at"] or now,
                                        "links": links[-50:], "opened_at": m["opened_at"] or now})
        db.update("leads", m["lead_id"], {"last_activity_at": now})
        events.log("click", m["campaign_id"], m["lead_id"], m["id"], {"url": url})
        self._stop_on(m, "click")
        return True

    def on_unsubscribe(self, token):
        m = db.one("SELECT * FROM messages WHERE token=?", (token,))
        if not m:
            return False
        self.unsubscribe_lead(m["lead_id"], m["campaign_id"], m["id"])
        return True

    def unsubscribe_lead(self, lead_id, campaign_id, message_id=None):
        self.suppress_address(lead_id)
        events.log("unsubscribe", campaign_id, lead_id, message_id)

    def suppress_address(self, lead_id):
        """Apply the same address-wide opt-out policy used by CSV imports."""
        with db.transaction():
            lead = db.get("leads", lead_id)
            if not lead:
                return
            db.run("""UPDATE leads SET unsubscribed=1, pending=0, category='Do Not Contact',
                      status=CASE WHEN status='blocked' THEN status ELSE 'unsubscribed' END
                      WHERE email=? COLLATE NOCASE""", (lead["email"],))
            db.run("""UPDATE messages SET status='skipped' WHERE status IN ('queued','scheduled')
                      AND lead_id IN (SELECT id FROM leads WHERE email=? COLLATE NOCASE)""", (lead["email"],))

    def _stop_on(self, m, what):
        camp = db.get("campaigns", m["campaign_id"]) if m.get("campaign_id") else None
        if not camp or csettings(camp).get("stop_on") != what:
            return
        lead = db.get("leads", m["lead_id"])
        if lead and lead["status"] in ACTIVE_LEAD:
            db.update("leads", lead["id"], {"status": "stopped", "pending": 0})
            db.run("UPDATE messages SET status='skipped' WHERE lead_id=? AND status='queued'", (lead["id"],))

    # ------------------------------------------------------------ reply sync
    def sync_all(self):
        for mb in db.q("SELECT * FROM mailboxes WHERE imap_host IS NOT NULL AND imap_host!='' AND status!='disabled'"):
            self.sync_mailbox(mb["id"])

    def sync_mailbox(self, mailbox_id):
        with self._sync_lock:
            if mailbox_id in self._syncing:
                return {"ok": False, "error": "sync already running"}
            self._syncing.add(mailbox_id)
        try:
            mb = db.get("mailboxes", mailbox_id)
            if not mb or not mb.get("imap_host"):
                return {"ok": False, "error": "IMAP not configured"}
            try:
                msgs, max_uid = mailer.fetch_new(mb, mb.get("last_uid") or 0)
            except Exception as e:
                db.update("mailboxes", mailbox_id, {"status": "error", "last_error": f"IMAP: {e}"[:300]})
                return {"ok": False, "error": str(e)}
            n = 0
            for uid, p in msgs:
                try:
                    if self.process_inbound(mb, p):
                        n += 1
                except Exception:
                    self._err(traceback.format_exc())
            upd = {"last_uid": max_uid, "last_sync": time.time()}
            if mb.get("status") == "error" and (mb.get("last_error") or "").startswith("IMAP"):
                upd.update({"status": "active", "last_error": None})
            db.update("mailboxes", mailbox_id, upd)
            return {"ok": True, "processed": n, "fetched": len(msgs)}
        finally:
            with self._sync_lock:
                self._syncing.discard(mailbox_id)

    def process_inbound(self, mb, p):
        if p["message_id"] and db.val("SELECT COUNT(*) FROM messages WHERE message_id=? AND direction='in'", (p["message_id"],)):
            return False
        tag = ((mb.get("warmup") or {}).get("tag") or "").strip()
        if tag and (tag in p["subject"] or tag in p["body_text"]):
            return False
        if ai.is_bounce(p):
            return self.handle_bounce_report(mb, p)
        if p.get("content_type") == "multipart/report":
            return False  # read receipt / "delivery delayed" notice: neither a bounce nor a human reply
        ids = re.findall(r"<[^>]+>", f"{p['in_reply_to']} {p['references']}")
        orig = None
        if ids:
            orig = db.one(f"SELECT * FROM messages WHERE direction='out' AND message_id IN ({','.join('?' * len(ids))}) "
                          f"ORDER BY id DESC LIMIT 1", ids)
        lead = db.get("leads", orig["lead_id"]) if orig else None
        if not lead and p["from"]:
            lead = db.one("""SELECT * FROM leads WHERE lower(email)=? AND first_sent_at IS NOT NULL
                             ORDER BY (mailbox_id=?) DESC, last_sent_at DESC LIMIT 1""", (p["from"], mb["id"]))
        if not lead:
            return False
        return self.record_reply(mb, lead, p, orig)

    def record_reply(self, mb, lead, p, orig=None):
        now = self.clock()
        camp = db.get("campaigns", lead["campaign_id"])
        st = csettings(camp or {})
        text = ai.strip_quoted(p["body_text"])
        ooo = ai.is_ooo({**p, "body_text": text})
        mid = db.insert("messages", {
            "lead_id": lead["id"], "campaign_id": lead["campaign_id"], "step_index": orig["step_index"] if orig else None,
            "mailbox_id": mb["id"], "direction": "in", "kind": "reply", "subject": p["subject"], "body": p["body_html"],
            "from_addr": p["from"], "to_addr": mb["email"], "message_id": p["message_id"], "in_reply_to": p["in_reply_to"],
            "refs": p["references"], "status": "received", "received_at": p.get("date") or now, "is_ooo": 1 if ooo else 0,
        })
        if orig:
            db.update("messages", orig["id"], {"replied_at": orig.get("replied_at") or now})
        refs = (p["references"] or "") + " " + (p["message_id"] or "")
        upd = {"is_read": 0, "archived": 0, "last_reply_at": now, "last_activity_at": now,
               "thread_msgid": p["message_id"] or lead.get("thread_msgid"), "thread_refs": refs.strip()[-4000:]}
        events.log("reply", lead["campaign_id"], lead["id"], mid, {"ooo": ooo, "from": p["from"]})
        new_cat = None
        if ooo:
            if not lead.get("category"):
                new_cat = "Out Of Office"
        else:
            if lead["status"] in ACTIVE_LEAD + ("completed",):
                upd["status"] = "replied"
                upd["pending"] = 0
                db.run("UPDATE messages SET status='skipped' WHERE lead_id=? AND status='queued'", (lead["id"],))
            if ai.requested_opt_out(p["subject"], text):
                upd.update({"unsubscribed": 1, "status": "unsubscribed"})
                new_cat = "Do Not Contact"
                events.log("unsubscribe", lead["campaign_id"], lead["id"], mid)
            elif st.get("ai_categorize"):
                cat, src = ai.classify(p["subject"], p["body_text"], db.get_setting("anthropic_api_key", ""))
                new_cat = cat
                if src.startswith("ai-error"):
                    self._err(f"AI categorisation: {src}")
            if st.get("company_autopause"):
                dom = lead["email"].split("@")[-1].lower()
                if dom not in FREE_DOMAINS:
                    db.run("""UPDATE leads SET status='stopped', pending=0 WHERE campaign_id=? AND id!=?
                              AND lower(email) LIKE ? AND status IN ('not_started','in_progress')""",
                           (lead["campaign_id"], lead["id"], "%@" + dom))
        db.update("leads", lead["id"], upd)
        if new_cat:
            self.set_category(lead["id"], new_cat)
        db.update("messages", mid, {"category": new_cat})
        self.apply_subsequences(db.get("leads", lead["id"]), "reply", text)
        return True

    def set_category(self, lead_id, category):
        lead = db.get("leads", lead_id)
        if not lead:
            return
        if category == "Do Not Contact":
            self.suppress_address(lead_id)
        elif lead.get("category") != category:
            db.update("leads", lead_id, {"category": category})
        if lead.get("category") == category:
            return
        events.log("category", lead["campaign_id"], lead_id, data={"from": lead.get("category"), "to": category})
        if category:
            self.apply_subsequences(db.get("leads", lead_id), "category")

    def handle_bounce_report(self, mb, p):
        blob = (p.get("report") or "") + "\n" + (p.get("raw_text") or "")
        addrs = set(a.lower() for a in re.findall(r"(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)", blob, re.I))
        if not addrs:
            cands = set(a.lower().strip(".") for a in re.findall(r"[\w.+'\-]+@[\w\-]+\.[\w.\-]+", blob))
            cands.discard(mb["email"].lower())
            addrs = cands
        sender_side = bool(re.search(r"\b5\.7\.\d+\b|spam|blocked|blacklist|dmarc|spf|reputation", blob, re.I)) \
            and not re.search(r"\b5\.1\.[0-9]\b|user unknown|does not exist|no such user|mailbox unavailable", blob, re.I)
        hit = False
        for a in addrs:
            lead = db.one("""SELECT * FROM leads WHERE lower(email)=? AND first_sent_at IS NOT NULL
                             ORDER BY (mailbox_id=?) DESC, last_sent_at DESC LIMIT 1""", (a, mb["id"]))
            if not lead:
                continue
            hit = True
            last = db.one("SELECT * FROM messages WHERE lead_id=? AND direction='out' ORDER BY id DESC LIMIT 1", (lead["id"],))
            kind = "sender_bounce" if sender_side else "bounce"
            if last:
                db.update("messages", last["id"], {"bounce": kind, "status": "bounced" if kind == "bounce" else last["status"]})
            if kind == "bounce":
                ss = lead.get("step_status") or {}
                if last:
                    ss[str(last.get("step_index"))] = "bounced"
                db.update("leads", lead["id"], {"status": "bounced", "pending": 0, "step_status": ss})
            else:
                db.update("leads", lead["id"], {"category": "Sender Originated Bounce"})
            events.log("bounce", lead["campaign_id"], lead["id"], last["id"] if last else None, {"type": kind})
            camp = db.get("campaigns", lead["campaign_id"])
            if camp and kind == "bounce":
                self.check_bounce_protection(camp)
                self.apply_subsequences(db.get("leads", lead["id"]), "bounced")
        return hit


ENGINE = Engine()
