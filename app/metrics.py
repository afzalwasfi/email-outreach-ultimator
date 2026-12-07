"""Metric queries shared by the campaign list, campaign analytics and global analytics.

Definitions (shown as tooltips in the UI):
  contacted      = leads that received at least one email
  open rate      = unique opened leads / contacted
  click rate     = unique clicked leads / contacted
  reply rate     = unique replied leads (excluding out-of-office) / contacted
  bounce rate    = bounced emails / emails sent
"""
import time
from datetime import datetime, timedelta

from . import db, engine
from .constants import NEGATIVE_CATEGORIES, NEUTRAL_CATEGORIES, POSITIVE_CATEGORIES

POS = tuple(POSITIVE_CATEGORIES)


def pct(a, b):
    return round(a * 100.0 / b, 1) if b else 0.0


def _in(ids):
    return ",".join(str(int(i)) for i in ids) or "-1"


def campaign_metrics(cids, t0=None, t1=None):
    """Aggregate metrics for one or more campaign ids. Optional time window on message timestamps."""
    ids = _in(cids)
    tw_out = tw_in = ""
    params_out, params_in = [], []
    if t0 is not None:
        tw_out = " AND m.sent_at BETWEEN ? AND ?"
        tw_in = " AND m.received_at BETWEEN ? AND ?"
        params_out, params_in = [t0, t1], [t0, t1]
    out = f"FROM messages m WHERE m.campaign_id IN ({ids}) AND m.direction='out' AND m.kind='sequence' AND m.status IN ('sent','bounced'){tw_out}"
    r = {}
    r["leads"] = db.val(f"SELECT COUNT(*) FROM leads WHERE campaign_id IN ({ids})")
    r["sent"] = db.val(f"SELECT COUNT(*) {out}", params_out)
    r["contacted"] = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {out}", params_out)
    r["opened"] = db.val(f"SELECT COALESCE(SUM(m.open_count),0) {out}", params_out)
    r["unique_opened"] = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {out} AND m.opened_at IS NOT NULL", params_out)
    r["clicked"] = db.val(f"SELECT COALESCE(SUM(m.click_count),0) {out}", params_out)
    r["unique_clicked"] = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {out} AND m.clicked_at IS NOT NULL", params_out)
    r["bounced"] = db.val(f"SELECT COUNT(*) FROM messages m WHERE m.campaign_id IN ({ids}) AND m.bounce='bounce'{tw_out}", params_out)
    r["sender_bounced"] = db.val(f"SELECT COUNT(*) FROM messages m WHERE m.campaign_id IN ({ids}) AND m.bounce='sender_bounce'{tw_out}", params_out)
    inb = f"FROM messages m WHERE m.campaign_id IN ({ids}) AND m.direction='in' AND m.ignored=0{tw_in}"
    r["replied"] = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {inb} AND m.is_ooo=0", params_in)
    r["replied_ooo"] = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {inb}", params_in)
    r["positive"] = db.val(f"SELECT COUNT(*) FROM leads WHERE campaign_id IN ({ids}) AND category IN ({','.join('?' * len(POS))})", POS)
    r["unsubscribed"] = db.val(f"SELECT COUNT(*) FROM leads WHERE campaign_id IN ({ids}) AND unsubscribed=1")
    done = db.val(f"SELECT COUNT(*) FROM leads WHERE campaign_id IN ({ids}) AND status NOT IN ('not_started','in_progress')")
    r["progress"] = pct(done, r["leads"])
    c = r["contacted"]
    r["open_rate"] = pct(r["unique_opened"], c)
    r["click_rate"] = pct(r["unique_clicked"], c)
    r["reply_rate"] = pct(r["replied"], c)
    r["reply_ooo_rate"] = pct(r["replied_ooo"], c)
    r["positive_rate"] = pct(r["positive"], c)
    r["bounce_rate"] = pct(r["bounced"], r["sent"])
    r["sender_bounce_rate"] = pct(r["sender_bounced"], r["sent"])
    r["unsub_rate"] = pct(r["unsubscribed"], c)
    return r


def lead_status_counts(cid):
    rows = db.q("SELECT status, COUNT(*) n FROM leads WHERE campaign_id=? GROUP BY status", (cid,))
    d = {r["status"]: r["n"] for r in rows}
    total = sum(d.values())
    unique = db.val("SELECT COUNT(DISTINCT lower(email)) FROM leads WHERE campaign_id=?", (cid,))
    return {
        "total": total, "unique": unique, "not_started": d.get("not_started", 0), "in_progress": d.get("in_progress", 0),
        "completed": sum(v for k, v in d.items() if k in ("completed", "replied", "stopped", "unsubscribed", "bounced")),
        "blocked": d.get("blocked", 0), "by_status": d,
    }


def daily_series(cids, days_back=14, days_fwd=0, tz="UTC", campaign=None):
    """Per-day sent/opened/clicked/replied/bounced (+ predicted sends for future days)."""
    z = engine.zone(tz)
    today = datetime.now(z).replace(hour=0, minute=0, second=0, microsecond=0)
    ids = _in(cids)
    out = []
    for i in range(-days_back + 1, 1):
        d0 = today + timedelta(days=i)
        a, b = d0.timestamp(), (d0 + timedelta(days=1)).timestamp()
        out.append({
            "date": d0.strftime("%Y-%m-%d"), "label": d0.strftime("%d %b"),
            "sent": db.val(f"SELECT COUNT(*) FROM messages WHERE campaign_id IN ({ids}) AND direction='out' AND kind='sequence' AND status IN ('sent','bounced') AND sent_at>=? AND sent_at<?", (a, b)),
            "opened": db.val(f"SELECT COUNT(*) FROM messages WHERE campaign_id IN ({ids}) AND direction='out' AND opened_at>=? AND opened_at<?", (a, b)),
            "clicked": db.val(f"SELECT COUNT(*) FROM messages WHERE campaign_id IN ({ids}) AND direction='out' AND clicked_at>=? AND clicked_at<?", (a, b)),
            "replied": db.val(f"SELECT COUNT(DISTINCT lead_id) FROM messages WHERE campaign_id IN ({ids}) AND direction='in' AND is_ooo=0 AND received_at>=? AND received_at<?", (a, b)),
            "positive": db.val(f"""SELECT COUNT(DISTINCT m.lead_id) FROM messages m JOIN leads l ON l.id=m.lead_id WHERE m.campaign_id IN ({ids})
                                  AND m.direction='in' AND m.received_at>=? AND m.received_at<? AND l.category IN ({','.join('?' * len(POS))})""", (a, b) + POS),
            "bounced": db.val(f"SELECT COUNT(*) FROM messages WHERE campaign_id IN ({ids}) AND bounce='bounce' AND sent_at>=? AND sent_at<?", (a, b)),
            "unsubscribed": db.val(f"SELECT COUNT(*) FROM events WHERE campaign_id IN ({ids}) AND type='unsubscribe' AND ts>=? AND ts<?", (a, b)),
            "predicted": 0,
        })
    if days_fwd and campaign:
        for p in predict(campaign, days_fwd, tz):
            out.append(p)
    return out


def predict(c, days, tz):
    """Send prediction: project remaining sends across future days given schedule + mailbox capacity."""
    s = engine.campaign_schedule(c)
    steps = engine.steps_for(c["id"])
    n_email = len([x for x in steps if x["type"] == "email"])
    remaining = 0
    for ld in db.q("SELECT current_step, status FROM leads WHERE campaign_id=? AND status IN ('not_started','in_progress')", (c["id"],)):
        remaining += len([x for x in steps[ld["current_step"]:] if x["type"] == "email"])
    mbs = [db.get("mailboxes", i) for i in engine.campaign_mailbox_ids(c)]
    per_day_slots = len(engine.slot_minutes(s))
    cap = sum(min(int(m.get("daily_limit") or 40), per_day_slots) for m in mbs if m)
    z = engine.zone(tz)
    today = datetime.now(z).replace(hour=0, minute=0, second=0, microsecond=0)
    out = []
    for i in range(1, days + 1):
        d0 = today + timedelta(days=i)
        n = 0
        if c["status"] in ("active", "draft", "paused") and engine.day_ok(s, d0.date()) and remaining > 0:
            n = min(cap, remaining)
            remaining -= n
        out.append({"date": d0.strftime("%Y-%m-%d"), "label": d0.strftime("%d %b"), "sent": 0, "opened": 0, "clicked": 0,
                    "replied": 0, "positive": 0, "bounced": 0, "unsubscribed": 0, "predicted": n})
    return out


def sequence_breakup(cid):
    steps = engine.steps_for(cid)
    rows = []
    for i, st in enumerate(steps):
        base = "FROM messages WHERE campaign_id=? AND step_index=? AND direction='out' AND kind='sequence'"
        sent = db.val(f"SELECT COUNT(*) {base} AND status IN ('sent','bounced')", (cid, i))
        opened = db.val(f"SELECT COUNT(*) {base} AND opened_at IS NOT NULL", (cid, i))
        clicked = db.val(f"SELECT COUNT(*) {base} AND clicked_at IS NOT NULL", (cid, i))
        replied = db.val("SELECT COUNT(DISTINCT lead_id) FROM messages WHERE campaign_id=? AND step_index=? AND direction='in' AND is_ooo=0", (cid, i))
        positive = db.val(f"""SELECT COUNT(DISTINCT m.lead_id) FROM messages m JOIN leads l ON l.id=m.lead_id WHERE m.campaign_id=?
                              AND m.step_index=? AND m.direction='in' AND l.category IN ({','.join('?' * len(POS))})""", (cid, i) + POS)
        bounced = db.val(f"SELECT COUNT(*) {base} AND bounce='bounce'", (cid, i))
        sbounced = db.val(f"SELECT COUNT(*) {base} AND bounce='sender_bounce'", (cid, i))
        unsub = db.val("""SELECT COUNT(*) FROM events e JOIN messages m ON m.id=e.message_id
                          WHERE e.campaign_id=? AND e.type='unsubscribe' AND m.step_index=?""", (cid, i))
        variants = []
        for vi, _ in enumerate(st.get("variants") or []):
            vs = db.val(f"SELECT COUNT(*) {base} AND variant_index=? AND status IN ('sent','bounced')", (cid, i, vi))
            vo = db.val(f"SELECT COUNT(*) {base} AND variant_index=? AND opened_at IS NOT NULL", (cid, i, vi))
            vr = db.val(f"SELECT COUNT(*) {base} AND variant_index=? AND replied_at IS NOT NULL", (cid, i, vi))
            variants.append({"variant": chr(65 + vi), "sent": vs, "opened": vo, "replied": vr,
                             "open_rate": pct(vo, vs), "reply_rate": pct(vr, vs)})
        rows.append({"index": i, "type": st["type"], "label": f"{i + 1}. {'Email' if st['type'] == 'email' else 'Manual'}",
                     "sent": sent, "opened": opened, "open_rate": pct(opened, sent), "clicked": clicked,
                     "click_rate": pct(clicked, sent), "replied": replied, "reply_rate": pct(replied, sent),
                     "positive": positive, "bounced": bounced, "bounce_rate": pct(bounced, sent),
                     "sender_bounced": sbounced, "unsubscribed": unsub, "variants": variants})
    return rows


def category_counts(cids=None):
    where = f"WHERE campaign_id IN ({_in(cids)})" if cids is not None else ""
    rows = db.q(f"SELECT COALESCE(category,'Not assigned') cat, COUNT(*) n FROM leads {where} GROUP BY cat ORDER BY n DESC")
    return [{"category": r["cat"], "count": r["n"]} for r in rows]


def sentiment(cat):
    if cat in POSITIVE_CATEGORIES:
        return "Positive"
    if cat in NEGATIVE_CATEGORIES:
        return "Negative"
    if cat in NEUTRAL_CATEGORIES:
        return "Neutral"
    return "Uncategorized"


def mailbox_health(cids=None, t0=None, t1=None):
    rows = []
    cw = f" AND m.campaign_id IN ({_in(cids)})" if cids is not None else ""
    tw = " AND m.sent_at BETWEEN ? AND ?" if t0 is not None else ""
    tp = [t0, t1] if t0 is not None else []
    for mb in db.q("SELECT * FROM mailboxes ORDER BY email"):
        p = [mb["id"]] + tp
        base = f"FROM messages m WHERE m.mailbox_id=? AND m.direction='out' AND m.kind='sequence' AND m.status IN ('sent','bounced'){cw}{tw}"
        sent = db.val(f"SELECT COUNT(*) {base}", p)
        contacted = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {base}", p)
        opened = db.val(f"SELECT COUNT(DISTINCT m.lead_id) {base} AND m.opened_at IS NOT NULL", p)
        replied = db.val(f"SELECT COUNT(DISTINCT m.lead_id) FROM messages m WHERE m.mailbox_id=? AND m.direction='in' AND m.is_ooo=0{cw}"
                         + (" AND m.received_at BETWEEN ? AND ?" if t0 is not None else ""), p)
        positive = db.val(f"""SELECT COUNT(DISTINCT l.id) FROM leads l WHERE l.mailbox_id=? AND l.category IN ({','.join('?' * len(POS))})"""
                          + (f" AND l.campaign_id IN ({_in(cids)})" if cids is not None else ""), (mb["id"],) + POS)
        bounced = db.val(f"SELECT COUNT(*) FROM messages m WHERE m.mailbox_id=? AND m.bounce='bounce'{cw}{tw}", p)
        rows.append({"id": mb["id"], "email": mb["email"], "name": mb["name"], "domain": mb["email"].split("@")[-1],
                     "contacted": contacted, "sent": sent, "opened": opened, "open_rate": pct(opened, contacted),
                     "replied": replied, "reply_rate": pct(replied, contacted), "positive": positive,
                     "positive_rate": pct(positive, contacted), "bounced": bounced, "bounce_rate": pct(bounced, sent)})
    return rows


def domain_health(mrows):
    agg = {}
    for r in mrows:
        d = agg.setdefault(r["domain"], {"domain": r["domain"], "mailboxes": 0, "contacted": 0, "sent": 0, "opened": 0,
                                         "replied": 0, "positive": 0, "bounced": 0})
        d["mailboxes"] += 1
        for k in ("contacted", "sent", "opened", "replied", "positive", "bounced"):
            d[k] += r[k]
    for d in agg.values():
        d["open_rate"] = pct(d["opened"], d["contacted"])
        d["reply_rate"] = pct(d["replied"], d["contacted"])
        d["positive_rate"] = pct(d["positive"], d["contacted"])
        d["bounce_rate"] = pct(d["bounced"], d["sent"])
    return list(agg.values())


def provider_performance(cids=None, t0=None, t1=None):
    cw = f" AND m.campaign_id IN ({_in(cids)})" if cids is not None else ""
    tw = " AND m.sent_at BETWEEN ? AND ?" if t0 is not None else ""
    tp = [t0, t1] if t0 is not None else []
    rows = db.q(f"""SELECT COALESCE(l.esp,'Unknown') esp, COUNT(*) sent, SUM(m.opened_at IS NOT NULL) opened,
                    SUM(m.replied_at IS NOT NULL) replied, SUM(m.bounce='bounce') bounced
                    FROM messages m JOIN leads l ON l.id=m.lead_id
                    WHERE m.direction='out' AND m.kind='sequence' AND m.status IN ('sent','bounced'){cw}{tw}
                    GROUP BY COALESCE(l.esp,'Unknown')""", tp)
    return [{"provider": r["esp"].upper(), "sent": r["sent"], "open_rate": pct(r["opened"] or 0, r["sent"]),
             "reply_rate": pct(r["replied"] or 0, r["sent"]), "bounce_rate": pct(r["bounced"] or 0, r["sent"])} for r in rows]


def efficiency(c):
    """Sending efficiency score (0-10) with the five health checks."""
    mbs = [db.get("mailboxes", i) for i in engine.campaign_mailbox_ids(c)]
    missing = len([m for m in mbs if not m])
    mbs = [m for m in mbs if m]
    now = time.time()
    overdue = db.val("SELECT COUNT(*) FROM messages WHERE campaign_id=? AND status='queued' AND scheduled_at<?", (c["id"], now - 600))
    disconnected = [m for m in mbs if m.get("status") == "error"]
    cname_bad = [m for m in mbs if m.get("tracking_domain") and not (m.get("dns") or {}).get("cname")]
    dns_bad = [m for m in mbs if not all((m.get("dns") or {}).get(k) for k in ("spf", "dkim", "dmarc"))]
    checks = [
        {"key": "time", "label": "No Email Sent Time Discrepancy", "ok": overdue == 0, "count": overdue},
        {"key": "disconnected", "label": "No Emails Disconnected", "ok": not disconnected, "count": len(disconnected)},
        {"key": "reassociate", "label": "No Email Reassociation Pending", "ok": missing == 0, "count": missing},
        {"key": "cname", "label": "No Email CNAME not verified", "ok": not cname_bad, "count": len(cname_bad)},
        {"key": "dns", "label": "No Email DNS not verified", "ok": not dns_bad, "count": len(dns_bad)},
    ]
    score = 10 - 2 * len([x for x in checks if not x["ok"]])
    return {"score": max(0, score), "checks": checks,
            "disconnected_ids": [m["id"] for m in disconnected], "cname_ids": [m["id"] for m in cname_bad],
            "dns_ids": [m["id"] for m in dns_bad]}
