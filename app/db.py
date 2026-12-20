"""SQLite storage. One shared connection guarded by a lock (the app is a single desktop process)."""
import json
import sqlite3
import threading
import time

from . import paths

_lock = threading.RLock()
_conn = None

JSON_COLS = {
    "tags", "warmup", "dns", "settings", "schedule", "mailbox_ids", "runtime", "variants",
    "fields", "data", "filters", "sub_condition", "step_status", "links", "log",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS mailboxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, email TEXT, provider TEXT DEFAULT 'smtp',
  smtp_host TEXT, smtp_port INTEGER, smtp_security TEXT DEFAULT 'ssl', smtp_user TEXT, smtp_pass TEXT,
  imap_host TEXT, imap_port INTEGER, imap_security TEXT DEFAULT 'ssl', imap_user TEXT, imap_pass TEXT,
  daily_limit INTEGER DEFAULT 40, min_gap INTEGER DEFAULT 10, reply_to TEXT, signature TEXT DEFAULT '',
  bcc_crm TEXT, tracking_domain TEXT, tags TEXT DEFAULT '[]', warmup TEXT DEFAULT '{}',
  warmup_reputation REAL, dns TEXT DEFAULT '{}', status TEXT DEFAULT 'active', last_error TEXT,
  last_sent_at REAL DEFAULT 0, last_uid INTEGER DEFAULT 0, last_sync REAL DEFAULT 0, created_at REAL,
  auth_type TEXT DEFAULT 'password', oauth_provider TEXT, oauth_access TEXT, oauth_refresh TEXT, oauth_expires REAL
);
CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, status TEXT DEFAULT 'draft', folder_id INTEGER, parent_id INTEGER,
  tags TEXT DEFAULT '[]', settings TEXT DEFAULT '{}', schedule TEXT DEFAULT '{}', mailbox_ids TEXT DEFAULT '[]',
  sub_condition TEXT DEFAULT '{}', runtime TEXT DEFAULT '{}', warning TEXT, created_at REAL, launched_at REAL
);
CREATE TABLE IF NOT EXISTS steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, ord INTEGER, type TEXT DEFAULT 'email',
  wait_days INTEGER DEFAULT 1, title TEXT, description TEXT, variants TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, email TEXT, first_name TEXT, last_name TEXT,
  company TEXT, fields TEXT DEFAULT '{}', linkedin TEXT, website TEXT,
  status TEXT DEFAULT 'not_started', category TEXT, email_status TEXT, esp TEXT, gateway TEXT,
  mailbox_id INTEGER, current_step INTEGER DEFAULT 0, next_due_at REAL DEFAULT 0, pending INTEGER DEFAULT 0,
  step_status TEXT DEFAULT '{}', first_sent_at REAL, last_sent_at REAL, last_reply_at REAL, last_activity_at REAL,
  thread_subject TEXT, thread_msgid TEXT, thread_refs TEXT,
  is_read INTEGER DEFAULT 1, starred INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, snoozed_until REAL,
  reminder_at REAL, deal_value REAL, paused INTEGER DEFAULT 0, unsubscribed INTEGER DEFAULT 0,
  source_lead_id INTEGER, created_at REAL
);
CREATE INDEX IF NOT EXISTS ix_leads_campaign ON leads(campaign_id, status);
CREATE INDEX IF NOT EXISTS ix_leads_email ON leads(email);
CREATE INDEX IF NOT EXISTS ix_opt_out_email ON leads(email COLLATE NOCASE) WHERE unsubscribed=1;
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, campaign_id INTEGER, step_index INTEGER,
  variant_index INTEGER, mailbox_id INTEGER, direction TEXT, kind TEXT DEFAULT 'sequence',
  subject TEXT, body TEXT, from_addr TEXT, to_addr TEXT, cc TEXT, bcc TEXT,
  message_id TEXT, in_reply_to TEXT, refs TEXT, token TEXT,
  status TEXT, error TEXT, scheduled_at REAL, sent_at REAL, received_at REAL,
  opened_at REAL, open_count INTEGER DEFAULT 0, clicked_at REAL, click_count INTEGER DEFAULT 0, links TEXT DEFAULT '[]',
  replied_at REAL, bounce TEXT, is_ooo INTEGER DEFAULT 0, ignored INTEGER DEFAULT 0, category TEXT, trigger_id INTEGER
);
CREATE INDEX IF NOT EXISTS ix_msg_lead ON messages(lead_id);
CREATE INDEX IF NOT EXISTS ix_msg_campaign ON messages(campaign_id, direction);
CREATE INDEX IF NOT EXISTS ix_msg_token ON messages(token);
CREATE INDEX IF NOT EXISTS ix_msg_mid ON messages(message_id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, type TEXT, campaign_id INTEGER, lead_id INTEGER,
  message_id INTEGER, data TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS ix_events_lead ON events(lead_id);
CREATE INDEX IF NOT EXISTS ix_events_campaign ON events(campaign_id, type);
CREATE TABLE IF NOT EXISTS triggers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, scheduled_at REAL, status TEXT, tz TEXT, log TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, campaign_id INTEGER, name TEXT, description TEXT,
  due REAL, priority TEXT DEFAULT 'Medium', done INTEGER DEFAULT 0, kind TEXT DEFAULT 'task', created_at REAL
);
CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, body TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS views (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, filters TEXT DEFAULT '{}', created_at REAL);
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, name TEXT, url TEXT, event_type TEXT, created_at REAL
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT, name TEXT, subject TEXT, body TEXT, builtin INTEGER DEFAULT 0, created_at REAL
);
CREATE TABLE IF NOT EXISTS domain_cache (domain TEXT PRIMARY KEY, mx TEXT, esp TEXT, gateway TEXT, has_mx INTEGER, checked_at REAL);
"""


def conn() -> sqlite3.Connection:
    global _conn
    with _lock:
        if _conn is None:
            path = paths.data_dir() / "ultimator.db"
            _conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
            _conn.row_factory = sqlite3.Row
            _conn.execute("PRAGMA journal_mode=WAL")
            _conn.execute("PRAGMA foreign_keys=OFF")
            _conn.executescript(SCHEMA)
            _migrate(_conn)
            from . import seed
            seed.ensure(_conn)
        return _conn


# Columns added after 1.0.0. CREATE TABLE IF NOT EXISTS doesn't touch existing tables, so add them here.
MIGRATIONS = {
    "mailboxes": [("auth_type", "TEXT DEFAULT 'password'"), ("oauth_provider", "TEXT"), ("oauth_access", "TEXT"),
                  ("oauth_refresh", "TEXT"), ("oauth_expires", "REAL")],
}


def _migrate(c):
    for table, cols in MIGRATIONS.items():
        have = {r[1] for r in c.execute(f"PRAGMA table_info({table})")}
        for name, decl in cols:
            if name not in have:
                c.execute(f"ALTER TABLE {table} ADD COLUMN {name} {decl}")


def _decode(row):
    if row is None:
        return None
    d = dict(row)
    for k, v in d.items():
        if k in JSON_COLS and isinstance(v, str):
            try:
                d[k] = json.loads(v)
            except ValueError:
                pass
    return d


def _encode(v):
    if isinstance(v, (dict, list)):
        return json.dumps(v)
    if isinstance(v, bool):
        return int(v)
    return v


def q(sql, params=()):
    with _lock:
        cur = conn().execute(sql, [_encode(p) for p in params])
        return [_decode(r) for r in cur.fetchall()]


def one(sql, params=()):
    rows = q(sql, params)
    return rows[0] if rows else None


def val(sql, params=(), default=0):
    with _lock:
        r = conn().execute(sql, [_encode(p) for p in params]).fetchone()
    if r is None or r[0] is None:
        return default
    return r[0]


def run(sql, params=()):
    with _lock:
        cur = conn().execute(sql, [_encode(p) for p in params])
        return cur.lastrowid


def insert(table, data: dict) -> int:
    cols = list(data.keys())
    sql = f"INSERT INTO {table} ({','.join(cols)}) VALUES ({','.join('?' for _ in cols)})"
    return run(sql, [data[c] for c in cols])


def update(table, row_id, data: dict):
    if not data:
        return
    cols = list(data.keys())
    sql = f"UPDATE {table} SET {','.join(c + '=?' for c in cols)} WHERE id=?"
    run(sql, [data[c] for c in cols] + [row_id])


def get(table, row_id):
    return one(f"SELECT * FROM {table} WHERE id=?", (row_id,))


def transaction():
    """Context manager: BEGIN/COMMIT under the global lock."""
    class _Tx:
        def __enter__(self):
            _lock.acquire()
            conn().execute("BEGIN")
            return self

        def __exit__(self, exc_type, exc, tb):
            try:
                conn().execute("ROLLBACK" if exc_type else "COMMIT")
            finally:
                _lock.release()
            return False
    return _Tx()


def get_setting(key, default=None):
    r = one("SELECT value FROM settings WHERE key=?", (key,))
    if not r:
        return default
    try:
        return json.loads(r["value"])
    except (TypeError, ValueError):
        return default


def set_setting(key, value):
    run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, json.dumps(value)))


def now():
    return time.time()
