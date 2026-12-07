/* Campaign detail: Performance, Analytics, Inbox, Lead List, Subsequence, Trigger logs. */
(() => {
  "use strict";

  const TABS = ["performance", "analytics", "inbox", "leads", "subsequence", "triggers"];
  const GATEWAYS = ["Proofpoint", "Mimecast", "Barracuda", "Cisco IronPort", "Microsoft Defender", "Symantec", "Sophos"];
  const LEAD_STATUSES = ["not_started", "in_progress", "completed", "replied", "stopped", "blocked", "bounced", "unsubscribed"];
  const overlayOpen = () => !!$(".backdrop,.drawer,.popover") || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
  const stripTracking = (html) => sanitize(String(html || "").replace(/<img[^>]*\/t\/o\/[^>]*>/gi, ""));
  const leadName = (r) => [r.first_name, r.last_name].filter(Boolean).join(" ") || (r.lead_email || r.email || "").split("@")[0];
  const stepLabel = (steps, i) => `${i + 1}. ${steps[i] && steps[i].type === "manual" ? "Manual" : "Email"}`;
  const wizardHref = (id) => `#/campaign/${id}/edit`;

  /** Render an email body safely in a container: tracking pixel removed, links don't navigate away. */
  function showEmail(el, html) {
    el.innerHTML = `<div class="email-render">${stripTracking(html)}</div>`;
    $$("a", el).forEach((a) => {
      a.title = a.getAttribute("href") || "";
      a.onclick = (e) => e.preventDefault();
    });
  }
  function emailModal(title, subtitle, html) {
    modal({
      title: esc(title || "(no subject)"), width: 720,
      body: `${subtitle ? `<div class="small muted mb-12">${subtitle}</div>` : ""}<div data-em></div>`,
      onOpen: (el) => showEmail($("[data-em]", el), html),
    });
  }
  async function newSub(parentId) {
    if (typeof newCampaign === "function") return newCampaign(parentId);
    const c = await act(() => POST("/api/campaigns", { parent_id: parentId }));
    if (c) navigate(wizardHref(c.id));
  }
  function pager(total, offset, limit) {
    if (total <= limit) return `<div class="small muted">${fmtNum(total)} total</div>`;
    return `<div class="row"><span class="small muted">${fmtNum(offset + 1)}–${fmtNum(Math.min(total, offset + limit))} of ${fmtNum(total)}</span>
      <button class="btn btn-sm" data-pg="-1" ${offset <= 0 ? "disabled" : ""}>${icon("back")}Prev</button>
      <button class="btn btn-sm" data-pg="1" ${offset + limit >= total ? "disabled" : ""}>Next${icon("chevronr")}</button></div>`;
  }

  /* ---------------------------------------------------------------- routes */
  route("/campaign/:id", async (v, p) => {
    const c = await GET(`/api/campaigns/${p.id}`);
    location.replace(c.status === "draft" ? wizardHref(c.id) : `#/campaign/${c.id}/performance`);
  }, "campaigns");

  route("/campaign/:id/:tab", async (v, p) => {
    const id = +p.id;
    const tab = TABS.includes(p.tab) ? p.tab : "performance";
    let c = await GET(`/api/campaigns/${id}`);
    const ctx = { c, id, state: {} };
    v.innerHTML = `<div class="page"><div data-head></div><div data-tabs></div><div data-body>${loadingHTML()}</div></div>`;
    const head = $("[data-head]", v), tabsEl = $("[data-tabs]", v), body = $("[data-body]", v);

    const reloadCampaign = async () => { c = ctx.c = await GET(`/api/campaigns/${id}`); drawHead(); };
    ctx.reloadCampaign = reloadCampaign;
    ctx.refreshAll = async () => { await reloadCampaign(); await renderer.refresh(); };

    function drawHead() {
      const tz = (c.schedule_effective || {}).tz || "UTC";
      const pr = (c.settings || {}).followup_priority ?? 100;
      let primary = "";
      if (c.status === "draft") primary = `<a class="btn btn-primary" href="${wizardHref(c.id)}">${icon("edit")}Continue setup</a>`;
      else if (c.status === "active") primary = `<button class="btn btn-dark" data-act="pause">${icon("pause")}Pause</button>`;
      else if (c.status === "paused" || c.status === "stopped") primary = `<button class="btn btn-primary" data-act="resume">${icon("play")}Resume</button>`;
      else if (c.status === "completed") primary = `<span class="chip blue">${icon("check")}All leads finished</span>`;
      head.innerHTML = `
        <div class="crumbs"><a href="#/campaigns">Campaigns</a>${c.parent ? ` / <a href="#/campaign/${c.parent.id}/subsequence">${esc(c.parent.name)}</a> / Subsequence` : ""}</div>
        <div class="page-h" style="margin-bottom:6px">
          <h1>${esc(c.name)} ${statusChip(c.status)}</h1>
          <span class="chip dark" title="Sending pattern priority (from campaign settings)">${pr}% Follow up leads</span>
          <div class="grow"></div>
          ${primary}
          <a class="icon-btn bordered" href="${wizardHref(c.id)}" title="Edit campaign">${icon("edit")}</a>
          <button class="icon-btn bordered" data-gear title="Campaign settings">${icon("settings")}</button>
          <button class="icon-btn bordered" data-more title="More actions">${icon("more")}</button>
        </div>
        <div class="row wrap small muted mb-16">
          <span>Created At: ${fmtDate(c.created_at)}</span><span>|</span>
          <span>Next Trigger: ${c.next_trigger ? `${fmtDateTime(c.next_trigger, tz)} (${esc(tz)})` : c.status === "active" ? "outside sending window" : "—"}</span><span>|</span>
          <span>${(c.steps || []).length} sequence${(c.steps || []).length === 1 ? "" : "s"}</span>
          ${(c.tags || []).map((t) => `<span class="chip outline">${icon("tag")}${esc(t)}</span>`).join("")}
        </div>
        ${c.warning ? `<div class="info warn mb-16">${icon("info")}<div>${esc(c.warning)}</div></div>` : ""}`;
      tabsEl.innerHTML = tabsHTML([
        { key: "performance", label: "Performance" }, { key: "analytics", label: "Analytics" }, { key: "inbox", label: "Inbox" },
        { key: "leads", label: `Lead List (${fmtNum((c.lead_counts || {}).total || 0)})` }, { key: "subsequence", label: "Subsequence" },
        { key: "triggers", label: "Trigger logs" },
      ], tab, (k) => `#/campaign/${c.id}/${k}`);
      $$("[data-act]", head).forEach((b) => (b.onclick = async () => {
        const r = await act(() => POST(`/api/campaigns/${c.id}/action`, { action: b.dataset.act }), b.dataset.act === "pause" ? "Campaign paused" : "Campaign resumed");
        if (r) { ctx.c = c = r; drawHead(); renderer.refresh(); }
      }));
      $("[data-gear]", head).onclick = () => {
        if (typeof openCampaignSettings === "function") openCampaignSettings(c, "general", () => ctx.refreshAll());
        else navigate(wizardHref(c.id));
      };
      $("[data-more]", head).onclick = (e) => {
        if (typeof campaignMenu === "function") {
          campaignMenu(e.currentTarget, c, (u) => {
            if (u === null) navigate(c.parent ? `#/campaign/${c.parent.id}/subsequence` : "#/campaigns");
            else if (u && u.id && u.id !== c.id) navigate(`#/campaign/${u.id}`);
            else ctx.refreshAll();
          });
        } else {
          menu(e.currentTarget, [
            { label: "Send a trigger now", icon: "send", disabled: c.status !== "active", onClick: async () => { await act(() => POST(`/api/campaigns/${c.id}/action`, { action: "send_now" }), "Trigger fired"); } },
          ]);
        }
      };
    }
    drawHead();

    const renderer = TAB_IMPL[tab](body, ctx);
    await renderer.refresh();
    const timer = setInterval(async () => {
      if (document.hidden || overlayOpen()) return;
      try { await reloadCampaign(); await renderer.refresh(true); } catch (e) { /* ignore */ }
    }, 30000);
    return () => clearInterval(timer);
  }, "campaigns");

  /* ---------------------------------------------------------------- performance */
  const TAB_IMPL = {};
  TAB_IMPL.performance = (body, ctx) => {
    let sub = "all";
    let data = null;
    function draw() {
      const d = data, c = ctx.c, L = d.leads, eff = d.efficiency;
      const tz = d.tz || "UTC";
      const count = (label, val, tip) => `<div class="col gap-0"><div class="bold" style="font-size:20px">${fmtNum(val)}</div><div class="small muted">${esc(label)} ${tip ? tipIcon(tip) : ""}</div></div>`;
      const check = eff.checks.find((x) => x.key === "time"), reassoc = eff.checks.find((x) => x.key === "reassociate");
      const subs = [
        { key: "all", label: `All Accounts (${d.mailboxes.length})` },
        { key: "time", label: "Sent Time Discrepancy" }, { key: "disconnected", label: "Disconnected" },
        { key: "reassociate", label: "Reassociate" }, { key: "cname", label: "CNAME" }, { key: "dns", label: "DNS" },
      ];
      let rows = d.mailboxes, note = "";
      if (sub === "time") { rows = check.ok ? [] : d.mailboxes; note = check.ok ? "" : `${check.count} queued email(s) are more than 10 minutes overdue. Keep the app open so the engine can send them.`; }
      if (sub === "disconnected") rows = d.mailboxes.filter((m) => m.disconnected);
      if (sub === "reassociate") { rows = []; note = reassoc.ok ? "" : `${reassoc.count} selected sender account(s) no longer exist. Open Campaign Settings → Email Accounts to choose replacements.`; }
      if (sub === "cname") rows = d.mailboxes.filter((m) => m.cname);
      if (sub === "dns") rows = d.mailboxes.filter((m) => m.dns);
      body.innerHTML = `
      <div class="grid g3">
        <div class="card card-b">
          <div class="row between"><h3>% of Campaign Completed</h3><b style="font-size:20px">${fmtPct(d.progress)}</b></div>
          <div class="progress mt-8"><i style="width:${Math.min(100, d.progress)}%"></i></div>
          <div class="grid g3 mt-16" style="gap:14px">
            ${count("Total No. of Leads", L.total)}${count("Unique Leads", L.unique)}${count("Leads Yet to be started", L.not_started)}
            ${count("Leads in progress", L.in_progress)}${count("Leads completed", L.completed, "Finished the sequence, replied, stopped, unsubscribed or bounced")}${count("Blocked Leads", L.blocked)}
          </div>
          <a class="small mt-16" style="display:inline-block" href="#/campaign/${c.id}/analytics">View Detail Analytics →</a>
        </div>
        <div class="card card-b col gap-16">
          <div>
            <h3>Trigger Info</h3>
            <div class="kv mt-8"><span class="k">Next Trigger on</span><span class="bold">${d.next_trigger ? `${fmtDateTime(d.next_trigger, tz)} <span class="muted small">(${esc(tz)})</span>` : c.status === "active" ? "Outside the sending window" : "Campaign is not active"}</span>
              <span class="k">Triggers / day</span><span>${fmtNum(d.triggers_per_day)} per sender account</span></div>
            <a class="small mt-8" style="display:inline-block" href="#/campaign/${c.id}/triggers">View Trigger Logs →</a>
          </div>
          <hr class="sep" style="margin:0">
          <div>
            <h3>Sending Pattern Priority</h3>
            <div class="col gap-8 mt-8">
              <div><div class="row between small"><span>New Leads</span><b>${d.priority.new}%</b></div><div class="progress thin mt-4"><i style="width:${d.priority.new}%;background:var(--blue)"></i></div></div>
              <div><div class="row between small"><span>Follow-up Leads</span><b>${d.priority.followup}%</b></div><div class="progress thin mt-4"><i style="width:${d.priority.followup}%"></i></div></div>
              <div class="tiny muted">Based on your campaign settings.</div>
            </div>
          </div>
        </div>
        <div class="card card-b">
          <div class="row between"><h3>Sending efficiency score</h3><b style="font-size:24px;color:${eff.score >= 8 ? "var(--green)" : eff.score >= 6 ? "var(--amber)" : "var(--red)"}">${eff.score}/10</b></div>
          <div class="col gap-8 mt-12">
            ${eff.checks.map((x) => `<div class="row small"><span style="color:${x.ok ? "var(--green)" : "var(--red)"};display:inline-flex">${icon(x.ok ? "check" : "x")}</span><span class="grow">${esc(x.label)}</span>${x.ok ? "" : `<span class="chip red">${x.count}</span>`}</div>`).join("")}
          </div>
        </div>
      </div>
      <div class="card mt-16">
        <div class="card-h"><h3>Sender Email Accounts To Check</h3></div>
        <div class="card-b" style="padding-bottom:0"><div class="seg">${subs.map((s) => `<button class="${s.key === sub ? "on" : ""}" data-sub="${s.key}">${esc(s.label)}</button>`).join("")}</div>
          ${note ? `<div class="info warn mt-12">${icon("info")}<div>${esc(note)}</div></div>` : ""}</div>
        <div class="table-wrap mt-12">${rows.length ? `<table class="table"><thead><tr><th>Name &amp; Email</th><th>Overall Daily Limit/Day</th><th class="num">Campaign Used</th><th class="num">Minimum Time Gap (min)</th><th class="num">Associated Leads</th></tr></thead><tbody>
          ${rows.map((m) => `<tr><td><div class="bold">${esc(m.name || "")}</div><div class="small muted">${esc(m.email)}</div>
              ${m.disconnected ? `<div class="tiny" style="color:var(--red)">Disconnected${m.last_error ? ": " + esc(m.last_error) : ""}</div>` : ""}
              ${m.dns ? `<div class="tiny" style="color:var(--amber)">SPF/DKIM/DMARC not fully verified</div>` : ""}${m.cname ? `<div class="tiny" style="color:var(--amber)">Tracking domain CNAME not verified</div>` : ""}</td>
            <td style="min-width:180px"><div class="small">${fmtNum(m.sent_today)} / ${fmtNum(m.daily_limit)}</div><div class="progress thin mt-4"><i style="width:${Math.min(100, pct(m.sent_today, m.daily_limit))}%"></i></div></td>
            <td class="num">${fmtNum(m.campaign_used)}</td><td class="num">${fmtNum(m.min_gap)}</td><td class="num">${fmtNum(m.associated_leads)}</td></tr>`).join("")}
          </tbody></table>` : `<div class="empty" style="padding:30px">${sub === "all" ? "No sender accounts selected for this campaign." : "Nothing to check here."}</div>`}</div>
        <div class="card-b"><div class="info dark">${icon("info")}<div>Emails are only sent (and replies only synced) while Email Outreach Ultimator is open on this computer.</div></div></div>
      </div>`;
      $$("[data-sub]", body).forEach((b) => (b.onclick = () => { sub = b.dataset.sub; draw(); }));
    }
    return { async refresh() { data = await GET(`/api/campaigns/${ctx.id}/performance`); draw(); } };
  };

  /* ---------------------------------------------------------------- analytics */
  TAB_IMPL.analytics = (body, ctx) => {
    const st = { tz: null, back: 14, fwd: 7 };
    let data = null;
    function chartSeries(d) {
      const ks = [["sent", "Sent"], ["opened", "Opened"], ["clicked", "Clicked"], ["replied", "Replied"], ["bounced", "Bounced"]];
      const series = ks.map(([k, n]) => ({ key: k, name: n, color: COLORS[k], values: d.daily.map((x) => x[k]) }));
      if (st.fwd) series.push({ key: "predicted", name: "Predicted sends (Beta)", color: COLORS.predicted, dashed: true, values: d.daily.map((x) => x.predicted) });
      return series;
    }
    function draw() {
      const d = data, m = d.metrics, c = ctx.c;
      const small = (label, value, sub, tip) => `<div class="card kpi" style="box-shadow:none"><div class="k">${esc(label)} ${tip ? tipIcon(tip) : ""}</div><div class="v" style="font-size:22px">${value}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`;
      const H = d.health;
      body.innerHTML = `
      <div class="grid" style="grid-template-columns:280px 1fr">
        <div class="card card-b col">
          <div class="row"><div class="kpi" style="padding:0"><div class="k">${icon("dollar")}Total Deal Value</div><div class="v">${fmtMoney(d.deal_total)}</div><div class="s">Deals earned in this campaign</div></div></div>
          <a class="btn btn-sm mt-8" href="#/inbox?campaign=${c.id}">${icon("inbox")}Go to master inbox</a>
        </div>
        <div class="card">
          <div class="card-h"><h3>Overall Email Reach</h3></div>
          <div class="card-b grid g4" style="gap:10px">
            ${small("Total Leads Contacted", fmtNum(m.contacted), "", "Leads that received at least one email")}
            ${small("Unique Replied", fmtNum(m.replied), fmtPct(m.reply_rate), "Unique replied leads (excluding out-of-office) / contacted")}
            ${small("Unique Replied w/OOO", fmtNum(m.replied_ooo), fmtPct(m.reply_ooo_rate), "Unique replied leads including out-of-office / contacted")}
            ${small("Unique Positive Replies", fmtNum(m.positive), fmtPct(m.positive_rate), "Leads categorised Interested, Meeting Request or Information Request / contacted")}
            ${small("Unique Opened", fmtNum(m.unique_opened), fmtPct(m.open_rate), "Unique opened leads / contacted (needs open tracking)")}
            ${small("Total Opened", fmtNum(m.opened), "", "All opens, including repeat opens")}
            ${small("Unique Clicked", fmtNum(m.unique_clicked), fmtPct(m.click_rate), "Unique clicked leads / contacted (needs click tracking)")}
            ${small("Total Clicked", fmtNum(m.clicked), "", "All link clicks, including repeats")}
          </div>
        </div>
      </div>
      <div class="card mt-16">
        <div class="card-h"><h3>Campaign Reach and Sequencing Distribution</h3>
          <span class="small muted">Timezone</span><div style="width:210px">${tzSelect(st.tz || d.tz, 'data-tz')}</div>
          <select class="select" data-back style="width:130px">${opts([{ value: 7, label: "Last 7 days" }, { value: 14, label: "Last 14 days" }, { value: 30, label: "Last 30 days" }, { value: 60, label: "Last 60 days" }], st.back)}</select>
          <span class="chip purple" title="Projects future sends from remaining leads, steps, schedule and mailbox capacity">Send Prediction (Beta)</span>
          <select class="select" data-fwd style="width:120px">${opts([{ value: 0, label: "Off" }, { value: 7, label: "Next 7 days" }, { value: 14, label: "Next 14 days" }, { value: 30, label: "Next 30 days" }], st.fwd)}</select>
        </div>
        <div class="card-b"><div data-chart></div></div>
      </div>
      <div class="card mt-16">
        <div class="card-h"><h3>Sequence Breakup</h3><button class="btn btn-sm" data-mbperf>${icon("accounts")}Show Email Account Performance</button><button class="btn btn-sm" data-csv>${icon("download")}Download as CSV</button></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Step</th><th class="num">Sent</th><th class="num">Opened ${tipIcon("Opened / sent for this step")}</th><th class="num">Clicked ${tipIcon("Clicked / sent for this step")}</th><th class="num">Replied ${tipIcon("Replied leads / sent for this step")}</th><th class="num">Positive Replies</th><th class="num">Bounced ${tipIcon("Bounced / sent")}</th><th class="num">Sender Bounced</th><th class="num">Unsubscribed</th></tr></thead><tbody>
          ${d.sequence.map((r) => `<tr><td class="bold">${esc(r.label)}</td>${r.type === "manual" ? `<td colspan="8" class="muted small">Manual step — creates a task instead of sending</td>` : `
            <td class="num">${fmtNum(r.sent)}</td><td class="num">${fmtNum(r.opened)} <span class="muted small">(${fmtPct(r.open_rate)})</span></td>
            <td class="num">${fmtNum(r.clicked)} <span class="muted small">(${fmtPct(r.click_rate)})</span></td><td class="num">${fmtNum(r.replied)} <span class="muted small">(${fmtPct(r.reply_rate)})</span></td>
            <td class="num">${fmtNum(r.positive)}</td><td class="num">${fmtNum(r.bounced)} <span class="muted small">(${fmtPct(r.bounce_rate)})</span></td>
            <td class="num">${fmtNum(r.sender_bounced)}</td><td class="num">${fmtNum(r.unsubscribed)}</td>`}</tr>
            ${r.variants.length > 1 ? r.variants.map((x) => `<tr class="small"><td style="padding-left:30px" class="muted">Variant ${x.variant}</td><td class="num">${fmtNum(x.sent)}</td><td class="num">${fmtNum(x.opened)} <span class="muted">(${fmtPct(x.open_rate)})</span></td><td class="num muted">—</td><td class="num">${fmtNum(x.replied)} <span class="muted">(${fmtPct(x.reply_rate)})</span></td><td colspan="4"></td></tr>`).join("") : ""}`).join("") || `<tr><td colspan="9" class="muted center">No steps yet</td></tr>`}
        </tbody></table></div>
      </div>
      <div class="grid g3 mt-16">
        <div class="card"><div class="card-h"><h3>Lead Stats (${fmtNum(m.leads)})</h3></div><div class="card-b" data-donut></div></div>
        <div class="card"><div class="card-h"><h3>Campaign Reach</h3></div><div class="card-b">
            <div class="kpi" style="padding:0"><div class="k">Total Messages Sent</div><div class="v">${fmtNum(m.sent)}</div></div>
            <hr class="sep"><h4>Sender Email Health Breakdown</h4>
            <div class="kv mt-8"><span class="k">Total sender email</span><b>${fmtNum(H.total)}</b>
              <span class="k"><i class="dot" style="background:var(--green)"></i> 90 – 100</span><b>${fmtNum(H.b90)}</b>
              <span class="k"><i class="dot" style="background:var(--amber)"></i> 70 – 90</span><b>${fmtNum(H.b70)}</b>
              <span class="k"><i class="dot" style="background:var(--red)"></i> 0 – 70</span><b>${fmtNum(H.b0)}</b>
              <span class="k"><i class="dot" style="background:#d4d4d8"></i> No warmup data</span><b>${fmtNum(H.unknown)}</b></div>
        </div></div>
        <div class="card"><div class="card-h"><h3>Lead Quality</h3></div><div class="card-b col gap-12">
            <div class="row between"><span>Leads Bounced ${tipIcon("Bounced emails / emails sent")}</span><b>${fmtNum(d.quality.bounced)} <span class="muted small">(${fmtPct(d.quality.bounce_rate)})</span></b></div>
            <div class="row between"><span>Leads Unsubscribed</span><b>${fmtNum(d.quality.unsubscribed)} <span class="muted small">(${fmtPct(d.quality.unsub_rate)})</span></b></div>
            <div class="row between"><span>Leads Reached</span><b>${fmtNum(d.quality.reached)}</b></div>
        </div></div>
      </div>`;
      barChart($("[data-chart]", body), { labels: d.daily.map((x) => x.label), series: chartSeries(d), height: 260 });
      const cats = d.categories.map((x, i) => ({ label: x.category, value: x.count, color: x.category === "Not assigned" ? "#d4d4d8" : PALETTE[i % PALETTE.length] }));
      donut($("[data-donut]", body), { items: cats, size: 150 });
      $("[data-tz]", body).onchange = (e) => { st.tz = e.target.value; load(); };
      $("[data-back]", body).onchange = (e) => { st.back = +e.target.value; load(); };
      $("[data-fwd]", body).onchange = (e) => { st.fwd = +e.target.value; load(); };
      $("[data-csv]", body).onclick = () => exportCsv({ kind: "sequence", campaign_id: c.id });
      $("[data-mbperf]", body).onclick = async () => {
        const rows = await act(() => GET(`/api/campaigns/${c.id}/sequence-mailboxes`));
        if (!rows) return;
        const used = rows.filter((r) => r.sent || r.contacted);
        modal({
          title: "Email Account Performance", width: 900,
          body: used.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Email account</th><th class="num">Leads Contacted</th><th class="num">Sent</th><th class="num">Opened</th><th class="num">Replied</th><th class="num">Positive</th><th class="num">Bounced</th></tr></thead><tbody>
            ${used.map((r) => `<tr><td><div class="bold">${esc(r.name || "")}</div><div class="small muted">${esc(r.email)}</div></td><td class="num">${fmtNum(r.contacted)}</td><td class="num">${fmtNum(r.sent)}</td>
              <td class="num">${fmtNum(r.opened)} <span class="muted small">(${fmtPct(r.open_rate)})</span></td><td class="num">${fmtNum(r.replied)} <span class="muted small">(${fmtPct(r.reply_rate)})</span></td>
              <td class="num">${fmtNum(r.positive)}</td><td class="num">${fmtNum(r.bounced)} <span class="muted small">(${fmtPct(r.bounce_rate)})</span></td></tr>`).join("")}</tbody></table></div>`
            : emptyState({ icon: "accounts", title: "No sends yet", text: "Per-account performance appears once this campaign has sent emails." }),
        });
      };
    }
    async function load() {
      data = await GET(`/api/campaigns/${ctx.id}/analytics${qs({ tz: st.tz, back: st.back, fwd: st.fwd })}`);
      if (!st.tz) st.tz = data.tz;
      draw();
    }
    return { refresh: load };
  };

  /* ---------------------------------------------------------------- inbox (sent messages) */
  TAB_IMPL.inbox = (body, ctx) => {
    const st = { step: "", status: "", offset: 0 };
    const LIMIT = 50;
    let data = null;
    function draw() {
      const c = ctx.c, steps = c.steps || [];
      const statuses = [["", "All"], ["opened", "Opened"], ["clicked", "Clicked"], ["replied", "Replied"], ["unsubscribed", "Unsubscribed"], ["bounced", "Bounced"], ["sender_bounce", "Sender Bounce"], ["skipped", "Skipped"], ["queued", "Queued"], ["failed", "Failed"]];
      body.innerHTML = `
      <div class="toolbar">
        <select class="select" data-step style="width:200px"><option value="">All sequences</option>${steps.map((s, i) => `<option value="${i}" ${String(st.step) === String(i) ? "selected" : ""}>${esc(stepLabel(steps, i))}</option>`).join("")}</select>
        <select class="select" data-status style="width:180px">${statuses.map(([v, l]) => `<option value="${v}" ${st.status === v ? "selected" : ""}>${l === "All" ? "Sequence Status: All" : l}</option>`).join("")}</select>
        <div class="grow"></div>
        <button class="btn" data-csv>${icon("download")}Download as CSV</button>
      </div>
      <div class="card"><div class="table-wrap">${data.rows.length ? `<table class="table"><thead><tr><th style="width:28%">Lead Name</th><th>Message Sent</th><th style="width:24%">Reply Details</th><th>Status</th></tr></thead><tbody>
        ${data.rows.map((m, i) => `<tr style="vertical-align:top">
          <td style="vertical-align:top"><a class="bold" href="#/inbox?lead=${m.lead_id}">${esc(leadName(m))}</a> <span class="chip outline">#${(m.step_index ?? 0) + 1}</span>
            <div class="kv tiny mt-4" style="gap:2px 8px"><span class="k">From</span><span class="ellipsis">${esc(m.from_addr)}</span><span class="k">To</span><span class="ellipsis">${esc(m.to_addr)}</span>
            <span class="k">Sent on</span><span>${m.sent_at ? fmtDateTime(m.sent_at) : m.status === "queued" ? "Queued for " + fmtTime(m.scheduled_at) : "—"}</span>
            ${m.opened_at ? `<span class="k">Opened on</span><span>${fmtDateTime(m.opened_at)}${m.open_count > 1 ? ` (${m.open_count}×)` : ""}</span>` : ""}
            ${m.clicked_at ? `<span class="k">Link clicked on</span><span>${fmtDateTime(m.clicked_at)}${m.click_count > 1 ? ` (${m.click_count}×)` : ""}</span>` : ""}</div></td>
          <td style="vertical-align:top;cursor:pointer" data-open="${i}" title="Click to view the full email"><div class="bold small">${esc(m.subject || "(no subject)")}</div><div class="small muted" style="max-width:420px">${esc(htmlToText(stripTracking(m.body)).slice(0, 180))}…</div></td>
          <td style="vertical-align:top">${m.reply_body ? `<div class="small" style="max-width:300px">${esc(htmlToText(m.reply_body).slice(0, 140))}</div><div class="tiny muted mt-4">${fmtDateTime(m.reply_at)}</div><a class="small" href="#/inbox?lead=${m.lead_id}">Open conversation →</a>` : `<span class="muted">—</span>`}
            ${m.category ? `<div class="mt-4">${catChip(m.category)}</div>` : ""}</td>
          <td style="vertical-align:top" class="nowrap">${statusChip(m.status)}${m.bounce === "bounce" ? ` <span class="chip red">Bounced</span>` : m.bounce === "sender_bounce" ? ` <span class="chip red">Sender bounce</span>` : ""}
            ${m.error ? `<div class="tiny muted mt-4" style="max-width:200px;white-space:normal">${esc(m.error)}</div>` : ""}</td></tr>`).join("")}
        </tbody></table>` : emptyState({ icon: "send", title: "No messages yet", text: st.step !== "" || st.status ? "No messages match these filters." : "Sent emails will appear here once the campaign starts sending." })}</div>
        <div class="card-b row between">${pager(data.total, st.offset, LIMIT)}</div></div>`;
      $("[data-step]", body).onchange = (e) => { st.step = e.target.value; st.offset = 0; load(); };
      $("[data-status]", body).onchange = (e) => { st.status = e.target.value; st.offset = 0; load(); };
      $("[data-csv]", body).onclick = () => exportCsv({ kind: "messages", campaign_id: c.id, filters: { step: st.step, status: st.status } });
      $$("[data-pg]", body).forEach((b) => (b.onclick = () => { st.offset = Math.max(0, st.offset + +b.dataset.pg * LIMIT); load(); }));
      $$("[data-open]", body).forEach((td) => (td.onclick = () => {
        const m = data.rows[+td.dataset.open];
        emailModal(m.subject, `From ${esc(m.from_addr)} to ${esc(m.to_addr)} · ${m.sent_at ? fmtDateTime(m.sent_at) : "not sent yet"} · Sequence #${(m.step_index ?? 0) + 1}`, m.body);
      }));
    }
    async function load() {
      data = await GET(`/api/campaigns/${ctx.id}/messages${qs({ step: st.step, status: st.status, limit: LIMIT, offset: st.offset })}`);
      draw();
    }
    return { refresh: load };
  };

  /* ---------------------------------------------------------------- lead list */
  TAB_IMPL.leads = (body, ctx) => {
    const st = { f: {}, q: "", offset: 0, sel: new Set() };
    const LIMIT = 100;
    let data = null;
    const activeFilters = () => Object.values(st.f).filter((v) => v !== "" && v != null).length;
    function stepper(r, steps) {
      const active = ["not_started", "in_progress"].includes(r.status);
      return `<div class="row wrap gap-4 tiny">${steps.map((s, i) => {
        const ss = (r.step_status || {})[String(i)];
        let mark = `<span style="color:#a1a1aa">○</span>`;
        if (ss === "sent") mark = `<span style="color:var(--green)">✓</span>`;
        else if (ss === "task") mark = `<span style="color:var(--blue)">✓</span>`;
        else if (ss === "bounced") mark = `<span style="color:var(--red)">✗</span>`;
        else if (active && i === r.current_step) mark = `<span style="color:var(--red)">◉</span>`;
        return `<span class="nowrap">${i + 1}. ${s.type === "manual" ? "Manual" : "Email"} ${mark}</span>${i < steps.length - 1 ? `<span class="muted">›</span>` : ""}`;
      }).join("")}</div>`;
    }
    function draw() {
      const c = ctx.c, steps = data.steps || [];
      const allSel = data.rows.length && data.rows.every((r) => st.sel.has(r.id));
      body.innerHTML = `
      <div class="toolbar">
        <button class="btn btn-danger" data-delall>${icon("trash")}Delete all leads</button>
        ${st.sel.size ? `<button class="btn btn-danger" data-delsel>${icon("trash")}Delete selected (${st.sel.size})</button>` : ""}
        <button class="btn" data-add>${icon("plus")}Add lead</button>
        <div class="grow"></div>
        <button class="btn" data-filter>${icon("filter")}Filter${activeFilters() ? ` <span class="badge">${activeFilters()}</span>` : ""}</button>
        <div class="input-icon search" style="width:260px">${icon("search")}<input class="input" data-q placeholder="Search lead" value="${esc(st.q)}"></div>
        <button class="btn" data-csv>${icon("download")}Download as CSV</button>
      </div>
      <div class="card"><div class="table-wrap">${data.rows.length ? `<table class="table"><thead><tr><th style="width:34px"><input type="checkbox" data-all ${allSel ? "checked" : ""}></th><th>Lead</th><th>Other Details</th><th>Status</th><th>Sequence Status</th><th>Email Account Used</th></tr></thead><tbody>
        ${data.rows.map((r) => `<tr>
          <td><input type="checkbox" data-sel="${r.id}" ${st.sel.has(r.id) ? "checked" : ""}></td>
          <td><a class="row gap-4 bold" href="#/inbox?lead=${r.id}" title="Open conversation"><span style="color:var(--muted);display:inline-flex">${icon("mail")}</span>${esc(r.email)}</a>
            <div class="small muted">${esc([r.first_name, r.last_name].filter(Boolean).join(" "))}${r.company ? " · " + esc(r.company) : ""}</div></td>
          <td><div class="row wrap gap-4">
            ${r.linkedin ? `<a class="chip blue clickable" data-url="${esc(r.linkedin)}">${icon("link")}LinkedIn</a>` : ""}
            ${r.website ? `<a class="chip outline clickable" data-url="${esc(r.website)}">${icon("globe")}Website</a>` : ""}
            ${r.esp ? `<span class="chip ${r.esp === "Gmail" ? "red" : r.esp === "Outlook" ? "blue" : ""}" title="Mailbox provider">${icon("mail")}${esc(r.esp)}</span>` : ""}
            ${r.gateway ? `<span class="chip purple" title="Secure email gateway">${icon("shield")}${esc(r.gateway)}</span>` : ""}
            ${r.email_status ? `<span class="chip ${r.email_status === "valid" ? "green" : r.email_status === "invalid" ? "red" : "amber"}" title="Email verification">${esc(cap(r.email_status))}</span>` : `<span class="chip outline" title="Email verification pending">Verifying…</span>`}
          </div></td>
          <td class="nowrap">${statusChip(r.status)}${r.paused ? ` <span class="chip amber">Paused</span>` : ""}${r.category ? `<div class="mt-4">${catChip(r.category)}</div>` : ""}</td>
          <td><div class="tiny muted mb-4">Sequence Status</div>${stepper(r, steps)}</td>
          <td class="small">${r.mailbox_email ? esc(r.mailbox_email) : `<span class="muted">Not assigned yet</span>`}</td></tr>`).join("")}
        </tbody></table>` : emptyState({ icon: "users", title: "No leads found", text: activeFilters() || st.q ? "No leads match your search or filters." : "Import leads from the campaign editor, or add one here." })}</div>
        <div class="card-b row between">${pager(data.total, st.offset, LIMIT)}</div></div>`;

      $("[data-q]", body).oninput = debounce((e) => { st.q = e.target.value.trim(); st.offset = 0; load().then(() => { const i = $("[data-q]", body); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 350);
      $$("[data-pg]", body).forEach((b) => (b.onclick = () => { st.offset = Math.max(0, st.offset + +b.dataset.pg * LIMIT); load(); }));
      $$("[data-url]", body).forEach((a) => (a.onclick = (e) => {
        e.preventDefault();
        let u = a.dataset.url; if (!/^https?:\/\//i.test(u)) u = "https://" + u;
        POST("/api/open-url", { url: u });
      }));
      const allBox = $("[data-all]", body);
      if (allBox) allBox.onchange = () => { data.rows.forEach((r) => (allBox.checked ? st.sel.add(r.id) : st.sel.delete(r.id))); draw(); };
      $$("[data-sel]", body).forEach((cb) => (cb.onchange = () => { const id = +cb.dataset.sel; cb.checked ? st.sel.add(id) : st.sel.delete(id); draw(); }));
      $("[data-csv]", body).onclick = () => exportCsv({ kind: "leads", campaign_id: c.id, filters: { ...st.f, q: st.q } });
      $("[data-delall]", body).onclick = async () => {
        const ok = await confirmDialog({ title: "Delete all leads", message: `This permanently removes all ${fmtNum(c.lead_counts.total)} leads of <b>${esc(c.name)}</b> together with their messages, tasks and notes. Type DELETE to confirm.`, confirmText: "Delete all", danger: true, typeToConfirm: "DELETE" });
        if (!ok) return;
        const r = await act(() => DEL(`/api/campaigns/${c.id}/leads`));
        if (r) { toast(`${fmtNum(r.deleted)} lead(s) deleted`, "ok"); st.sel.clear(); st.offset = 0; await ctx.reloadCampaign(); load(); }
      };
      const delSel = $("[data-delsel]", body);
      if (delSel) delSel.onclick = async () => {
        if (!(await confirmDialog({ title: "Delete selected leads", message: `Delete ${st.sel.size} lead(s) and their history?`, confirmText: "Delete", danger: true }))) return;
        const r = await act(() => POST("/api/leads/delete", { ids: [...st.sel] }));
        if (r) { toast(`${fmtNum(r.deleted)} lead(s) deleted`, "ok"); st.sel.clear(); await ctx.reloadCampaign(); load(); }
      };
      $("[data-add]", body).onclick = () => {
        const m = modal({
          title: "Add lead", width: 480,
          body: `<div class="field"><label class="req">Email</label><input class="input" data-f="email" placeholder="jane@company.com"></div>
            <div class="grid g2" style="gap:12px"><div class="field"><label>First name</label><input class="input" data-f="first_name"></div><div class="field"><label>Last name</label><input class="input" data-f="last_name"></div></div>
            <div class="field"><label>Company</label><input class="input" data-f="company"></div>`,
          footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-save>Add lead</button>`,
          onOpen: (el) => {
            $("[data-save]", el).onclick = async () => {
              const b = {}; $$("[data-f]", el).forEach((i) => (b[i.dataset.f] = i.value.trim()));
              const r = await act(() => POST(`/api/campaigns/${c.id}/leads/add`, b), "Lead added");
              if (r) { m.close(); await ctx.reloadCampaign(); load(); }
            };
          },
        });
      };
      $("[data-filter]", body).onclick = async (e) => {
        const anchor = e.currentTarget;
        const mbs = await loadMailboxes();
        const sel = (key, label, options) => `<div class="field" style="margin-bottom:10px"><label>${label}</label><select class="select sm" data-ff="${key}"><option value="">Any</option>${options.map(([v, l]) => `<option value="${esc(v)}" ${String(st.f[key] ?? "") === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
        popover(anchor, `<div class="card-b" style="width:320px">
          ${sel("status", "Lead Status", LEAD_STATUSES.map((s) => [s, (STATUS_CHIP[s] || [cap(s)])[0]]))}
          ${sel("category", "Lead Category", [["__none__", "Not assigned"]].concat(S.meta.categories.map((x) => [x, x])))}
          ${sel("email_status", "Email Status", [["valid", "Valid"], ["risky", "Risky"], ["invalid", "Invalid"], ["__none__", "Pending verification"]])}
          ${sel("mailbox", "Email Account", mbs.map((m) => [m.id, m.email]))}
          ${sel("esp", "Mailbox Provider Type", [["Gmail", "Gmail"], ["Outlook", "Outlook"], ["Others", "Others"]])}
          ${sel("gateway", "Secure Email Gateway", GATEWAYS.map((g) => [g, g]))}
          <div class="row mt-8"><button class="btn btn-sm btn-ghost" data-clear>Clear all</button><div class="grow"></div><button class="btn btn-sm" data-cancel>Cancel</button><button class="btn btn-sm btn-primary" data-apply>Apply</button></div></div>`, {
          align: "right",
          onOpen: (el) => {
            $("[data-cancel]", el).onclick = closePopover;
            $("[data-clear]", el).onclick = () => { st.f = {}; st.offset = 0; closePopover(); load(); };
            $("[data-apply]", el).onclick = () => {
              st.f = {}; $$("[data-ff]", el).forEach((s) => { if (s.value) st.f[s.dataset.ff] = s.value; });
              st.offset = 0; closePopover(); load();
            };
          },
        });
      };
    }
    async function load() {
      data = await GET(`/api/campaigns/${ctx.id}/leads${qs({ ...st.f, q: st.q, limit: LIMIT, offset: st.offset })}`);
      draw();
    }
    return {
      async refresh(silent) {
        if (silent && st.sel.size) return; // don't disturb an active selection
        await load();
      },
    };
  };

  /* ---------------------------------------------------------------- subsequences */
  TAB_IMPL.subsequence = (body, ctx) => {
    function condText(s) {
      const k = s.sub_condition || {};
      const delay = +k.delay_days ? ` · after ${k.delay_days} day${+k.delay_days === 1 ? "" : "s"}` : " · immediately";
      if (k.type === "category") return `Lead is marked as ${(k.categories || []).length ? (k.categories || []).map((x) => `<b>${esc(x)}</b>`).join(", ") : "<i>no category chosen</i>"}${delay}`;
      if (k.type === "text") return `Reply contains “${esc(k.text || "")}”${delay}`;
      if (k.type === "reengage") return `Re-engagement: finished the sequence without replying${delay}`;
      if (k.type === "bounced") return `Bounced leads${delay}`;
      return "No condition set";
    }
    async function refresh() {
      const subs = await Promise.all((ctx.c.subsequences || []).map((s) => GET(`/api/campaigns/${s.id}`).then((full) => ({ ...s, sub_condition: full.sub_condition, lead_total: full.lead_counts.total }))));
      const c = ctx.c;
      if (!subs.length) {
        body.innerHTML = `<div class="card">${emptyState({
          icon: "zap", title: "Automate Scenarios Using Your Leads' Behaviour",
          text: "Close deals without any manual work. Listen and react to your lead's replies automatically. Auto-handle & convert 'Out of Office', 'Not Interested' responses.",
          action: `<button class="btn btn-primary" data-add>${icon("plus")}Add Subsequence</button>`,
        })}</div>`;
      } else {
        body.innerHTML = `<div class="toolbar"><div class="small muted grow">Subsequences send their own steps to leads that match a condition in <b>${esc(c.name)}</b>. They run while this campaign is active.</div><button class="btn btn-primary" data-add>${icon("plus")}Add Subsequence</button></div>
        <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Subsequence</th><th>Condition</th><th class="num">Leads</th><th class="num">Sent</th><th class="num">Replied</th><th class="num">Positive</th><th></th></tr></thead><tbody>
          ${subs.map((s) => `<tr><td><a class="bold" href="#/campaign/${s.id}">${esc(s.name)}</a><div class="mt-4">${statusChip(s.status)} <span class="small muted">${s.steps} step${s.steps === 1 ? "" : "s"}</span></div></td>
            <td class="small">${condText(s)}</td><td class="num">${fmtNum(s.lead_total)}</td><td class="num">${fmtNum(s.metrics.sent)}</td>
            <td class="num">${fmtNum(s.metrics.replied)} <span class="muted small">(${fmtPct(s.metrics.reply_rate)})</span></td><td class="num">${fmtNum(s.metrics.positive)}</td>
            <td class="right nowrap">
              ${s.status === "active" ? `<button class="btn btn-sm" data-sa="pause" data-id="${s.id}">${icon("pause")}Pause</button>` : s.status === "draft" ? `<button class="btn btn-sm btn-primary" data-sa="launch" data-id="${s.id}">${icon("play")}Launch</button>` : ["paused", "stopped"].includes(s.status) ? `<button class="btn btn-sm" data-sa="resume" data-id="${s.id}">${icon("play")}Resume</button>` : ""}
              <a class="btn btn-sm" href="${wizardHref(s.id)}">${icon("edit")}Edit</a>
              <a class="btn btn-sm btn-ghost" href="#/campaign/${s.id}${s.status === "draft" ? "" : "/performance"}">${icon("external")}Open</a></td></tr>`).join("")}
        </tbody></table></div></div>`;
      }
      $$("[data-add]", body).forEach((b) => (b.onclick = () => newSub(c.id)));
      $$("[data-sa]", body).forEach((b) => (b.onclick = async () => {
        const r = await act(() => POST(`/api/campaigns/${b.dataset.id}/action`, { action: b.dataset.sa }), b.dataset.sa === "pause" ? "Subsequence paused" : "Subsequence is live");
        if (r) { await ctx.reloadCampaign(); refresh(); }
      }));
    }
    return { refresh };
  };

  /* ---------------------------------------------------------------- trigger logs */
  TAB_IMPL.triggers = (body, ctx) => {
    let data = null;
    function draw() {
      const c = ctx.c, tz = data.tz || "UTC";
      body.innerHTML = `
      <div class="toolbar"><div class="small muted grow">A trigger is one scheduled send tick: every trigger, each sender account sends at most one email (${fmtNum(data.per_day)} triggers / day / sender account). Triggers only run while the app is open.</div>
        ${c.status === "active" ? `<button class="btn" data-now>${icon("send")}Fire a trigger now</button>` : ""}<button class="btn" data-reload>${icon("refresh")}Refresh</button></div>
      <div class="grid g2">
        <div class="card"><div class="card-h"><h3>Upcoming Triggers</h3></div><div class="table-wrap">${data.upcoming.length ? `<table class="table"><thead><tr><th>Date &amp; Time</th><th>Status</th><th>Timezone Of Trigger</th></tr></thead><tbody>
          ${data.upcoming.map((t) => `<tr><td>${fmtDateTime(t.at, tz)}</td><td><span class="chip ${t.status === "Scheduled" ? "amber" : ""}">${esc(t.status)}</span></td><td class="small">${esc(tz)}</td></tr>`).join("")}</tbody></table>`
          : `<div class="empty" style="padding:30px">${c.status === "archived" || c.status === "completed" ? "This campaign will not send any more triggers." : "No upcoming triggers. Check the schedule's sending days."}</div>`}</div></div>
        <div class="card"><div class="card-h"><h3>Last 20 Triggers Status</h3></div><div class="table-wrap">${data.last.length ? `<table class="table"><thead><tr><th>Date &amp; Time</th><th>Status</th><th>Timezone</th><th>Activity Log</th></tr></thead><tbody>
          ${data.last.map((t, i) => `<tr><td>${fmtDateTime(t.scheduled_at, t.tz || tz)}</td><td><span class="chip ${t.status === "completed" ? "green" : t.status === "running" ? "amber" : "red"}">${esc(cap(t.status))}</span></td><td class="small">${esc(t.tz || tz)}</td>
            <td><a href="#" data-log="${i}">Check Activity Log</a></td></tr>`).join("")}</tbody></table>`
          : `<div class="empty" style="padding:30px">No triggers have run yet.</div>`}</div></div>
      </div>`;
      $("[data-reload]", body).onclick = load;
      const now = $("[data-now]", body);
      if (now) now.onclick = async () => {
        const r = await act(() => POST(`/api/campaigns/${c.id}/action`, { action: "send_now" }));
        if (r) { toast(r.message || "Trigger fired", "ok"); load(); }
      };
      $$("[data-log]", body).forEach((a) => (a.onclick = (e) => {
        e.preventDefault();
        const t = data.last[+a.dataset.log];
        const lines = Array.isArray(t.log) ? t.log : [];
        modal({
          title: `Activity Log · ${fmtDateTime(t.scheduled_at, t.tz || tz)}`, width: 640,
          body: lines.length ? `<div class="col gap-8">${lines.map((l) => `<div class="row top small"><span style="color:var(--red);display:inline-flex;margin-top:2px">${icon("chevronr")}</span><span>${esc(l)}</span></div>`).join("")}</div>` : `<div class="muted">No activity recorded for this trigger.</div>`,
        });
      }));
    }
    async function load() { data = await GET(`/api/campaigns/${ctx.id}/triggers`); draw(); }
    return { refresh: load };
  };
})();
