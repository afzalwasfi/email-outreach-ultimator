"""Event log + webhook delivery."""
import json
import threading
import time
import urllib.request

from . import db
from .paths import APP_NAME

WEBHOOK_NAME = {
    "sent": "Email Sent", "first_sent": "First Email Sent", "open": "Email Open", "click": "Email Link Click",
    "reply": "Email Reply", "unsubscribe": "Lead Unsubscribed", "category": "Lead Category Updated",
    "bounce": "Email Bounce", "status": "Campaign Status Changed", "manual_step": "Manual Step Reached",
    "manual_reply": "Manual Reply Sent",
}


def log(type_, campaign_id=None, lead_id=None, message_id=None, data=None):
    data = data or {}
    eid = db.insert("events", {"ts": time.time(), "type": type_, "campaign_id": campaign_id, "lead_id": lead_id,
                               "message_id": message_id, "data": data})
    name = WEBHOOK_NAME.get(type_)
    if name and campaign_id:
        camp = db.get("campaigns", campaign_id)
        ids = [campaign_id] + ([camp["parent_id"]] if camp and camp.get("parent_id") else [])
        hooks = db.q(f"SELECT * FROM webhooks WHERE event_type=? AND campaign_id IN ({','.join('?' * len(ids))})",
                     [name] + ids)
        if hooks:
            payload = build_payload(name, campaign_id, lead_id, message_id, data)
            for h in hooks:
                threading.Thread(target=post, args=(h["url"], payload), daemon=True).start()
    return eid


def build_payload(event_name, campaign_id, lead_id, message_id, data):
    camp = db.get("campaigns", campaign_id) if campaign_id else None
    lead = db.get("leads", lead_id) if lead_id else None
    msg = db.get("messages", message_id) if message_id else None
    return {
        "event_type": event_name,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "campaign": {"id": camp["id"], "name": camp["name"], "status": camp["status"]} if camp else None,
        "lead": {k: lead.get(k) for k in ("id", "email", "first_name", "last_name", "company", "category", "status")} if lead else None,
        "message": {k: msg.get(k) for k in ("id", "subject", "from_addr", "to_addr", "step_index", "sent_at")} if msg else None,
        "data": data,
        "source": APP_NAME,
    }


def post(url, payload, timeout=10):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "EmailOutreachUltimator/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return {"ok": 200 <= r.status < 300, "status": r.status}
    except urllib.error.HTTPError as e:
        return {"ok": False, "status": e.code, "error": str(e)}
    except Exception as e:
        return {"ok": False, "status": None, "error": str(e)}


def sample_payload(event_name):
    return {
        "event_type": event_name, "test": True,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "campaign": {"id": 0, "name": "Sample campaign", "status": "active"},
        "lead": {"id": 0, "email": "jane@example.com", "first_name": "Jane", "category": "Interested"},
        "message": {"id": 0, "subject": "Quick question", "step_index": 0},
        "source": APP_NAME,
    }
