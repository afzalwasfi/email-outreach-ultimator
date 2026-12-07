"""First-run defaults and the built-in cold email template library (original copy)."""
import json
import time

DEFAULT_SETTINGS = {
    "workspace_name": "My Workspace",
    "user_name": "",
    "user_email": "",
    "anthropic_api_key": "",
    "tracking_base_url": "",
    "default_tz": "UTC",
    "bounce_threshold": 10,
    "sync_interval": 120,
    "engine_enabled": True,
    "close_to_tray": True,
}

P = "<p>{}</p>"


def _b(*paras):
    return "".join(P.format(p) for p in paras)


TEMPLATES = [
    # ---- Lead Generation (12)
    ("Lead Generation", "Quick question", "Quick question, {{first_name}}",
     _b("Hi {{first_name}},", "I noticed {{company}} is growing its {{niche}} team. We help companies like yours book 10-20 qualified sales calls a month without hiring more SDRs.",
        "Worth a 15-minute chat next week?", "%signature%")),
    ("Lead Generation", "Problem / Agitate / Solve", "{{company}}'s pipeline",
     _b("Hi {{first_name}},", "Most {{niche}} teams we speak with say outbound feels like a lottery: lots of sends, few replies.",
        "We fix that with tightly targeted lists and copy written for one buyer at a time. Clients usually see reply rates double inside a month.",
        "Open to seeing how it would look for {{company}}?", "%signature%")),
    ("Lead Generation", "Case study", "How we helped a team like {{company}}",
     _b("Hi {{first_name}},", "We recently helped a {{niche}} company go from 4 to 19 booked meetings a month in 60 days.",
        "Happy to share exactly what we changed. Would that be useful?", "%signature%")),
    ("Lead Generation", "Soft follow-up", "",
     _b("Hi {{first_name}}, just floating this back to the top of your inbox. Is lead generation a priority for {{company}} this quarter?", "%signature%")),
    ("Lead Generation", "Value-first", "An idea for {{company}}",
     _b("Hi {{first_name}},", "I put together three quick ideas to get more qualified leads for {{company}}. No pitch, just ideas.",
        "Want me to send them over?", "%signature%")),
    ("Lead Generation", "Referral ask", "Right person?",
     _b("Hi {{first_name}},", "Who handles new customer acquisition at {{company}}? I'd appreciate a pointer to the right person.", "Thanks!", "%signature%")),
    ("Lead Generation", "Breakup", "",
     _b("Hi {{first_name}}, I haven't heard back so I'll assume now isn't the right time. If that changes, just reply to this email and I'll pick it up.", "%signature%")),
    ("Lead Generation", "Social proof", "{{niche}} teams are switching",
     _b("Hi {{first_name}},", "Three {{niche}} companies in your space moved their outbound to us this quarter. The common reason: predictable meetings without a bigger team.",
        "Should I send a short overview?", "%signature%")),
    ("Lead Generation", "Question opener", "{{first_name}}, how are you handling outbound?",
     _b("Hi {{first_name}},", "Curious: is outbound at {{company}} run in-house, or with a partner?", "Asking because we may be able to take it off your plate.", "%signature%")),
    ("Lead Generation", "Timing", "Happy {{sl_day_of_week}}",
     _b("Good {{sl_time_of_day}} {{first_name}},", "Quick one: if I could show you a way to add 10+ qualified meetings a month for {{company}}, would it be worth 15 minutes?", "%signature%")),
    ("Lead Generation", "Calendar link", "15 minutes this week?",
     _b("Hi {{first_name}},", "Would {{sl_day_of_week}} or the day after work for a short call? Happy to work around your calendar.", "%signature%")),
    ("Lead Generation", "Short & direct", "Meetings for {{company}}",
     _b("{{first_name}}, we book sales meetings for {{niche}} companies. Interested in hearing how?", "%signature%")),
    # ---- SEO Agency / Backlinks (5)
    ("SEO Agency / Backlinks", "Broken link", "Broken link on your site",
     _b("Hi {{first_name}},", "While reading {{company}}'s blog I found a link that no longer works. I have a recently updated guide on the same topic that could replace it.",
        "Want me to send the URLs?", "%signature%")),
    ("SEO Agency / Backlinks", "Guest post", "Article idea for {{company}}",
     _b("Hi {{first_name}},", "I'd love to contribute an original article to your blog. A few topic ideas your readers might like: {an in-depth how-to|a data-backed industry roundup|a case study}.",
        "Shall I send a full outline?", "%signature%")),
    ("SEO Agency / Backlinks", "Ranking audit", "{{company}} on Google",
     _b("Hi {{first_name}},", "I ran a quick check on {{company}}'s site and found a few pages that are one tweak away from page one.", "Want the short audit? It's free.", "%signature%")),
    ("SEO Agency / Backlinks", "Link exchange alternative", "Resource for your readers",
     _b("Hi {{first_name}},", "We just published a free resource your readers would find useful. If it fits, a mention would be appreciated, and I'm happy to share one of your pages with our audience too.", "%signature%")),
    ("SEO Agency / Backlinks", "SEO follow-up", "",
     _b("Hi {{first_name}}, did you get a chance to look at my note about the audit? Happy to send it over, no strings attached.", "%signature%")),
    # ---- Web Development Agency (4)
    ("Web Development Agency", "Site speed", "{{company}}'s website speed",
     _b("Hi {{first_name}},", "Your homepage takes a few seconds longer to load on mobile than most competitors. That usually costs conversions.",
        "We rebuild sites for speed and conversion. Want a free speed report?", "%signature%")),
    ("Web Development Agency", "Redesign", "A fresh look for {{company}}",
     _b("Hi {{first_name}},", "I sketched a quick concept for a refreshed {{company}} homepage. Can I send you the mockup?", "%signature%")),
    ("Web Development Agency", "Mobile UX", "Quick mobile fix",
     _b("Hi {{first_name}},", "On mobile, the contact button on {{company}}'s site is hard to reach. It's an easy fix that tends to lift enquiries.", "Want me to send the details?", "%signature%")),
    ("Web Development Agency", "Web follow-up", "",
     _b("Hi {{first_name}}, just checking whether you saw my note. Happy to share the free report whenever suits.", "%signature%")),
]


def ensure(conn):
    for k, v in DEFAULT_SETTINGS.items():
        conn.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)", (k, json.dumps(v)))
    n = conn.execute("SELECT COUNT(*) FROM templates WHERE builtin=1").fetchone()[0]
    if n == 0:
        now = time.time()
        for cat, name, subject, body in TEMPLATES:
            conn.execute("INSERT INTO templates(category,name,subject,body,builtin,created_at) VALUES(?,?,?,?,1,?)",
                         (cat, name, subject, body, now))
