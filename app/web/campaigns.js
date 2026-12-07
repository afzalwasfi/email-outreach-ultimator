/* Email Outreach Ultimator - Campaigns list, folders, campaign "..." menu. */
"use strict";

/* shared styles for campaigns.js + wizard.js (prefixed cw-) */
(function cwInjectStyle() {
  if (document.getElementById("cw-style")) return;
  const st = document.createElement("style");
  st.id = "cw-style";
  st.textContent = `
  .cw-list{overflow:hidden}
  .cw-row{display:flex;align-items:center;gap:16px;padding:14px 18px;border-bottom:1px solid var(--line);transition:background .1s}
  .cw-row:last-child{border-bottom:0} .cw-row:hover{background:#fcfcfd}
  .cw-main{flex:1;min-width:230px;display:flex;flex-direction:column;gap:4px}
  .cw-name-link{font-weight:650;font-size:14.5px;color:var(--text)} .cw-name-link:hover{color:var(--red)}
  .cw-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
  .cw-warn{font-size:11.5px;color:#b45309;display:flex;align-items:center;gap:4px} .cw-warn svg{width:13px;height:13px}
  .cw-metrics{display:flex;align-items:flex-start;gap:6px;flex-wrap:nowrap}
  .cw-metrics .metric-cell{min-width:78px}
  .cw-folder{cursor:pointer;transition:border-color .12s,box-shadow .12s} .cw-folder:hover{border-color:#fda4af;box-shadow:0 0 0 3px rgba(225,14,32,.08)}
  .cw-fico{width:40px;height:40px;border-radius:11px;background:var(--red-50);color:var(--red);display:grid;place-items:center;flex-shrink:0} .cw-fico svg{width:20px;height:20px}
  .cw-colpick{padding:8px 12px;width:240px}
  .cw-wiz{display:flex;flex-direction:column;height:100%;min-height:0}
  .cw-wiz-h{display:flex;align-items:center;gap:12px;padding:10px 18px;background:#fff;border-bottom:1px solid var(--line);flex-wrap:wrap;flex-shrink:0}
  .cw-wiz-b{flex:1;overflow:auto;padding:22px 24px;min-height:0}
  .cw-wiz-f{display:flex;align-items:center;gap:10px;padding:12px 20px;background:#fff;border-top:1px solid var(--line);flex-shrink:0}
  .cw-wname{width:250px;font-weight:650}
  .cw-seq{display:flex;gap:18px;align-items:flex-start;max-width:1500px;margin:0 auto}
  .cw-seq-left{width:340px;flex-shrink:0;position:sticky;top:0}
  .cw-step{background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);overflow:hidden}
  .cw-step.sel{border-color:var(--red);box-shadow:0 0 0 3px rgba(225,14,32,.12)}
  .cw-step-h{display:flex;align-items:center;gap:8px;padding:9px 10px 9px 12px;border-bottom:1px solid var(--line);font-weight:650;font-size:13px;background:#fafafb}
  .cw-step-h svg{width:16px;height:16px;color:var(--red)}
  .cw-var{display:flex;gap:8px;align-items:center;padding:9px 12px;cursor:pointer;font-size:12.5px;border-bottom:1px solid var(--line)}
  .cw-var:last-child{border-bottom:0} .cw-var:hover{background:#fafafb} .cw-var.sel{background:var(--red-50)}
  .cw-var svg{width:14px;height:14px}
  .cw-wait{display:flex;align-items:center;gap:8px;justify-content:center;padding:10px 0;font-size:12.5px;color:var(--muted)}
  .cw-wait input{width:58px;text-align:center}
  .cw-setrow{display:flex;align-items:center;gap:16px;padding:18px 20px;border-bottom:1px solid var(--line)}
  .cw-setrow:last-child{border-bottom:0}
  .cw-ok{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;border:2px solid var(--line-2);color:var(--muted-2);flex-shrink:0}
  .cw-ok svg{width:16px;height:16px} .cw-ok.on{background:var(--green);border-color:var(--green);color:#fff}
  .cw-sec{padding:14px 0;border-bottom:1px solid var(--line)} .cw-sec:last-child{border-bottom:0}
  .cw-sec>.t{font-weight:650;margin-bottom:6px} .cw-sec>.d{font-size:12px;color:var(--muted);margin-bottom:8px}
  .cw-radios{display:flex;flex-wrap:wrap;gap:6px 18px}
  .cw-days{display:flex;gap:6px;flex-wrap:wrap}
  .cw-day{display:flex;align-items:center;gap:6px;border:1px solid var(--line-2);border-radius:9px;padding:6px 10px;cursor:pointer;font-weight:600;font-size:12.5px;user-select:none}
  .cw-day input{accent-color:var(--red)} .cw-day.on{border-color:var(--red);background:var(--red-50);color:var(--red-700)}
  .cw-catpick{display:flex;flex-wrap:wrap;gap:6px}
  .cw-catpick label{display:flex;align-items:center;gap:6px;border:1px solid var(--line-2);border-radius:999px;padding:5px 11px;cursor:pointer;font-size:12.5px;font-weight:550}
  .cw-catpick label.on{border-color:var(--red);background:var(--red-50);color:var(--red-700)} .cw-catpick input{accent-color:var(--red);margin:0}
  .cw-review dt{font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600;margin-top:12px}
  .cw-review dd{margin:4px 0 0}
  `;
  document.head.appendChild(st);
})();

/* ------------------------------------------------------------------ column config */
const CW_COL_DEFS = [
  { key: "leads", label: "Leads", icon: "users", color: "#3f3f46", v: (m) => m.leads, title: "Leads in this campaign" },
  { key: "sent", label: "Sent", icon: "send", color: "var(--red)", v: (m) => m.sent, title: "Emails sent" },
  { key: "opened", label: "Opened", icon: "eye", color: "var(--green)", v: (m) => m.opened, p: (m) => m.open_rate, title: "Total opens. % = unique opened leads / leads contacted" },
  { key: "clicked", label: "Clicked", icon: "click", color: "var(--amber)", v: (m) => m.clicked, p: (m) => m.click_rate, title: "Total clicks. % = unique clicked leads / leads contacted" },
  { key: "replied", label: "Replied", icon: "reply", color: "var(--blue)", v: (m) => m.replied, p: (m) => m.reply_rate, title: "Unique replies (excluding out-of-office) / leads contacted" },
  { key: "replied_ooo", label: "Replied w/OOO", icon: "clock", color: "var(--purple)", v: (m) => m.replied_ooo, p: (m) => m.reply_ooo_rate, title: "Unique replies including out-of-office / leads contacted" },
  { key: "positive", label: "Positive Reply", icon: "star", color: "var(--teal)", v: (m) => m.positive, p: (m) => m.positive_rate, title: "Leads categorised Interested, Meeting Request or Information Request" },
  { key: "bounced", label: "Bounced", icon: "bounce", color: "var(--pink)", v: (m) => m.bounced, p: (m) => m.bounce_rate, title: "Bounced emails / emails sent" },
  { key: "sender_bounced", label: "Sender Bounced", icon: "ban", color: "#71717a", v: (m) => m.sender_bounced, p: (m) => m.sender_bounce_rate, title: "Bounces caused by the sending side (reputation, policy) / emails sent" },
];
const CW_COLS_KEY = "eou.campaignColumns";
function cwGetCols() {
  try { const v = JSON.parse(localStorage.getItem(CW_COLS_KEY)); if (Array.isArray(v)) return v; } catch (e) { /* default */ }
  return CW_COL_DEFS.map((c) => c.key);
}
const cwListState = { status: "", tag: "", q: "" };
const CW_STATUS_OPTS = [
  { value: "", label: "All statuses" }, { value: "draft", label: "Drafted" }, { value: "active", label: "Active" },
  { value: "paused", label: "Paused" }, { value: "stopped", label: "Stopped" }, { value: "completed", label: "Completed" },
  { value: "archived", label: "Archived" },
];

/* ------------------------------------------------------------------ routes */
route("/campaigns", (v) => cwCampaignsPage(v, null), "campaigns");
route("/campaigns/folders", (v) => cwFoldersPage(v), "campaigns");
route("/campaigns/folder/:id", (v, p) => cwCampaignsPage(v, +p.id), "campaigns");

function cwTabs(active, count) {
  return tabsHTML([{ key: "all", label: `All Campaigns (${count})` }, { key: "folders", label: "Folders" }], active,
    (k) => (k === "all" ? "#/campaigns" : "#/campaigns/folders"));
}

async function cwCampaignsPage(view, folderId) {
  const [light, folders] = await Promise.all([GET("/api/campaigns?light=1"), GET("/api/folders")]);
  const folder = folderId ? folders.find((f) => f.id === folderId) : null;
  if (folderId && !folder) {
    view.innerHTML = `<div class="page">${emptyState({ icon: "folder", title: "Folder not found", action: `<a class="btn" href="#/campaigns/folders">Back to folders</a>` })}</div>`;
    return;
  }
  view.innerHTML = `<div class="page">
    ${folder ? `<div class="crumbs"><a href="#/campaigns">Campaigns</a> / <a href="#/campaigns/folders">Folders</a> / ${esc(folder.name)}</div>` : ""}
    <div class="page-h"><h1>${folder ? `<span class="cw-fico">${icon("folder")}</span>${esc(folder.name)}` : "Campaigns"}</h1>
      ${folder ? `<span class="chip outline">${folder.count} campaign${folder.count === 1 ? "" : "s"}</span>` : ""}</div>
    ${cwTabs(folder ? "folders" : "all", light.length)}
    <div class="toolbar">
      <button class="btn" data-cols>${icon("columns")}Column Customization${icon("chevron")}</button>
      <button class="btn" data-filter>${icon("filter")}Filter<span data-fcount></span></button>
      <div class="input-icon search">${icon("search")}<input class="input" placeholder="Search Campaigns" data-q value="${esc(cwListState.q)}"></div>
      <span class="grow"></span>
      <button class="btn btn-primary" data-new>${icon("plus")}Create Campaign</button>
    </div>
    <div data-list>${loadingHTML()}</div>
  </div>`;
  const listEl = $("[data-list]", view);
  const fcount = () => {
    const n = (cwListState.status ? 1 : 0) + (cwListState.tag ? 1 : 0);
    $("[data-fcount]", view).innerHTML = n ? ` <span class="badge">${n}</span>` : "";
  };
  fcount();
  let rows = [];
  const draw = () => {
    if (!rows.length) {
      const filtered = cwListState.q || cwListState.status || cwListState.tag;
      listEl.innerHTML = `<div class="card">${filtered
        ? emptyState({ icon: "search", title: "No campaigns match", text: "Try a different search or clear the filters." })
        : emptyState({ icon: "campaigns", title: folder ? "This folder is empty" : "Create your first campaign",
          text: folder ? "Move campaigns here from the campaign “…” menu (Move to Folder)." : "Import leads, write a multi-step sequence, pick sender accounts and launch.",
          action: folder ? "" : `<button class="btn btn-primary" data-new2>${icon("plus")}Create Campaign</button>` })}</div>`;
      const b = $("[data-new2]", listEl); if (b) b.onclick = () => newCampaign();
      return;
    }
    const cols = cwGetCols();
    const defs = CW_COL_DEFS.filter((d) => cols.includes(d.key));
    listEl.innerHTML = `<div class="card cw-list">${rows.map((c) => cwRowHTML(c, defs)).join("")}</div>`;
    $$("[data-more]", listEl).forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const c = rows.find((r) => r.id === +b.dataset.more);
      campaignMenu(b, c, () => render());
    }));
    $$("[data-open]", listEl).forEach((b) => (b.onclick = () => navigate(b.dataset.open)));
  };
  const load = async () => {
    try {
      rows = await GET("/api/campaigns" + qs({ status: cwListState.status, tag: cwListState.tag, q: cwListState.q, folder: folderId || "" }));
    } catch (e) { listEl.innerHTML = `<div class="card">${emptyState({ icon: "bounce", title: "Could not load campaigns", text: e.message })}</div>`; return; }
    draw();
  };
  $("[data-q]", view).oninput = debounce((e) => { cwListState.q = e.target.value.trim(); load(); }, 300);
  $("[data-new]", view).onclick = () => newCampaign();
  $("[data-cols]", view).onclick = (e) => {
    const cols = cwGetCols();
    popover(e.currentTarget, `<div class="cw-colpick"><div class="mh tiny muted bold" style="text-transform:uppercase;letter-spacing:.06em;padding:4px 0 8px">Show columns</div>
      ${CW_COL_DEFS.map((d) => `<label class="check"><input type="checkbox" data-col="${d.key}" ${cols.includes(d.key) ? "checked" : ""}><span class="t">${esc(d.label)}</span></label>`).join("")}
      <div class="row mt-8"><button class="btn btn-xs" data-all>Show all</button></div></div>`, {
      onOpen: (el) => {
        const save = () => {
          const sel = $$("[data-col]", el).filter((x) => x.checked).map((x) => x.dataset.col);
          localStorage.setItem(CW_COLS_KEY, JSON.stringify(sel)); draw();
        };
        $$("[data-col]", el).forEach((x) => (x.onchange = save));
        $("[data-all]", el).onclick = () => { $$("[data-col]", el).forEach((x) => (x.checked = true)); save(); };
      },
    });
  };
  $("[data-filter]", view).onclick = async (e) => {
    const anchor = e.currentTarget;
    let tags = [];
    try { tags = (await GET("/api/tags")).campaign; } catch (err) { /* none */ }
    popover(anchor, `<div class="card-b" style="width:300px">
      <div class="field"><label>Campaign Status</label><select class="select" data-st>${opts(CW_STATUS_OPTS, cwListState.status)}</select></div>
      <div class="field"><label>Tag Name</label><select class="select" data-tg>${opts([{ value: "", label: tags.length ? "Any tag" : "No tags yet" }, ...tags.map((t) => ({ value: t, label: t }))], cwListState.tag)}</select></div>
      <div class="row"><button class="btn btn-sm btn-ghost" data-clear>Clear all</button><span class="grow"></span><button class="btn btn-sm" data-cancel>Cancel</button><button class="btn btn-sm btn-primary" data-apply>Apply</button></div></div>`, {
      onOpen: (el) => {
        $("[data-clear]", el).onclick = () => { $("[data-st]", el).value = ""; $("[data-tg]", el).value = ""; };
        $("[data-cancel]", el).onclick = () => closePopover();
        $("[data-apply]", el).onclick = () => { cwListState.status = $("[data-st]", el).value; cwListState.tag = $("[data-tg]", el).value; closePopover(); fcount(); load(); };
      },
    });
  };
  await load();
}

function cwRowHTML(c, defs) {
  const m = c.metrics || {};
  const draft = c.status === "draft";
  const href = draft ? `#/campaign/${c.id}/edit` : `#/campaign/${c.id}/performance`;
  const cells = defs.map((d) => {
    const val = d.v(m) || 0;
    const cell = metricCell({ value: val, pctv: d.p ? d.p(m) : undefined, label: d.label, color: d.color, iconName: d.icon, zero: val === 0, title: d.title });
    if (d.key === "positive") {
      return `<div class="col gap-4">${cell}${draft ? "" : `<a class="chip red clickable" href="#/inbox?campaign=${c.id}" title="Open these replies in the Master Inbox">${icon("inbox")}Go To Master Inbox</a>`}</div>`;
    }
    return cell;
  }).join("");
  return `<div class="cw-row">
    ${ring(m.progress, { draft })}
    <div class="cw-main">
      <div class="row gap-4"><a class="cw-name-link ellipsis" href="${href}" title="${esc(c.name)}">${esc(c.name)}</a>
        <button class="icon-btn sm" data-open="${href}" title="Open">${icon("external")}</button></div>
      <div class="cw-meta">${statusChip(c.status)}<span>| Created At: ${fmtDate(c.created_at)}</span><span>| ${c.steps} sequence${c.steps === 1 ? "" : "s"}</span>
        ${(c.tags || []).map((t) => `<span class="chip outline">${icon("tag")}${esc(t)}</span>`).join("")}</div>
      ${c.warning && c.status !== "active" ? `<div class="cw-warn">${icon("info")}${esc(c.warning)}</div>` : ""}
    </div>
    <div class="cw-metrics">${cells}</div>
    <button class="icon-btn" data-more="${c.id}" title="More actions">${icon("more")}</button>
  </div>`;
}

/* ------------------------------------------------------------------ folders */
async function cwFoldersPage(view) {
  const [light, folders] = await Promise.all([GET("/api/campaigns?light=1"), GET("/api/folders")]);
  view.innerHTML = `<div class="page">
    <div class="page-h"><h1>Campaigns</h1></div>
    ${cwTabs("folders", light.length)}
    ${folders.length ? `<div class="toolbar"><span class="muted small">${folders.length} folder${folders.length === 1 ? "" : "s"}</span><span class="grow"></span><button class="btn btn-primary" data-newf>${icon("plus")}Create Folder</button></div>
    <div class="grid g4">${folders.map((f) => `<div class="card pad cw-folder" data-f="${f.id}"><div class="row gap-12"><div class="cw-fico">${icon("folder")}</div>
      <div class="grow" style="min-width:0"><div class="bold ellipsis">${esc(f.name)}</div><div class="small muted">${f.count} campaign${f.count === 1 ? "" : "s"}</div></div>
      <button class="icon-btn sm" data-fm="${f.id}" title="Folder actions">${icon("more")}</button></div></div>`).join("")}</div>`
    : `<div class="card">${emptyState({ icon: "folder", title: "Campaign Organization with Folders", text: "Streamline your workflow by grouping campaigns into folders.", action: `<button class="btn btn-primary" data-newf>${icon("plus")}Create Folder</button>` })}</div>`}
  </div>`;
  $$("[data-newf]", view).forEach((b) => (b.onclick = async () => {
    const name = await promptDialog({ title: "Create Folder", placeholder: "Type here", okText: "Save" });
    if (name && (await act(() => POST("/api/folders", { name }), "Folder created"))) render();
  }));
  $$("[data-f]", view).forEach((card) => (card.onclick = (e) => {
    if (e.target.closest("[data-fm]")) return;
    navigate(`#/campaigns/folder/${card.dataset.f}`);
  }));
  $$("[data-fm]", view).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const f = folders.find((x) => x.id === +b.dataset.fm);
    menu(b, [
      { label: "Open", icon: "folder", onClick: () => navigate(`#/campaigns/folder/${f.id}`) },
      { label: "Rename", icon: "edit", onClick: async () => {
        const name = await promptDialog({ title: "Rename Folder", value: f.name, okText: "Save" });
        if (name && (await act(() => PUT(`/api/folders/${f.id}`, { name }), "Folder renamed"))) render();
      } },
      { sep: true },
      { label: "Delete Folder", icon: "trash", danger: true, onClick: async () => {
        const ok = await confirmDialog({ title: "Delete folder?", message: `Delete <b>${esc(f.name)}</b>? Its campaigns are kept and moved out of the folder.`, confirmText: "Delete", danger: true });
        if (ok && (await act(() => DEL(`/api/folders/${f.id}`), "Folder deleted"))) render();
      } },
    ]);
  }));
}

/* ------------------------------------------------------------------ globals used by other views */
async function newCampaign(parentId) {
  const c = await act(() => POST("/api/campaigns", parentId ? { parent_id: parentId } : {}));
  if (c) navigate(`#/campaign/${c.id}/edit`);
  return c;
}

function campVerificationHTML(v) {
  const st = v.status || {};
  const total = Object.values(st).reduce((a, b) => a + b, 0);
  const chips = (obj, colors) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `<span class="chip ${colors[k] || "outline"}">${esc(cap(k))}: <b>${fmtNum(n)}</b></span>`).join(" ") || `<span class="muted small">—</span>`;
  return `<div class="col gap-12">
    <div class="row wrap gap-4">${chips(st, { valid: "green", risky: "amber", invalid: "red", pending: "" })}</div>
    ${st.pending ? `<div class="info">${icon("clock")}<div>${fmtNum(st.pending)} of ${fmtNum(total)} leads are still being checked in the background.</div></div>` : ""}
    <div><div class="label mb-8">Mailbox providers</div><div class="row wrap gap-4">${chips(v.esp, { Gmail: "red", Outlook: "blue", Others: "outline" })}</div></div>
    <div><div class="label mb-8">Secure email gateways</div><div class="row wrap gap-4">${chips(v.gateways, { None: "outline" })}</div></div>
    <div class="small muted">Verification checks the address format and that the domain has mail servers (no emails are sent to verify). Invalid addresses are skipped automatically when sending.</div>
  </div>`;
}

async function cwCampaignAction(c, action, onChange) {
  const r = await act(() => POST(`/api/campaigns/${c.id}/action`, { action }));
  if (r === undefined) return;
  toast(r.message || ({ launch: "Campaign launched", resume: "Campaign resumed", pause: "Campaign paused", stop: "Campaign stopped", archive: "Campaign archived", unarchive: "Campaign restored" }[action] || "Done"), "ok");
  let fresh = null;
  try { fresh = await GET(`/api/campaigns/${c.id}`); } catch (e) { /* gone */ }
  onChange && onChange(fresh);
}

/**
 * The campaign "..." menu. c: campaign (summary or full). onChange(updatedCampaign | null when deleted).
 */
function campaignMenu(anchor, c, onChange) {
  const s = c.status;
  const items = [];
  if (s === "draft") {
    items.push({ label: "Continue Editing", icon: "edit", onClick: () => navigate(`#/campaign/${c.id}/edit`) });
    items.push({ label: "Launch Campaign", icon: "play", onClick: () => cwCampaignAction(c, "launch", onChange) });
  } else if (s === "active") {
    items.push({ label: "Pause Campaign", icon: "pause", onClick: () => cwCampaignAction(c, "pause", onChange) });
  } else if (s !== "archived") {
    items.push({ label: s === "completed" ? "Reactivate Campaign" : "Resume Campaign", icon: "play", onClick: () => cwCampaignAction(c, "resume", onChange) });
  }
  if (s === "active" || s === "paused") {
    items.push({ label: "Stop Campaign", icon: "stop", onClick: async () => {
      const ok = await confirmDialog({ title: "Stop campaign?", message: "Stopping cancels queued emails. You can resume later.", confirmText: "Stop Campaign", danger: true });
      if (ok) cwCampaignAction(c, "stop", onChange);
    } });
  }
  if (s !== "draft") items.push({ label: "Edit Sequences & Setup", icon: "edit", onClick: () => navigate(`#/campaign/${c.id}/edit?step=2`) });
  items.push({ sep: true });
  items.push({ label: "Add Tag", icon: "tag", onClick: () => cwTagDialog(c, onChange) });
  items.push({ label: "Duplicate Campaign", icon: "copy", onClick: async () => {
    const r = await act(() => POST(`/api/campaigns/${c.id}/action`, { action: "duplicate" }));
    if (!r) return;
    toast(`Duplicated as “${esc(r.name)}” <a data-go>Open</a>`, "ok", 6000, (el) => { $("[data-go]", el).onclick = () => navigate(`#/campaign/${r.id}/edit`); });
    onChange && onChange(c);
  } });
  if (!c.parent_id) items.push({ label: "Move to Folder", icon: "folder", onClick: () => cwFolderDialog(c, onChange) });
  items.push({ label: "Rename", icon: "edit", onClick: async () => {
    const name = await promptDialog({ title: "Rename Campaign", value: c.name, okText: "Save" });
    if (!name) return;
    const r = await act(() => PUT(`/api/campaigns/${c.id}`, { name }), "Campaign renamed");
    if (r) onChange && onChange(r);
  } });
  items.push({ sep: true });
  items.push({ label: "Email Verification Result", icon: "shield", onClick: async () => {
    const v = await act(() => GET(`/api/campaigns/${c.id}/verification`));
    if (v) modal({ title: `Email Verification Result`, width: 560, body: campVerificationHTML(v) });
  } });
  items.push({ label: "Reallocate Mailboxes", icon: "users", title: "Spread unsent leads across the campaign's current sender accounts", onClick: () => cwCampaignAction(c, "reallocate", onChange) });
  items.push({ label: "Reschedule Failed Leads", icon: "refresh", onClick: () => cwCampaignAction(c, "reschedule_failed", onChange) });
  items.push({ label: "Resync Stale Leads", icon: "refresh", onClick: () => cwCampaignAction(c, "resync", onChange) });
  if (s === "active") items.push({ label: "Send Next Trigger Now", icon: "zap", onClick: () => cwCampaignAction(c, "send_now", onChange) });
  items.push({ sep: true });
  if (s === "archived") items.push({ label: "Unarchive Campaign", icon: "archive", onClick: () => cwCampaignAction(c, "unarchive", onChange) });
  else items.push({ label: "Archive Campaign", icon: "archive", onClick: () => cwCampaignAction(c, "archive", onChange) });
  items.push({ label: "Delete", icon: "trash", danger: true, onClick: async () => {
    const ok = await confirmDialog({
      title: "Delete Campaign", danger: true, confirmText: "Delete", typeToConfirm: "DELETE",
      message: `Deleting <b>${esc(c.name)}</b> will permanently remove its leads, messages, subsequences and analytics. Type DELETE to confirm.`,
    });
    if (!ok) return;
    if ((await act(() => DEL(`/api/campaigns/${c.id}`), "Campaign deleted")) !== undefined) onChange && onChange(null);
  } });
  return menu(anchor, items);
}

async function cwTagDialog(c, onChange) {
  let all = [];
  try { all = (await GET("/api/tags")).campaign; } catch (e) { /* none */ }
  let tags = [...(c.tags || [])];
  const m = modal({
    title: "Add Tag", width: 480,
    body: `<div class="field"><label>Tags on this campaign</label><div class="row wrap gap-4" data-chips></div></div>
      <div class="field"><label>Add a tag</label><div class="row"><input class="input" data-t placeholder="Type a tag and press Enter"><button class="btn" data-addt>${icon("plus")}Add</button></div></div>
      <div data-sugg></div>`,
    footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-save>Save</button>`,
    onOpen: (el) => {
      const draw = () => {
        $("[data-chips]", el).innerHTML = tags.length ? tags.map((t, i) => `<span class="chip dark">${esc(t)}<a data-rm="${i}" style="color:#fff;cursor:pointer;display:inline-flex">${icon("x")}</a></span>`).join("") : `<span class="muted small">No tags yet</span>`;
        const sugg = all.filter((t) => !tags.includes(t));
        $("[data-sugg]", el).innerHTML = sugg.length ? `<div class="label mb-8">Existing tags</div><div class="row wrap gap-4">${sugg.map((t) => `<span class="chip outline clickable" data-sg="${esc(t)}">${icon("plus")}${esc(t)}</span>`).join("")}</div>` : "";
        $$("[data-rm]", el).forEach((a) => (a.onclick = () => { tags.splice(+a.dataset.rm, 1); draw(); }));
        $$("[data-sg]", el).forEach((a) => (a.onclick = () => { tags.push(a.dataset.sg); draw(); }));
      };
      const add = () => { const v = $("[data-t]", el).value.trim(); if (v && !tags.includes(v)) tags.push(v); $("[data-t]", el).value = ""; draw(); };
      $("[data-addt]", el).onclick = add;
      $("[data-t]", el).onkeydown = (e) => { if (e.key === "Enter") add(); };
      $("[data-save]", el).onclick = async () => {
        const pending = $("[data-t]", el).value.trim(); if (pending && !tags.includes(pending)) tags.push(pending);
        const r = await act(() => PUT(`/api/campaigns/${c.id}`, { tags }), "Tags saved");
        if (r) { m.close(); onChange && onChange(r); }
      };
      draw();
    },
  });
}

async function cwFolderDialog(c, onChange) {
  let folders = await act(() => GET("/api/folders"));
  if (!folders) return;
  const m = modal({
    title: "Move to Folder", width: 440,
    body: `<div class="field"><label>Folder</label><select class="select" data-f></select></div>
      <button class="btn btn-sm btn-ghost" data-newf>${icon("plus")}Create new folder</button>`,
    footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-save>Move</button>`,
    onOpen: (el) => {
      const fill = (sel) => { $("[data-f]", el).innerHTML = opts([{ value: "", label: "No folder" }, ...folders.map((f) => ({ value: f.id, label: f.name }))], sel); };
      fill(c.folder_id || "");
      $("[data-newf]", el).onclick = async () => {
        const name = await promptDialog({ title: "Create Folder", placeholder: "Type here", okText: "Save" });
        if (!name) return;
        const f = await act(() => POST("/api/folders", { name }), "Folder created");
        if (f) { folders = await GET("/api/folders"); fill(f.id); }
      };
      $("[data-save]", el).onclick = async () => {
        const v = $("[data-f]", el).value;
        const r = await act(() => PUT(`/api/campaigns/${c.id}`, { folder_id: v ? +v : null }), v ? "Moved to folder" : "Removed from folder");
        if (r) { m.close(); onChange && onChange(r); }
      };
    },
  });
}
