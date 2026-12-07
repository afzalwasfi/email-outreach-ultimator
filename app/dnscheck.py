"""DNS checks: SPF / DKIM / DMARC / CNAME for sender domains, MX-based ESP + gateway detection for leads."""
import re
import time

import dns.exception
import dns.resolver

from . import db

DKIM_SELECTORS = ["google", "selector1", "selector2", "default", "k1", "s1", "s2", "dkim", "mail", "zoho", "zmail", "mxvault", "smtp"]
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+'\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")

_resolver = dns.resolver.Resolver()
_resolver.lifetime = 5.0
_resolver.timeout = 3.0


def _txt(name):
    try:
        ans = _resolver.resolve(name, "TXT")
        return [b"".join(r.strings).decode(errors="ignore") for r in ans]
    except (dns.exception.DNSException, OSError):
        return []


# Answers that really mean "this domain has no such record", as opposed to "we couldn't find out right now".
_DEFINITIVE = (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer, dns.resolver.NoMetaqueries)


_UNKNOWN = {}  # domain -> time of a transient DNS failure (memo, so offline lookups don't repeat every few seconds)
UNKNOWN_TTL = 600


class DNSUnavailable(Exception):
    """DNS lookup failed for a transient reason (timeout, no nameservers, offline)."""


def _mx(domain):
    """Sorted [(pref, host)]; [] if the domain definitively has no MX; raises DNSUnavailable on transient failure."""
    try:
        ans = _resolver.resolve(domain, "MX")
        return sorted([(r.preference, str(r.exchange).rstrip(".").lower()) for r in ans])
    except _DEFINITIVE:
        return []
    except (dns.exception.DNSException, OSError) as e:
        raise DNSUnavailable(str(e) or e.__class__.__name__)


def _cname(name):
    try:
        ans = _resolver.resolve(name, "CNAME")
        return [str(r.target).rstrip(".") for r in ans]
    except (dns.exception.DNSException, OSError):
        return []


def check_sender_domain(email: str, tracking_domain: str | None = None) -> dict:
    domain = email.split("@")[-1].lower().strip()
    spf = next((t for t in _txt(domain) if t.lower().startswith("v=spf1")), None)
    dmarc = next((t for t in _txt("_dmarc." + domain) if t.lower().startswith("v=dmarc1")), None)
    dkim_sel = None
    for sel in DKIM_SELECTORS:
        recs = _txt(f"{sel}._domainkey.{domain}")
        if any("p=" in r for r in recs) or _cname(f"{sel}._domainkey.{domain}"):
            dkim_sel = sel
            break
    result = {
        "domain": domain, "spf": bool(spf), "spf_record": spf, "dmarc": bool(dmarc), "dmarc_record": dmarc,
        "dkim": bool(dkim_sel), "dkim_selector": dkim_sel, "checked_at": time.time(),
    }
    if tracking_domain:
        td = re.sub(r"^https?://", "", tracking_domain).strip("/")
        result["cname"] = bool(_cname(td))
        result["tracking_domain"] = td
    return result


def classify_mx(mx_hosts):
    hosts = " ".join(h for _, h in mx_hosts)
    esp, gateway = "Others", None
    if "google.com" in hosts or "googlemail.com" in hosts:
        esp = "Gmail"
    elif "outlook.com" in hosts or "microsoft" in hosts:
        esp = "Outlook"
    if "pphosted.com" in hosts or "ppe-hosted.com" in hosts:
        gateway = "Proofpoint"
    elif "mimecast" in hosts:
        gateway = "Mimecast"
    elif "barracudanetworks" in hosts:
        gateway = "Barracuda"
    elif "iphmx.com" in hosts:
        gateway = "Cisco IronPort"
    elif "protection.outlook.com" in hosts:
        gateway = "Microsoft Defender"
    elif "messagelabs" in hosts:
        gateway = "Symantec"
    elif "sophos" in hosts:
        gateway = "Sophos"
    return esp, gateway


def domain_info(domain: str) -> dict:
    domain = domain.lower().strip()
    cached = db.one("SELECT * FROM domain_cache WHERE domain=?", (domain,))
    if cached and time.time() - (cached["checked_at"] or 0) < 7 * 86400:
        return cached
    unknown = {"domain": domain, "mx": "", "esp": None, "gateway": None, "has_mx": None, "checked_at": None}
    if time.time() - _UNKNOWN.get(domain, 0) < UNKNOWN_TTL:
        return unknown
    try:
        mx = _mx(domain)
        has_mx = 1 if mx else 0
        if not mx:
            # Domains without MX can still receive mail on their A record; treat as risky rather than invalid.
            try:
                _resolver.resolve(domain, "A")
                has_mx = 2
            except _DEFINITIVE:
                has_mx = 0
    except (DNSUnavailable, dns.exception.DNSException, OSError):
        # Offline / DNS timeout: we don't know. Don't store it and don't call the address invalid; remember briefly.
        _UNKNOWN[domain] = time.time()
        return unknown
    _UNKNOWN.pop(domain, None)
    esp, gateway = classify_mx(mx)
    row = {"domain": domain, "mx": ",".join(h for _, h in mx), "esp": esp if mx else None, "gateway": gateway,
           "has_mx": has_mx, "checked_at": time.time()}
    db.run("INSERT OR REPLACE INTO domain_cache(domain,mx,esp,gateway,has_mx,checked_at) VALUES(?,?,?,?,?,?)",
           (row["domain"], row["mx"], row["esp"], row["gateway"], row["has_mx"], row["checked_at"]))
    return row


def verify_email(email: str) -> str:
    """valid | risky | invalid | unknown (syntax + domain mail-server check; no SMTP probing).
    "unknown" means DNS couldn't be reached right now; callers should retry later rather than store it."""
    if not email or not EMAIL_RE.match(email):
        return "invalid"
    info = domain_info(email.split("@")[1])
    if info["has_mx"] is None:
        return "unknown"
    if info["has_mx"] == 1:
        return "valid"
    if info["has_mx"] == 2:
        return "risky"
    return "invalid"


def enrich_campaign_leads(campaign_id: int):
    """Background job after import: verify emails and detect mailbox provider / security gateway."""
    rows = db.q("SELECT id,email FROM leads WHERE campaign_id=? AND email_status IS NULL", (campaign_id,))
    for r in rows:
        try:
            status = verify_email(r["email"])
            if status == "unknown":
                continue  # DNS unreachable: leave it pending so the next verification pass retries
            info = domain_info(r["email"].split("@")[-1]) if "@" in (r["email"] or "") else {}
            db.update("leads", r["id"], {"email_status": status, "esp": info.get("esp"), "gateway": info.get("gateway")})
        except Exception as e:  # keep going on a bad row
            db.update("leads", r["id"], {"email_status": "risky"})
            print("enrich error", r["email"], e)
