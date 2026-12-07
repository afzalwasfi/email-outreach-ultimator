"""Email rendering: {{variables}}, {spin|tax}, %signature%, plain-text conversion, tracking and unsubscribe."""
import hashlib
import html
import random
import re
from datetime import datetime
from urllib.parse import quote
from zoneinfo import ZoneInfo

VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_\- ]+?)\s*(?:\|\s*([^}]*?)\s*)?\}\}")
SPIN_RE = re.compile(r"\{([^{}]*\|[^{}]*)\}")
HREF_RE = re.compile(r'href\s*=\s*"(https?://[^"]+)"', re.I)


def lead_vars(lead: dict, tz: str = "UTC", when: float | None = None) -> dict:
    try:
        zone = ZoneInfo(tz or "UTC")
    except Exception:
        zone = ZoneInfo("UTC")
    dt = datetime.fromtimestamp(when, zone) if when else datetime.now(zone)
    tod = "morning" if dt.hour < 12 else ("afternoon" if dt.hour < 17 else "evening")
    v = {}
    for k, val in (lead.get("fields") or {}).items():
        v[str(k).strip().lower().replace(" ", "_")] = "" if val is None else str(val)
    for k in ("email", "first_name", "last_name", "company", "linkedin", "website"):
        if lead.get(k):
            v[k] = str(lead[k])
        v.setdefault(k, "")
    v["sl_day_of_week"] = dt.strftime("%A")
    v["sl_time_of_day"] = tod
    v["sl_time_of_day_cap"] = tod.capitalize()
    return v


def apply_vars(text: str, variables: dict, escape: bool = False) -> str:
    if not text:
        return ""

    def rep(m):
        key = m.group(1).strip().lower().replace(" ", "_")
        val = variables.get(key) or (m.group(2) or "")
        return html.escape(val) if escape else val
    return VAR_RE.sub(rep, text)


def apply_spintax(text: str, seed: int | None) -> str:
    """seed=None -> random choice; otherwise a deterministic rotation (pattern-based)."""
    rng = random.Random(seed) if seed is not None else random
    for _ in range(50):
        m = SPIN_RE.search(text)
        if not m:
            break
        opts = m.group(1).split("|")
        choice = rng.choice(opts) if seed is None else opts[seed % len(opts)]
        text = text[:m.start()] + choice + text[m.end():]
    return text


def pick_variant(variants: list, lead_id: int, mode: str) -> int:
    n = max(1, len(variants))
    if mode == "random":
        return random.randrange(n)
    return (lead_id or 0) % n


def stable_seed(*parts) -> int:
    return int(hashlib.md5("|".join(str(p) for p in parts).encode()).hexdigest()[:8], 16)


def add_signature(body_html: str, signature: str) -> str:
    signature = signature or ""
    if "%signature%" in body_html:
        return body_html.replace("%signature%", signature)
    if signature:
        return body_html + "<br>" + signature
    return body_html


def html_to_text(s: str) -> str:
    if not s:
        return ""
    s = re.sub(r"(?is)<(script|style).*?</\1>", "", s)
    s = re.sub(r'(?is)<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>',
               lambda m: m.group(2) if m.group(1) in m.group(2) else f"{m.group(2)} ({m.group(1)})", s)
    s = re.sub(r"(?i)<br\s*/?>", "\n", s)
    s = re.sub(r"(?i)</(p|div|h[1-6]|li|tr|blockquote)>", "\n", s)
    s = re.sub(r"(?i)<li[^>]*>", "- ", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def text_to_html(s: str) -> str:
    return "".join(f"<p>{html.escape(line) or '<br>'}</p>" for line in (s or "").split("\n"))


def tracking_base(settings_base: str, mailbox: dict) -> str:
    dom = (mailbox or {}).get("tracking_domain") or ""
    if dom:
        dom = dom.strip().rstrip("/")
        return dom if dom.startswith("http") else "https://" + dom
    return (settings_base or "").strip().rstrip("/")


def add_tracking(body_html: str, token: str, base: str, track_opens: bool, track_clicks: bool) -> str:
    if not base:
        return body_html
    if track_clicks:
        body_html = HREF_RE.sub(lambda m: f'href="{base}/t/c/{token}?u={quote(m.group(1), safe="")}"', body_html)
    if track_opens:
        body_html += f'<img src="{base}/t/o/{token}.gif" width="1" height="1" alt="" style="display:none">'
    return body_html


def unsubscribe_footer(token: str, base: str) -> str:
    if base:
        return (f'<p style="font-size:12px;color:#888">If you would rather not hear from me, '
                f'<a href="{base}/u/{token}">unsubscribe here</a>.</p>')
    return '<p style="font-size:12px;color:#888">If you would rather not hear from me, just reply "unsubscribe".</p>'


def render_step(variant: dict, lead: dict, mailbox: dict, campaign: dict, seed: int | None, when=None):
    """Returns (subject, html_body) with variables + spintax + signature applied (no tracking)."""
    tz = (campaign.get("schedule") or {}).get("tz") or "UTC"
    v = lead_vars(lead, tz, when)
    subject = apply_spintax(apply_vars(variant.get("subject") or "", v), seed)
    body = apply_spintax(apply_vars(variant.get("body") or "", v, escape=True), seed)
    body = add_signature(body, (mailbox or {}).get("signature") or "")
    return subject.strip(), body
