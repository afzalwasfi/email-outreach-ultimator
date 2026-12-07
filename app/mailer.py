"""SMTP sending + IMAP fetching for a mailbox record."""
import email
import email.utils
import imaplib
import smtplib
import ssl
import time
from datetime import datetime, timedelta
from email.header import decode_header, make_header
from email.message import EmailMessage

from . import render


class SendError(Exception):
    def __init__(self, kind, msg):
        super().__init__(msg)
        self.kind = kind  # bounce | sender_bounce | temporary | auth


def _ctx(host=None):
    ctx = ssl.create_default_context()
    if host in ("127.0.0.1", "localhost", "::1"):  # local bridges (e.g. Proton Mail Bridge) use self-signed certs
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def smtp_connect(mb: dict, timeout=30):
    host, port, sec = mb.get("smtp_host"), int(mb.get("smtp_port") or 465), (mb.get("smtp_security") or "ssl")
    if sec == "ssl":
        s = smtplib.SMTP_SSL(host, port, timeout=timeout, context=_ctx(host))
    else:
        s = smtplib.SMTP(host, port, timeout=timeout)
        s.ehlo()
        if sec == "starttls":
            s.starttls(context=_ctx(host))
            s.ehlo()
    user = mb.get("smtp_user") or mb.get("email")
    if mb.get("auth_type") == "oauth":
        from . import oauth
        try:
            token = oauth.access_token(mb)
        except oauth.OAuthError as e:
            s.close()
            if e.reauth:
                raise smtplib.SMTPAuthenticationError(535, b"Authentication failed: sign-in expired or revoked - reconnect this account")
            # network / provider outage: a temporary problem, retried later (never parks the mailbox as disconnected)
            raise ConnectionError("Could not refresh the sign-in token right now; will retry")
        auth = oauth.xoauth2(user, token)
        s.auth("XOAUTH2", lambda challenge=None: auth if challenge is None else "", initial_response_ok=True)
    elif mb.get("smtp_pass"):
        s.login(user, mb["smtp_pass"])
    return s


def imap_connect(mb: dict, timeout=30):
    host, port, sec = mb.get("imap_host"), int(mb.get("imap_port") or 993), (mb.get("imap_security") or "ssl")
    if sec == "ssl":
        c = imaplib.IMAP4_SSL(host, port, ssl_context=_ctx(host), timeout=timeout)
    else:
        c = imaplib.IMAP4(host, port, timeout=timeout)
        if sec == "starttls":
            c.starttls(ssl_context=_ctx(host))
    user = mb.get("imap_user") or mb.get("email")
    if mb.get("auth_type") == "oauth":
        from . import oauth
        try:
            token = oauth.access_token(mb)
        except oauth.OAuthError as e:
            c.shutdown()
            if e.reauth:
                raise imaplib.IMAP4.error("Authentication failed: sign-in expired or revoked - reconnect this account")
            raise ConnectionError("Could not refresh the sign-in token right now; will retry")
        auth = oauth.xoauth2(user, token).encode()
        c.authenticate("XOAUTH2", lambda challenge: auth if not challenge else b"")
        return c
    pw = mb.get("imap_pass") or mb.get("smtp_pass")
    if not pw:
        c.shutdown()
        raise imaplib.IMAP4.error("Authentication failed: no IMAP password saved for this account")
    c.login(user, pw)
    return c


def test_connection(mb: dict) -> dict:
    out = {"smtp": None, "imap": None}
    try:
        s = smtp_connect(mb, timeout=20)
        s.quit()
        out["smtp"] = "ok"
    except Exception as e:
        out["smtp"] = f"error: {e}"
    if mb.get("imap_host"):
        try:
            c = imap_connect(mb, timeout=20)
            c.logout()
            out["imap"] = "ok"
        except Exception as e:
            out["imap"] = f"error: {e}"
    else:
        out["imap"] = "not configured"
    return out


def build_message(mb: dict, to_addr: str, subject: str, html_body: str, *, plain_only=False, message_id=None,
                  in_reply_to=None, references=None, cc=None, bcc=None, list_unsub=None) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = email.utils.formataddr((mb.get("name") or "", mb["email"]))
    msg["To"] = to_addr
    if cc:
        msg["Cc"] = cc
    msg["Subject"] = subject
    msg["Date"] = email.utils.formatdate(localtime=True)
    msg["Message-ID"] = message_id or email.utils.make_msgid(domain=mb["email"].split("@")[-1])
    if mb.get("reply_to"):
        msg["Reply-To"] = mb["reply_to"]
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = (references or in_reply_to).strip()
    if list_unsub:
        msg["List-Unsubscribe"] = list_unsub
    text = render.html_to_text(html_body)
    msg.set_content(text)
    if not plain_only:
        msg.add_alternative(f"<!DOCTYPE html><html><body>{html_body}</body></html>", subtype="html")
    return msg


def send(mb: dict, msg: EmailMessage, extra_bcc=None):
    recipients = [a for _, a in email.utils.getaddresses(msg.get_all("To", []) + msg.get_all("Cc", []))]
    recipients += [a.strip() for a in (extra_bcc or []) if a and a.strip()]
    try:
        s = smtp_connect(mb)
    except smtplib.SMTPAuthenticationError as e:
        raise SendError("auth", f"Authentication failed: {e}")
    except Exception as e:
        raise SendError("temporary", f"Could not connect to SMTP server: {e}")
    try:
        s.send_message(msg, from_addr=mb["email"], to_addrs=recipients)
    except smtplib.SMTPRecipientsRefused as e:
        raise SendError("bounce", f"Recipient refused: {e.recipients}")
    except smtplib.SMTPSenderRefused as e:
        raise SendError("sender_bounce", f"Sender refused: {e}")
    except smtplib.SMTPDataError as e:
        kind = "sender_bounce" if 500 <= e.smtp_code < 600 else "temporary"
        raise SendError(kind, f"SMTP data error {e.smtp_code}: {e.smtp_error!r}")
    except (smtplib.SMTPException, OSError) as e:
        raise SendError("temporary", str(e))
    finally:
        try:
            s.quit()
        except Exception:
            pass


def dh(v):
    if not v:
        return ""
    try:
        return str(make_header(decode_header(v)))
    except Exception:
        return v


def parse_message(raw: bytes) -> dict:
    m = email.message_from_bytes(raw)
    html_body, text_body = None, None
    report = _delivery_status(m)
    for part in m.walk():
        ct = part.get_content_type()
        if part.is_multipart():
            continue
        disp = (part.get("Content-Disposition") or "").lower()
        try:
            payload = part.get_payload(decode=True)
            content = payload.decode(part.get_content_charset() or "utf-8", errors="replace") if payload else ""
        except Exception:
            content = ""
        if "attachment" in disp:
            continue
        if ct == "text/html" and html_body is None:
            html_body = content
        elif ct == "text/plain" and text_body is None:
            text_body = content
    body_html = html_body or render.text_to_html(text_body or "")
    return {
        "message_id": (m.get("Message-ID") or "").strip(),
        "in_reply_to": (m.get("In-Reply-To") or "").strip(),
        "references": (m.get("References") or "").strip(),
        "from": email.utils.parseaddr(m.get("From") or "")[1].lower(),
        "from_name": dh(email.utils.parseaddr(m.get("From") or "")[0]),
        "to": m.get("To") or "",
        "subject": dh(m.get("Subject") or ""),
        "date": _date(m.get("Date")),
        "auto_submitted": (m.get("Auto-Submitted") or "").lower(),
        "x_autoreply": (m.get("X-Autoreply") or m.get("X-Autorespond") or ""),
        "content_type": m.get_content_type(),
        "report_type": (m.get_param("report-type") or "").lower() if m.get_content_type() == "multipart/report" else "",
        "body_html": body_html,
        "body_text": text_body or render.html_to_text(html_body or ""),
        "report": report,
        "raw_text": raw.decode("utf-8", errors="replace")[:200000],
    }


def _delivery_status(m) -> str:
    """Text of any message/delivery-status part (the machine-readable half of a bounce, RFC 3464)."""
    out = []
    for part in m.walk():
        if part.get_content_type() != "message/delivery-status":
            continue
        payload = part.get_payload()
        if isinstance(payload, list):  # the stdlib parses it as a list of header blocks
            out.extend(str(p) for p in payload)
        elif payload:
            out.append(payload if isinstance(payload, str) else str(payload))
    return "\n".join(out)


def _date(v):
    try:
        return email.utils.parsedate_to_datetime(v).timestamp()
    except Exception:
        return time.time()


def fetch_new(mb: dict, last_uid: int, first_sync_days=14):
    """Returns (messages, max_uid). messages: list of (uid, parsed dict)."""
    c = imap_connect(mb)
    try:
        c.select("INBOX", readonly=True)
        if last_uid:
            typ, data = c.uid("search", None, f"UID {last_uid + 1}:*")
        else:
            since = (datetime.now() - timedelta(days=first_sync_days)).strftime("%d-%b-%Y")
            typ, data = c.uid("search", None, f"SINCE {since}")
        uids = [int(u) for u in (data[0] or b"").split() if int(u) > last_uid]
        out = []
        max_uid = last_uid
        for uid in uids[-500:]:
            typ, msgdata = c.uid("fetch", str(uid), "(BODY.PEEK[])")
            raw = None
            for item in msgdata or []:
                if isinstance(item, tuple):
                    raw = item[1]
            if raw:
                out.append((uid, parse_message(raw)))
            max_uid = max(max_uid, uid)
        return out, max_uid
    finally:
        try:
            c.logout()
        except Exception:
            pass
