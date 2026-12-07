LEAD_CATEGORIES = [
    "Interested", "Meeting Request", "Not Interested", "Do Not Contact", "Information Request",
    "Out Of Office", "Wrong Person", "Uncategorizable by AI", "Sender Originated Bounce",
]
POSITIVE_CATEGORIES = {"Interested", "Meeting Request", "Information Request"}
NEGATIVE_CATEGORIES = {"Not Interested", "Do Not Contact", "Wrong Person"}
NEUTRAL_CATEGORIES = {"Out Of Office"}

WEBHOOK_EVENTS = [
    "Email Sent", "First Email Sent", "Email Open", "Email Link Click", "Email Reply", "Lead Unsubscribed",
    "Lead Category Updated", "Email Bounce", "Campaign Status Changed", "Manual Step Reached", "Manual Reply Sent",
]

DEFAULT_CAMPAIGN_SETTINGS = {
    "stop_on": "reply",              # reply | click | open
    "variant_mode": "pattern",       # pattern | random
    "plain_text": False,
    "track_opens": True,
    "track_clicks": True,
    "followup_priority": 100,        # 0..100 in steps of 10
    "company_autopause": False,
    "esp_match": False,
    "isolated_esp": "all",           # all | gmail | outlook | others
    "ai_categorize": False,
    "bounce_autopause": True,
    "domain_rate_limit": False,
    "unsubscribe_footer": False,
}

DEFAULT_SCHEDULE = {
    "tz": "UTC",
    "days": [1, 2, 3, 4, 5],        # 0=Sun .. 6=Sat
    "start": "09:00",
    "end": "18:00",
    "interval": 20,
    "start_date": None,
    "max_new_per_day": 100,
}

DEFAULT_WARMUP = {
    "enabled": False, "per_day": 20, "rampup": True, "random_min": 30, "random_max": 35,
    "reply_rate": 20, "reply_target": 10, "tag": "", "auto_adjust": False, "warm_tracking": False,
    "weekdays_only": True,
}

PROVIDER_PRESETS = {
    # oauth: which "Sign in with ..." provider applies; app_password_url: where the user creates an app password.
    "gmail": {"label": "Gmail / Google Workspace", "smtp_host": "smtp.gmail.com", "smtp_port": 465, "smtp_security": "ssl",
              "imap_host": "imap.gmail.com", "imap_port": 993, "imap_security": "ssl", "oauth": "google",
              "app_password_url": "https://myaccount.google.com/apppasswords",
              "help": "Turn on 2-Step Verification, then create an App Password (Google Account > Security > App passwords) and use it here."},
    "outlook": {"label": "Outlook / Microsoft 365", "smtp_host": "smtp.office365.com", "smtp_port": 587, "smtp_security": "starttls",
                "imap_host": "outlook.office365.com", "imap_port": 993, "imap_security": "ssl", "oauth": "microsoft",
                "app_password_url": "https://account.microsoft.com/security",
                "help": "Personal Outlook.com / Hotmail / Live accounts no longer accept passwords for SMTP/IMAP: use "
                        "'Sign in with Microsoft'. Microsoft 365 work mailboxes can use a password only if their admin "
                        "allows SMTP AUTH."},
    "yahoo": {"label": "Yahoo Mail", "smtp_host": "smtp.mail.yahoo.com", "smtp_port": 465, "smtp_security": "ssl",
              "imap_host": "imap.mail.yahoo.com", "imap_port": 993, "imap_security": "ssl", "oauth": "yahoo",
              "app_password_url": "https://login.yahoo.com/account/security",
              "help": "Yahoo Account Security > Generate app password, then paste it here (your normal password won't work)."},
    "aol": {"label": "AOL Mail", "smtp_host": "smtp.aol.com", "smtp_port": 465, "smtp_security": "ssl",
            "imap_host": "imap.aol.com", "imap_port": 993, "imap_security": "ssl",
            "app_password_url": "https://login.aol.com/account/security",
            "help": "AOL Account Security > Generate app password, then paste it here."},
    "icloud": {"label": "iCloud Mail", "smtp_host": "smtp.mail.me.com", "smtp_port": 587, "smtp_security": "starttls",
               "imap_host": "imap.mail.me.com", "imap_port": 993, "imap_security": "ssl",
               "app_password_url": "https://account.apple.com/account/manage",
               "help": "Apple Account > Sign-In and Security > App-Specific Passwords. Use your full iCloud email address as the username."},
    "zoho": {"label": "Zoho Mail", "smtp_host": "smtp.zoho.com", "smtp_port": 465, "smtp_security": "ssl",
             "imap_host": "imap.zoho.com", "imap_port": 993, "imap_security": "ssl",
             "app_password_url": "https://accounts.zoho.com/home#security/app_password",
             "help": "Enable IMAP access in Zoho Mail settings. With 2FA on, create an application-specific password. "
                     "EU/India accounts use smtp.zoho.eu / smtp.zoho.in."},
    "fastmail": {"label": "Fastmail", "smtp_host": "smtp.fastmail.com", "smtp_port": 465, "smtp_security": "ssl",
                 "imap_host": "imap.fastmail.com", "imap_port": 993, "imap_security": "ssl",
                 "app_password_url": "https://app.fastmail.com/settings/security/integrations",
                 "help": "Fastmail requires an app password: Settings > Privacy & Security > Manage app passwords."},
    "gmx": {"label": "GMX", "smtp_host": "mail.gmx.com", "smtp_port": 587, "smtp_security": "starttls",
            "imap_host": "imap.gmx.com", "imap_port": 993, "imap_security": "ssl",
            "help": "First turn on POP3 & IMAP access in your GMX settings (it's off by default). gmx.net accounts use mail.gmx.net / imap.gmx.net."},
    "yandex": {"label": "Yandex Mail", "smtp_host": "smtp.yandex.com", "smtp_port": 465, "smtp_security": "ssl",
               "imap_host": "imap.yandex.com", "imap_port": 993, "imap_security": "ssl",
               "app_password_url": "https://id.yandex.com/security/app-passwords",
               "help": "Enable IMAP in Yandex Mail settings and create an app password for Mail."},
    "proton": {"label": "Proton Mail (Bridge)", "smtp_host": "127.0.0.1", "smtp_port": 1025, "smtp_security": "starttls",
               "imap_host": "127.0.0.1", "imap_port": 1143, "imap_security": "starttls",
               "help": "Requires the Proton Mail Bridge app (paid plans) running on this PC. Copy the username, password and "
                       "ports shown in Bridge."},
    "smtp": {"label": "Other SMTP / IMAP", "smtp_host": "", "smtp_port": 465, "smtp_security": "ssl",
             "imap_host": "", "imap_port": 993, "imap_security": "ssl", "help": "Any provider that supports SMTP and IMAP."},
}
