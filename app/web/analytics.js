/* Global analytics ("Performance Metrics") and the app Settings page. */
(() => {
  "use strict";

  const DAY = 86400;
  const SENT_COLORS = { Positive: "#16a34a", Negative: "#e10e20", Neutral: "#7c3aed", Uncategorized: "#a1a1aa" };

  /** Sortable table. cols: [{key,label,num,render(row),value(row),tip}] */
  function sortableTable(el, { cols, rows, sort, empty = "No data yet." }) {
    const st = { key: sort ? sort.key : null, dir: sort ? sort.dir : -1 };
    function draw() {
      const col = cols.find((c) => c.key === st.key);
      const data = col ? [...rows].sort((a, b) => {
        const va = col.value ? col.value(a) : a[col.key], vb = col.value ? col.value(b) : b[col.key];
        if (typeof va === "string" || typeof vb === "string") return String(va || "").localeCompare(String(vb || "")) * st.dir;
        return ((va || 0) - (vb || 0)) * st.dir;
      }) : rows;
      el.innerHTML = rows.length ? `<div class="table-wrap"><table class="table"><thead><tr>${cols.map((c) => `<th class="sortable ${c.num ? "num" : ""}" data-k="${c.key}">${esc(c.label)}${c.tip ? " " + tipIcon(c.tip) : ""}${st.key === c.key ? (st.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
        <tbody>${data.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? "num" : ""}">${c.render ? c.render(r) : esc(r[c.key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : `<div class="empty" style="padding:28px">${esc(empty)}</div>`;
      $$("th[data-k]", el).forEach((th) => (th.onclick = () => {
        if (st.key === th.dataset.k) st.dir = -st.dir; else { st.key = th.dataset.k; st.dir = -1; }
        draw();
      }));
    }
    draw();
  }
  const nPct = (n, p) => `${fmtNum(n)} <span class="muted small">(${fmtPct(p)})</span>`;

  /* ================================================================ analytics */
  const AST = { preset: 30, from: "", to: "", campaign: "", healthTab: "mailbox", sentiment: "all" };

  function rangeTs() {
    if (AST.preset === "custom" && AST.from && AST.to) {
      const f = new Date(AST.from + "T00:00:00").getTime() / 1000, t = new Date(AST.to + "T23:59:59").getTime() / 1000;
      return { from: Math.min(f, t), to: Math.max(f, t) };
    }
    const to = nowTs();
    return { from: to - (+AST.preset || 30) * DAY + 1, to };
  }
  const isoDay = (ts) => { const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  route("/analytics", async (v) => {
    const camps = await GET("/api/campaigns?light=1&include_archived=1");
    v.innerHTML = `<div class="page">
      <div class="page-h"><h1>${icon("analytics")}Performance Metrics</h1><div class="grow"></div>
        <div class="seg" data-presets>${[7, 14, 30, 90].map((d) => `<button data-p="${d}">${d} days</button>`).join("")}<button data-p="custom">Custom</button></div>
        <span data-custom class="row ${AST.preset === "custom" ? "" : "hidden"}"><input type="date" class="input" style="width:150px" data-from value="${esc(AST.from)}"><span class="muted">to</span><input type="date" class="input" style="width:150px" data-to value="${esc(AST.to)}"><button class="btn btn-sm btn-primary" data-applyrange>Apply</button></span>
        <select class="select" data-camp style="width:240px"><option value="">All Campaigns</option>${camps.map((c) => `<option value="${c.id}" ${String(AST.campaign) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
      </div>
      <div data-body>${loadingHTML()}</div></div>`;
    const body = $("[data-body]", v);
    const markPreset = () => $$("[data-p]", v).forEach((b) => b.classList.toggle("on", String(AST.preset) === b.dataset.p));
    markPreset();
    $$("[data-p]", v).forEach((b) => (b.onclick = () => {
      if (b.dataset.p === "custom") {
        AST.preset = "custom";
        if (!AST.from) { const r = rangeTs(); AST.from = isoDay(nowTs() - 30 * DAY); AST.to = isoDay(r.to); $("[data-from]", v).value = AST.from; $("[data-to]", v).value = AST.to; }
        $("[data-custom]", v).classList.remove("hidden"); markPreset(); return;
      }
      AST.preset = +b.dataset.p; $("[data-custom]", v).classList.add("hidden"); markPreset(); load();
    }));
    $("[data-applyrange]", v).onclick = () => {
      AST.from = $("[data-from]", v).value; AST.to = $("[data-to]", v).value;
      if (!AST.from || !AST.to) { toast("Pick both dates", "error"); return; }
      load();
    };
    $("[data-camp]", v).onchange = (e) => { AST.campaign = e.target.value; load(); };

    async function load() {
      body.innerHTML = loadingHTML();
      const r = rangeTs();
      const d = await act(() => GET(`/api/analytics${qs({ from: Math.floor(r.from), to: Math.ceil(r.to), campaign: AST.campaign })}`));
      if (!d) { body.innerHTML = emptyState({ icon: "bounce", title: "Could not load analytics" }); return; }
      draw(d);
    }
    function draw(d) {
      const m = d.metrics, ls = d.lead_stats;
      body.innerHTML = `
      <div class="grid g5">
        ${kpi({ label: "Emails Sent", value: fmtNum(m.sent), sub: `${fmtNum(m.leads)} Leads (Active + Inactive)`, iconName: "send", title: "Sequence emails sent in the selected period" })}
        ${kpi({ label: "Opened", value: fmtNum(m.opened), sub: `Open Rate ${fmtPct(m.open_rate)}`, iconName: "eye", color: "var(--green)", bg: "var(--green-50)", title: "Total opens. Open rate = unique opened leads / contacted" })}
        ${kpi({ label: "Replied", value: fmtNum(m.replied), sub: `Reply Rate ${fmtPct(m.reply_rate)}`, iconName: "reply", color: "var(--blue)", bg: "var(--blue-50)", title: "Unique replied leads (excluding out-of-office). Reply rate = replied / contacted" })}
        ${kpi({ label: "Positive Reply", value: fmtNum(m.positive), sub: `Positive Rate ${fmtPct(m.positive_rate)}`, iconName: "star", color: "var(--teal)", bg: "var(--teal-50)", title: "Leads categorised Interested, Meeting Request or Information Request / contacted" })}
        ${kpi({ label: "Bounced", value: fmtNum(m.bounced), sub: `Bounce Rate ${fmtPct(m.bounce_rate)}`, iconName: "bounce", color: "var(--purple)", bg: "var(--purple-50)", title: "Bounce rate = bounced emails / emails sent" })}
      </div>
      <div class="card mt-16"><div class="card-h"><h3>Email Engagement Metrics</h3><span class="small muted">Timezone: UTC</span></div><div class="card-b" data-chart></div></div>
      <div class="grid g3 mt-16">
        <div class="card"><div class="card-h"><h3>Lead Stats</h3></div><div class="card-b col gap-12">
          <div class="row between"><span>Total Leads (Active) Contacted ${tipIcon("Leads that received at least one email in the period")}</span><b style="font-size:18px">${fmtNum(ls.contacted)}</b></div>
          <div><div class="row between small"><span>New Leads Reached</span><b>${nPct(ls.new, ls.new_pct)}</b></div><div class="progress thin mt-4"><i style="width:${Math.min(100, ls.new_pct)}%;background:var(--blue)"></i></div></div>
          <div><div class="row between small"><span>Follow Up Leads</span><b>${nPct(ls.followup, ls.followup_pct)}</b></div><div class="progress thin mt-4"><i style="width:${Math.min(100, ls.followup_pct)}%"></i></div></div>
        </div></div>
        <div class="card" style="grid-column:span 2"><div class="card-h"><h3>Lead Response Categories</h3>
          <select class="select sm" data-sent style="width:170px">${opts([{ value: "all", label: "All Sentiments" }, "Positive", "Negative", "Neutral", "Uncategorized"], AST.sentiment)}</select></div>
          <div class="card-b" data-cats></div></div>
      </div>
      <div class="card mt-16"><div class="card-h"><h3>Campaign Wise Response Analysis</h3></div><div data-cw></div></div>
      <div class="grid g2 mt-16">
        <div class="card"><div class="card-h"><h3>Email Providers Performance Overview</h3>${tipIcon("Grouped by the lead's mailbox provider (detected from MX records)")}</div><div data-prov></div></div>
        <div class="card"><div class="card-h"><h3>Top Campaign Performance</h3></div><div data-top></div></div>
      </div>
      <div class="card mt-16"><div class="card-h"><h3>Email Health Metrics</h3>
        <div class="seg"><button data-ht="mailbox" class="${AST.healthTab === "mailbox" ? "on" : ""}">Mailbox Health Metrics</button><button data-ht="domain" class="${AST.healthTab === "domain" ? "on" : ""}">Domain Health Metrics</button></div></div>
        <div data-health></div></div>`;

      const series = [["sent", "Email Sent"], ["opened", "Opened"], ["replied", "Replied"], ["positive", "Positive Replied"], ["bounced", "Bounced"], ["unsubscribed", "Unsubscribed"]]
        .map(([k, n]) => ({ key: k, name: n, color: COLORS[k], values: d.daily.map((x) => x[k]) }));
      barChart($("[data-chart]", body), { labels: d.daily.map((x) => x.label), series, height: 260 });

      const drawCats = () => {
        const items = d.categories.filter((c) => AST.sentiment === "all" || c.sentiment === AST.sentiment)
          .map((c, i) => ({ label: c.category, value: c.count, color: c.category === "Not assigned" ? "#d4d4d8" : (CAT_COLOR[c.category] ? PALETTE[i % PALETTE.length] : SENT_COLORS[c.sentiment]) }));
        const el = $("[data-cats]", body);
        if (!items.length) { el.innerHTML = `<div class="muted small">No leads in this sentiment group.</div>`; return; }
        donut(el, { items, size: 170, center: `${fmtNum(items.reduce((a, b) => a + b.value, 0))} leads` });
      };
      drawCats();
      $("[data-sent]", body).onchange = (e) => { AST.sentiment = e.target.value; drawCats(); };

      const tot = d.campaigns.reduce((a, r) => { ["replied", "positive", "neutral", "negative", "uncategorized"].forEach((k) => (a[k] += r[k] || 0)); return a; }, { replied: 0, positive: 0, neutral: 0, negative: 0, uncategorized: 0 });
      const cw = $("[data-cw]", body);
      cw.innerHTML = `<div class="card-b row wrap gap-24 small">
          <span>Total replies <b style="font-size:16px">${fmtNum(tot.replied)}</b></span>
          ${["Positive", "Neutral", "Negative", "Uncategorized"].map((k) => `<span class="row gap-4"><i class="dot" style="background:${SENT_COLORS[k]}"></i>${k} <b>${fmtNum(tot[k.toLowerCase()])}</b></span>`).join("")}
        </div><div data-cwt></div>`;
      sortableTable($("[data-cwt]", cw), {
        rows: d.campaigns, sort: { key: "replied", dir: -1 }, empty: "No campaigns in this period.",
        cols: [
          { key: "name", label: "Campaign", render: (r) => `<a class="bold" href="#/campaign/${r.id}">${esc(r.name)}</a> ${statusChip(r.status)}` },
          { key: "replied", label: "Replied", num: true, render: (r) => fmtNum(r.replied) },
          { key: "positive", label: "Positive", num: true, render: (r) => `<span style="color:var(--green)">${fmtNum(r.positive)}</span>` },
          { key: "neutral", label: "Neutral", num: true, render: (r) => fmtNum(r.neutral) },
          { key: "negative", label: "Negative", num: true, render: (r) => `<span style="color:var(--red)">${fmtNum(r.negative)}</span>` },
          { key: "uncategorized", label: "Uncategorized", num: true, render: (r) => fmtNum(r.uncategorized) },
          { key: "_d", label: "", value: () => 0, render: (r) => `<a class="small nowrap" href="#/campaign/${r.id}/analytics">View All Details →</a>` },
        ],
      });

      sortableTable($("[data-prov]", body), {
        rows: d.providers, sort: { key: "sent", dir: -1 }, empty: "No emails sent in this period.",
        cols: [
          { key: "provider", label: "Provider", render: (r) => `<span class="chip ${r.provider === "GMAIL" ? "red" : r.provider === "OUTLOOK" ? "blue" : ""}">${esc(r.provider)}</span>` },
          { key: "sent", label: "Sent", num: true, render: (r) => fmtNum(r.sent) },
          { key: "open_rate", label: "Open %", num: true, render: (r) => fmtPct(r.open_rate) },
          { key: "reply_rate", label: "Reply %", num: true, render: (r) => fmtPct(r.reply_rate) },
          { key: "bounce_rate", label: "Bounce %", num: true, render: (r) => fmtPct(r.bounce_rate) },
        ],
      });

      sortableTable($("[data-top]", body), {
        rows: d.campaigns, sort: { key: "reply_rate", dir: -1 }, empty: "No campaigns in this period.",
        cols: [
          { key: "name", label: "Campaign Name", render: (r) => `<a class="bold" href="#/campaign/${r.id}/analytics">${esc(r.name)}</a>` },
          { key: "contacted", label: "Lead contacted", num: true, render: (r) => fmtNum(r.contacted) },
          { key: "sent", label: "Email Sent", num: true, render: (r) => fmtNum(r.sent) },
          { key: "open_rate", label: "Open Rate", num: true, render: (r) => fmtPct(r.open_rate), tip: "Unique opened leads / contacted" },
          { key: "reply_rate", label: "Reply Rate", num: true, render: (r) => fmtPct(r.reply_rate), tip: "Unique replied leads / contacted" },
          { key: "positive", label: "Positive Reply", num: true, render: (r) => fmtNum(r.positive) },
          { key: "bounce_rate", label: "Bounce Rate", num: true, render: (r) => fmtPct(r.bounce_rate), tip: "Bounced emails / emails sent" },
        ],
      });

      const drawHealth = () => {
        const isMb = AST.healthTab === "mailbox";
        const first = isMb
          ? { key: "email", label: "Email Account", render: (r) => `<div class="bold">${esc(r.name || "")}</div><div class="small muted">${esc(r.email)}</div>` }
          : { key: "domain", label: "Domain", render: (r) => `<b>${esc(r.domain)}</b> <span class="small muted">${r.mailboxes} mailbox${r.mailboxes === 1 ? "" : "es"}</span>` };
        sortableTable($("[data-health]", body), {
          rows: isMb ? d.mailboxes : d.domains, sort: { key: "sent", dir: -1 }, empty: "No sender accounts yet.",
          cols: [first,
            { key: "contacted", label: "Leads Contacted", num: true, render: (r) => fmtNum(r.contacted) },
            { key: "sent", label: "Email Sent", num: true, render: (r) => fmtNum(r.sent) },
            { key: "opened", label: "Opened", num: true, render: (r) => nPct(r.opened, r.open_rate) },
            { key: "replied", label: "Replied", num: true, render: (r) => nPct(r.replied, r.reply_rate) },
            { key: "positive", label: "Positive Reply", num: true, render: (r) => nPct(r.positive, r.positive_rate) },
            { key: "bounced", label: "Bounce", num: true, render: (r) => `<span style="color:${r.bounce_rate > 5 ? "var(--red)" : "inherit"}">${nPct(r.bounced, r.bounce_rate)}</span>` },
          ],
        });
      };
      drawHealth();
      $$("[data-ht]", body).forEach((b) => (b.onclick = () => { AST.healthTab = b.dataset.ht; $$("[data-ht]", body).forEach((x) => x.classList.toggle("on", x === b)); drawHealth(); }));
    }
    await load();
  }, "analytics");

  /* ================================================================ settings */
  route("/settings", async (v, _p, q) => {
    const [s, eng] = await Promise.all([GET("/api/settings"), GET("/api/engine")]);
    const oinfo = await GET("/api/oauth/providers").catch(() => ({}));
    const meta = await GET("/api/meta").catch(() => ({}));
    const port = String(meta.tracking_port || "47900");
    v.innerHTML = `<div class="page" style="max-width:980px">
      <div class="page-h"><h1>${icon("settings")}Settings</h1><div class="grow"></div><button class="btn btn-primary" data-save>${icon("check")}Save settings</button></div>
      <div class="col gap-16">
        <div class="card"><div class="card-h"><h3>Workspace &amp; profile</h3></div><div class="card-b grid g3" style="gap:14px">
          <div class="field"><label>Workspace name</label><input class="input" data-k="workspace_name" value="${esc(s.workspace_name || "")}"></div>
          <div class="field"><label>Your name</label><input class="input" data-k="user_name" value="${esc(s.user_name || "")}"></div>
          <div class="field"><label>Your email</label><input class="input" data-k="user_email" value="${esc(s.user_email || "")}"></div>
        </div></div>

        <div class="card"><div class="card-h"><h3>Sending engine</h3><label class="switch"><input type="checkbox" data-k="engine_enabled" ${s.engine_enabled !== false ? "checked" : ""}><span></span></label></div>
          <div class="card-b col gap-12">
            <div class="info dark">${icon("info")}<div>Email Outreach Ultimator is a desktop app: campaigns only send, and replies only sync, <b>while the app is open</b> on this computer. Keep it running during your sending windows. Turning the engine off pauses all sending and reply sync without changing campaign statuses.</div></div>
            <label class="check"><input type="checkbox" data-k="close_to_tray" ${s.close_to_tray !== false ? "checked" : ""}><span><span class="t">Keep running in the system tray when the window is closed</span><br><span class="d">Recommended. Closing the window hides it to the tray so active campaigns keep sending; choose "Quit" from the tray icon to exit completely.</span></span></label>
            <div data-eng></div>
            <div><button class="btn btn-sm" data-tick>${icon("refresh")}Run engine check now</button></div>
          </div></div>

        <div class="card"><div class="card-h"><h3>Defaults &amp; protection</h3></div><div class="card-b grid g3" style="gap:14px">
          <div class="field"><label>Default timezone for new campaigns</label>${tzSelect(s.default_tz || "UTC", 'data-k="default_tz"')}</div>
          <div class="field"><label>Reply sync interval (seconds)</label><input class="input" type="number" min="30" step="10" data-k="sync_interval" value="${esc(s.sync_interval ?? 120)}"><span class="hint">How often connected inboxes are checked for replies and bounces (IMAP).</span></div>
          <div class="field"><label>Bounce auto-protection threshold (%)</label><input class="input" type="number" min="1" max="100" step="0.5" data-k="bounce_threshold" value="${esc(s.bounce_threshold ?? 10)}"><span class="hint">Campaigns with "High Bounce Rate Auto-Protection" pause when bounces exceed this share of emails sent (after 20 sends).</span></div>
        </div></div>

        <div class="card"><div class="card-h"><h3>AI reply categorisation</h3>${s.anthropic_api_key_set ? `<span class="chip green">${icon("check")}API key saved</span>` : `<span class="chip">No API key</span>`}</div>
          <div class="card-b col gap-12">
            <div class="field" style="margin:0"><label>Anthropic API key</label>
              <form class="row" onsubmit="return false"><input class="input" type="password" autocomplete="off" data-k="anthropic_api_key" value="${esc(s.anthropic_api_key || "")}" placeholder="sk-ant-…">
              ${s.anthropic_api_key_set ? `<button type="button" class="btn" data-rmkey>Remove</button>` : ""}<button type="button" class="btn" data-testai>${icon("sparkle")}Test AI categorisation</button></form>
              <span class="hint">Used when a campaign has "Intelli-categorise replies using AI" switched on. Replies are sent to Claude to pick a lead category. Without a key, a built-in rule-based classifier is used instead. Out-of-office replies, bounces and unsubscribe requests are always detected locally.</span></div>
            <div data-aires></div>
          </div></div>

        <div class="card" id="signin-apps"><div class="card-h"><h3>Sign-in apps (Google, Microsoft, Yahoo)</h3></div><div class="card-b col gap-12">
          <div class="small muted">"Sign in with Google / Microsoft / Yahoo" on the Email Accounts page needs your own app registration with each provider
            (a free, one-time setup). Paste the details here and the matching sign-in button starts working. Connecting with an app password
            needs none of this.</div>
          ${Object.entries(oinfo).map(([k, o]) => `<div class="card pad" data-oprov="${k}" style="border:1px solid var(--line)">
            <div class="row mb-8"><b>${esc(o.long)}</b><span class="grow"></span>${o.configured ? `<span class="chip green">Ready</span>` : `<span class="chip">Not set up</span>`}</div>
            <div class="grid ${o.needs_secret ? "g2" : ""}" style="gap:0 12px">
              <div class="field"><label>Client ID</label><input class="input" data-ok="client_id" value="${esc(o.client_id)}" spellcheck="false"></div>
              ${o.needs_secret ? `<div class="field"><label>Client secret</label><input class="input" type="text" style="-webkit-text-security:disc" spellcheck="false" autocomplete="off" data-ok="client_secret" value="${o.has_secret ? "••••••••" : ""}"></div>` : ""}</div>
            ${k === "yahoo" ? `<div class="field"><label>How the sign-in returns to this app</label><select class="select" data-ok="mode">${opts([{ value: "oob", label: "Paste a code (redirect URI: oob)" }, { value: "loopback", label: "Browser redirect to this PC (http://127.0.0.1)" }], o.mode)}</select></div>` : ""}
            <details class="small"><summary class="bold" style="cursor:pointer">How to set this up</summary><ol class="mt-8">${o.setup.map((x) => `<li class="mb-4">${esc(x)}</li>`).join("")}</ol>
              <button type="button" class="btn btn-sm" data-console="${esc(o.console)}">${icon("external")}Open the ${esc(o.label)} developer console</button></details>
            <div class="row mt-8"><span class="grow"></span><button type="button" class="btn btn-sm btn-primary" data-osave>${icon("check")}Save ${esc(o.label)} sign-in</button></div></div>`).join("") || `<div class="muted small">Not available.</div>`}
        </div></div>

        <div class="card"><div class="card-h"><h3>Open &amp; click tracking</h3></div><div class="card-b col gap-12">
          <div class="field" style="margin:0"><label>Tracking base URL</label><input class="input" data-k="tracking_base_url" value="${esc(s.tracking_base_url || "")}" placeholder="https://track.yourdomain.com">
            <span class="hint">Opens and clicks are recorded when a recipient's mail client loads the tracking pixel or follows a tracked link, so this must be a <b>public URL that forwards to this app's local tracking port ${esc(port)}</b> (for example a tunnel such as Cloudflare Tunnel or ngrok pointed at http://127.0.0.1:${esc(port)}). That port only answers tracking-pixel, click-redirect and unsubscribe requests, so the rest of the app is never exposed. Leave it empty and opens/clicks simply aren't tracked — sending, replies and bounces still work. A sender account's own custom tracking domain overrides this.</span></div>
          ${s.tracking_base_url ? "" : `<div class="info warn">${icon("info")}<div>Open and click tracking is currently inactive.</div></div>`}
        </div></div>

        <div class="grid g2">
          <div class="card"><div class="card-h"><h3>Data folder</h3></div><div class="card-b col gap-8">
            <div class="small muted">Your campaigns, leads, messages and settings are stored locally on this computer:</div>
            <div class="mono" style="word-break:break-all">${esc(S.meta.data_dir)}</div>
            <div><button class="btn btn-sm" data-openfolder>${icon("folder")}Open folder</button></div>
          </div></div>
          <div class="card"><div class="card-b row gap-16">
            <img src="assets/icon.png" alt="" style="width:72px;height:72px;border-radius:16px">
            <div class="col gap-4"><h2>${esc(S.meta.name)}</h2><div class="muted">Version ${esc(S.meta.version)}</div><div>by <b>${esc(S.meta.author)}</b></div></div>
          </div></div>
        </div>
      </div></div>`;

    const drawEngine = (e) => {
      $("[data-eng]", v).innerHTML = `<div class="kv">
        <span class="k">Status</span><span>${e.enabled && e.running ? `<span class="chip green">Running</span>` : e.running ? `<span class="chip amber">Paused (engine off)</span>` : `<span class="chip red">Not running</span>`}</span>
        <span class="k">Last check</span><span>${e.last_tick ? `${fmtDateTime(e.last_tick)} (${timeAgo(e.last_tick)})` : "—"}</span>
        <span class="k">Last reply sync</span><span>${e.last_sync ? `${fmtDateTime(e.last_sync)} (${timeAgo(e.last_sync)})` : "—"}</span></div>
        ${(e.errors || []).length ? `<div class="mt-12"><div class="label mb-8">Recent errors</div>${e.errors.slice().reverse().map((x) => `<div class="info red mb-8" style="display:block"><div class="tiny">${fmtDateTime(x.ts)}</div><div class="mono" style="white-space:pre-wrap;max-height:120px;overflow:auto">${esc(x.error)}</div></div>`).join("")}</div>` : ""}`;
    };
    drawEngine(eng);

    const collect = () => {
      const b = {};
      $$("[data-k]", v).forEach((i) => {
        const k = i.dataset.k;
        if (i.type === "checkbox") b[k] = i.checked;
        else if (k === "sync_interval") b[k] = Math.max(30, parseInt(i.value, 10) || 120);
        else if (k === "bounce_threshold") b[k] = Math.min(100, Math.max(0.5, parseFloat(i.value) || 10));
        else b[k] = i.value.trim();
      });
      return b;
    };
    const save = async (extra = {}) => {
      const r = await act(() => PUT("/api/settings", { ...collect(), ...extra }), "Settings saved");
      if (r) { S.settings = r; renderShell(); render(); refreshChrome(); }
    };
    $("[data-save]", v).onclick = () => save();
    $$("[data-oprov]", v).forEach((box) => {
      $("[data-osave]", box).onclick = async () => {
        const b = { provider: box.dataset.oprov };
        $$("[data-ok]", box).forEach((i) => (b[i.dataset.ok] = i.value.trim()));
        const r = await act(() => PUT("/api/oauth/clients", b), "Sign-in settings saved");
        if (r) render();
      };
      const c = $("[data-console]", box);
      if (c) c.onclick = () => POST("/api/open-url", { url: c.dataset.console }).catch((e) => toast(e.message, "error"));
    });
    if (q && q.section === "signin") setTimeout(() => { const t = $("#signin-apps", v); if (t) t.scrollIntoView({ block: "start" }); }, 50);
    const rm = $("[data-rmkey]", v);
    if (rm) rm.onclick = async () => {
      if (!(await confirmDialog({ title: "Remove API key?", message: "AI categorisation will fall back to the rule-based classifier.", confirmText: "Remove", danger: true }))) return;
      save({ anthropic_api_key: "" });
    };
    $("[data-tick]", v).onclick = async () => {
      const e = await act(() => POST("/api/engine/tick"), "Engine check complete");
      if (e) { drawEngine(e); refreshChrome(); }
    };
    $("[data-openfolder]", v).onclick = () => POST("/api/open-path", { path: S.meta.data_dir });
    $("[data-testai]", v).onclick = async (ev) => {
      const btn = ev.currentTarget, out = $("[data-aires]", v);
      const keyField = $('[data-k="anthropic_api_key"]', v).value.trim();
      if (keyField && !keyField.startsWith("•")) {
        const saved = await act(() => PUT("/api/settings", { anthropic_api_key: keyField }));
        if (!saved) return;
        S.settings = saved;
      }
      btn.disabled = true;
      out.innerHTML = loadingHTML("Asking Claude to categorise a sample reply…");
      const r = await act(() => POST("/api/ai/test", { subject: "Re: quick question", text: "Sounds interesting — could we set up a call next Tuesday afternoon?" }));
      btn.disabled = false;
      if (!r) { out.innerHTML = ""; return; }
      const ok = r.source === "ai";
      out.innerHTML = `<div class="info ${ok ? "" : "warn"}">${icon(ok ? "check" : "info")}<div>Sample reply “Sounds interesting — could we set up a call next Tuesday afternoon?” → ${catChip(r.category)}<div class="small mt-4">${ok ? "Categorised by Claude." : esc(r.source === "rules" ? "Categorised by the rule-based classifier." : r.source)}</div></div></div>`;
    };
  }, "settings");
})();
