/* Email Outreach Ultimator - Master Inbox */
"use strict";
(function () {
  const STYLE = `
  .ib{display:flex;height:100%;min-height:0;background:#fff}
  .ib-c1{width:236px;flex-shrink:0;border-right:1px solid var(--line);overflow:auto;padding:14px 10px;background:#fbfbfc}
  .ib-c2{width:380px;flex-shrink:0;border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:#fff}
  .ib-c3{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;background:var(--bg)}
  .ib-sec{font-size:10.5px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted);padding:12px 10px 6px;font-weight:700;display:flex;align-items:center;gap:6px}
  .ib-f{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:550;color:#3f3f46;min-height:34px}
  .ib-f svg{width:16px;height:16px;color:#71717a;flex-shrink:0}
  .ib-f:hover{background:#f0f0f3}
  .ib-f.on{background:var(--red-50);color:var(--red-700)} .ib-f.on svg{color:var(--red)}
  .ib-f .n{margin-left:auto;font-size:11.5px;color:var(--muted)}
  .ib-f .del{margin-left:auto;display:none}
  .ib-f:hover .del{display:inline-grid}
  .ib-head{padding:12px 14px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:10px}
  .ib-list{flex:1;overflow:auto}
  .ib-item{display:flex;gap:10px;padding:12px 14px 12px 16px;border-bottom:1px solid var(--line);cursor:pointer;position:relative}
  .ib-item:hover{background:#fafafb}
  .ib-item.on{background:var(--red-50);box-shadow:inset 3px 0 0 var(--red)}
  .ib-item .nm{font-weight:550}
  .ib-item.unread .nm{font-weight:750}
  .ib-item.unread::after{content:"";position:absolute;left:6px;top:22px;width:6px;height:6px;border-radius:50%;background:var(--red)}
  .ib-item .sn{font-size:12.5px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:2px}
  .ib-star{color:#c4c4cc;cursor:pointer;display:inline-grid} .ib-star svg{width:15px;height:15px} .ib-star.on{color:#f59e0b} .ib-star.on svg{fill:#f59e0b}
  .ib-tb{display:flex;align-items:center;gap:6px;padding:10px 16px;border-bottom:1px solid var(--line);background:#fff;flex-wrap:wrap}
  .ib-lh{padding:14px 18px;background:#fff;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:10px}
  .ib-tl{flex:1;overflow:auto;padding:20px 24px 40px}
  .ib-msg{background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow)}
  .ib-msg.in{border-left:3px solid var(--blue)} .ib-msg.out{border-left:3px solid var(--red)} .ib-msg.ignored{opacity:.6}
  .ib-msg .mhd{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-bottom:1px solid var(--line)}
  .ib-msg .mbd{padding:12px 14px;position:relative}
  .ib-msg .mbd.clip{max-height:140px;overflow:hidden}
  .ib-msg .mbd.clip::after{content:"";position:absolute;left:0;right:0;bottom:0;height:44px;background:linear-gradient(rgba(255,255,255,0),#fff)}
  .ib-ttl{font-size:12px;color:var(--muted);margin-bottom:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .ib-ttl b{color:var(--text)}
  .ib-chk{max-height:210px;overflow:auto;border:1px solid var(--line);border-radius:9px;padding:6px 10px}
  `;
  if (!document.getElementById("ib-style")) {
    const st = document.createElement("style"); st.id = "ib-style"; st.textContent = STYLE; document.head.appendChild(st);
  }

  const FOLDERS = [
    ["inbox", "Inbox", "inbox"], ["unread", "Unread Replies", "mail"], ["sent", "Sent", "send"], ["important", "Important", "star"],
    ["snoozed", "Snoozed", "clock"], ["reminders", "Reminders", "bell"], ["scheduled", "Scheduled", "calendar"], ["archived", "Archived", "archive"],
  ];
  const LEAD_STATUSES = ["not_started", "in_progress", "replied", "completed", "stopped", "paused", "blocked", "bounced", "unsubscribed"];
  const EV = {
    open: ["Lead opened the email", "eye", "green"], click: ["Lead clicked the link", "click", "amber"], bounce: ["Email bounced", "bounce", "red"],
    category: ["Lead category updated", "tag", "blue"], manual_step: ["Manual step reached", "hand", "amber"], unsubscribe: ["Lead unsubscribed", "ban", "red"],
  };
  const SHORTCUT_LIST = [["R L", "Replace Lead"], ["P L", "Pause / resume lead"], ["B L", "Block lead"], ["U L", "Mark as unread"], ["K S", "Show keyboard shortcuts"]];

  let IB = null;
  const nameOf = (l) => [l.first_name, l.last_name].filter(Boolean).join(" ") || (l.email || "").split("@")[0];
  function shortTs(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000), n = new Date();
    return d.toDateString() === n.toDateString() ? fmtTime(ts) : d.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
  }
  const dayStart = (s) => (s ? new Date(s + "T00:00:00").getTime() / 1000 : "");
  const dayEnd = (s) => (s ? new Date(s + "T23:59:59").getTime() / 1000 : "");
  const tsToDate = (ts) => { if (!ts) return ""; const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const filterCount = (f) => ["lead_status", "campaign", "mailbox", "tag", "from", "to"].filter((k) => f[k]).length + ((f.categories || []).length ? 1 : 0);

  /* ================================================================== route */
  route("/inbox", async (v, p, q) => {
    IB = {
      folder: q.folder || "inbox", q: "", sort: "newest", view: q.view ? +q.view : null,
      filters: { categories: [], campaign: q.campaign || "" }, offset: 0, rows: [], total: 0,
      leadId: q.lead ? +q.lead : null, lead: null, activity: "all", viewSearch: "",
    };
    const [views, camps, mbs, tags] = await Promise.all([GET("/api/views"), GET("/api/campaigns?light=1"), loadMailboxes(true), GET("/api/tags")]);
    Object.assign(IB, { views, camps, mbs, tags });
    v.innerHTML = `<div class="page full"><div class="ib">
      <aside class="ib-c1" id="ibc1"></aside>
      <section class="ib-c2" id="ibc2"></section>
      <section class="ib-c3" id="ibc3"></section></div></div>`;
    renderCol1();
    if (IB.folder === "tasks") { renderTasks(); await loadCounts(); }
    else { renderCol2Shell(); await Promise.all([loadCounts(), loadList(true)]); }
    if (IB.leadId) openLead(IB.leadId); else renderEmpty();
    onLeave(() => { clearShortcuts(); IB = null; });
  }, "inbox");

  function syncUrl() {
    const qq = {};
    if (IB.folder !== "inbox") qq.folder = IB.folder;
    if (IB.leadId) qq.lead = IB.leadId;
    if (IB.view) qq.view = IB.view;
    if (IB.filters.campaign) qq.campaign = IB.filters.campaign;
    history.replaceState(null, "", "#/inbox" + qs(qq));
  }

  /* ================================================================== column 1 */
  function renderCol1() {
    const c = IB.counts || {};
    const vs = IB.views.filter((x) => !IB.viewSearch || x.name.toLowerCase().includes(IB.viewSearch.toLowerCase()));
    $("#ibc1").innerHTML = `
      <div class="ib-sec">For me</div>
      ${FOLDERS.map(([k, l, ic]) => `<div class="ib-f ${IB.folder === k && !IB.view ? "on" : ""}" data-f="${k}">${icon(ic)}<span>${l}</span>${k === "unread" ? (c.unread ? `<span class="badge" style="margin-left:auto">${c.unread}</span>` : "") : c[k] != null ? `<span class="n">${fmtNum(c[k])}</span>` : ""}</div>`).join("")}
      <div class="ib-f ${IB.folder === "tasks" ? "on" : ""}" data-f="tasks">${icon("task")}<span>Tasks</span>${c.tasks_open ? `<span class="n">${c.tasks_open}</span>` : ""}</div>
      <div class="ib-sec" style="margin-top:8px">Views <span class="grow"></span><button class="icon-btn sm" id="ibnewview" title="Create view">${icon("plus")}</button></div>
      <div style="padding:0 4px 6px"><div class="input-icon">${icon("search")}<input class="input sm" id="ibviewsearch" placeholder="Search views" value="${esc(IB.viewSearch)}"></div></div>
      ${vs.map((x) => `<div class="ib-f ${IB.view === x.id ? "on" : ""}" data-v="${x.id}">${icon("filter")}<span class="ellipsis">${esc(x.name)}</span><button class="icon-btn sm del" data-dv="${x.id}" title="Delete view">${icon("trash")}</button></div>`).join("")}
      ${IB.views.length ? "" : `<div class="small muted" style="padding:6px 10px 0">Apply and save filters as views to efficiently organise and manage your inbox.</div>`}`;
    $$("[data-f]", $("#ibc1")).forEach((el) => (el.onclick = () => { IB.folder = el.dataset.f; IB.view = null; renderCol1(); syncUrl(); IB.folder === "tasks" ? renderTasks() : (renderCol2Shell(), loadList(true)); }));
    $$("[data-v]", $("#ibc1")).forEach((el) => (el.onclick = (e) => {
      if (e.target.closest("[data-dv]")) return;
      IB.view = +el.dataset.v; if (IB.folder === "tasks") IB.folder = "inbox"; renderCol1(); syncUrl(); renderCol2Shell(); loadList(true);
    }));
    $$("[data-dv]", $("#ibc1")).forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      if (!(await confirmDialog({ title: "Delete view?", message: "The saved filters will be removed. Leads are not affected.", confirmText: "Delete", danger: true }))) return;
      await act(() => DEL(`/api/views/${b.dataset.dv}`));
      if (IB.view === +b.dataset.dv) IB.view = null;
      IB.views = await GET("/api/views"); renderCol1(); loadList(true);
    }));
    $("#ibnewview").onclick = createViewModal;
    const vsi = $("#ibviewsearch");
    vsi.oninput = debounce(() => { IB.viewSearch = vsi.value; renderCol1(); const n = $("#ibviewsearch"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250);
  }
  async function loadCounts() {
    if (!IB) return;
    IB.counts = await GET("/api/inbox/counts");
    if (IB) renderCol1();
    refreshChrome();
  }

  function createViewModal() {
    let cats = [];
    const m = modal({
      title: "Create View", width: 560,
      body: `<div class="field"><label class="req">View Name</label><input class="input" data-k="name" placeholder="e.g. Hot leads this week"></div>
        <div class="field"><label>Lead Category</label><select class="select" data-k="catmode"><option value="ignore">Ignore Category</option><option value="specific">Specific Category</option></select>
          <div data-cats class="ib-chk hidden mt-4"></div></div>
        <div class="grid g2" style="gap:0 14px">
          <div class="field"><label>Email Campaign</label><select class="select" data-k="campaign"><option value="">All campaigns</option>${opts(IB.camps.map((c) => ({ value: c.id, label: c.name })), "")}</select></div>
          <div class="field"><label>Sub Sequence</label><select class="select" data-k="subsequence" disabled><option value="">Choose a campaign first</option></select></div>
          <div class="field"><label>Lead Status</label><select class="select" data-k="lead_status"><option value="">Any status</option>${opts(LEAD_STATUSES.map((s) => ({ value: s, label: cap(s) })), "")}</select></div>
          <div class="field"><label>Sender Email Account</label><select class="select" data-k="mailbox"><option value="">All accounts</option>${opts(IB.mbs.map((x) => ({ value: x.id, label: x.email })), "")}</select></div>
          <div class="field"><label>Campaign Tag Name</label><select class="select" data-k="tag"><option value="">Any tag</option>${opts(IB.tags.campaign || [], "")}</select></div>
          <div class="field"><label>Reply Date Range</label><div class="row"><input type="date" class="input" data-k="from"><input type="date" class="input" data-k="to"></div></div>
        </div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Create View</button>`,
      onOpen: (el) => {
        const box = $("[data-cats]", el);
        const drawCats = () => {
          box.innerHTML = `<div class="tiny muted mb-8">Specific Lead Category (${cats.length}/10)</div>` + S.meta.categories.concat(["Not assigned"]).map((c) =>
            `<label class="check"><input type="checkbox" value="${esc(c)}" ${cats.includes(c) ? "checked" : ""} ${!cats.includes(c) && cats.length >= 10 ? "disabled" : ""}><span>${esc(c)}</span></label>`).join("");
          $$("input", box).forEach((i) => (i.onchange = () => { cats = i.checked ? [...cats, i.value] : cats.filter((x) => x !== i.value); drawCats(); }));
        };
        drawCats();
        $('[data-k="catmode"]', el).onchange = (e) => box.classList.toggle("hidden", e.target.value !== "specific");
        $('[data-k="campaign"]', el).onchange = async (e) => {
          const s = $('[data-k="subsequence"]', el);
          if (!e.target.value) { s.disabled = true; s.innerHTML = `<option value="">Choose a campaign first</option>`; return; }
          const c = await GET(`/api/campaigns/${e.target.value}`);
          s.disabled = false;
          s.innerHTML = `<option value="">All (campaign + subsequences)</option>` + opts((c.subsequences || []).map((x) => ({ value: x.id, label: x.name })), "");
        };
        $("[data-ok]", el).onclick = async () => {
          const g = (k) => $(`[data-k="${k}"]`, el).value;
          if (!g("name").trim()) { toast("Give the view a name", "error"); return; }
          const filters = {
            categories: g("catmode") === "specific" ? cats : [], campaign: g("campaign"), subsequence: g("subsequence"), lead_status: g("lead_status"),
            mailbox: g("mailbox"), tag: g("tag"), from: dayStart(g("from")), to: dayEnd(g("to")),
          };
          const vw = await act(() => POST("/api/views", { name: g("name").trim(), filters }), "View created");
          if (!vw) return;
          m.close();
          IB.views = await GET("/api/views"); IB.view = vw.id; if (IB.folder === "tasks") IB.folder = "inbox";
          renderCol1(); syncUrl(); renderCol2Shell(); loadList(true);
        };
      },
    });
  }

  /* ================================================================== column 2 */
  function folderTitle() {
    if (IB.view) { const v = IB.views.find((x) => x.id === IB.view); return v ? v.name : "View"; }
    return (FOLDERS.find((f) => f[0] === IB.folder) || [0, "Inbox"])[1];
  }
  function renderCol2Shell() {
    const fc = filterCount(IB.filters);
    $("#ibc2").innerHTML = `<div class="ib-head">
        <div class="row"><div class="input-icon grow">${icon("search")}<input class="input" id="ibq" placeholder="Search lead" value="${esc(IB.q)}"></div>
          <button class="icon-btn bordered" id="ibsort" title="Sort: ${IB.sort === "newest" ? "newest first" : "oldest first"}">${icon(IB.sort === "newest" ? "chevron" : "chevronr")}</button></div>
        <div class="row"><h3 class="grow ellipsis">${esc(folderTitle())} <span class="muted small" id="ibtotal"></span></h3>
          <button class="btn btn-sm ${fc ? "btn-dark" : ""}" id="ibfilter">${icon("filter")}Filter${fc ? ` (${fc})` : ""}</button>
          <button class="icon-btn sm" id="ibrefresh" title="Refresh">${icon("refresh")}</button></div>
      </div><div class="ib-list" id="iblist">${loadingHTML()}</div>`;
    $("#ibq").oninput = debounce(() => { IB.q = $("#ibq").value.trim(); loadList(true); }, 300);
    $("#ibsort").onclick = () => { IB.sort = IB.sort === "newest" ? "oldest" : "newest"; renderCol2Shell(); loadList(true); };
    $("#ibfilter").onclick = (e) => filterPopover(e.currentTarget);
    $("#ibrefresh").onclick = () => { loadList(true); loadCounts(); };
  }
  function listQuery() {
    const f = IB.filters;
    return {
      folder: IB.folder, q: IB.q, sort: IB.sort, view: IB.view || "", categories: (f.categories || []).join("|"), campaign: f.campaign,
      mailbox: f.mailbox, tag: f.tag, lead_status: f.lead_status, from: f.from, to: f.to, limit: 100, offset: IB.offset,
    };
  }
  async function loadList(reset) {
    if (!IB || IB.folder === "tasks") return;
    if (reset) { IB.offset = 0; IB.rows = []; }
    let res;
    try { res = await GET("/api/inbox" + qs(listQuery())); } catch (e) { $("#iblist").innerHTML = emptyState({ icon: "bounce", title: "Could not load inbox", text: e.message }); return; }
    if (!IB) return;
    IB.rows = reset ? res.rows : IB.rows.concat(res.rows);
    IB.total = res.total;
    renderList();
  }
  function renderList() {
    const el = $("#iblist"); if (!el) return;
    $("#ibtotal").textContent = `(${fmtNum(IB.total)})`;
    if (!IB.rows.length) {
      el.innerHTML = emptyState({ icon: "inbox", title: IB.q || filterCount(IB.filters) ? "No leads match" : "Nothing here yet", text: IB.folder === "inbox" ? "Replies from your leads will show up here automatically." : "" });
      return;
    }
    el.innerHTML = IB.rows.map((r) => {
      const ts = IB.folder === "reminders" ? r.reminder_at : r.last_reply_at || r.last_activity_at;
      return `<div class="ib-item ${r.is_read ? "" : "unread"} ${IB.leadId === r.id ? "on" : ""}" data-l="${r.id}">
        <div class="avatar sm ${r.is_read ? "grey" : ""}">${esc(initials(nameOf(r), r.email))}</div>
        <div class="grow" style="min-width:0">
          <div class="row gap-4"><span class="nm ellipsis grow">${esc(nameOf(r))}</span><span class="tiny muted nowrap">${IB.folder === "reminders" ? icon("bell") : ""}${esc(shortTs(ts))}</span>
            <span class="ib-star ${r.starred ? "on" : ""}" data-star="${r.id}" title="Important">${icon("star")}</span></div>
          <div class="tiny muted ellipsis">${esc(r.email)}</div>
          <div class="sn">${esc(r.snippet || (IB.folder === "sent" ? "Email sent to the lead" : "Got reply from the lead"))}</div>
          <div class="row wrap gap-4 mt-4">${catChip(r.category)}<span class="chip outline" title="Campaign">${icon("campaigns")}${esc(r.campaign_name || "")}</span>${r.snoozed_until && r.snoozed_until > nowTs() ? `<span class="chip amber">${icon("clock")}${esc(shortTs(r.snoozed_until))}</span>` : ""}</div>
        </div></div>`;
    }).join("") + (IB.rows.length < IB.total ? `<div class="center" style="padding:14px"><button class="btn btn-sm" id="ibmore">Load more</button></div>` : "");
    $$("[data-l]", el).forEach((it) => (it.onclick = (e) => {
      if (e.target.closest("[data-star]")) return;
      openLead(+it.dataset.l);
    }));
    $$("[data-star]", el).forEach((s) => (s.onclick = async (e) => {
      e.stopPropagation();
      const r = IB.rows.find((x) => x.id === +s.dataset.star);
      r.starred = r.starred ? 0 : 1;
      renderList();
      await act(() => PUT(`/api/leads/${r.id}`, { starred: r.starred }));
      if (IB.lead && IB.lead.id === r.id) { IB.lead.starred = r.starred; renderLead(); }
      loadCounts();
    }));
    const more = $("#ibmore");
    if (more) more.onclick = () => { IB.offset += 100; loadList(false); };
  }
  function filterPopover(anchor) {
    const f = JSON.parse(JSON.stringify(IB.filters));
    f.categories = f.categories || [];
    const draw = (el) => {
      el.innerHTML = `<div class="card-b" style="width:340px">
        <div class="row between mb-8"><h3>Filter Options</h3></div>
        <div class="field"><label>By Category <span class="muted">(${f.categories.length}/10)</span></label><div class="ib-chk">
          ${S.meta.categories.concat(["Not assigned"]).map((c) => `<label class="check"><input type="checkbox" value="${esc(c)}" ${f.categories.includes(c) ? "checked" : ""} ${!f.categories.includes(c) && f.categories.length >= 10 ? "disabled" : ""}><span>${catChip(c) || esc(c)}</span></label>`).join("")}</div></div>
        <div class="field"><label>Email Status</label><select class="select sm" data-k="lead_status"><option value="">Any</option>${opts(LEAD_STATUSES.map((s) => ({ value: s, label: cap(s) })), f.lead_status)}</select></div>
        <div class="field"><label>Email Campaign</label><select class="select sm" data-k="campaign"><option value="">All campaigns</option>${opts(IB.camps.map((c) => ({ value: c.id, label: c.name })), f.campaign)}</select></div>
        <div class="field"><label>Email Account</label><select class="select sm" data-k="mailbox"><option value="">All accounts</option>${opts(IB.mbs.map((x) => ({ value: x.id, label: x.email })), f.mailbox)}</select></div>
        <div class="field"><label>Campaign Tag Name</label><select class="select sm" data-k="tag"><option value="">Any tag</option>${opts(IB.tags.campaign || [], f.tag)}</select></div>
        <div class="field"><label>Reply Date Range</label><div class="row"><input type="date" class="input sm" data-d="from" value="${tsToDate(f.from)}"><input type="date" class="input sm" data-d="to" value="${tsToDate(f.to)}"></div></div>
        <div class="row"><button class="btn btn-sm btn-ghost" data-clear>Clear all</button><span class="grow"></span><button class="btn btn-sm" data-cancel>Cancel</button><button class="btn btn-sm btn-primary" data-apply>Apply</button></div></div>`;
      $$(".ib-chk input", el).forEach((i) => (i.onchange = () => { f.categories = i.checked ? [...f.categories, i.value] : f.categories.filter((x) => x !== i.value); collect(el); draw(el); }));
      $("[data-clear]", el).onclick = () => { IB.filters = { categories: [] }; closePopover(); renderCol2Shell(); syncUrl(); loadList(true); };
      $("[data-cancel]", el).onclick = closePopover;
      $("[data-apply]", el).onclick = () => { collect(el); IB.filters = f; closePopover(); renderCol2Shell(); syncUrl(); loadList(true); };
    };
    const collect = (el) => {
      $$("[data-k]", el).forEach((s) => (f[s.dataset.k] = s.value));
      f.from = dayStart($('[data-d="from"]', el).value);
      f.to = dayEnd($('[data-d="to"]', el).value);
    };
    popover(anchor, "", { align: "right", onOpen: draw });
  }

  /* ---------------------------------------------------------------- tasks pseudo-folder */
  async function renderTasks(showDone) {
    $("#ibc2").innerHTML = `<div class="ib-head"><div class="row"><h3 class="grow">Tasks</h3>
      <label class="check small"><input type="checkbox" id="ibdone" ${showDone ? "checked" : ""}><span>Show completed</span></label></div></div><div class="ib-list" id="iblist">${loadingHTML()}</div>`;
    $("#ibdone").onchange = (e) => renderTasks(e.target.checked);
    const tasks = await GET("/api/tasks" + (showDone ? "" : "?open=1"));
    const el = $("#iblist"); if (!el) return;
    if (!tasks.length) { el.innerHTML = emptyState({ icon: "task", title: "No open tasks", text: "Manual sequence steps and tasks you add to leads show up here." }); return; }
    el.innerHTML = tasks.map((t) => `<div class="ib-item" style="cursor:default">
      <input type="checkbox" data-done="${t.id}" ${t.done ? "checked" : ""} style="accent-color:var(--red);width:16px;height:16px;margin-top:3px">
      <div class="grow" style="min-width:0"><div class="nm" style="${t.done ? "text-decoration:line-through;color:var(--muted)" : ""}">${esc(t.name)}</div>
        ${t.description ? `<div class="sn">${esc(htmlToText(t.description))}</div>` : ""}
        <div class="row wrap gap-4 mt-4">${t.lead_email ? `<a class="chip outline clickable" data-open="${t.lead_id}">${icon("user")}${esc(t.lead_email)}</a>` : ""}
          ${t.campaign_name ? `<span class="chip outline">${esc(t.campaign_name)}</span>` : ""}
          <span class="chip ${t.priority === "High" ? "red" : t.priority === "Low" ? "" : "amber"}">${esc(t.priority || "Medium")}</span>
          ${t.due ? `<span class="chip ${!t.done && t.due < nowTs() ? "red" : "outline"}">${icon("calendar")}${esc(fmtDateTime(t.due))}</span>` : ""}
          ${t.kind === "manual_step" ? `<span class="chip purple">Manual step</span>` : ""}</div></div></div>`).join("");
    $$("[data-done]", el).forEach((c) => (c.onchange = async () => { await act(() => PUT(`/api/tasks/${c.dataset.done}`, { done: c.checked ? 1 : 0 })); loadCounts(); renderTasks(showDone); }));
    $$("[data-open]", el).forEach((a) => (a.onclick = () => openLead(+a.dataset.open)));
  }

  /* ================================================================== column 3 */
  function renderEmpty() {
    clearShortcuts();
    $("#ibc3").innerHTML = `<div style="margin:auto">${emptyState({ icon: "inbox", title: "Your master inbox", text: "To access the inbox, simply click on the lead." })}</div>`;
  }
  async function openLead(id, noRead) {
    if (!IB) return;
    IB.leadId = id;
    syncUrl();
    $$(".ib-item", $("#iblist") || document.createElement("div")).forEach((x) => x.classList.toggle("on", +x.dataset.l === id));
    if (!IB.lead || IB.lead.id !== id) $("#ibc3").innerHTML = loadingHTML();
    let lead;
    try { lead = await GET(`/api/leads/${id}${noRead ? "?no_read=1" : ""}`); } catch (e) { $("#ibc3").innerHTML = emptyState({ icon: "bounce", title: "Lead not found", text: e.message }); return; }
    if (!IB || IB.leadId !== id) return;
    IB.lead = lead;
    const row = IB.rows.find((r) => r.id === id);
    if (row && !row.is_read && !noRead) { row.is_read = 1; renderList(); loadCounts(); }
    renderLead();
    registerShortcuts();
  }
  const reloadLead = () => IB && IB.lead && openLead(IB.lead.id, true);

  function renderLead() {
    const l = IB.lead, c3 = $("#ibc3");
    const snoozed = l.snoozed_until && l.snoozed_until > nowTs();
    const blocked = l.status === "blocked";
    c3.innerHTML = `
      <div class="ib-tb">
        <button class="btn btn-sm" data-a="deal">${icon("dollar")}Deal${l.deal_value ? ` <b>${fmtMoney(l.deal_value)}</b>` : ""}</button>
        <button class="btn btn-sm" data-a="task">${icon("task")}Task${(l.tasks || []).filter((t) => !t.done).length ? ` (${l.tasks.filter((t) => !t.done).length})` : ""}</button>
        <button class="btn btn-sm" data-a="notes">${icon("note")}Notes${(l.notes || []).length ? ` (${l.notes.length})` : ""}</button>
        <button class="btn btn-sm" data-a="push">${icon("forward")}Push Lead To</button>
        <button class="btn btn-sm" data-a="more">${icon("moreh")}More</button>
        <span class="grow"></span>
        <button class="btn btn-sm ${snoozed ? "btn-dark" : ""}" data-a="snooze" title="Snooze">${icon("clock")}${snoozed ? "Snoozed · " + esc(shortTs(l.snoozed_until)) : "Snooze"}</button>
        <button class="btn btn-sm ${l.archived ? "btn-dark" : ""}" data-a="archive">${icon("archive")}${l.archived ? "Unarchive" : "Archive"}</button>
        <button class="btn btn-sm btn-primary" data-a="reply">${icon("reply")}Reply</button>
      </div>
      <div class="ib-lh">
        <div class="row wrap small">
          ${l.campaign ? `<a href="#/campaign/${l.campaign.id}/performance" class="chip outline clickable">${icon("campaigns")}${esc(l.campaign.name)}</a>` : ""}
          <a class="small" data-a="pushsub" style="cursor:pointer">${icon("forward", "")} Push to Subsequence</a>
          <span class="grow"></span>
          <select class="select sm" id="ibact" style="width:150px">${opts([{ value: "all", label: "All Activities" }, { value: "seq", label: "All Sequences" }, { value: "tasks", label: "All Tasks" }, { value: "notes", label: "Notes" }], IB.activity)}</select>
        </div>
        <div class="row wrap">
          <div class="avatar">${esc(initials(nameOf(l), l.email))}</div>
          <div class="col gap-0" style="min-width:0">
            <div class="row gap-4"><h2 class="ellipsis">${esc(nameOf(l))}</h2>
              <span class="ib-star ${l.starred ? "on" : ""}" data-a="star" title="Mark important">${icon("star")}</span>
              <button class="icon-btn sm" data-a="info" title="Lead details">${icon("info")}</button>
              <button class="icon-btn sm" data-a="copy" title="Copy email">${icon("copy")}</button></div>
            <div class="small muted ellipsis">${esc(l.email)}${l.company ? " · " + esc(l.company) : ""}</div>
          </div>
          ${statusChip(l.status)}${l.paused ? `<span class="chip amber">Lead paused</span>` : ""}${l.unsubscribed && l.status !== "unsubscribed" ? `<span class="chip pink">Unsubscribed</span>` : ""}
          <span class="grow"></span>
          <div class="row gap-4"><span class="small muted">Lead Category</span>
            <select class="select sm" id="ibcat" style="width:190px"><option value="">— No category —</option>${opts(S.meta.categories, l.category)}</select></div>
        </div>
      </div>
      <div class="ib-tl" id="ibtl"></div>`;
    $("#ibact").onchange = (e) => { IB.activity = e.target.value; renderTimeline(); };
    $("#ibcat").onchange = async (e) => {
      const r = await act(() => PUT(`/api/leads/${l.id}`, { category: e.target.value || null }), "Lead category updated");
      if (r) { const row = IB.rows.find((x) => x.id === l.id); if (row) { row.category = r.category; renderList(); } reloadLead(); }
    };
    $$("[data-a]", c3).forEach((b) => (b.onclick = (e) => ACTIONS[b.dataset.a] && ACTIONS[b.dataset.a](e.currentTarget)));
    renderTimeline();
  }

  /* ---------------------------------------------------------------- timeline */
  function renderTimeline() {
    const l = IB.lead, el = $("#ibtl"); if (!el) return;
    const items = [];
    if (IB.activity === "all" || IB.activity === "seq") {
      (l.messages || []).forEach((m) => items.push({ ts: m.sent_at || m.received_at || m.scheduled_at || 0, kind: "msg", m }));
    }
    if (IB.activity === "all") {
      (l.events || []).forEach((e) => { if (EV[e.type]) items.push({ ts: e.ts, kind: "ev", e }); });
    }
    if (IB.activity === "all" || IB.activity === "tasks") (l.tasks || []).forEach((t) => items.push({ ts: t.created_at || t.due || 0, kind: "task", t }));
    if (IB.activity === "all" || IB.activity === "notes") (l.notes || []).forEach((n) => items.push({ ts: n.created_at, kind: "note", n }));
    items.sort((a, b) => b.ts - a.ts);
    if (!items.length) { el.innerHTML = emptyState({ icon: "clock", title: "No activity yet", text: "Emails, replies, tasks and notes for this lead will appear here." }); return; }
    el.innerHTML = `<div class="timeline">${items.map(itemHTML).join("")}</div>`;
    $$("[data-exp]", el).forEach((b) => (b.onclick = () => {
      const body = $(`[data-body="${b.dataset.exp}"]`, el);
      body.classList.toggle("clip");
      b.innerHTML = body.classList.contains("clip") ? icon("chevron") : `<span style="display:inline-block;transform:rotate(180deg)">${icon("chevron")}</span>`;
    }));
    $$("[data-mr]", el).forEach((b) => (b.onclick = () => openComposer()));
    $$("[data-mf]", el).forEach((b) => (b.onclick = () => forwardModal(+b.dataset.mf)));
    $$("[data-mm]", el).forEach((b) => (b.onclick = (e) => {
      const m = l.messages.find((x) => x.id === +b.dataset.mm);
      menu(e.currentTarget, [
        { label: m.ignored ? "Count this reply again" : "Ignore Reply", icon: "ban", title: "Ignored replies don't count in reply stats", onClick: async () => {
          await act(() => POST(`/api/messages/${m.id}/ignore`, { ignored: !m.ignored }), m.ignored ? "Reply counted again" : "Reply ignored");
          reloadLead();
        } },
        { label: "Copy text", icon: "copy", onClick: () => navigator.clipboard.writeText(htmlToText(m.body)).then(() => toast("Copied", "ok")) },
      ]);
    }));
    $$("[data-ign]", el).forEach((b) => (b.onclick = async () => { await act(() => POST(`/api/messages/${b.dataset.ign}/ignore`, { ignored: true }), "Reply ignored"); reloadLead(); }));
    $$("[data-cancel]", el).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog({ title: "Cancel scheduled email?", confirmText: "Cancel email", danger: true }))) return;
      await act(() => DEL(`/api/messages/${b.dataset.cancel}`), "Scheduled email cancelled"); reloadLead(); loadCounts();
    }));
    $$("[data-tdone]", el).forEach((c) => (c.onchange = async () => { await act(() => PUT(`/api/tasks/${c.dataset.tdone}`, { done: c.checked ? 1 : 0 })); reloadLead(); loadCounts(); }));
    $$("[data-ndel]", el).forEach((b) => (b.onclick = async () => { await act(() => DEL(`/api/notes/${b.dataset.ndel}`), "Note deleted"); reloadLead(); }));
  }
  function itemHTML(it) {
    const l = IB.lead, cname = l.campaign ? l.campaign.name : "campaign";
    if (it.kind === "msg") {
      const m = it.m, seq = m.step_index != null ? ` (Email Sequence: ${m.step_index + 1})` : "";
      const when = fmtDateTime(it.ts);
      if (m.direction === "in") {
        return `<div class="tl-item blue"><div class="ib-ttl"><b>Replied to ${esc(cname)}${esc(seq)}</b><span>${when}</span>${m.is_ooo ? `<span class="chip purple">Out of office</span>` : ""}${m.ignored ? `<span class="chip">Ignored</span>` : ""}${catChip(m.category)}</div>
          <div class="ib-msg in ${m.ignored ? "ignored" : ""}">${msgHead(m, true)}<div class="mbd clip email-render" data-body="${m.id}">${m.body || ""}</div></div>
          ${m.ignored ? "" : `<div class="mt-4"><a class="small" style="cursor:pointer" data-ign="${m.id}">Ignore Reply</a></div>`}</div>`;
      }
      const isSched = m.status === "scheduled" || (m.status === "queued" && m.kind === "reply");
      const title = m.kind === "sequence" ? `Email Sequence: ${(m.step_index || 0) + 1} · ${esc(cname)}` : isSched ? "Scheduled reply" : "Manual reply sent";
      const tracking = [];
      if (m.opened_at) tracking.push(`<span class="chip green">${icon("eye")}Opened ${m.open_count > 1 ? m.open_count + "×" : ""} · ${esc(timeAgo(m.opened_at))}</span>`);
      if (m.clicked_at) tracking.push(`<span class="chip amber">${icon("click")}Clicked ${m.click_count > 1 ? m.click_count + "×" : ""}</span>`);
      if (m.replied_at) tracking.push(`<span class="chip blue">${icon("reply")}Replied</span>`);
      if (m.bounce) tracking.push(`<span class="chip red">${icon("bounce")}${m.bounce === "sender_bounce" ? "Sender bounce" : "Bounced"}</span>`);
      const links = (m.links || []).length ? `<div class="small mt-8"><b>Clicked Links</b>${[...new Map(m.links.map((x) => [x.url, x])).values()].map((x) => `<div class="ellipsis muted">${icon("link")} ${esc(x.url)} · ${esc(fmtDateTime(x.ts))}</div>`).join("")}</div>` : "";
      return `<div class="tl-item ${isSched ? "amber" : "red"}"><div class="ib-ttl"><b>${title}</b><span>${isSched ? "for " : ""}${when}</span>${statusChip(m.status)}${tracking.join("")}
          ${isSched ? `<button class="btn btn-xs btn-danger" data-cancel="${m.id}">Cancel</button>` : ""}</div>
        <div class="ib-msg out">${msgHead(m, false)}<div class="mbd clip email-render" data-body="${m.id}">${m.body || ""}</div>${links ? `<div style="padding:0 14px 12px">${links}</div>` : ""}</div>
        ${m.error && (m.status === "failed" || m.status === "bounced") ? `<div class="small mt-4" style="color:var(--red)">${esc(m.error)}</div>` : ""}</div>`;
    }
    if (it.kind === "ev") {
      const e = it.e, [label, ic, color] = EV[e.type], d = e.data || {};
      let extra = "";
      if (e.type === "click" && d.url) extra = `<div class="small muted ellipsis">${icon("link")} ${esc(d.url)}</div>`;
      if (e.type === "category") extra = `<span class="small">${d.from ? esc(d.from) + " → " : ""}${catChip(d.to) || "<i>none</i>"}</span>`;
      if (e.type === "manual_step") extra = `<span class="small">Step ${esc(d.step || "")}${d.title ? ": " + esc(d.title) : ""}</span>`;
      if (e.type === "bounce") extra = `<span class="small muted">${d.type === "sender_bounce" ? "Sender originated" : "Recipient"}${d.error ? " · " + esc(d.error) : ""}</span>`;
      return `<div class="tl-item ${color}"><div class="ib-ev"><span class="chip ${color}">${icon(ic)}${esc(label)}</span>${extra}<span class="small muted">${fmtDateTime(e.ts)}</span></div></div>`;
    }
    if (it.kind === "task") {
      const t = it.t;
      return `<div class="tl-item amber"><div class="ib-ttl"><b>${t.kind === "manual_step" ? "Manual step task" : "Task"}</b><span>${fmtDateTime(t.created_at)}</span></div>
        <div class="card pad row top"><input type="checkbox" data-tdone="${t.id}" ${t.done ? "checked" : ""} style="accent-color:var(--red);width:16px;height:16px;margin-top:3px">
        <div class="grow"><div class="bold" style="${t.done ? "text-decoration:line-through;color:var(--muted)" : ""}">${esc(t.name)}</div>
        ${t.description ? `<div class="small email-render muted">${t.description.startsWith("<") ? t.description : esc(t.description)}</div>` : ""}
        <div class="row gap-4 mt-4"><span class="chip ${t.priority === "High" ? "red" : t.priority === "Low" ? "" : "amber"}">${esc(t.priority || "Medium")}</span>${t.due ? `<span class="chip ${!t.done && t.due < nowTs() ? "red" : "outline"}">${icon("calendar")}Due ${esc(fmtDateTime(t.due))}</span>` : ""}</div></div></div></div>`;
    }
    const n = it.n;
    return `<div class="tl-item"><div class="ib-ttl"><b>Note</b><span>${fmtDateTime(n.created_at)}</span><button class="icon-btn sm" data-ndel="${n.id}" title="Delete note">${icon("trash")}</button></div>
      <div class="card pad small" style="white-space:pre-wrap;background:#fffdf3;border-color:#f3e8b5">${esc(n.body)}</div></div>`;
  }
  function msgHead(m, inbound) {
    return `<div class="mhd"><div class="avatar sm ${inbound ? "" : "grey"}">${esc(initials("", m.from_addr))}</div>
      <div class="grow" style="min-width:0"><div class="bold ellipsis">${esc(m.subject || "(no subject)")}</div>
        <div class="tiny muted ellipsis">From: ${esc(m.from_addr || "")} · To: ${esc(m.to_addr || "")}${m.cc ? " · Cc: " + esc(m.cc) : ""}</div></div>
      ${inbound ? `<button class="icon-btn sm" data-mr="${m.id}" title="Reply">${icon("reply")}</button><button class="icon-btn sm" data-mf="${m.id}" title="Forward">${icon("forward")}</button><button class="icon-btn sm" data-mm="${m.id}" title="More">${icon("more")}</button>`
        : `<button class="icon-btn sm" data-mf="${m.id}" title="Forward">${icon("forward")}</button>`}
      <button class="icon-btn sm" data-exp="${m.id}" title="Expand">${icon("chevron")}</button></div>`;
  }

  /* ---------------------------------------------------------------- actions */
  const ACTIONS = {
    reply: () => openComposer(),
    star: async () => {
      const l = IB.lead; l.starred = l.starred ? 0 : 1;
      await act(() => PUT(`/api/leads/${l.id}`, { starred: l.starred }));
      const row = IB.rows.find((x) => x.id === l.id); if (row) { row.starred = l.starred; renderList(); }
      renderLead(); loadCounts();
    },
    copy: () => navigator.clipboard.writeText(IB.lead.email).then(() => toast("Email copied", "ok"), () => toast("Could not copy", "error")),
    info: (b) => {
      const l = IB.lead, f = l.fields || {};
      const rows = [["Email", l.email], ["Name", nameOf(l)], ["Company", l.company], ["Status", cap(l.status)], ["Category", l.category || "Not assigned"],
        ["Sender account", l.mailbox ? l.mailbox.email : "Not assigned yet"], ["Mailbox provider", l.esp], ["Security gateway", l.gateway],
        ["Email verification", l.email_status], ["LinkedIn", l.linkedin], ["Website", l.website], ["Deal value", l.deal_value ? fmtMoney(l.deal_value) : ""],
        ["Current step", `${Math.min((l.current_step || 0) + 1, (l.steps || []).length || 1)} of ${(l.steps || []).length}`], ["Added", fmtDateTime(l.created_at)]]
        .concat(Object.entries(f).map(([k, v]) => [k, v]));
      popover(b, `<div class="card-b" style="width:360px"><h3 class="mb-12">Lead details</h3><div class="kv">${rows.filter(([, v]) => v).map(([k, v]) => `<div class="k">${esc(k)}</div><div class="ellipsis" title="${esc(v)}">${esc(v)}</div>`).join("")}</div></div>`);
    },
    deal: () => {
      const l = IB.lead;
      const m = modal({
        title: "Deal Value", width: 400,
        body: `<div class="field"><label>Deal value for ${esc(nameOf(l))}</label><div class="row"><span class="bold" style="font-size:18px">$</span><input class="input" type="number" min="0" step="0.01" data-v value="${l.deal_value != null ? l.deal_value : ""}" placeholder="0.00"></div>
          <div class="hint">Deal values add up in the campaign's Total Deal Value.</div></div>`,
        footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Save</button>`,
        onOpen: (el) => ($("[data-ok]", el).onclick = async () => {
          const v = $("[data-v]", el).value;
          const r = await act(() => PUT(`/api/leads/${l.id}`, { deal_value: v === "" ? null : Number(v) }), "Deal value saved");
          if (r) { m.close(); reloadLead(); }
        }),
      });
    },
    task: () => taskDrawer(),
    notes: () => notesDrawer(),
    push: () => pushModal(),
    pushsub: () => pushSubModal(),
    snooze: () => snoozeModal(),
    archive: async () => {
      const l = IB.lead, v = l.archived ? 0 : 1;
      await act(() => PUT(`/api/leads/${l.id}`, { archived: v }), v ? "Lead archived" : "Lead moved back to inbox");
      loadList(true); loadCounts(); reloadLead();
    },
    more: (b) => {
      const l = IB.lead, blocked = l.status === "blocked";
      menu(b, [
        { label: "Replace Lead", icon: "users", hint: "R L", onClick: replaceModal },
        { label: "Push to Subsequence", icon: "forward", title: "Add this lead to one of the campaign's subsequences", onClick: pushSubModal },
        { label: l.paused ? "Resume Lead" : "Pause Lead", icon: l.paused ? "play" : "pause", hint: "P L", onClick: togglePause },
        { label: blocked ? "Already Blocked" : "Block", icon: "ban", hint: "B L", disabled: blocked, danger: !blocked, onClick: blockLead },
        { label: "Mark as unread", icon: "mail", hint: "U L", onClick: markUnread },
        { sep: true },
        { label: "Keyboard Shortcuts", icon: "info", hint: "K S", onClick: shortcutsModal },
      ]);
    },
  };

  function registerShortcuts() {
    clearShortcuts();
    shortcut("RL", replaceModal);
    shortcut("PL", togglePause);
    shortcut("BL", () => { if (IB.lead && IB.lead.status !== "blocked") blockLead(); });
    shortcut("UL", markUnread);
    shortcut("KS", shortcutsModal);
  }
  function shortcutsModal() {
    modal({ title: "Keyboard Shortcuts", width: 420, body: `<div class="small muted mb-12">Press the two keys one after the other while a lead is open.</div>
      <div class="col gap-12">${SHORTCUT_LIST.map(([k, l]) => `<div class="row between"><span>${esc(l)}</span><span class="kbd">${k.split(" ").map((x) => `<b>${x}</b>`).join("")}</span></div>`).join("")}</div>` });
  }
  async function togglePause() {
    if (!IB || !IB.lead) return;
    const l = IB.lead;
    await act(() => PUT(`/api/leads/${l.id}`, { paused: !l.paused }), l.paused ? "Lead resumed" : "Lead paused — no more sequence emails until resumed");
    reloadLead();
  }
  async function blockLead() {
    if (!IB || !IB.lead) return;
    const l = IB.lead;
    if (!(await confirmDialog({ title: "Block this lead?", message: `${esc(l.email)} will stop receiving emails from this campaign and will be skipped on future imports.`, confirmText: "Block", danger: true }))) return;
    await act(() => PUT(`/api/leads/${l.id}`, { block: true }), "Lead blocked");
    reloadLead(); loadList(true);
  }
  async function markUnread() {
    if (!IB || !IB.lead) return;
    const l = IB.lead;
    await act(() => PUT(`/api/leads/${l.id}`, { is_read: 0 }), "Marked as unread");
    const row = IB.rows.find((x) => x.id === l.id); if (row) { row.is_read = 0; }
    IB.leadId = null; IB.lead = null; syncUrl(); renderList(); renderEmpty(); loadCounts();
  }
  function replaceModal() {
    if (!IB || !IB.lead) return;
    const l = IB.lead;
    const m = modal({
      title: "Replace Lead", width: 460,
      body: `<div class="info mb-12">${icon("info")}<div>Use this when the reply points you to someone else. The new contact joins <b>${esc(l.campaign ? l.campaign.name : "this campaign")}</b> from the first step, using the same sender account. ${esc(l.email)} is stopped.</div></div>
        <div class="field"><label class="req">New email</label><input class="input" data-e placeholder="name@company.com"></div>
        <div class="field"><label>First name</label><input class="input" data-n></div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Replace Lead</button>`,
      onOpen: (el) => ($("[data-ok]", el).onclick = async () => {
        const r = await act(() => POST(`/api/leads/${l.id}/replace`, { email: $("[data-e]", el).value, first_name: $("[data-n]", el).value }), "Lead replaced");
        if (r) { m.close(); reloadLead(); }
      }),
    });
  }
  function pushSubModal() {
    const l = IB.lead, subs = (l.subsequences || []);
    if (!subs.length) {
      toast("This campaign has no subsequences yet. Create one in the campaign's Subsequence tab.");
      return;
    }
    let sel = null;
    const m = modal({
      title: "Push to Subsequence", width: 460,
      body: `<div class="small muted mb-12">The lead starts the chosen subsequence right away (it keeps the same sender account and email thread).</div>
        <div class="col gap-4">${subs.map((s) => `<label class="check card pad"><input type="radio" name="sub" value="${s.id}"><span class="grow"><span class="t">${esc(s.name)}</span></span>${statusChip(s.status)}</label>`).join("")}</div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Push Lead</button>`,
      onOpen: (el) => {
        $$("input[name=sub]", el).forEach((r) => (r.onchange = () => (sel = r.value)));
        $("[data-ok]", el).onclick = async () => {
          if (!sel) { toast("Choose a subsequence", "error"); return; }
          const r = await act(() => POST(`/api/leads/${l.id}/subsequence`, { campaign_id: +sel }), "Lead pushed to subsequence");
          if (r) m.close();
        };
      },
    });
  }
  function pushModal() {
    const l = IB.lead;
    let sel = null, tab = "select";
    const camps = IB.camps.filter((c) => !l.campaign || c.id !== l.campaign.id);
    const m = modal({
      title: "Push Lead to Another Campaign", width: 560,
      body: `<div class="tabs" style="margin-bottom:12px"><button class="tab active" data-t="select">Select Campaign</button><button class="tab" data-t="settings">Settings</button></div>
        <div data-p="select"><div class="input-icon mb-12">${icon("search")}<input class="input" data-s placeholder="Search campaigns"></div><div data-list class="col gap-4" style="max-height:320px;overflow:auto"></div></div>
        <div data-p="settings" class="hidden">
          <label class="check"><input type="checkbox" data-o="keep" checked><span><span class="t">Keep the same sender account</span><div class="d">Emails in the new campaign come from ${esc(l.mailbox ? l.mailbox.email : "the same mailbox")}.</div></span></label>
          <label class="check mt-8"><input type="checkbox" data-o="stop" checked><span><span class="t">Stop the current sequence</span><div class="d">No more emails from ${esc(l.campaign ? l.campaign.name : "the current campaign")}.</div></span></label>
          <div class="field mt-12"><label>Start after (days)</label><input class="input" type="number" min="0" value="0" data-o="delay" style="width:120px"></div>
        </div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Push Lead</button>`,
      onOpen: (el) => {
        const draw = () => {
          const s = $("[data-s]", el).value.toLowerCase();
          const list = camps.filter((c) => !s || c.name.toLowerCase().includes(s));
          $("[data-list]", el).innerHTML = list.length ? list.map((c) => `<label class="check card pad" style="padding:10px 12px"><input type="radio" name="pc" value="${c.id}" ${sel === c.id ? "checked" : ""}><span class="grow t">${esc(c.name)}</span>${statusChip(c.status)}</label>`).join("")
            : `<div class="muted small">No other campaigns.</div>`;
          $$("input[name=pc]", el).forEach((r) => (r.onchange = () => (sel = +r.value)));
        };
        $("[data-s]", el).oninput = draw; draw();
        $$("[data-t]", el).forEach((b) => (b.onclick = () => {
          tab = b.dataset.t;
          $$("[data-t]", el).forEach((x) => x.classList.toggle("active", x === b));
          $$("[data-p]", el).forEach((p) => p.classList.toggle("hidden", p.dataset.p !== tab));
        }));
        $("[data-ok]", el).onclick = async () => {
          if (!sel) { toast("Select a campaign", "error"); return; }
          const r = await act(() => POST(`/api/leads/${l.id}/push`, {
            campaign_id: sel, keep_mailbox: $('[data-o="keep"]', el).checked, stop_current: $('[data-o="stop"]', el).checked,
            delay_days: Number($('[data-o="delay"]', el).value || 0),
          }), "Lead pushed to campaign");
          if (r) { m.close(); reloadLead(); }
        };
      },
    });
  }
  function snoozeModal() {
    const l = IB.lead;
    const at12 = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(12, 0, 0, 0); return d.getTime() / 1000; };
    const choices = [["10m", "10 Minutes", () => nowTs() + 600], ["1h", "1 Hour", () => nowTs() + 3600], ["tom", "Tomorrow afternoon (12:00 pm)", () => at12(1)],
      ["week", "Next week afternoon (12:00 pm)", () => at12(7)], ["custom", "Custom Date & Time", null]];
    const snoozed = l.snoozed_until && l.snoozed_until > nowTs();
    const m = modal({
      title: "Snooze Lead", width: 440,
      body: `<div class="small muted mb-12">Snooze this lead for this campaign for:</div>
        <div class="col gap-4">${choices.map(([k, lab, fn]) => `<label class="check"><input type="radio" name="sz" value="${k}" ${k === "1h" ? "checked" : ""}><span><span class="t">${lab}</span>${fn ? `<div class="d">${esc(fmtDateTime(fn()))}</div>` : ""}</span></label>`).join("")}</div>
        <div class="row mt-8 hidden" data-custom><input type="date" class="input" data-d><input type="time" class="input" data-t value="12:00"></div>
        ${snoozed ? `<div class="info warn mt-12">${icon("clock")}<div>Currently snoozed until ${esc(fmtDateTime(l.snoozed_until))}.</div></div>` : ""}`,
      footer: `${snoozed ? `<button class="btn btn-ghost" data-un>Unsnooze</button><span class="grow"></span>` : ""}<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>Snooze lead</button>`,
      onOpen: (el) => {
        $$("input[name=sz]", el).forEach((r) => (r.onchange = () => $("[data-custom]", el).classList.toggle("hidden", r.value !== "custom")));
        const un = $("[data-un]", el);
        if (un) un.onclick = async () => { await act(() => PUT(`/api/leads/${l.id}`, { snoozed_until: null }), "Lead unsnoozed"); m.close(); loadList(true); loadCounts(); reloadLead(); };
        $("[data-ok]", el).onclick = async () => {
          const k = $("input[name=sz]:checked", el).value;
          let ts;
          if (k === "custom") {
            const d = $("[data-d]", el).value, t = $("[data-t]", el).value || "12:00";
            if (!d) { toast("Pick a date", "error"); return; }
            ts = new Date(`${d}T${t}`).getTime() / 1000;
          } else ts = choices.find((c) => c[0] === k)[2]();
          if (ts <= nowTs()) { toast("Pick a time in the future", "error"); return; }
          await act(() => PUT(`/api/leads/${l.id}`, { snoozed_until: ts }), `Snoozed until ${fmtDateTime(ts)}`);
          m.close(); loadList(true); loadCounts(); reloadLead();
        };
      },
    });
  }
  function taskDrawer() {
    const l = IB.lead;
    const d = drawer({
      title: "Add Task", width: 520,
      body: `<div class="field"><label class="req">Task Name</label><input class="input" data-k="name" placeholder="e.g. Call back on Tuesday"></div>
        <div class="field"><label>Description</label><textarea class="textarea" data-k="description" placeholder="Details"></textarea></div>
        <div class="field"><label>Associated Campaign</label><select class="select" data-k="campaign_id"><option value="">None</option>${opts(IB.camps.concat(l.campaign && !IB.camps.find((c) => c.id === l.campaign.id) ? [l.campaign] : []).map((c) => ({ value: c.id, label: c.name })), l.campaign ? l.campaign.id : "")}</select></div>
        <div class="grid g2" style="gap:0 14px"><div class="field"><label>Due Date</label><input type="datetime-local" class="input" data-k="due" value="${toLocalInput(nowTs() + 86400)}"></div>
          <div class="field"><label>Priority</label><select class="select" data-k="priority">${opts(["Low", "Medium", "High"], "Medium")}</select></div></div>
        <hr class="sep"><h3 class="mb-8">Tasks for this lead</h3><div data-tasks></div>`,
      footer: `<button class="btn" data-x>Close</button><button class="btn btn-primary" data-ok>Save</button>`,
      onOpen: (el) => {
        const drawTasks = () => {
          const ts = IB.lead.tasks || [];
          $("[data-tasks]", el).innerHTML = ts.length ? ts.map((t) => `<div class="row" style="padding:7px 0;border-bottom:1px solid var(--line)">
            <input type="checkbox" data-done="${t.id}" ${t.done ? "checked" : ""} style="accent-color:var(--red)"><span class="grow ${t.done ? "muted" : ""}" style="${t.done ? "text-decoration:line-through" : ""}">${esc(t.name)}</span>
            <span class="tiny muted">${t.due ? esc(fmtDateTime(t.due)) : ""}</span><button class="icon-btn sm" data-del="${t.id}">${icon("trash")}</button></div>`).join("") : `<div class="small muted">No tasks yet.</div>`;
          $$("[data-done]", el).forEach((c) => (c.onchange = async () => { await act(() => PUT(`/api/tasks/${c.dataset.done}`, { done: c.checked ? 1 : 0 })); await reloadLead(); drawTasks(); loadCounts(); }));
          $$("[data-del]", el).forEach((b) => (b.onclick = async () => { await act(() => DEL(`/api/tasks/${b.dataset.del}`), "Task deleted"); await reloadLead(); drawTasks(); loadCounts(); }));
        };
        drawTasks();
        $("[data-ok]", el).onclick = async () => {
          const g = (k) => $(`[data-k="${k}"]`, el).value;
          const r = await act(() => POST("/api/tasks", { lead_id: l.id, campaign_id: g("campaign_id") ? +g("campaign_id") : null, name: g("name").trim(),
            description: g("description"), due: fromLocalInput(g("due")), priority: g("priority") }), "Task added");
          if (r) { $('[data-k="name"]', el).value = ""; $('[data-k="description"]', el).value = ""; await reloadLead(); drawTasks(); loadCounts(); }
        };
      },
    });
    return d;
  }
  function notesDrawer() {
    const l = IB.lead;
    drawer({
      title: `Notes · ${esc(nameOf(l))}`, width: 480,
      body: `<div class="field"><textarea class="textarea" data-n placeholder="Write a private note about this lead…" style="min-height:110px"></textarea></div>
        <div class="row mb-16"><span class="grow"></span><button class="btn btn-primary btn-sm" data-add>${icon("plus")}Add note</button></div><div data-list class="col gap-8"></div>`,
      onOpen: (el) => {
        const draw = () => {
          const ns = IB.lead.notes || [];
          $("[data-list]", el).innerHTML = ns.length ? ns.map((n) => `<div class="card pad" style="background:#fffdf3;border-color:#f3e8b5"><div class="row between"><span class="tiny muted">${esc(fmtDateTime(n.created_at))}</span><button class="icon-btn sm" data-del="${n.id}">${icon("trash")}</button></div><div class="small" style="white-space:pre-wrap">${esc(n.body)}</div></div>`).join("")
            : `<div class="small muted">No notes yet.</div>`;
          $$("[data-del]", el).forEach((b) => (b.onclick = async () => { await act(() => DEL(`/api/notes/${b.dataset.del}`)); await reloadLead(); draw(); }));
        };
        draw();
        $("[data-add]", el).onclick = async () => {
          const t = $("[data-n]", el).value.trim();
          if (!t) return;
          const r = await act(() => POST(`/api/leads/${l.id}/notes`, { body: t }), "Note added");
          if (r) { $("[data-n]", el).value = ""; await reloadLead(); draw(); }
        };
      },
    });
  }
  function forwardModal(messageId) {
    const l = IB.lead;
    const m = modal({
      title: "Forward email", width: 500,
      body: `<div class="field"><label class="req">To</label><input class="input" data-to placeholder="colleague@company.com"></div>
        <div class="field"><label>Note</label><textarea class="textarea" data-note placeholder="Add a note (optional)"></textarea></div>
        <div class="small muted">Sent from ${esc(l.mailbox ? l.mailbox.email : "the lead's sender account")}.</div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>${icon("forward")}Forward</button>`,
      onOpen: (el) => ($("[data-ok]", el).onclick = async () => {
        const note = $("[data-note]", el).value.trim();
        const r = await act(() => POST(`/api/leads/${l.id}/forward`, { to: $("[data-to]", el).value.trim(), message_id: messageId,
          body: note ? esc(note).replace(/\n/g, "<br>") : "" }), "Email forwarded");
        if (r) m.close();
      }),
    });
  }

  /* ---------------------------------------------------------------- reply composer */
  async function openComposer() {
    const l = IB.lead;
    if (l.unsubscribed) return toast("This address is marked Do Not Contact. Replies are disabled.", "error");
    const mbs = await loadMailboxes();
    const lastIn = (l.messages || []).find((m) => m.direction === "in");
    const mbId = l.mailbox_id || (mbs[0] && mbs[0].id);
    const mbName = (id) => { const x = mbs.find((y) => y.id === +id); return x ? x.email : "—"; };
    let editor;
    const d = drawer({
      title: `Reply to ${esc(nameOf(l))} <span class="muted small" style="font-weight:400">from <span data-fromlbl>${esc(mbName(mbId))}</span></span>`, width: 680,
      body: `${!mbs.length ? `<div class="info red mb-12">${icon("bounce")}<div>Connect a sender account before replying.</div></div>` : ""}
        <div class="field"><label>From</label><select class="select" data-from ${l.mailbox_id ? "" : ""}>${opts(mbs.map((x) => ({ value: x.id, label: `${x.name || ""} <${x.email}>` })), mbId)}</select>
          ${l.mailbox_id ? `<div class="hint">Replies normally go from the mailbox that emailed this lead, so they stay in the same thread.</div>` : ""}</div>
        <div class="field"><div class="row"><label class="grow">To</label><a class="small" style="cursor:pointer" data-cctog>Cc / Bcc</a></div><input class="input" value="${esc(l.email)}" readonly></div>
        <div class="grid g2 hidden" data-cc style="gap:0 14px"><div class="field"><label>Cc</label><input class="input" data-k="cc" placeholder="a@x.com, b@y.com"></div><div class="field"><label>Bcc</label><input class="input" data-k="bcc"></div></div>
        <div data-ed></div>
        ${lastIn ? `<label class="check mt-12"><input type="checkbox" data-quote checked><span>Include quoted message</span></label>
          <div data-qbox class="mt-8" style="border-left:3px solid var(--line-2);padding-left:12px;max-height:180px;overflow:auto"><div class="tiny muted mb-8">On ${esc(fmtDateTime(lastIn.received_at))}, ${esc(lastIn.from_addr)} wrote:</div><div class="email-render small muted">${lastIn.body || ""}</div></div>` : ""}
        <div class="field mt-16"><label>${icon("bell", "")} Set Reminder <span class="muted" style="font-weight:400">(optional — the lead returns to your inbox as unread at this time)</span></label><input type="datetime-local" class="input" data-k="reminder" style="width:260px"></div>`,
      footer: `<button class="btn" data-x>Cancel</button><span class="grow"></span><button class="btn" data-sched title="Schedule send">${icon("calendar")}Schedule</button><button class="btn btn-primary" data-send ${mbs.length ? "" : "disabled"}>${icon("send")}Send Now</button>`,
      onOpen: (el) => {
        editor = Editor($("[data-ed]", el), { minimal: true, placeholder: "Write your reply…", height: 200, footer: "Your signature for the selected mailbox is added automatically." });
        const vb = $('[data-c="vars"]', editor.el); if (vb) vb.remove();
        setTimeout(() => editor.focus(), 50);
        $("[data-cctog]", el).onclick = () => $("[data-cc]", el).classList.toggle("hidden");
        $("[data-from]", el).onchange = (e) => ($("[data-fromlbl]", el).textContent = mbName(e.target.value));
        const q = $("[data-quote]", el);
        if (q) q.onchange = () => $("[data-qbox]", el).classList.toggle("hidden", !q.checked);
        const send = async (scheduleAt) => {
          const body = editor.getHTML();
          if (!htmlToText(body) && !/<img/i.test(body)) { toast("Write a message first", "error"); return; }
          const g = (k) => $(`[data-k="${k}"]`, el).value.trim();
          const btn = $("[data-send]", el); btn.disabled = true;
          const r = await act(() => POST(`/api/leads/${l.id}/reply`, {
            body, cc: g("cc"), bcc: g("bcc"), mailbox_id: +$("[data-from]", el).value, quote: q ? q.checked : false,
            reminder_at: fromLocalInput(g("reminder")), schedule_at: scheduleAt || null,
          }), scheduleAt ? `Reply scheduled for ${fmtDateTime(scheduleAt)}` : "Reply sent");
          btn.disabled = false;
          if (r) { d.close(); reloadLead(); loadList(true); loadCounts(); refreshChrome(); }
        };
        $("[data-send]", el).onclick = () => send(null);
        $("[data-sched]", el).onclick = (e) => popover(e.currentTarget, `<div class="card-b col" style="width:280px"><div class="label">Send at</div>
          <input type="datetime-local" class="input sm" data-at value="${toLocalInput(nowTs() + 3600)}"><button class="btn btn-sm btn-primary" data-go>${icon("calendar")}Schedule send</button>
          <div class="tiny muted">The app must be open at that time to send.</div></div>`, {
          align: "right",
          onOpen: (p) => ($("[data-go]", p).onclick = () => {
            const ts = fromLocalInput($("[data-at]", p).value);
            if (!ts || ts <= nowTs()) { toast("Pick a time in the future", "error"); return; }
            closePopover(); send(ts);
          }),
        });
      },
    });
  }
})();
