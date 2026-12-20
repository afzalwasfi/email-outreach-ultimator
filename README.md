<div align="center">

<img src="docs/logo.png" width="120" alt="Email Outreach Ultimator logo">

# Email Outreach Ultimator

**Multi-mailbox cold email outreach for Windows: sequences, smart sending, a Master Inbox and analytics, all running on your own PC.**

by **Afzal**

[![Latest release](https://img.shields.io/github/v/release/afzalwasfi/email-outreach-ultimator?color=e10e20&label=release)](https://github.com/afzalwasfi/email-outreach-ultimator/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/afzalwasfi/email-outreach-ultimator/total?color=111111)](https://github.com/afzalwasfi/email-outreach-ultimator/releases)
![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-111111)
![Python](https://img.shields.io/badge/python-3.12-e10e20)
[![License: MIT](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

### [⬇ Download the Windows installer](https://github.com/afzalwasfi/email-outreach-ultimator/releases/latest)

<img src="docs/screenshots/campaign.png" alt="Campaign dashboard" width="900">

</div>

---

## Reply handling in this branch

An unsubscribe link, a subject-only **Unsubscribe** email or a **Do Not Contact** category suppresses the address across campaigns. This also cancels queued messages and scheduled replies. The inbox prevents new replies to suppressed leads.

With AI categorisation enabled, exact short declines and wrong-person replies stay local. For ambiguous messages, the app strips quoted history and sends Claude up to 240 characters of subject and 2,400 characters of reply. Long replies retain the beginning and end. The output limit is 256 tokens. Without credentials the app uses local rules.

CSV exports prefix formula-like text with an apostrophe, including custom column names. Numeric fields remain numbers.

Run `python checks.py` after installing dependencies to check reply handling, exports, the simulated mail server and OAuth. Use `python checks.py -v` for full output.

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Install](#install)
- [Connecting mailboxes](#connecting-mailboxes)
- [Turning on "Sign in with Google / Microsoft / Yahoo"](#turning-on-sign-in-with-google--microsoft--yahoo)
- [Build from source](#build-from-source)
- [Project layout](#project-layout)
- [Your data and privacy](#your-data-and-privacy)
- [Known limits](#known-limits)
- [Sending responsibly](#sending-responsibly)
- [License](#license)

## Features

| | |
|---|---|
| 📬 **Many sender mailboxes** | Connect as many accounts as you like. Sending rotates across them, with per-mailbox daily limits and minimum gaps between emails. |
| 🔐 **Two ways to connect** | Sign in with Google, Microsoft or Yahoo (OAuth 2.0, no password stored), or use an app password with any SMTP/IMAP provider. Bulk-import mailboxes from CSV. |
| 🧩 **Multi-step sequences** | Emails, waits and manual tasks, A/B variants, `{{variables}}`, `{spin\|tax}` and signatures. Subsequences let leads move on after a reply. |
| 🕒 **Human-like sending** | Sending windows per time zone, random gaps, follow-up vs. new-lead priority, and auto-pause when bounces spike. |
| 📥 **Master Inbox** | Replies from every mailbox in one place, sorted into categories (meeting request, out of office, not interested…). Reply in-thread from the right mailbox. |
| 🤖 **Reply categorisation** | Rule-based out of the box. Add an Anthropic API key to use Claude for better accuracy. |
| ✅ **Lead checks** | Email format and MX checks, mailbox provider and security gateway detection, duplicate removal. |
| 🛡️ **Deliverability checks** | SPF, DKIM and DMARC checks for each sending domain. Hard bounces and unsubscribes stop sending automatically. |
| 📊 **Analytics** | Sent, opened, clicked, replied and bounced counts for each campaign and across all campaigns, plus a sending efficiency score. |
| 🖥️ **Runs on your PC** | A native Windows app that keeps working from the system tray. Your data lives in a local SQLite file; there is no cloud account to create. |

## Screenshots

| Campaigns | Master Inbox |
|---|---|
| <img src="docs/screenshots/campaigns.png" alt="Campaign list"> | <img src="docs/screenshots/inbox.png" alt="Master Inbox"> |
| **Add an account** | **Lead import and verification** |
| <img src="docs/screenshots/add-account.png" alt="Add account dialog"> | <img src="docs/screenshots/sequence.png" alt="Campaign editor"> |

<sub>Screenshots use demo data from the built-in test suite (fake addresses).</sub>

## Install

1. Download **`EmailOutreachUltimator-Setup-<version>.exe`** from the [latest release](https://github.com/afzalwasfi/email-outreach-ultimator/releases/latest).
2. Run it. The installer is per-user and does not need admin rights.
3. Open **Email Outreach Ultimator** from the Start menu or the desktop shortcut.

> [!NOTE]
> The installer is not code-signed yet, so Windows SmartScreen may show "Windows protected your PC". Click **More info → Run anyway**. Each release lists the installer's SHA-256 so you can check the file.

**Installer options**

| Switch | What it does |
|---|---|
| `/S` | Silent install |
| `/D=<folder>` | Install to a different folder |
| `--autostart` | Start the app with Windows |

To uninstall, use **Windows Settings › Apps**, or run `uninstall.exe --uninstall [/S] [--remove-data]` in the install folder.

## Connecting mailboxes

Open **Sender Accounts › Add Account(s)** and pick a method.

### 1. Sign in with your provider (OAuth)

| Provider | Covers | Notes |
|---|---|---|
| **Google** | Gmail, Google Workspace | Opens your normal browser. Needs a one-time app setup ([see below](#turning-on-sign-in-with-google--microsoft--yahoo)). |
| **Microsoft** | Outlook.com, Hotmail, Live, Microsoft 365 | **The only option for personal Outlook.com accounts**, since Microsoft no longer accepts passwords for them. |
| **Yahoo** | Yahoo Mail | Yahoo only grants mail access to apps it has approved. Until then, use an app password. |

Tokens refresh automatically. If a provider ever revokes access, the account is marked and shows a **Reconnect** button.

### 2. App password (SMTP / IMAP)

Server settings fill in for you, and each provider has a button that opens its app-password page.

| Provider | SMTP | IMAP |
|---|---|---|
| Gmail / Google Workspace | `smtp.gmail.com:465` | `imap.gmail.com:993` |
| Outlook / Microsoft 365 | `smtp.office365.com:587` (STARTTLS) | `outlook.office365.com:993` |
| Yahoo Mail | `smtp.mail.yahoo.com:465` | `imap.mail.yahoo.com:993` |
| AOL Mail | `smtp.aol.com:465` | `imap.aol.com:993` |
| iCloud Mail | `smtp.mail.me.com:587` (STARTTLS) | `imap.mail.me.com:993` |
| Zoho Mail | `smtp.zoho.com:465` | `imap.zoho.com:993` |
| Fastmail | `smtp.fastmail.com:465` | `imap.fastmail.com:993` |
| GMX | `mail.gmx.com:587` (STARTTLS) | `imap.gmx.com:993` |
| Yandex Mail | `smtp.yandex.com:465` | `imap.yandex.com:993` |
| Proton Mail (via Proton Bridge) | `127.0.0.1:1025` | `127.0.0.1:1143` |
| Anything else | your server | your server |

### 3. Bulk CSV

Drop a CSV with the columns `name, email, provider, smtp_host, smtp_port, smtp_security, smtp_user, smtp_pass, imap_host, imap_port, imap_security, imap_user, imap_pass, daily_limit, min_gap`. A sample file can be downloaded from the dialog.

## Turning on "Sign in with Google / Microsoft / Yahoo"

The sign-in buttons show **Setup needed** until you register your own (free) app with each provider. Go to **Settings › Sign-in apps**: it has step-by-step instructions and a button that opens each developer console.

| Provider | Where | What to create | Paste into the app |
|---|---|---|---|
| Google | [Google Cloud Console](https://console.cloud.google.com/apis/credentials) | OAuth client of type **Desktop app**, with the Gmail API enabled | Client ID + client secret |
| Microsoft | [Microsoft Entra – App registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) | Public client with redirect URI `http://localhost`, and the permissions `IMAP.AccessAsUser.All`, `SMTP.Send` and `offline_access` | Client ID |
| Yahoo | [Yahoo Developer](https://developer.yahoo.com/apps/) | An app with mail read/write access (needs Yahoo's approval) | Client ID + client secret |

<img src="docs/screenshots/signin-settings.png" alt="Settings - Sign-in apps" width="800">

> [!TIP]
> While a Google app is in **Testing** mode, add every Gmail address you will connect as a test user. Google signs test users out after about 7 days; publish the app to avoid that.

To set up several PCs at once, place an `oauth_clients.json` next to the installed program instead:

```json
{
  "google":    { "client_id": "...", "client_secret": "..." },
  "microsoft": { "client_id": "..." },
  "yahoo":     { "client_id": "...", "client_secret": "..." }
}
```

## Build from source

Requirements: Windows 10/11, Python 3.12 and the Microsoft Edge WebView2 runtime (already installed on Windows 11).

```powershell
git clone https://github.com/afzalwasfi/email-outreach-ultimator.git
cd email-outreach-ultimator
py -3.12 -m venv .venv
.venv\Scripts\pip install -r requirements.txt

.venv\Scripts\python.exe -m app.main            # run the app from source
.venv\Scripts\python.exe tests\e2e.py           # engine test against a fake local SMTP/IMAP server (nothing is really sent)
.venv\Scripts\python.exe tests\oauth_e2e.py     # sign-in test against a simulated OAuth provider + XOAUTH2 SMTP/IMAP
.venv\Scripts\python.exe build.py               # -> installer_out\EmailOutreachUltimator-Setup-<version>.exe
```

## Project layout

```
app/
  engine.py      schedule triggers, lead selection, sending, reply/bounce sync, stop rules, subsequences
  api.py         local JSON API used by the UI
  server.py      local web server + open/click/unsubscribe tracking endpoints
  mailer.py      SMTP / IMAP (password and XOAUTH2)
  oauth.py       Google / Microsoft / Yahoo sign-in (OAuth 2.0 + PKCE, loopback redirect)
  render.py      variables, spintax, signatures, tracking, unsubscribe footer
  dnscheck.py    SPF / DKIM / DMARC, MX and mailbox-provider detection
  ai.py          reply categorisation (rules, or Claude with an API key)
  metrics.py     campaign and global analytics
  db.py          SQLite schema and migrations
  web/           the UI (vanilla JS), shown in a WebView2 window by main.py
installer/       per-user installer / uninstaller
build_tools/     icon, version info and UI check helpers
tests/           end-to-end tests
build.py         builds the app and the installer with PyInstaller
```

## Your data and privacy

- **App:** `%LOCALAPPDATA%\Programs\Email Outreach Ultimator`
- **Data** (SQLite database, log): `%LOCALAPPDATA%\Email Outreach Ultimator`
- Mailbox passwords and sign-in tokens are stored only in that local database and are never shown in the UI. Sign-in uses PKCE and a one-time listener on `127.0.0.1`.
- The UI and API listen only on `127.0.0.1` and need a per-session token.
- The only outbound connections are to your mail servers, DNS lookups, the sign-in providers you set up, and Anthropic if you add an API key.

## Known limits

- Sending and reply sync run only while the app is open. Closing the window keeps it running in the system tray.
- Open and click tracking need a public URL, for example a Cloudflare Tunnel or ngrok, that forwards to the app's separate tracking port (default `47900`, shown in Settings). That port only serves the tracking pixel, click redirects and unsubscribe links. Set **Settings › Tracking base URL** to the public URL.
- Warmup settings are stored, but sending warmup emails needs a warmup network, which is not included.
- Sign-in has been tested end to end against a simulated provider. Report any problems with real providers in [Issues](https://github.com/afzalwasfi/email-outreach-ultimator/issues).

## Sending responsibly

Cold email is regulated: CAN-SPAM in the US, GDPR/PECR in the UK and EU, CASL in Canada. Only email people you have a legitimate reason to contact, identify yourself, and honour opt-outs. The app adds an unsubscribe footer and stops emailing anyone who unsubscribes or bounces, but staying within the law and your provider's terms is up to you.

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Afzal.

---

<div align="center">
<sub>Email Outreach Ultimator · made by <b>Afzal</b> · MIT License</sub>
</div>
