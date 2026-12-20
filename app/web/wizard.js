/* Email Outreach Ultimator - Create/Edit Campaign wizard, Schedule modal, Campaign Settings modal. */
"use strict";

const CW_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CW_MAP_OPTS = [
  { value: "email", label: "Email" }, { value: "first_name", label: "First Name" }, { value: "last_name", label: "Last Name" },
  { value: "company", label: "Company" }, { value: "linkedin", label: "LinkedIn" }, { value: "website", label: "Website" },
  { value: "custom", label: "Custom variable" }, { value: "skip", label: "Don't import" },
];
const CW_COND_OPTS = [
  { value: "category", label: "Add leads based on the lead categories" },
  { value: "text", label: "Add leads based on the text contains" },
  { value: "reengage", label: "Add leads to Re-Engagement process" },
  { value: "bounced", label: "Add bounced leads" },
];
const cwVarKey = (h) => String(h).trim().toLowerCase().replace(/\s+/g, "_");
const cwLetter = (i) => String.fromCharCode(65 + i);

function cwMinutes(s, d) { const m = /^(\d{1,2}):(\d{2})/.exec(s || d); return m ? +m[1] * 60 + +m[2] : 0; }
function cwTriggersPerDay(s) {
  const a = cwMinutes(s.start, "09:00"), b = cwMinutes(s.end, "18:00"), iv = Math.max(1, +s.interval || 20);
  return b > a ? Math.ceil((b - a) / iv) : 0;
}
function cwDaysLabel(days) {
  const d = [...(days || [])].map(Number).sort();
  if (!d.length) return "No days";
  if (d.join() === "1,2,3,4,5") return "Mon–Fri";
  if (d.length === 7) return "Every day";
  return d.map((x) => CW_DAY_NAMES[x]).join(", ");
}
function cwSchedSummary(s) {
  if (!s) return "Not scheduled";
  return `${cwDaysLabel(s.days)} · ${esc(s.start || "09:00")}–${esc(s.end || "18:00")} · every ${esc(s.interval || 20)} min · ${esc(s.tz || "UTC")}${s.start_date ? ` · from ${esc(s.start_date)}` : ""}`;
}
function cwPriorityLabel(st) {
  const p = +((st || {}).followup_priority ?? 100);
  return p === 100 ? "100% Follow up leads" : p === 0 ? "100% New leads" : `${p}% Follow ups · ${100 - p}% New leads`;
}
function cwCloneSteps(steps) {
  return (steps || []).map((s) => ({
    id: s.id, type: s.type || "email", wait_days: +s.wait_days || 0, title: s.title || "", description: s.description || "",
    variants: (s.variants && s.variants.length ? s.variants : [{ subject: "", body: "" }]).map((v) => ({ subject: v.subject || "", body: v.body || "" })),
  }));
}
function cwCondValid(cond) {
  const t = (cond || {}).type;
  if (t === "category") return (cond.categories || []).length > 0;
  if (t === "text") return !!(cond.text || "").trim();
  return t === "reengage" || t === "bounced";
}

/* ================================================================== wizard route */
route("/campaign/:id/edit", async (view, params, query) => {
  const W = { id: +params.id, view, sel: 0, vsel: 0, dirty: false, saving: false, countdown: 30, lastImport: null, parsed: null, csvText: "", fileName: "" };
  W.c = await GET(`/api/campaigns/${W.id}`);
  W.isSub = !!W.c.parent_id;
  W.steps = cwCloneSteps(W.c.steps);
  if (!W.steps.length) W.steps = [{ type: "email", wait_days: 0, title: "", description: "", variants: [{ subject: "", body: "" }] }];
  let step = Math.min(4, Math.max(1, +query.step || 1));
  while (step > 1 && !cwReachable(W, step)) step--;
  W.step = step;
  view.innerHTML = `<div class="page full"><div class="cw-wiz">
    <div class="cw-wiz-h">
      <button class="icon-btn" data-back title="Back">${icon("back")}</button>
      <input class="input cw-wname" data-name value="${esc(W.c.name)}" title="Campaign name">
      ${W.isSub ? `<a class="chip outline" href="#/campaign/${W.c.parent_id}/subsequence">Subsequence of ${esc((W.c.parent || {}).name || "campaign")}</a>` : ""}
      <span class="grow"></span>
      <div class="stepper" data-stepper></div>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost hidden" data-savestate></button>
      <button class="icon-btn bordered hidden" data-abc title="Toggle spell check"><b style="font-size:11px">Abc</b></button>
      <button class="icon-btn bordered hidden" data-gear title="Campaign Settings">${icon("settings")}</button>
    </div>
    <div class="cw-wiz-b" data-body></div>
    <div class="cw-wiz-f" data-foot></div>
  </div></div>`;
  $("[data-back]", view).onclick = () => navigate(W.isSub ? `#/campaign/${W.c.parent_id}/subsequence` : (W.c.status === "draft" ? "#/campaigns" : `#/campaign/${W.id}/performance`));
  $("[data-name]", view).onchange = async (e) => {
    const name = e.target.value.trim();
    if (!name) { e.target.value = W.c.name; return; }
    const r = await act(() => PUT(`/api/campaigns/${W.id}`, { name }), "Name saved");
    if (r) W.c = r;
  };
  $("[data-gear]", view).onclick = () => openCampaignSettings(W.c, "general", (c) => { W.c = c; $("[data-name]", view).value = c.name; cwDraw(W); });
  $("[data-savestate]", view).onclick = () => cwSaveSteps(W, true);
  $("[data-abc]", view).onclick = (e) => {
    const on = !e.currentTarget.classList.contains("active");
    e.currentTarget.classList.toggle("active", on);
    $$(".editor-body,[data-subj]", view).forEach((x) => (x.spellcheck = on));
    toast(on ? "Spell check on" : "Spell check off");
  };
  cwDraw(W);
  W.timer = setInterval(() => cwTick(W), 1000);
  return () => { clearInterval(W.timer); if (W.dirty) cwSaveSteps(W); };
}, "campaigns");

function cwLabels(W) { return [W.isSub ? "Lead Condition" : "Import Leads", "Sequences", "Setup", "Final Review"]; }
function cwSeqProblems(W) {
  const out = [];
  W.steps.forEach((s, i) => {
    if (s.type !== "email") return;
    s.variants.forEach((v, vi) => {
      if (!htmlToText(v.body || "").trim() && !/<img/i.test(v.body || "")) out.push({ i, vi, msg: `Stage ${i + 1}${s.variants.length > 1 ? ` variant ${cwLetter(vi)}` : ""} has an empty email body.` });
    });
    if (i === 0 && !W.isSub && !s.variants.some((v) => (v.subject || "").trim())) out.push({ i, vi: 0, msg: "The first email needs a subject line." });
  });
  if (!W.steps.some((s) => s.type === "email")) out.push({ i: 0, vi: 0, msg: "Add at least one email step." });
  return out;
}
function cwStepValid(W, n) {
  const c = W.c;
  if (n === 1) return W.isSub ? cwCondValid(c.sub_condition) : (c.lead_counts || {}).total > 0;
  if (n === 2) return cwSeqProblems(W).length === 0;
  if (n === 3) return (c.mailboxes || []).length > 0 && ((c.schedule_effective || {}).days || []).length > 0;
  return true;
}
function cwReachable(W, n) { for (let k = 1; k < n; k++) if (!cwStepValid(W, k)) return false; return true; }

function cwDraw(W) {
  const v = W.view;
  const labels = cwLabels(W);
  $("[data-stepper]", v).innerHTML = labels.map((l, i) => {
    const n = i + 1, cur = n === W.step, reach = cwReachable(W, n), done = !cur && cwStepValid(W, n) && reach;
    return `${i ? '<span class="bar"></span>' : ""}<div class="st ${cur ? "cur" : ""} ${done ? "done" : ""} ${!reach && !cur ? "locked" : ""}" data-go="${n}" title="${!reach && !cur ? "Complete the previous steps first" : ""}"><span class="n">${done ? "✓" : n}</span>${esc(l)}</div>`;
  }).join("");
  $$("[data-go]", v).forEach((el) => (el.onclick = () => { const n = +el.dataset.go; if (cwReachable(W, n)) cwGoStep(W, n); }));
  $("[data-gear]", v).classList.toggle("hidden", W.step < 2);
  $("[data-abc]", v).classList.toggle("hidden", W.step !== 2);
  $("[data-savestate]", v).classList.toggle("hidden", W.step !== 2);
  cwSaveLabel(W);
  const body = $("[data-body]", v);
  body.scrollTop = 0;
  if (W.step === 1) (W.isSub ? cwRenderCondition : cwRenderImport)(W, body);
  else if (W.step === 2) cwRenderSeq(W, body);
  else if (W.step === 3) cwRenderSetup(W, body);
  else cwRenderReview(W, body);
  cwFoot(W);
}

async function cwGoStep(W, n) {
  if (W.step === 2 && W.dirty) await cwSaveSteps(W);
  if (n !== 2) { try { W.c = await GET(`/api/campaigns/${W.id}`); } catch (e) { /* keep */ } }
  W.step = n;
  history.replaceState(null, "", `#/campaign/${W.id}/edit?step=${n}`);
  cwDraw(W);
}

function cwFoot(W) {
  const f = $("[data-foot]", W.view);
  if (!f) return;
  const valid = cwStepValid(W, W.step);
  const notes = {
    1: W.isSub ? "Choose which leads enter this subsequence." : `${fmtNum((W.c.lead_counts || {}).total || 0)} lead(s) in this campaign.${valid ? "" : " Import at least one lead to continue."}`,
    2: "",
    3: valid ? "Sender accounts and schedule are set." : "Select at least one sender account and a sending day.",
    4: "Emails are sent only while Email Outreach Ultimator is open (it can run minimised).",
  };
  let note = notes[W.step];
  if (W.step === 2) {
    const p = cwSeqProblems(W);
    note = p.length ? `<span style="color:var(--red)">${esc(p[0].msg)}</span> <a data-review style="cursor:pointer">Review</a>` : `${W.steps.length} step(s) in this sequence.`;
  }
  let main;
  if (W.step < 4) main = `<button class="btn btn-primary" data-next ${valid ? "" : "disabled"}>Save &amp; Next ${icon("chevronr")}</button>`;
  else if (W.c.status === "draft") main = `<button class="btn btn-primary" data-launch>${icon("send")}${W.isSub ? "Activate Subsequence" : "Launch Campaign"}</button>`;
  else if (W.c.status === "active") main = `<button class="btn btn-primary" data-close>${icon("check")}Save &amp; Close</button>`;
  else main = `<button class="btn" data-close>Save &amp; Close</button><button class="btn btn-primary" data-launch>${icon("play")}Resume ${W.isSub ? "Subsequence" : "Campaign"}</button>`;
  f.innerHTML = `<span class="small muted grow">${note}</span>${W.step > 1 ? `<button class="btn" data-prev>${icon("back")}Back</button>` : ""}${main}`;
  const pv = $("[data-prev]", f); if (pv) pv.onclick = () => cwGoStep(W, W.step - 1);
  const nx = $("[data-next]", f); if (nx) nx.onclick = () => cwGoStep(W, W.step + 1);
  const rv = $("[data-review]", f); if (rv) rv.onclick = () => cwEmptyBodyModal(W);
  const cl = $("[data-close]", f); if (cl) cl.onclick = () => navigate(W.isSub ? `#/campaign/${W.c.parent_id}/subsequence` : `#/campaign/${W.id}/performance`);
  const ln = $("[data-launch]", f);
  if (ln) ln.onclick = async () => {
    ln.disabled = true;
    const r = await act(() => POST(`/api/campaigns/${W.id}/action`, { action: W.c.status === "draft" ? "launch" : "resume" }),
      W.c.status === "draft" ? (W.isSub ? "Subsequence activated" : "Campaign launched") : "Resumed");
    ln.disabled = false;
    if (r) navigate(W.isSub ? `#/campaign/${W.c.parent_id}/subsequence` : `#/campaign/${W.id}/performance`);
  };
}

function cwEmptyBodyModal(W) {
  const p = cwSeqProblems(W);
  if (!p.length) return;
  const m = modal({
    title: "Empty Email Body", width: 480,
    body: `<div class="info red">${icon("bounce")}<div>${p.map((x) => esc(x.msg)).join("<br>")}</div></div>`,
    footer: `<button class="btn" data-x>Close</button><button class="btn btn-primary" data-rev>Review Campaign</button>`,
    onOpen: (el) => { $("[data-rev]", el).onclick = () => { m.close(); W.sel = p[0].i; W.vsel = p[0].vi; if (W.step !== 2) cwGoStep(W, 2); else { cwDrawLeft(W); cwDrawRight(W); } }; },
  });
}

/* ------------------------------------------------------------------ auto-save */
function cwMarkDirty(W) {
  if (!W.dirty) W.countdown = 30;
  W.dirty = true;
  cwSaveLabel(W);
  cwFoot(W);
}
function cwSaveLabel(W) {
  const b = $("[data-savestate]", W.view);
  if (!b) return;
  if (W.saving) b.innerHTML = `<span class="spinner" style="width:14px;height:14px"></span>Saving…`;
  else if (W.dirty) b.innerHTML = `${icon("refresh")}Save Changes (Auto-saving in ${W.countdown}s)`;
  else b.innerHTML = `<span style="color:var(--green);display:inline-flex">${icon("check")}</span>All changes saved`;
}
function cwTick(W) {
  if (!W.dirty || W.saving) return;
  W.countdown -= 1;
  if (W.countdown <= 0) cwSaveSteps(W);
  else cwSaveLabel(W);
}
async function cwSaveSteps(W, manual) {
  if (W.saving) return;
  if (!W.dirty && !manual) return;
  W.saving = true; W.dirty = false; cwSaveLabel(W);
  const payload = W.steps.map((s) => ({ id: s.id, type: s.type, wait_days: Math.max(0, parseInt(s.wait_days, 10) || 0), title: s.title, description: s.description, variants: s.variants }));
  try {
    const res = await PUT(`/api/campaigns/${W.id}/steps`, { steps: payload });
    res.forEach((r, i) => { if (W.steps[i]) W.steps[i].id = r.id; });
    W.c.steps = res;
    if (manual) toast("Sequence saved", "ok");
  } catch (e) {
    W.dirty = true; W.countdown = 30;
    toast("Could not save the sequence: " + e.message, "error");
  } finally {
    W.saving = false;
    if (document.body.contains(W.view)) { cwSaveLabel(W); cwDraw2Header(W); }
  }
}
function cwDraw2Header(W) {
  /* refresh stepper ticks after save without re-rendering the editor */
  const v = W.view, st = $("[data-stepper]", v);
  if (!st) return;
  $$("[data-go]", st).forEach((el) => {
    const n = +el.dataset.go, cur = n === W.step, reach = cwReachable(W, n), done = !cur && cwStepValid(W, n) && reach;
    el.classList.toggle("done", done); el.classList.toggle("locked", !reach && !cur);
    $(".n", el).textContent = done ? "✓" : n;
  });
}

/* ================================================================== step 1: import leads */
function cwRenderImport(W, body) {
  const n = (W.c.lead_counts || {}).total || 0;
  body.innerHTML = `<div class="col gap-16" style="max-width:1000px;margin:0 auto">
    <div class="card">
      <div class="card-h"><div class="col gap-4 grow"><h3>Easily add or update Leads/Contacts</h3><div class="small muted">How would you like to get contacts into your list?</div></div>
        <span class="chip ${n ? "green" : ""}">${icon("users")}${fmtNum(n)} lead${n === 1 ? "" : "s"} in this campaign</span></div>
      <div class="card-b" data-imp></div>
    </div>
    <div class="card"><div class="card-h"><h3>Add a single lead</h3></div><div class="card-b">
      <div class="grid g4"><input class="input" data-le placeholder="Email *"><input class="input" data-lf placeholder="First name"><input class="input" data-ll placeholder="Last name"><input class="input" data-lc placeholder="Company"></div>
      <div class="row mt-12"><button class="btn" data-addlead>${icon("plus")}Add Lead</button></div></div></div>
    <div class="card" data-verif></div>
  </div>`;
  cwDrawImportArea(W);
  $("[data-addlead]", body).onclick = async () => {
    const email = $("[data-le]", body).value.trim();
    if (!email) { toast("Enter an email address", "error"); return; }
    const r = await act(() => POST(`/api/campaigns/${W.id}/leads/add`, { email, first_name: $("[data-lf]", body).value.trim(), last_name: $("[data-ll]", body).value.trim(), company: $("[data-lc]", body).value.trim() }), "Lead added");
    if (r) { W.c = await GET(`/api/campaigns/${W.id}`); cwDraw(W); }
  };
  cwDrawVerification(W, $("[data-verif]", body));
}

function cwDrawImportArea(W) {
  const area = $("[data-imp]", W.view);
  if (!area) return;
  const res = W.lastImport;
  const resHTML = res ? `<div class="info ${res.added ? "" : "warn"} mb-16">${icon(res.added ? "check" : "info")}<div><b>Imported ${fmtNum(res.added)} lead${res.added === 1 ? "" : "s"}.</b>
    ${res.duplicates ? ` ${fmtNum(res.duplicates)} duplicate(s) skipped.` : ""}${res.invalid ? ` ${fmtNum(res.invalid)} invalid email(s) skipped.` : ""}${res.blocked ? ` ${fmtNum(res.blocked)} previously unsubscribed lead(s) added as blocked.` : ""}
    Email verification and provider detection run in the background.</div></div>` : "";
  if (!W.parsed) {
    area.innerHTML = `${resHTML}<div class="drop" data-drop>${icon("upload")}<div class="bold mt-8">Upload CSV</div>
      <div class="small muted">Click to choose a file or drag &amp; drop it here. The first row must contain column names.</div></div>`;
    const drop = $("[data-drop]", area);
    const use = async (file) => {
      if (!file) return;
      if (!/\.(csv|txt|tsv)$/i.test(file.name)) { toast("Please choose a .csv file", "error"); return; }
      const text = await readFileText(file);
      const p = await act(() => POST("/api/csv/parse", { text }));
      if (!p) return;
      W.parsed = p; W.csvText = text; W.fileName = file.name; W.mapping = { ...p.mapping };
      cwDrawImportArea(W);
    };
    drop.onclick = async () => use(await pickFile(".csv,.txt,.tsv,text/csv"));
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); use(e.dataTransfer.files[0]); };
    return;
  }
  const p = W.parsed;
  const sample = (i) => p.preview.map((r) => r[i]).filter((x) => x && x.trim()).slice(0, 3).join(", ");
  area.innerHTML = `${resHTML}<div class="row mb-12"><span class="chip dark">${icon("note")}${esc(W.fileName)}</span><span class="muted small">${fmtNum(p.rows)} row(s) · ${p.headers.length} column(s)</span><span class="grow"></span>
      <button class="btn btn-sm btn-ghost" data-cancel>${icon("x")}Choose another file</button></div>
    <div class="label mb-8">Map your columns</div>
    <div class="table-wrap card" style="box-shadow:none"><table class="table"><thead><tr><th>Column in your file</th><th style="width:220px">Import as</th><th>Variable</th><th>Sample values</th></tr></thead>
    <tbody>${p.headers.map((h, i) => `<tr><td class="bold">${esc(h)}</td><td><select class="select sm" data-map="${i}">${opts(CW_MAP_OPTS, W.mapping[h])}</select></td>
      <td class="mono" data-var="${i}"></td><td class="small muted ellipsis" style="max-width:320px">${esc(sample(i)) || "—"}</td></tr>`).join("")}</tbody></table></div>
    <div class="small mt-8" data-maperr></div>
    <div class="row mt-16"><span class="grow"></span><button class="btn btn-primary" data-import>${icon("upload")}Import ${fmtNum(p.rows)} lead${p.rows === 1 ? "" : "s"}</button></div>`;
  const check = () => {
    p.headers.forEach((h, i) => {
      const t = W.mapping[h];
      $(`[data-var="${i}"]`, area).textContent = t === "skip" ? "—" : `{{${t === "custom" ? cwVarKey(h) : t}}}`;
    });
    const vals = Object.values(W.mapping), errs = [];
    const emails = vals.filter((v) => v === "email").length;
    if (emails === 0) errs.push("Map one column to Email.");
    if (emails > 1) errs.push("Only one column can be mapped to Email.");
    ["first_name", "last_name", "company", "linkedin", "website"].forEach((k) => { if (vals.filter((v) => v === k).length > 1) errs.push(`Only one column can be mapped to ${cap(k)}.`); });
    $("[data-maperr]", area).innerHTML = errs.length ? `<span style="color:var(--red)">${errs.map(esc).join(" ")}</span>` : `<span class="muted">Custom columns become variables you can use in your emails, e.g. {{${cwVarKey(p.headers.find((h) => W.mapping[h] === "custom") || "niche")}}}.</span>`;
    $("[data-import]", area).disabled = errs.length > 0;
  };
  $$("[data-map]", area).forEach((s) => (s.onchange = () => { W.mapping[p.headers[+s.dataset.map]] = s.value; check(); }));
  $("[data-cancel]", area).onclick = () => { W.parsed = null; cwDrawImportArea(W); };
  $("[data-import]", area).onclick = async (e) => {
    e.currentTarget.disabled = true;
    e.currentTarget.innerHTML = `<span class="spinner" style="width:14px;height:14px"></span>Importing…`;
    const r = await act(() => POST(`/api/campaigns/${W.id}/leads/import`, { text: W.csvText, mapping: W.mapping }));
    if (!r) { check(); e.currentTarget.innerHTML = `${icon("upload")}Import`; return; }
    W.lastImport = r; W.parsed = null; W.csvText = "";
    W.c = await GET(`/api/campaigns/${W.id}`);
    cwDraw(W);
    setTimeout(() => { const el = $("[data-verif]", W.view); if (el && W.step === 1) cwDrawVerification(W, el); }, 4000);
  };
  check();
}

async function cwDrawVerification(W, el) {
  if (!el) return;
  if (!((W.c.lead_counts || {}).total)) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.innerHTML = `<div class="card-h"><h3>Email Verification Result</h3><button class="btn btn-sm" data-vref>${icon("refresh")}Refresh</button></div><div class="card-b">${loadingHTML("Checking…")}</div>`;
  $("[data-vref]", el).onclick = () => cwDrawVerification(W, el);
  try {
    const v = await GET(`/api/campaigns/${W.id}/verification`);
    $(".card-b", el).innerHTML = campVerificationHTML(v);
  } catch (e) { $(".card-b", el).innerHTML = `<span class="muted">${esc(e.message)}</span>`; }
}

/* ================================================================== step 1 (subsequence): lead condition */
function cwRenderCondition(W, body) {
  const cond = Object.assign({ type: "category", categories: [], text: "", delay_days: 0 }, W.c.sub_condition || {});
  body.innerHTML = `<div class="col gap-16" style="max-width:860px;margin:0 auto">
    <div class="info dark">${icon("zap")}<div><b>Automate scenarios using your leads' behaviour.</b> Leads from <b>${esc((W.c.parent || {}).name || "the parent campaign")}</b> that meet this condition are added to this subsequence automatically — e.g. auto-handle “Out of Office” or “Not Interested” replies.</div></div>
    <div class="card"><div class="card-h"><h3>Lead Condition</h3></div><div class="card-b">
      <div class="field"><label>Choose condition</label><select class="select" data-ct>${opts(CW_COND_OPTS, cond.type)}</select></div>
      <div data-cbody></div>
      <div class="field" style="margin-bottom:0"><label>Add Delay</label><div class="row"><input class="input" type="number" min="0" style="width:110px" data-delay value="${esc(cond.delay_days || 0)}"><span class="muted small">Add leads to the subsequence after this delay (in days)</span></div></div>
    </div></div>
  </div>`;
  const save = debounce(async () => {
    const r = await act(() => PUT(`/api/campaigns/${W.id}`, { sub_condition: cond }));
    if (r) { W.c = r; cwFoot(W); cwDraw2Header(W); }
  }, 400);
  const drawBody = () => {
    const cb = $("[data-cbody]", body);
    if (cond.type === "category") {
      cb.innerHTML = `<div class="field"><label>Add a lead is marked as</label><div class="cw-catpick">${S.meta.categories.map((c) => `<label class="${cond.categories.includes(c) ? "on" : ""}"><input type="checkbox" value="${esc(c)}" ${cond.categories.includes(c) ? "checked" : ""}>${esc(c)}</label>`).join("")}</div>
        <div class="hint">When a lead in the parent campaign gets one of these categories (by AI, by rules or by you), it enters this subsequence.</div></div>`;
      $$("input", cb).forEach((i) => (i.onchange = () => {
        cond.categories = $$("input", cb).filter((x) => x.checked).map((x) => x.value);
        i.parentNode.classList.toggle("on", i.checked); save(); cwLocalFoot();
      }));
    } else if (cond.type === "text") {
      cb.innerHTML = `<div class="field"><label>Reply text contains</label><input class="input" data-txt value="${esc(cond.text || "")}" placeholder="e.g. pricing, next quarter, send more info">
        <div class="hint">Comma-separated keywords. A reply containing any of them (case-insensitive) adds the lead.</div></div>`;
      $("[data-txt]", cb).oninput = (e) => { cond.text = e.target.value; save(); cwLocalFoot(); };
    } else if (cond.type === "reengage") {
      cb.innerHTML = `<div class="info mb-16">${icon("refresh")}<div>Leads that finish every step of the parent sequence without replying are re-engaged here after the delay.</div></div>`;
    } else {
      cb.innerHTML = `<div class="info mb-16">${icon("bounce")}<div>Leads whose email bounces in the parent campaign are added here (e.g. to try a different address or channel).</div></div>`;
    }
  };
  const cwLocalFoot = () => { W.c.sub_condition = cond; cwFoot(W); cwDraw2Header(W); };
  $("[data-ct]", body).onchange = (e) => { cond.type = e.target.value; drawBody(); save(); cwLocalFoot(); };
  $("[data-delay]", body).oninput = (e) => { cond.delay_days = Math.max(0, +e.target.value || 0); save(); };
  drawBody();
}

/* ================================================================== step 2: sequences */
function cwRenderSeq(W, body) {
  if (W.sel >= W.steps.length) W.sel = 0;
  body.innerHTML = `<div class="cw-seq"><div class="cw-seq-left" data-left></div><div class="grow card" data-right style="min-width:0"></div></div>`;
  cwDrawLeft(W);
  cwDrawRight(W);
}

function cwDrawLeft(W) {
  const L = $("[data-left]", W.view);
  if (!L) return;
  L.innerHTML = W.steps.map((s, i) => {
    const wait = i > 0 ? `<div class="cw-wait"><span>Wait for</span><input class="input sm" type="number" min="0" value="${esc(s.wait_days)}" data-wait="${i}"><span>days then</span></div>` : "";
    const isSel = i === W.sel;
    let inner;
    if (s.type === "email") {
      inner = s.variants.map((v, vi) => `<div class="cw-var ${isSel && vi === W.vsel ? "sel" : ""}" data-v="${i}:${vi}">
          ${s.variants.length > 1 ? `<span class="chip ${isSel && vi === W.vsel ? "red" : "outline"}">${cwLetter(vi)}</span>` : `<span style="color:var(--muted)">${icon("mail")}</span>`}
          <div class="grow" style="min-width:0"><div class="tiny muted">Email</div><div class="ellipsis small"><span class="muted">Subject:</span> ${esc((v.subject || "").trim()) || "----"}</div></div></div>`).join("")
        + `<div class="cw-var" data-addvar="${i}" style="color:var(--red);font-weight:600">${icon("plus")}Add Variant</div>`;
    } else {
      inner = `<div class="cw-var ${isSel ? "sel" : ""}" data-v="${i}:0"><span style="color:var(--muted)">${icon("task")}</span><div class="grow" style="min-width:0"><div class="tiny muted">Task</div><div class="ellipsis small">${esc(s.title) || "Untitled task"}</div></div></div>`;
    }
    return `${wait}<div class="cw-step ${isSel ? "sel" : ""}"><div class="cw-step-h">${icon(s.type === "email" ? "mail" : "hand")}<span class="grow">${s.type === "email" ? "Email follow up" : "Manual follow up"}</span>
      <span class="chip outline">Step ${i + 1}</span><button class="icon-btn sm" data-del="${i}" title="Delete step">${icon("trash")}</button></div>${inner}</div>`;
  }).join("") + `<div class="cw-wait"><button class="btn btn-sm" data-add>${icon("plus")}Add step</button></div>`;
  $$("[data-v]", L).forEach((el) => (el.onclick = () => {
    const [i, vi] = el.dataset.v.split(":").map(Number);
    if (i === W.sel && vi === W.vsel) return;
    W.sel = i; W.vsel = vi; cwDrawLeft(W); cwDrawRight(W);
  }));
  $$("[data-wait]", L).forEach((inp) => (inp.oninput = () => { W.steps[+inp.dataset.wait].wait_days = Math.max(0, parseInt(inp.value, 10) || 0); cwMarkDirty(W); }));
  $$("[data-addvar]", L).forEach((el) => (el.onclick = () => {
    const i = +el.dataset.addvar, s = W.steps[i];
    if (s.variants.length >= 10) { toast("Up to 10 variants per step", "error"); return; }
    s.variants.push({ subject: "", body: "" });
    W.sel = i; W.vsel = s.variants.length - 1; cwMarkDirty(W); cwDrawLeft(W); cwDrawRight(W);
  }));
  $$("[data-del]", L).forEach((b) => (b.onclick = async () => {
    const i = +b.dataset.del;
    const ok = await confirmDialog({ title: "Delete Sequence", message: "Deleting this sequence will permanently remove its data from everywhere. Type DELETE to confirm.", typeToConfirm: "DELETE", confirmText: "Confirm", danger: true });
    if (!ok) return;
    W.steps.splice(i, 1);
    if (!W.steps.length) W.steps.push({ type: "email", wait_days: 0, title: "", description: "", variants: [{ subject: "", body: "" }] });
    W.steps[0].wait_days = 0;
    W.sel = Math.min(W.sel, W.steps.length - 1); W.vsel = 0;
    cwMarkDirty(W); cwDrawLeft(W); cwDrawRight(W);
    cwSaveSteps(W);
  }));
  $("[data-add]", L).onclick = (e) => menu(e.currentTarget, [
    { label: "Email", icon: "mail", onClick: () => cwAddStep(W, "email") },
    { label: "Manual Step", icon: "hand", onClick: () => cwAddStep(W, "manual") },
  ], { align: "left" });
}

function cwAddStep(W, type) {
  W.steps.push({ type, wait_days: W.steps.length ? 1 : 0, title: "", description: "", variants: [{ subject: "", body: "" }] });
  W.sel = W.steps.length - 1; W.vsel = 0;
  cwMarkDirty(W); cwDrawLeft(W); cwDrawRight(W);
}

function cwDrawRight(W) {
  const R = $("[data-right]", W.view);
  if (!R) return;
  const i = W.sel, s = W.steps[i];
  if (!s) { R.innerHTML = emptyState({ icon: "mail", title: "Add a step", text: "Use “Add step” on the left." }); return; }
  if (s.type === "manual") {
    R.innerHTML = `<div class="card-h"><h3>Stage ${i + 1}: Manual Step</h3></div>
      <div class="card-b col gap-12">
        <div class="info">${icon("task")}<div>Manual steps don't send an email. When a lead reaches this step a task is created for you (and the “Manual Step Reached” webhook fires), then the sequence continues.</div></div>
        <div class="field" style="margin:0"><label>Title</label><input class="input" data-title value="${esc(s.title)}" placeholder="e.g. Connect on LinkedIn"></div>
        <div class="field" style="margin:0"><label>Task Description</label><div data-ed></div></div>
      </div>`;
    $("[data-title]", R).oninput = (e) => { s.title = e.target.value; cwMarkDirty(W); const t = $(`[data-v="${i}:0"] .ellipsis`, W.view); if (t) t.textContent = s.title || "Untitled task"; };
    Editor($("[data-ed]", R), { value: s.description, minimal: true, height: 160, placeholder: "Describe what to do for this lead…", onChange: (h) => { s.description = h; cwMarkDirty(W); } });
    return;
  }
  if (W.vsel >= s.variants.length) W.vsel = 0;
  const vi = W.vsel, v = s.variants[vi];
  const vars = defaultVariables(W.c.field_names || []);
  R.innerHTML = `<div class="card-h"><h3>Stage ${i + 1}: Email</h3>
      ${s.variants.length > 1 ? `<div class="seg">${s.variants.map((x, k) => `<button class="${k === vi ? "on" : ""}" data-vt="${k}">Variant ${cwLetter(k)}</button>`).join("")}</div>` : ""}
      <button class="btn btn-sm" data-prev>${icon("eye")}Preview</button></div>
    <div class="card-b col gap-12">
      ${i > 0 ? `<div class="info">${icon("info")}<div>Leave this subject line empty if you'd like this email to be a 'reply' (same thread) to the lead's response. Else add your subject line to create a new thread.</div></div>` : ""}
      <div class="field" style="margin:0"><label>Subject</label><div class="row"><input class="input" data-subj value="${esc(v.subject)}" placeholder="${i > 0 ? "Leave empty to reply in the same thread" : "Your subject line"}">
        <button class="btn" data-vars>${icon("braces")}Variables</button></div></div>
      ${s.variants.length > 1 ? `<div class="row"><span class="small muted">Editing variant ${cwLetter(vi)} of ${s.variants.length}. Variants are distributed by the campaign's ${(W.c.settings || {}).variant_mode === "random" ? "randomized" : "pattern-based"} mode.</span><span class="grow"></span><button class="btn btn-xs btn-danger" data-delvar>${icon("trash")}Delete variant ${cwLetter(vi)}</button></div>` : ""}
      <div data-ed></div>
    </div>`;
  const subj = $("[data-subj]", R);
  subj.oninput = () => {
    v.subject = subj.value; cwMarkDirty(W);
    const t = $(`[data-v="${i}:${vi}"] .ellipsis`, W.view);
    if (t) t.innerHTML = `<span class="muted">Subject:</span> ${esc(v.subject.trim()) || "----"}`;
  };
  $("[data-vars]", R).onclick = (e) => menu(e.currentTarget, vars.map((x) => ({
    label: `${x.label}  {{${x.value}}}`, onClick: () => {
      const tok = `{{${x.value}}}`, a = subj.selectionStart ?? subj.value.length, b = subj.selectionEnd ?? a;
      subj.value = subj.value.slice(0, a) + tok + subj.value.slice(b);
      subj.focus(); subj.setSelectionRange(a + tok.length, a + tok.length); subj.oninput();
    },
  })));
  $$("[data-vt]", R).forEach((b) => (b.onclick = () => { W.vsel = +b.dataset.vt; cwDrawLeft(W); cwDrawRight(W); }));
  const dv = $("[data-delvar]", R);
  if (dv) dv.onclick = async () => {
    const ok = await confirmDialog({ title: `Delete Variant ${cwLetter(vi)}`, message: "Deleting this variant will permanently remove its content. Type DELETE to confirm.", typeToConfirm: "DELETE", confirmText: "Confirm", danger: true });
    if (!ok) return;
    s.variants.splice(vi, 1); W.vsel = 0; cwMarkDirty(W); cwDrawLeft(W); cwDrawRight(W);
  };
  $("[data-prev]", R).onclick = () => cwOpenPreview(W, i, v);
  Editor($("[data-ed]", R), {
    value: v.body, templates: true, variables: vars, height: 260,
    placeholder: i > 0 ? "Write your follow-up…" : "Hi {{first_name}}, …",
    footer: "Type <b>%signature%</b> to insert your email account's signature where you want it added or it will be added at the end of the email by default. Use <b>{option one|option two}</b> for spintax.",
    getSubject: () => v.subject,
    onChange: (h) => { v.body = h; cwMarkDirty(W); },
    onTemplate: (t) => { if (t.subject && !(v.subject || "").trim()) { v.subject = t.subject; subj.value = t.subject; subj.oninput(); } v.body = t.body; cwMarkDirty(W); },
  });
}

/* ------------------------------------------------------------------ preview drawer */
async function cwOpenPreview(W, stepIndex, variant) {
  let leads = [];
  try { leads = (await GET(`/api/campaigns/${W.id}/leads?limit=200`)).rows; } catch (e) { /* none */ }
  const mbs = (W.c.mailboxes && W.c.mailboxes.length) ? W.c.mailboxes : await loadMailboxes(true);
  drawer({
    title: "Sequence Preview", width: 640,
    body: `<div class="col gap-12">
      <div class="field" style="margin:0"><label>Select a Lead</label><select class="select" data-lead><option value="">Sample lead (Jane Doe, Example Co)</option>${leads.map((l) => `<option value="${l.id}">${esc([l.first_name, l.last_name].filter(Boolean).join(" ") || l.email)} — ${esc(l.email)}</option>`).join("")}</select></div>
      <div class="field" style="margin:0"><label>…or add an email address</label><div class="row"><input class="input" data-pemail placeholder="name@company.com"><button class="btn" data-go>Preview</button></div></div>
      ${mbs.length > 1 ? `<div class="field" style="margin:0"><label>Send from</label><select class="select" data-mb>${opts(mbs.map((m) => ({ value: m.id, label: `${m.name || ""} <${m.email}>` })))}</select></div>` : ""}
      <div class="card" data-out>${loadingHTML("Rendering…")}</div>
      <div class="card pad"><div class="label mb-8">Send Test Email</div>
        <div class="row"><input class="input" data-to placeholder="you@yourdomain.com" value="${esc((S.settings || {}).user_email || "")}"><button class="btn btn-primary" data-send>${icon("send")}Send Test Email</button></div>
        <div class="hint small muted mt-8">${mbs.length ? "Sent through your sender account with “[TEST]” in the subject." : "Connect a sender account first to send test emails."}</div></div>
    </div>`,
    footer: false,
    onOpen: (el) => {
      const mbSel = () => { const s = $("[data-mb]", el); return s ? +s.value : (mbs[0] || {}).id; };
      const payload = () => {
        const b = { variant, step_index: stepIndex, mailbox_id: mbSel() };
        const lid = $("[data-lead]", el).value, em = $("[data-pemail]", el).value.trim();
        if (em) b.email = em; else if (lid) b.lead_id = +lid;
        return b;
      };
      const show = async () => {
        const out = $("[data-out]", el);
        out.innerHTML = loadingHTML("Rendering…");
        try {
          const r = await POST(`/api/campaigns/${W.id}/preview`, payload());
          out.innerHTML = `<div class="card-b" style="border-bottom:1px solid var(--line)"><div class="kv"><span class="k">From</span><span>${esc(r.from || "—")}</span><span class="k">To</span><span>${esc(r.lead.email || "")}</span>
            <span class="k">Subject</span><span class="bold">${esc(r.subject)}</span></div></div>
            <div class="card-b">${r.plain != null ? `<div class="chip amber mb-8">Plain-text mode</div><pre style="white-space:pre-wrap;font:13px/1.5 inherit;margin:0">${esc(r.plain)}</pre>` : `<div class="email-render">${r.body}</div>`}</div>`;
        } catch (e) { out.innerHTML = `<div class="card-b" style="color:var(--red)">${esc(e.message)}</div>`; }
      };
      $("[data-lead]", el).onchange = () => { $("[data-pemail]", el).value = ""; show(); };
      $("[data-go]", el).onclick = show;
      $("[data-pemail]", el).onkeydown = (e) => { if (e.key === "Enter") show(); };
      const ms = $("[data-mb]", el); if (ms) ms.onchange = show;
      $("[data-send]", el).onclick = async (e) => {
        const to = $("[data-to]", el).value.trim();
        if (!to) { toast("Enter a recipient address", "error"); return; }
        const btn = e.currentTarget; btn.disabled = true;
        const r = await act(() => POST(`/api/campaigns/${W.id}/test-email`, { ...payload(), to }));
        btn.disabled = false;
        if (r) toast(`Test email sent from ${esc(r.from)} to ${esc(to)}`, "ok");
      };
      show();
    },
  });
}

/* ================================================================== step 3: setup */
function cwRenderSetup(W, body) {
  const c = W.c, st = c.settings || {}, s = c.schedule_effective || {};
  const own = (c.mailbox_ids || []).length;
  const n = (c.mailboxes || []).length;
  const schedInherited = W.isSub && !((c.schedule || {}).days);
  body.innerHTML = `<div class="col gap-16" style="max-width:920px;margin:0 auto">
    <div class="card">
      <div class="cw-setrow"><div class="cw-ok ${n ? "on" : ""}">${icon("check")}</div>
        <div class="grow"><div class="bold">Sender Accounts</div><div class="small muted">Who is sending this campaign?</div>
          ${W.isSub && !own && n ? `<div class="tiny muted mt-4">Using the parent campaign's sender accounts.</div>` : ""}</div>
        <span class="chip ${n ? "green" : "outline"}">${icon("accounts")}${n} Sender Account${n === 1 ? "" : "s"}</span>
        <button class="btn" data-acc>${icon("edit")}Edit Accounts</button></div>
      <div class="cw-setrow"><div class="cw-ok ${(s.days || []).length ? "on" : ""}">${icon("check")}</div>
        <div class="grow"><div class="bold">Schedule Campaign</div><div class="small muted">Email will be triggered based on time chosen here</div>
          <div class="small mt-4">${cwSchedSummary(s)}${schedInherited ? ` <span class="chip outline">Inherited from parent</span>` : ""}</div></div>
        <button class="btn" data-sched>${icon("calendar")}Schedule Settings</button></div>
      <div class="cw-setrow"><div class="cw-ok on">${icon("check")}</div>
        <div class="grow"><div class="bold">Campaign Settings</div><div class="small muted">Stop rules, tracking, deliverability, AI categorisation and more</div></div>
        <span class="chip dark">${esc(cwPriorityLabel(st))}</span>
        <button class="btn" data-set>${icon("settings")}Modify Settings</button></div>
    </div>
    ${n ? `<div class="card"><div class="card-h"><h3>Selected sender accounts</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Name &amp; Email</th><th class="num">Daily Limit</th><th class="num">Min. Time Gap</th><th>Status</th></tr></thead>
      <tbody>${c.mailboxes.map((m) => `<tr><td><div class="bold">${esc(m.name || "")}</div><div class="small muted">${esc(m.email)}</div></td><td class="num">${fmtNum(m.sent_today)} / ${fmtNum(m.daily_limit)}</td><td class="num">${fmtNum(m.min_gap)} min</td><td>${statusChip(m.status || "active")}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
  </div>`;
  const refresh = (nc) => { W.c = nc; cwDraw(W); };
  $("[data-acc]", body).onclick = () => openCampaignSettings(W.c, "accounts", refresh);
  $("[data-sched]", body).onclick = () => openScheduleModal(W.c, refresh);
  $("[data-set]", body).onclick = () => openCampaignSettings(W.c, "general", refresh);
}

/* ================================================================== step 4: final review */
async function cwRenderReview(W, body) {
  body.innerHTML = loadingHTML("Checking your campaign…");
  let probs = [];
  try {
    if (W.dirty) await cwSaveSteps(W);
    probs = (await GET(`/api/campaigns/${W.id}/validate`)).problems;
  } catch (e) { probs = [e.message]; }
  const c = W.c, st = c.settings || {}, s = c.schedule_effective || {}, lc = c.lead_counts || {};
  const cond = c.sub_condition || {};
  const yes = (b) => (b ? `<span class="chip green">On</span>` : `<span class="chip">Off</span>`);
  const stopOn = { reply: "Replies to a message", click: "Clicks on a link", open: "Opens an email" }[st.stop_on] || "Replies";
  body.innerHTML = `<div class="col gap-16" style="max-width:1000px;margin:0 auto">
    ${probs.length ? `<div class="info red">${icon("bounce")}<div><b>Fix these before launching:</b><br>${probs.map(esc).join("<br>")}</div></div>`
      : `<div class="info" style="background:var(--green-50);color:#166534;border-color:#c8f1d6">${icon("check")}<div><b>Everything looks good.</b> ${W.c.status === "draft" ? `Click “${W.isSub ? "Activate Subsequence" : "Launch Campaign"}” to start.` : "Your changes are saved."} Emails are sent only while the app is open.</div></div>`}
    <div class="grid g2">
      <div class="card"><div class="card-h"><h3>${W.isSub ? "Lead Condition" : "Leads"}</h3><a class="btn btn-sm btn-ghost" data-gostep="1">${icon("edit")}Edit</a></div><div class="card-b">
        ${W.isSub ? `<dl class="cw-review" style="margin:0"><dt>Condition</dt><dd>${esc((CW_COND_OPTS.find((o) => o.value === cond.type) || {}).label || "—")}</dd>
          ${cond.type === "category" ? `<dt>Categories</dt><dd>${(cond.categories || []).map(catChip).join(" ") || "—"}</dd>` : ""}
          ${cond.type === "text" ? `<dt>Text contains</dt><dd>${esc(cond.text || "—")}</dd>` : ""}
          <dt>Delay</dt><dd>${fmtNum(cond.delay_days || 0)} day(s)</dd><dt>Leads already added</dt><dd>${fmtNum(lc.total || 0)}</dd></dl>`
        : `<div class="row gap-24"><div><div class="kpi" style="padding:0"><div class="v">${fmtNum(lc.total || 0)}</div><div class="s">Total leads</div></div></div>
          <div><div class="kpi" style="padding:0"><div class="v">${fmtNum(lc.unique || 0)}</div><div class="s">Unique emails</div></div></div>
          <div><div class="kpi" style="padding:0"><div class="v">${fmtNum(lc.blocked || 0)}</div><div class="s">Blocked</div></div></div></div>`}
      </div></div>
      <div class="card"><div class="card-h"><h3>Sender Accounts &amp; Schedule</h3><a class="btn btn-sm btn-ghost" data-gostep="3">${icon("edit")}Edit</a></div><div class="card-b">
        <dl class="cw-review" style="margin:0"><dt>Sender accounts (${(c.mailboxes || []).length})</dt><dd>${(c.mailboxes || []).map((m) => `<span class="chip outline">${esc(m.email)}</span>`).join(" ") || "—"}</dd>
        <dt>Schedule</dt><dd>${cwSchedSummary(s)}</dd>
        <dt>Capacity</dt><dd>${cwTriggersPerDay(s)} triggers / day / sender account · max ${fmtNum(s.max_new_per_day || 100)} new leads / day</dd></dl>
      </div></div>
    </div>
    <div class="card"><div class="card-h"><h3>Sequence (${W.steps.length} step${W.steps.length === 1 ? "" : "s"})</h3><a class="btn btn-sm btn-ghost" data-gostep="2">${icon("edit")}Edit</a></div><div class="card-b">
      <div class="timeline">${W.steps.map((x, i) => `<div class="tl-item ${x.type === "email" ? "red" : "amber"}">
        ${i > 0 ? `<div class="tiny muted">Wait ${fmtNum(x.wait_days)} day${+x.wait_days === 1 ? "" : "s"}</div>` : `<div class="tiny muted">Day 0</div>`}
        <div class="bold">${i + 1}. ${x.type === "email" ? "Email" : "Manual step"}${x.type === "email" && x.variants.length > 1 ? ` <span class="chip outline">${x.variants.length} variants</span>` : ""}</div>
        ${x.type === "email" ? x.variants.map((v, k) => `<div class="small">${x.variants.length > 1 ? `<b>${cwLetter(k)}:</b> ` : ""}${(v.subject || "").trim() ? esc(v.subject) : `<span class="muted">(reply in the same thread)</span>`}</div>`).join("") : `<div class="small">${esc(x.title || "Untitled task")}</div>`}
      </div>`).join("")}</div></div></div>
    <div class="card"><div class="card-h"><h3>Key settings</h3><button class="btn btn-sm btn-ghost" data-setgo>${icon("settings")}Modify</button></div><div class="card-b">
      <div class="grid g3 small">
        <div><div class="muted">Stop sending when lead</div><div class="bold">${esc(stopOn)}</div></div>
        <div><div class="muted">Sending priority</div><div class="bold">${esc(cwPriorityLabel(st))}</div></div>
        <div><div class="muted">Variant distribution</div><div class="bold">${st.variant_mode === "random" ? "Randomized" : "Pattern-Based"}</div></div>
        <div><div class="muted">Plain-text emails</div>${yes(st.plain_text)}</div>
        <div><div class="muted">Open tracking</div>${yes(st.track_opens && !st.plain_text)}</div>
        <div><div class="muted">Click tracking</div>${yes(st.track_clicks && !st.plain_text)}</div>
        <div><div class="muted">AI categorisation</div>${yes(st.ai_categorize)}</div>
        <div><div class="muted">Company-level auto-pause</div>${yes(st.company_autopause)}</div>
        <div><div class="muted">Bounce auto-protection</div>${yes(st.bounce_autopause)}</div>
        <div><div class="muted">ESP matching</div>${yes(st.esp_match)}</div>
        <div><div class="muted">Recipient providers</div><div class="bold">${esc({ all: "Send to all", gmail: "Gmail only", outlook: "Outlook only", others: "Others only" }[st.isolated_esp] || "Send to all")}</div></div>
        <div><div class="muted">Unsubscribe footer</div>${yes(st.unsubscribe_footer)}</div>
      </div></div></div>
  </div>`;
  $$("[data-gostep]", body).forEach((b) => (b.onclick = () => cwGoStep(W, +b.dataset.gostep)));
  $("[data-setgo]", body).onclick = () => openCampaignSettings(W.c, "general", (nc) => { W.c = nc; cwDraw(W); });
  const ln = $("[data-launch]", W.view);
  if (ln && probs.length) ln.disabled = true;
}

/* ================================================================== schedule modal */
function openScheduleModal(c, onSaved) {
  const s = Object.assign({}, S.meta.default_schedule, c.schedule_effective || {}, c.schedule || {});
  s.tz = s.tz || (S.settings || {}).default_tz || "UTC";
  const days = new Set((s.days || []).map(Number));
  const m = modal({
    title: "Schedule Settings", width: 620,
    body: `<div class="field"><label>Timezone</label>${tzSelect(s.tz, "data-tz")}</div>
      <div class="field"><label>Send these days</label><div class="cw-days">${CW_DAY_NAMES.map((d, i) => `<label class="cw-day ${days.has(i) ? "on" : ""}"><input type="checkbox" data-day="${i}" ${days.has(i) ? "checked" : ""}>${d}</label>`).join("")}</div></div>
      <div class="field"><label>Time Period Between Sequences</label><div class="row"><span class="small muted">From</span><input class="input" type="time" data-from value="${esc(s.start || "09:00")}" style="width:140px">
        <span class="small muted">To</span><input class="input" type="time" data-to value="${esc(s.end || "18:00")}" style="width:140px"></div></div>
      <div class="field"><div class="row wrap"><label style="font-weight:600">An email will be sent every</label><input class="input" type="number" min="1" max="1440" data-iv value="${esc(s.interval || 20)}" style="width:90px"><span class="bold small">minutes</span></div>
        <div class="hint" data-tpd></div></div>
      <div class="info mb-16">${icon("sparkle")}<div>A random 30 to 60-second variance is added to every trigger, adding a human touch to enhance deliverability.</div></div>
      <div class="grid g2"><div class="field"><label>Campaign Start Date</label><input class="input" type="date" data-sd value="${esc(s.start_date || "")}"><div class="hint">Leave empty to start right away.</div></div>
      <div class="field"><label>Max Number Of New Leads Reached Per Day Per Campaign</label><input class="input" type="number" min="1" data-max value="${esc(s.max_new_per_day || 100)}"></div></div>`,
    footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-save>Save</button>`,
    onOpen: (el) => {
      const upd = () => {
        const n = cwTriggersPerDay({ start: $("[data-from]", el).value, end: $("[data-to]", el).value, interval: $("[data-iv]", el).value });
        $("[data-tpd]", el).innerHTML = n ? `<b>${n}</b> trigger${n === 1 ? "" : "s"} will be sent / day / sender account` : `<span style="color:var(--red)">The end time must be after the start time.</span>`;
      };
      $$("[data-from],[data-to],[data-iv]", el).forEach((i) => (i.oninput = upd));
      $$("[data-day]", el).forEach((i) => (i.onchange = () => i.parentNode.classList.toggle("on", i.checked)));
      upd();
      $("[data-save]", el).onclick = async () => {
        const sched = {
          tz: $("[data-tz]", el).value,
          days: $$("[data-day]", el).filter((x) => x.checked).map((x) => +x.dataset.day),
          start: $("[data-from]", el).value || "09:00", end: $("[data-to]", el).value || "18:00",
          interval: Math.max(1, parseInt($("[data-iv]", el).value, 10) || 20),
          start_date: $("[data-sd]", el).value || null,
          max_new_per_day: Math.max(1, parseInt($("[data-max]", el).value, 10) || 100),
        };
        if (!sched.days.length) { toast("Choose at least one sending day", "error"); return; }
        if (!cwTriggersPerDay(sched)) { toast("The end time must be after the start time", "error"); return; }
        const r = await act(() => PUT(`/api/campaigns/${c.id}`, { schedule: sched }), "Schedule saved");
        if (r) { m.close(); onSaved && onSaved(r); }
      };
    },
  });
}

/* ================================================================== campaign settings modal */
async function openCampaignSettings(cIn, tab = "general", onSaved) {
  let c = await act(() => GET(`/api/campaigns/${cIn.id}`));
  if (!c) return;
  const tabs = [{ key: "general", label: "General" }, { key: "accounts", label: "Email Accounts" }, { key: "webhooks", label: "Webhooks" }];
  let cur = tabs.some((t) => t.key === tab) ? tab : "general";
  const saved = (nc) => { c = nc; onSaved && onSaved(nc); };
  const m = modal({
    title: `Campaign Settings <span class="muted small" style="font-weight:400">${esc(c.name)}</span>`, width: 860, footer: false,
    body: `<div class="tabs" data-tabs style="margin-bottom:12px"></div><div data-tab></div>`,
    onOpen: (el) => {
      const draw = () => {
        $("[data-tabs]", el).innerHTML = tabs.map((t) => `<button class="tab ${t.key === cur ? "active" : ""}" data-t="${t.key}">${esc(t.label)}</button>`).join("");
        $$("[data-t]", el).forEach((b) => (b.onclick = () => { cur = b.dataset.t; draw(); }));
        const box = $("[data-tab]", el);
        if (cur === "general") cwSettingsGeneral(box, c, saved);
        else if (cur === "accounts") cwSettingsAccounts(box, c, saved, () => m.close());
        else cwSettingsWebhooks(box, c);
      };
      draw();
    },
  });
}

function cwRadio(name, value, cur, label, desc, disabled) {
  return `<label class="check"><input type="radio" name="${name}" value="${esc(value)}" ${String(cur) === String(value) ? "checked" : ""} ${disabled ? "disabled" : ""}><div><div class="t">${esc(label)}</div>${desc ? `<div class="d">${esc(desc)}</div>` : ""}</div></label>`;
}
function cwCheck(attr, checked, label, desc) {
  return `<label class="check"><input type="checkbox" ${attr} ${checked ? "checked" : ""}><div><div class="t">${esc(label)}</div>${desc ? `<div class="d">${esc(desc)}</div>` : ""}</div></label>`;
}

function cwSettingsGeneral(box, c, saved) {
  const st = Object.assign({}, S.meta.default_settings, c.settings || {});
  const locked = c.status === "active";
  const noTrackUrl = !((S.settings || {}).tracking_base_url);
  const noKey = !((S.settings || {}).anthropic_api_key_set);
  box.innerHTML = `<div style="max-height:62vh;overflow:auto;padding-right:6px">
    <div class="field"><label>Campaign Name</label><input class="input" data-name value="${esc(c.name)}"></div>
    <div class="cw-sec"><div class="t">Stop sending messages when your lead</div><div class="cw-radios">
      ${cwRadio("stop_on", "reply", st.stop_on, "Replies to a message")}${cwRadio("stop_on", "click", st.stop_on, "Clicks on a link")}${cwRadio("stop_on", "open", st.stop_on, "Opens an email")}</div>
      <div class="d mt-4">A real reply always stops the lead; click/open stop rules need tracking to be active.</div></div>
    <div class="cw-sec"><div class="t">Email Variant and Spintax Distribution Mode</div><div class="cw-radios">
      ${cwRadio("variant_mode", "pattern", st.variant_mode, "Pattern-Based", "Rotates variants and spintax evenly across leads", locked)}
      ${cwRadio("variant_mode", "random", st.variant_mode, "Randomized", "Picks variants and spintax at random", locked)}</div>
      <div class="d mt-4">${locked ? "Locked: this can't be changed while the campaign is active." : "Note: this can't be changed once the campaign is active."}</div></div>
    <div class="cw-sec"><div class="t">Optimise Email Delivery</div>${cwCheck("data-k=plain_text", st.plain_text, "Boost your deliverability by sending emails in plain text, without HTML", "Plain-text emails can't carry open or click tracking.")}</div>
    <div class="cw-sec"><div class="t">What shouldn't we track</div>
      ${cwCheck("data-inv=track_opens", !st.track_opens, "DON'T track email opens")}${cwCheck("data-inv=track_clicks", !st.track_clicks, "DON'T track link clicks")}
      ${noTrackUrl ? `<div class="info warn mt-8">${icon("info")}<div>Open and click tracking need a public tracking URL (Settings) or a custom tracking domain on the sender account. Without one, nothing is tracked.</div></div>` : ""}</div>
    <div class="cw-sec"><div class="t">Prioritise sending pattern</div><div class="d">How much priority to give follow-ups vs new leads</div>
      <div class="row gap-12"><span class="small muted nowrap">New leads</span><input type="range" min="0" max="100" step="10" data-prio value="${esc(st.followup_priority)}"><span class="small muted nowrap">Follow ups</span>
      <span class="chip dark nowrap" data-prio-l></span></div></div>
    <div class="cw-sec"><div class="t">Company Level Auto-Pause</div>${cwCheck("data-k=company_autopause", st.company_autopause, "Auto-pause if one of the leads from the same domain replies.", "Free email domains like gmail.com are ignored.")}</div>
    <div class="cw-sec"><div class="t">Enhanced Email Sending &amp; Delivery</div>${cwCheck("data-k=esp_match", st.esp_match, "Auto-analyse leads mailbox email service providers", "Prefer sending Gmail leads from Gmail accounts and Outlook leads from Outlook accounts (via MX lookup).")}</div>
    <div class="cw-sec"><div class="t">Isolated Lead Email Provider Sending</div><div class="d">Inspect each lead's MX records and only send to the chosen provider.</div><div class="cw-radios">
      ${cwRadio("isolated_esp", "all", st.isolated_esp, "Send To All")}${cwRadio("isolated_esp", "gmail", st.isolated_esp, "Gmail")}${cwRadio("isolated_esp", "outlook", st.isolated_esp, "Outlook")}${cwRadio("isolated_esp", "others", st.isolated_esp, "Others")}</div></div>
    <div class="cw-sec"><div class="t">Intelligent AI Lead Categorisation</div><div class="cw-radios">
      ${cwRadio("ai_categorize", "false", !!st.ai_categorize, "Don't categorise lead with AI")}${cwRadio("ai_categorize", "true", !!st.ai_categorize, "Use local rules first, then Claude")}</div>
      <div class="d mt-4">Clear declines and wrong-person replies stay local. For other replies, Claude receives up to 240 subject characters and 2,400 characters of new reply text.
      ${noKey ? " <b>No Anthropic API key is set in Settings</b> — replies will be categorised with built-in rules instead." : ""} Out-of-office replies, bounces and unsubscribe requests are always detected.</div></div>
    <div class="cw-sec"><div class="t">High Bounce Rate Auto-Protection</div>${cwCheck("data-k=bounce_autopause", st.bounce_autopause, "Activate auto-pause protection from bounces", "Pauses the campaign when its bounce rate passes the threshold in Settings (after 20 sends).")}</div>
    <div class="cw-sec"><div class="t">Domain-level Rate Limiting</div>${cwCheck("data-k=domain_rate_limit", st.domain_rate_limit, "Enable domain-level rate limiting", "Never send to the same recipient domain more than once per trigger, protecting low-volume mailboxes.")}</div>
    <div class="cw-sec"><div class="t">Unsubscribe</div>${cwCheck("data-k=unsubscribe_footer", st.unsubscribe_footer, "Add unsubscribe message in all emails")}</div>
  </div>
  <div class="row mt-16"><span class="grow"></span><button class="btn btn-primary" data-save>${icon("check")}Save General Settings</button></div>`;
  const pl = () => {
    const p = +$("[data-prio]", box).value;
    $("[data-prio-l]", box).textContent = p === 0 ? "100% new leads" : `${p}% follow ups`;
  };
  $("[data-prio]", box).oninput = pl; pl();
  $("[data-save]", box).onclick = async () => {
    const name = $("[data-name]", box).value.trim();
    if (!name) { toast("Campaign name is required", "error"); return; }
    const radio = (n) => { const r = $(`input[name="${n}"]:checked`, box); return r ? r.value : undefined; };
    const ns = {};
    $$("[data-k]", box).forEach((i) => (ns[i.dataset.k] = i.checked));
    $$("[data-inv]", box).forEach((i) => (ns[i.dataset.inv] = !i.checked));
    ns.stop_on = radio("stop_on");
    if (!locked) ns.variant_mode = radio("variant_mode");
    ns.isolated_esp = radio("isolated_esp");
    ns.ai_categorize = radio("ai_categorize") === "true";
    ns.followup_priority = +$("[data-prio]", box).value;
    const r = await act(() => PUT(`/api/campaigns/${c.id}`, { name, settings: ns }), "Settings saved");
    if (r) saved(r);
  };
}

async function cwSettingsAccounts(box, c, saved, closeModal) {
  box.innerHTML = loadingHTML();
  let mbs = await loadMailboxes(true);
  const sel = new Set((c.mailbox_ids || []).map(Number));
  let q = "";
  const draw = () => {
    const rows = mbs.filter((m) => !q || (m.email + " " + (m.name || "")).toLowerCase().includes(q));
    const all = rows.length && rows.every((m) => sel.has(m.id));
    box.innerHTML = `<div class="row mb-12"><h3 class="grow">Email List (${mbs.length})</h3>
        <div class="input-icon" style="width:240px">${icon("search")}<input class="input" data-q placeholder="Search email account" value="${esc(q)}"></div>
        <button class="btn" data-conn>${icon("plus")}Connect Mailbox</button></div>
      ${c.parent_id ? `<div class="info mb-12">${icon("info")}<div>Leave all unchecked to use the parent campaign's sender accounts.</div></div>` : ""}
      ${mbs.length ? `<div class="card table-wrap" style="max-height:48vh;box-shadow:none"><table class="table"><thead><tr>
        <th style="width:36px"><input type="checkbox" data-all ${all ? "checked" : ""} style="accent-color:var(--red)"></th><th>Name &amp; Email</th><th>Warmup Reputation</th>
        <th class="num">Min. Time Gap (mins)</th><th class="num">Daily Limit</th><th class="num">Campaigns (Total / Active)</th></tr></thead>
        <tbody>${rows.map((m) => {
          const inUse = (m.campaigns_active || 0) - (c.status === "active" && sel.has(m.id) && (c.mailbox_ids || []).map(Number).includes(m.id) ? 1 : 0) > 0;
          const rep = m.warmup_reputation;
          return `<tr><td><input type="checkbox" data-mb="${m.id}" ${sel.has(m.id) ? "checked" : ""} style="accent-color:var(--red)"></td>
            <td><div class="row gap-4"><span class="bold">${esc(m.name || m.email.split("@")[0])}</span>${inUse ? `<span class="chip blue">In use</span>` : ""}${m.status === "error" ? `<span class="chip red" title="${esc(m.last_error || "")}">Error</span>` : ""}</div><div class="small muted">${esc(m.email)}</div></td>
            <td>${rep == null ? `<span class="muted">—</span>` : `<span class="chip ${rep >= 90 ? "green" : rep >= 70 ? "amber" : "red"}">${fmtPct(rep)}</span>`}</td>
            <td class="num">${fmtNum(m.min_gap)}</td><td class="num">${fmtNum(m.sent_today)} / ${fmtNum(m.daily_limit)}</td>
            <td class="num">${fmtNum(m.campaigns_total)} / ${fmtNum(m.campaigns_active)}</td></tr>`;
        }).join("") || `<tr><td colspan="6" class="muted center">No accounts match.</td></tr>`}</tbody></table></div>`
      : `<div class="card">${emptyState({ icon: "accounts", title: "No sender accounts yet", text: "Connect a mailbox (Gmail, Outlook, Zoho or any SMTP/IMAP provider) to send this campaign." })}</div>`}
      <div class="row mt-16"><span class="small muted grow">${sel.size} selected</span><button class="btn btn-primary" data-save>${icon("check")}Save Email Accounts</button></div>`;
    const qi = $("[data-q]", box);
    qi.oninput = debounce(() => { q = qi.value.trim().toLowerCase(); draw(); const n = $("[data-q]", box); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250);
    const a = $("[data-all]", box);
    if (a) a.onchange = () => { rows.forEach((m) => (a.checked ? sel.add(m.id) : sel.delete(m.id))); draw(); };
    $$("[data-mb]", box).forEach((cb) => (cb.onchange = () => { cb.checked ? sel.add(+cb.dataset.mb) : sel.delete(+cb.dataset.mb); $(".small.muted.grow", box).textContent = `${sel.size} selected`; }));
    $("[data-conn]", box).onclick = () => {
      if (typeof openAddAccount === "function") openAddAccount(async () => { mbs = await loadMailboxes(true); draw(); });
      else { closeModal(); navigate("#/accounts"); }
    };
    $("[data-save]", box).onclick = async () => {
      const r = await act(() => PUT(`/api/campaigns/${c.id}`, { mailbox_ids: [...sel] }), "Sender accounts saved");
      if (r) saved(r);
    };
  };
  draw();
}

async function cwSettingsWebhooks(box, c) {
  box.innerHTML = loadingHTML();
  let hooks = [];
  try { hooks = await GET(`/api/campaigns/${c.id}/webhooks`); } catch (e) { /* none */ }
  let adding = false;
  const draw = () => {
    const form = `<div class="card pad mb-16"><div class="grid g2"><div class="field"><label class="req">Webhook Name</label><input class="input" data-wn placeholder="e.g. CRM sync"></div>
      <div class="field"><label class="req">Event Type</label><select class="select" data-we><option value="">Select event…</option>${opts(S.meta.webhook_events, "")}</select></div></div>
      <div class="field"><label class="req">Webhook URL</label><input class="input" data-wu placeholder="https://"></div>
      <div class="small" data-wres></div>
      <div class="row mt-8"><button class="btn" data-wt>${icon("send")}Send Test</button><span class="grow"></span><button class="btn" data-wc>Cancel</button><button class="btn btn-primary" data-wa>${icon("plus")}Add Webhook</button></div></div>`;
    box.innerHTML = `<div class="row mb-12"><h3 class="grow">Webhooks</h3>${hooks.length && !adding ? `<button class="btn btn-primary" data-add>${icon("plus")}Add Webhook</button>` : ""}</div>
      ${adding ? form : ""}
      ${hooks.length ? `<div class="card table-wrap" style="box-shadow:none"><table class="table"><thead><tr><th>Name</th><th>Event</th><th>URL</th><th></th></tr></thead>
        <tbody>${hooks.map((h) => `<tr><td class="bold">${esc(h.name)}</td><td><span class="chip outline">${esc(h.event_type)}</span></td><td class="mono ellipsis" style="max-width:320px">${esc(h.url)}</td>
          <td class="right"><button class="icon-btn sm" data-wdel="${h.id}" title="Delete">${icon("trash")}</button></td></tr>`).join("")}</tbody></table></div>`
      : adding ? "" : `<div class="card">${emptyState({ icon: "zap", title: "No webhooks yet", text: "Webhooks send real time notification about each campaign activity on the go.", action: `<button class="btn btn-primary" data-add>${icon("plus")}Add Webhook</button>` })}</div>`}`;
    $$("[data-add]", box).forEach((b) => (b.onclick = () => { adding = true; draw(); }));
    $$("[data-wdel]", box).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog({ title: "Delete webhook?", confirmText: "Delete", danger: true }))) return;
      if ((await act(() => DEL(`/api/webhooks/${b.dataset.wdel}`), "Webhook deleted")) !== undefined) { hooks = await GET(`/api/campaigns/${c.id}/webhooks`); draw(); }
    }));
    if (adding) {
      const val = () => ({ name: $("[data-wn]", box).value.trim(), url: $("[data-wu]", box).value.trim(), event_type: $("[data-we]", box).value });
      $("[data-wc]", box).onclick = () => { adding = false; draw(); };
      $("[data-wt]", box).onclick = async (e) => {
        const v = val();
        if (!/^https?:\/\//.test(v.url)) { toast("Enter a valid URL starting with https://", "error"); return; }
        e.currentTarget.disabled = true;
        const res = $("[data-wres]", box);
        res.innerHTML = `<span class="muted">Sending sample payload…</span>`;
        const r = await act(() => POST("/api/webhooks/test", { url: v.url, event_type: v.event_type || "Email Sent" }));
        e.currentTarget.disabled = false;
        if (r) res.innerHTML = r.ok ? `<span style="color:var(--green)">✓ Test delivered (HTTP ${esc(r.status)})</span>` : `<span style="color:var(--red)">✗ Test failed${r.status ? ` (HTTP ${esc(r.status)})` : ""}: ${esc(r.error || "")}</span>`;
        else res.innerHTML = "";
      };
      $("[data-wa]", box).onclick = async () => {
        const v = val();
        if (!v.name || !v.url || !v.event_type) { toast("Name, URL and event type are required", "error"); return; }
        const r = await act(() => POST(`/api/campaigns/${c.id}/webhooks`, v), "Webhook added");
        if (r) { hooks = await GET(`/api/campaigns/${c.id}/webhooks`); adding = false; draw(); }
      };
    }
  };
  draw();
}
