"""End-to-end engine test against a local fake SMTP sink (no real email leaves the machine).

Runs the section-7 acceptance scenario in-process with a controllable clock and leaves a populated
data dir behind (printed at the end) that can be used to look at the UI with realistic data.

usage: python tests/e2e.py [data_dir]
"""
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="eou-e2e-")
os.environ["EOU_DATA_DIR"] = DATA
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ai, api, db, dnscheck, engine, mailer, server  # noqa: E402

# Test domains are fictional (no MX), so skip background verification to keep runs deterministic.
REAL_ENRICH = dnscheck.enrich_campaign_leads
dnscheck.enrich_campaign_leads = lambda campaign_id: None

SENT = []  # (mail_from, rcpts, data)


class SMTPHandler(socketserver.StreamRequestHandler):
    def w(self, s):
        self.wfile.write((s + "\r\n").encode())

    def handle(self):
        self.w("220 fake-smtp ready")
        mail_from, rcpts = None, []
        while True:
            line = self.rfile.readline()
            if not line:
                return
            cmd = line.decode(errors="replace").strip()
            up = cmd.upper()
            if up.startswith(("EHLO", "HELO")):
                self.w("250-fake\r\n250 OK")
            elif up.startswith("MAIL FROM"):
                mail_from, rcpts = cmd[10:].strip("<> "), []
                self.w("250 OK")
            elif up.startswith("RCPT TO"):
                addr = cmd[8:].strip("<> ")
                if "nosuchuser" in addr:
                    self.w("550 5.1.1 User unknown")
                else:
                    rcpts.append(addr)
                    self.w("250 OK")
            elif up == "DATA":
                self.w("354 go ahead")
                buf = []
                while True:
                    ln = self.rfile.readline()
                    if ln in (b".\r\n", b".\n", b""):
                        break
                    buf.append(ln)
                SENT.append((mail_from, rcpts, b"".join(buf).decode(errors="replace")))
                self.w("250 queued")
            elif up == "QUIT":
                self.w("221 bye")
                return
            else:
                self.w("250 OK")


def raw_report(frm, to, report_type, part_type, part_body, subject="Read: your message"):
    return (f"From: {frm}\r\nTo: {to}\r\nSubject: {subject}\r\nMessage-ID: <{report_type}-{time.time_ns()}@x>\r\n"
            f"MIME-Version: 1.0\r\nContent-Type: multipart/report; report-type={report_type}; boundary=\"BB\"\r\n\r\n"
            "--BB\r\nContent-Type: text/plain\r\n\r\nThis is an automatically generated notice.\r\n"
            f"--BB\r\nContent-Type: {part_type}\r\n\r\n{part_body}\r\n--BB--\r\n").encode()


def webhook_receiver():
    got = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}"))
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, got


def _get(url):
    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            return r.status, r.headers.get("Content-Type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()


def check_tracking_listener(tok):
    server.SESSION_TOKEN = "t3st"
    tport, uport = server.free_port(47950), None
    tsrv = server.start_tracking(tport)
    uport = server.free_port(tport + 1)
    usrv = server.start(uport)
    try:
        code, ctype, _ = _get(f"http://127.0.0.1:{tport}/t/o/{tok}.gif")
        check(code == 200 and ctype == "image/gif", "tracking port serves the open pixel")
        code, _, _ = _get(f"http://127.0.0.1:{tport}/api/meta")
        code2, _, body = _get(f"http://127.0.0.1:{tport}/")
        check(code == 404 and code2 == 404 and b"t3st" not in body, "tracking port does not expose the API, UI or session token")
        code, _, _ = _get(f"http://127.0.0.1:{tport}/t/c/{tok}?u=https%3A%2F%2Fevil.example%2Fphish")
        code2, _, _ = _get(f"http://127.0.0.1:{tport}/t/c/no-such-token?u=https%3A%2F%2Fexample.org%2Fcase")
        check(code == 404 and code2 == 404, "tracking port refuses redirects to foreign URLs / unknown tokens")
        req = urllib.request.Request(f"http://127.0.0.1:{tport}/t/c/{tok}?u=https%3A%2F%2Fexample.org%2Fcase")
        opener = urllib.request.build_opener(type("NoRedirect", (urllib.request.HTTPRedirectHandler,),
                                                  {"redirect_request": lambda *a, **k: None}))
        try:
            opener.open(req, timeout=5)
            loc = None
        except urllib.error.HTTPError as e:
            loc = (e.code, e.headers.get("Location"))
        check(loc == (302, "https://example.org/case"), f"tracked link redirects to the real URL ({loc})")
        code, ctype, _ = _get(f"http://127.0.0.1:{uport}/t/o/{tok}.gif")
        check(ctype != "image/gif", "UI port no longer answers tracking requests")
    finally:
        tsrv.shutdown()
        usrv.shutdown()
        server.SESSION_TOKEN = None


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        check.failed += 1


check.failed = 0


def main():
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), SMTPHandler)
    srv.daemon_threads = True
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    db.conn()
    db.set_setting("user_name", "Afzal")
    db.set_setting("workspace_name", "ultimator-outreach.com")

    # three sender mailboxes on the fake SMTP sink (no IMAP)
    mbs = []
    for i, (name, em) in enumerate([("Afzal Khan", "afzal@ultimator-outreach.com"), ("Sara Ali", "sara@ultimator-outreach.com"),
                                    ("Omar Shah", "omar@ultimator-mail.com")]):
        mb = api.create_mailbox({}, {}, {"name": name, "email": em, "provider": "smtp", "smtp_host": "127.0.0.1", "smtp_port": port,
                                         "smtp_security": "none", "daily_limit": 40, "min_gap": 10,
                                         "signature": f"<p>--<br>{name}<br>Ultimator Outreach</p>"})
        mbs.append(mb)
    check(len(mbs) == 3, "created 3 mailboxes")

    c = api.create_campaign({}, {}, {"name": "Q4 Agency Outreach"})
    cid = c["id"]
    csv_text = "Email,First Name,Company,Niche\n" + "\n".join(
        f"lead{i}@example{i % 4}.com,Lead{i},Company {i},SaaS" for i in range(1, 13)) + \
        "\nnosuchuser@example1.com,Ghost,GhostCo,SaaS\nnot-an-email,Bad,Bad,SaaS\nlead1@example1.com,Dup,Dup,SaaS\n"
    parsed = api.csv_parse({}, {}, {"text": csv_text})
    check(parsed["mapping"]["Email"] == "email" and parsed["mapping"]["First Name"] == "first_name", "CSV columns auto-mapped")
    res = api.import_leads({"id": cid}, {}, {"text": csv_text, "mapping": parsed["mapping"]})
    check(res["added"] == 13 and res["invalid"] == 1 and res["duplicates"] == 1, f"import result {res}")

    steps = [
        {"type": "email", "wait_days": 0, "variants": [
            {"subject": "Quick question, {{first_name}}", "body": "<p>Hi {{first_name}},</p><p>{Saw|Noticed} {{company}} works in {{niche}}. <a href=\"https://example.org/case\">Case study</a></p><p>%signature%</p>"},
            {"subject": "Idea for {{company}}", "body": "<p>Hey {{first_name}}, one idea for {{company}}.</p>"}]},
        {"type": "email", "wait_days": 3, "variants": [{"subject": "", "body": "<p>Following up on my note, {{first_name}}.</p>"}]},
        {"type": "manual", "wait_days": 1, "title": "Connect on LinkedIn", "description": "<p>Send a connection request.</p>"},
        {"type": "email", "wait_days": 4, "variants": [{"subject": "Last note", "body": "<p>Closing the loop, {{first_name}}.</p>"}]},
    ]
    api.put_steps({"id": cid}, {}, {"steps": steps})
    probs = api.validate({"id": cid}, {}, {})["problems"]
    check(any("sender" in p for p in probs), "launch blocked without sender accounts")
    api.put_campaign({"id": cid}, {}, {"mailbox_ids": [m["id"] for m in mbs], "tags": ["agency"],
                                        "schedule": {"tz": "UTC", "days": [0, 1, 2, 3, 4, 5, 6], "start": "00:00", "end": "23:59", "interval": 20},
                                        "settings": {"stop_on": "reply", "unsubscribe_footer": True, "company_autopause": True}})
    api.campaign_action({"id": cid}, {}, {"action": "launch"})
    check(db.get("campaigns", cid)["status"] == "active", "campaign launched")
    tr = api.campaign_triggers({"id": cid}, {}, {})
    check(len(tr["upcoming"]) == 10 and tr["per_day"] == 72, f"trigger schedule filled ({tr['per_day']} triggers/day)")

    # --- simulate time: fire triggers with a fake clock
    E = engine.ENGINE
    t = time.time()

    def run_slot(t):
        c2 = db.get("campaigns", cid)
        E.fire_trigger(c2, engine.steps_for(cid), engine.campaign_schedule(c2), t, t)
        E.dispatch_due(t + 61)

    for k in range(6):
        run_slot(t + k * 1200)
    sent_msgs = db.q("SELECT * FROM messages WHERE campaign_id=? AND direction='out' AND status IN ('sent','bounced')", (cid,))
    check(len(sent_msgs) >= 12, f"first-step emails sent across mailboxes ({len(sent_msgs)})")
    used_mb = {m["mailbox_id"] for m in sent_msgs}
    check(len(used_mb) == 3, "all three mailboxes used")
    jit = [m["scheduled_at"] - (m["sent_at"] or 0) for m in sent_msgs]
    qs = db.q("SELECT t.scheduled_at ts, m.scheduled_at ms FROM messages m JOIN triggers t ON t.id=m.trigger_id WHERE m.campaign_id=?", (cid,))
    check(all(30 <= r["ms"] - r["ts"] <= 60 for r in qs), "30-60s jitter applied to every queued send")
    bounced = db.one("SELECT * FROM leads WHERE email='nosuchuser@example1.com'")
    check(bounced["status"] == "bounced", "SMTP 550 recipient marked bounced")
    raw = "\n".join(d for _, _, d in SENT)
    check("Lead1" in raw and "Company 1" in raw and "Ultimator Outreach" in raw, "variables + signature rendered")
    check("{Saw|Noticed}" not in raw and "{{" not in raw, "spintax and variables fully resolved")
    check("unsubscribe" in raw.lower(), "unsubscribe footer added")
    variants = {m["variant_index"] for m in sent_msgs}
    check(variants == {0, 1}, "A/B variants both used")

    # follow-ups only after the 3-day wait
    later = t + 3 * 86400 + 3600
    l2 = db.one("SELECT * FROM leads WHERE campaign_id=? AND status='in_progress' ORDER BY id LIMIT 1", (cid,))
    check(l2["current_step"] == 1 and l2["next_due_at"] > t + 2.9 * 86400, "follow-up scheduled 3 days out")

    # a reply stops the lead and lands in master inbox; company auto-pause stops same-domain lead
    first = db.get("messages", db.val("SELECT id FROM messages WHERE campaign_id=? AND direction='out' AND status='sent' ORDER BY id LIMIT 1", (cid,)))
    lead = db.get("leads", first["lead_id"])
    mb = db.get("mailboxes", first["mailbox_id"])
    reply = {"message_id": "<reply-1@example>", "in_reply_to": first["message_id"], "references": first["message_id"],
             "from": lead["email"], "from_name": lead["first_name"], "to": mb["email"], "subject": "Re: " + first["subject"],
             "date": t + 4000, "auto_submitted": "", "x_autoreply": "", "content_type": "text/plain",
             "body_html": "<p>Sounds interesting - can we book a call on Tuesday?</p>", "body_text": "Sounds interesting - can we book a call on Tuesday?",
             "report": "", "raw_text": ""}
    check(E.process_inbound(mb, reply), "reply matched to lead via In-Reply-To")
    lead = db.get("leads", lead["id"])
    check(lead["status"] == "replied" and lead["is_read"] == 0, "lead stopped on reply and unread in inbox")
    dom = lead["email"].split("@")[1]
    same = db.q("SELECT status FROM leads WHERE campaign_id=? AND email LIKE ? AND id!=?", (cid, "%@" + dom, lead["id"]))
    check(all(s["status"] not in ("not_started", "in_progress") for s in same), "company-level auto-pause stopped same-domain leads")
    api.put_lead({"id": lead["id"]}, {}, {"category": "Meeting Request"})
    check(db.get("leads", lead["id"])["category"] == "Meeting Request", "category set")
    inbox = api.inbox({}, {"folder": "inbox"}, {})
    check(inbox["total"] >= 1 and inbox["rows"][0]["id"] == lead["id"], "reply shows in Master Inbox")

    # reply from the original mailbox, in-thread
    n_before = len(SENT)
    m = api.reply_lead({"id": lead["id"]}, {}, {"body": "<p>Tuesday 3pm works!</p>"})
    check(m["status"] == "sent" and m["mailbox_id"] == mb["id"] and m["in_reply_to"] == "<reply-1@example>", "inbox reply sent in-thread from same mailbox")
    check(len(SENT) == n_before + 1 and "In-Reply-To: <reply-1@example>" in SENT[-1][2], "reply carries In-Reply-To header")

    # OOO reply doesn't stop the lead
    other = db.one("SELECT * FROM leads WHERE campaign_id=? AND status='in_progress' ORDER BY id DESC LIMIT 1", (cid,))
    ooo = dict(reply, message_id="<ooo-1@x>", in_reply_to="", references="", from_=None)
    ooo.update({"from": other["email"], "subject": "Automatic reply: out of office", "auto_submitted": "auto-replied",
                "body_text": "I am out of the office until Monday.", "body_html": "<p>I am out of the office until Monday.</p>"})
    E.process_inbound(db.get("mailboxes", other["mailbox_id"]), ooo)
    other = db.get("leads", other["id"])
    check(other["status"] == "in_progress" and other["category"] == "Out Of Office", "OOO detected, lead keeps going")

    # second step goes out after wait, threaded (empty subject -> Re:)
    run_slot(later)
    for k in range(1, 6):
        run_slot(later + k * 1200)
    s2 = db.q("SELECT * FROM messages WHERE campaign_id=? AND step_index=1 AND status='sent'", (cid,))
    check(len(s2) >= 1 and all(x["subject"].startswith("Re:") and x["in_reply_to"] for x in s2), f"step 2 sent as in-thread reply ({len(s2)})")

    # manual step creates a task
    E.process_manual_steps(db.get("campaigns", cid), engine.steps_for(cid), later + 2 * 86400)
    tasks = db.q("SELECT * FROM tasks WHERE campaign_id=? AND kind='manual_step'", (cid,))
    check(len(tasks) >= 1, f"manual step created tasks ({len(tasks)})")

    # analytics endpoints compute
    a = api.campaign_analytics({"id": cid}, {}, {})
    check(a["metrics"]["sent"] >= 13 and a["metrics"]["replied"] == 1, f"campaign analytics: sent={a['metrics']['sent']} replied={a['metrics']['replied']}")
    g = api.analytics({}, {"to": str(later + 86400)}, {})
    check(g["metrics"]["sent"] >= 13, "global analytics")
    perf = api.performance({"id": cid}, {}, {})
    check(0 <= perf["efficiency"]["score"] <= 10, f"efficiency score {perf['efficiency']['score']}/10")
    lst = api.list_campaigns({}, {}, {})
    check(lst[0]["metrics"]["leads"] == 13, "campaign list metrics")

    # tracking: open + click + unsubscribe
    tok = db.val("SELECT token FROM messages WHERE campaign_id=? AND status='sent' AND body LIKE '%example.org/case%' "
                 "ORDER BY id DESC LIMIT 1", (cid,))
    E.on_open(tok)
    check(E.on_click(tok, "https://example.org/case") is True, "click on a link that is in the email accepted")
    check(E.on_click(tok, "https://evil.example/phish") is False, "click to a URL not in the email rejected (no open redirect)")
    mm = db.one("SELECT * FROM messages WHERE token=?", (tok,))
    check(mm["open_count"] == 2 or mm["open_count"] == 1, "open tracked")
    check(mm["click_count"] == 1, "click tracked")

    # webhooks test payload against a dead URL returns a clean error
    r = api.test_webhook({}, {}, {"url": "http://127.0.0.1:9/hook", "event_type": "Email Reply"})
    check(r["ok"] is False, "webhook test reports failure cleanly")

    # --- raw RFC822 inbound mail through the real parser: read receipt, delayed DSN, failed DSN, reply + webhooks
    hook_srv, HOOKS = webhook_receiver()
    hook_url = f"http://127.0.0.1:{hook_srv.server_address[1]}/hook"
    for ev in ("Email Reply", "Email Bounce"):
        api.add_webhook({"id": cid}, {}, {"name": ev, "url": hook_url, "event_type": ev})
    live = db.q("""SELECT l.*, m.message_id AS out_mid, m.mailbox_id AS out_mb, m.subject AS out_subj FROM leads l
                   JOIN messages m ON m.lead_id=l.id AND m.direction='out' AND m.status='sent'
                   WHERE l.campaign_id=? AND l.status='in_progress' GROUP BY l.id ORDER BY l.id""", (cid,))
    check(len(live) >= 3, f"enough in-progress leads for inbound tests ({len(live)})")
    a, b_, c_ = live[0], live[1], live[-1]
    mba = db.get("mailboxes", a["out_mb"])

    rr = mailer.parse_message(raw_report(a["email"], mba["email"], "disposition-notification",
                                         "message/disposition-notification",
                                         f"Final-Recipient: rfc822; {a['email']}\nDisposition: manual-action/MDN-sent-manually; displayed\n"))
    check(not ai.is_bounce(rr) and E.process_inbound(mba, rr) is False, "read receipt is not a bounce and not a reply")
    check(db.get("leads", a["id"])["status"] == "in_progress", "lead unaffected by its read receipt")

    mbb = db.get("mailboxes", b_["out_mb"])
    dly = mailer.parse_message(raw_report("mailer-daemon@mx.example.net", mbb["email"], "delivery-status", "message/delivery-status",
                                          f"Reporting-MTA: dns; mx.example.net\n\nFinal-Recipient: rfc822; {b_['email']}\n"
                                          "Action: delayed\nStatus: 4.4.7\n", subject="Delivery Status Notification (Delay)"))
    check(not ai.is_bounce(dly), "'delivery delayed' notice is not a bounce")
    E.process_inbound(mbb, dly)
    check(db.get("leads", b_["id"])["status"] == "in_progress", "lead unaffected by a delay notice")

    dsn = mailer.parse_message(raw_report("mailer-daemon@mx.example.net", mbb["email"], "delivery-status", "message/delivery-status",
                                          f"Reporting-MTA: dns; mx.example.net\n\nFinal-Recipient: rfc822; {b_['email']}\n"
                                          "Action: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 user unknown\n",
                                          subject="Undelivered Mail Returned to Sender"))
    check(ai.is_bounce(dsn) and "Action: failed" in dsn["report"], "raw DSN parsed and detected as a bounce")
    check(E.process_inbound(mbb, dsn), "DSN matched to the lead it bounced for")
    check(db.get("leads", b_["id"])["status"] == "bounced", "lead marked bounced from the DSN")

    mbc = db.get("mailboxes", c_["out_mb"])
    raw_reply = (f"From: {c_['first_name']} <{c_['email']}>\r\nTo: {mbc['email']}\r\nSubject: Re: {c_['out_subj']}\r\n"
                 f"Message-ID: <raw-reply-1@example>\r\nIn-Reply-To: {c_['out_mid']}\r\nReferences: {c_['out_mid']}\r\n"
                 "Date: Mon, 07 Dec 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"
                 "Not interested right now, thanks.\r\n\r\nOn Mon, someone wrote:\r\n> Hi there\r\n").encode()
    pr = mailer.parse_message(raw_reply)
    check(E.process_inbound(mbc, pr), "raw RFC822 reply parsed and threaded via In-Reply-To")
    check(db.get("leads", c_["id"])["status"] == "replied", "lead stopped by the raw reply")
    deadline = time.time() + 8
    while time.time() < deadline and not {"Email Reply", "Email Bounce"} <= {h.get("event_type") for h in HOOKS}:
        time.sleep(0.2)
    got = {h.get("event_type"): h for h in HOOKS}
    check("Email Reply" in got and got["Email Reply"]["lead"]["email"] == c_["email"], "'Email Reply' webhook delivered with lead payload")
    check("Email Bounce" in got and got["Email Bounce"]["lead"]["email"] == b_["email"], "'Email Bounce' webhook delivered")
    hook_srv.shutdown()

    # --- the public tracking listener serves only tracking; the UI/API listener no longer serves tracking
    check_tracking_listener(tok)

    # --- DNS unreachable: an address is "unknown" (retried later), never cached or marked invalid
    saved = (dnscheck._resolver.nameservers, dnscheck._resolver.lifetime, dnscheck._resolver.timeout)
    dnscheck._resolver.nameservers, dnscheck._resolver.lifetime, dnscheck._resolver.timeout = ["192.0.2.1"], 1.5, 1.0
    vc = api.create_campaign({}, {}, {"name": "DNS retry"})
    lid = db.insert("leads", {"campaign_id": vc["id"], "email": "someone@dns-offline-test.com", "status": "not_started"})
    try:
        st = dnscheck.verify_email("someone@dns-offline-test.com")
        t0 = time.time()
        st2 = dnscheck.verify_email("other@dns-offline-test.com")
        quick = time.time() - t0
        REAL_ENRICH(vc["id"])
    finally:
        dnscheck._resolver.nameservers, dnscheck._resolver.lifetime, dnscheck._resolver.timeout = saved
    check(st == "unknown", f"DNS timeout gives 'unknown', not 'invalid' ({st})")
    check(st2 == "unknown" and quick < 0.3, f"unknown result remembered briefly, no repeated lookup ({quick:.2f}s)")
    check(not db.one("SELECT 1 FROM domain_cache WHERE domain='dns-offline-test.com'"), "DNS failure not stored")
    check(db.get("leads", lid)["email_status"] is None, "lead left pending while DNS is down")
    # DNS back: the engine's periodic retry verifies it
    dnscheck._UNKNOWN.clear()
    real_mx = dnscheck._mx
    dnscheck._mx = lambda d: [(10, "aspmx.l.google.com")]
    dnscheck.enrich_campaign_leads = REAL_ENRICH
    try:
        E._last_verify_retry = 0
        E._retry_verification(time.time())
        if E._verify_thread:
            E._verify_thread.join(30)
    finally:
        dnscheck._mx = real_mx
        dnscheck.enrich_campaign_leads = lambda campaign_id: None
    lv = db.get("leads", lid)
    check(lv["email_status"] == "valid" and lv["esp"] == "Gmail", f"retry verified the lead once DNS is back ({lv['email_status']})")

    # bounce auto-protection
    db.set_setting("bounce_threshold", 1)
    engine.BOUNCE_MIN_SAMPLE = 5
    E.check_bounce_protection(db.get("campaigns", cid))
    check(db.get("campaigns", cid)["status"] == "paused", "bounce auto-protection paused the campaign")
    db.set_setting("bounce_threshold", 10)
    api.campaign_action({"id": cid}, {}, {"action": "resume"})

    # second, draft campaign for the list
    d = api.create_campaign({}, {}, {"name": "Web Dev Leads (draft)"})
    api.create_folder({}, {}, {"name": "Agencies"})

    # Subject-only mailto opt-out, duplicate address and a stale follow-up trigger.
    stale = db.get("leads", lead["id"])
    duplicate = db.insert("leads", {"campaign_id": d["id"], "email": stale["email"].upper(),
                                     "status": "in_progress", "pending": 1})
    queued = db.insert("messages", {"lead_id": duplicate, "status": "queued", "direction": "out"})
    scheduled = db.insert("messages", {"lead_id": duplicate, "status": "scheduled", "kind": "reply",
                                       "direction": "out", "mailbox_id": mb["id"]})
    pending_reply = db.get("messages", scheduled)
    opt = dict(reply, message_id="<opt-out@example>", subject="Unsubscribe", body_text="", body_html="")
    opt["from"] = stale["email"]
    E.record_reply(mb, stale, opt)
    check(db.get("leads", stale["id"])["unsubscribed"], "subject-only unsubscribe stops original lead")
    copy = db.get("leads", duplicate)
    check(copy["unsubscribed"] and not copy["pending"], "opt-out follows address across campaigns")
    check(db.get("messages", queued)["status"] == "skipped", "opt-out cancels queued follow-up")
    check(db.get("messages", scheduled)["status"] == "skipped", "scheduled replies cancelled on opt-out")
    E.dispatch(pending_reply, t)
    check(db.get("messages", scheduled)["error"] == "recipient opted out", "dispatch rejects stale reply")
    try:
        api.reply_lead({"id": duplicate}, {}, {"body": "Hi"})
    except api.ApiError as err:
        check("Do Not Contact" in str(err), "composer API explains opt-out")
    else:
        check(False, "reply API should reject opted-out recipient")
    E._copy_to_sub(stale, d, t)
    check(not db.val("SELECT 1 FROM leads WHERE campaign_id=? AND source_lead_id=?", (d["id"], stale["id"])),
          "stale lead cannot re-enter a subsequence after opting out")
    print(f"\n{check.failed} failure(s). Fake SMTP received {len(SENT)} messages.")
    print("DATA_DIR=" + DATA)
    srv.shutdown()
    return 1 if check.failed else 0


if __name__ == "__main__":
    sys.exit(main())
