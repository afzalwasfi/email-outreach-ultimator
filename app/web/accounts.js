/* Email Outreach Ultimator - Sender Accounts */
"use strict";
(function () {
  const STYLE = `
  .acc-card{border:1px solid var(--line);border-radius:12px;padding:16px;cursor:pointer;background:#fff;transition:.12s;position:relative}
  .acc-card:hover{border-color:var(--red);box-shadow:0 0 0 3px rgba(225,14,32,.08)}
  .acc-card.disabled{cursor:not-allowed;opacity:.6}
  .acc-card.disabled:hover{border-color:var(--line);box-shadow:none}
  .acc-prov{display:flex;gap:8px;flex-wrap:wrap}
  .acc-prov button{border:1px solid var(--line-2);background:#fff;border-radius:10px;padding:8px 14px;cursor:pointer;font-weight:600;font-size:13px}
  .acc-prov button.on{background:var(--black);color:#fff;border-color:var(--black)}
  .acc-tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center;border:1px solid var(--line-2);border-radius:9px;padding:6px 8px;min-height:40px;background:#fff}
  .acc-tags input{border:0;outline:none;flex:1;min-width:140px;font:inherit;height:26px}
  .acc-sec{font-size:13px;font-weight:700;margin:4px 0 12px;display:flex;align-items:center;gap:8px}
  .acc-sec svg{width:16px;height:16px;color:var(--red)}
  .acc-signin{display:flex;flex-direction:column;align-items:flex-start;gap:10px;text-align:left;font:inherit;width:100%}
  .acc-signin .mark{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;font-weight:900;font-size:18px;border:1px solid var(--line-2);flex:none}
  .acc-signin .d-block{display:block;margin-top:2px}
  .acc-signin .chip{position:absolute;top:12px;right:12px}
  .acc-signin .bold{white-space:nowrap;font-size:14px}
  `;
  if (!document.getElementById("acc-style")) {
    const st = document.createElement("style"); st.id = "acc-style"; st.textContent = STYLE; document.head.appendChild(st);
  }
  const PROV_SHORT = { gmail: "Gmail", outlook: "Outlook", zoho: "Zoho", smtp: "SMTP", yahoo: "Yahoo", aol: "AOL", icloud: "iCloud",
    fastmail: "Fastmail", gmx: "GMX", yandex: "Yandex", proton: "Proton" };
  const provLabel = (p) => PROV_SHORT[p] || cap(p || "smtp");
  const SEC_OPTS = [{ value: "ssl", label: "SSL/TLS" }, { value: "starttls", label: "STARTTLS" }, { value: "none", label: "None" }];

  function dnsChips(dns, withLabels = true) {
    dns = dns || {};
    if (dns.error) return `<span class="chip red" title="${esc(dns.error)}">DNS check failed</span>`;
    if (!dns.checked_at) return `<span class="chip" title="Not validated yet">Not checked</span>`;
    return ["spf", "dkim", "dmarc"].map((k) => `<span class="chip ${dns[k] ? "green" : "red"}" title="${k.toUpperCase()} ${dns[k] ? "found" : "missing"}">${dns[k] ? icon("check") : icon("x")}${withLabels ? k.toUpperCase() : ""}</span>`).join(" ");
  }
  function mbStatus(mb) {
    if (mb.status === "error") return `<span class="chip red" title="${esc(mb.last_error || "")}">${icon("bounce")}Error</span>`;
    if (mb.status === "disabled") return `<span class="chip amber">Paused</span>`;
    return `<span class="chip green">Connected</span>`;
  }
  function repPill(v) {
    if (v == null) return `<span class="muted">—</span>`;
    const c = v >= 90 ? "green" : v >= 70 ? "amber" : "red";
    return `<span class="chip ${c}">${fmtPct(v)}</span>`;
  }
  const savedPathToast = (path) => toast(`Saved to ${esc(path)} <a data-open="1">Open folder</a>`, "ok", 7000, (el) => {
    $("a[data-open]", el).onclick = () => POST("/api/open-path", { path });
  });

  /* ================================================================== list */
  route("/accounts", async (v) => {
    const st = { q: "", tag: "", status: "", warmup: "", sel: new Set() };
    let rows = [];
    let tags = { mailbox: [] };
    v.innerHTML = `<div class="page">
      <div class="page-h"><h1>${icon("accounts")}Email Accounts</h1><span class="grow"></span></div>
      <div class="toolbar">
        <button class="btn btn-sm" id="accfilter">${icon("filter")}Filter</button>
        <div class="input-icon search">${icon("search")}<input class="input" id="accq" placeholder="Search Email Account"></div>
        <span class="grow"></span>
        <span id="accbulk"></span>
        <button class="btn" id="accadv">${icon("settings")}Advanced Settings</button>
        <button class="btn btn-primary" id="accadd">${icon("plus")}Add Account(s)</button>
      </div>
      <div class="card" id="acctable">${loadingHTML()}</div></div>`;
    const load = async () => {
      [rows, tags] = await Promise.all([GET("/api/mailboxes"), GET("/api/tags")]);
      S.mailboxes = rows;
      draw();
    };
    const filtered = () => rows.filter((r) => {
      const s = st.q.toLowerCase();
      if (s && !(`${r.email} ${r.name || ""}`.toLowerCase().includes(s))) return false;
      if (st.tag && !(r.tags || []).includes(st.tag)) return false;
      if (st.status && (r.status || "active") !== st.status) return false;
      if (st.warmup && String(!!(r.warmup || {}).enabled) !== st.warmup) return false;
      return true;
    });
    const draw = () => {
      const list = filtered();
      const fc = [st.tag, st.status, st.warmup].filter(Boolean).length;
      $("#accfilter").innerHTML = `${icon("filter")}Filter${fc ? ` (${fc})` : ""}`;
      $("#accfilter").classList.toggle("btn-dark", !!fc);
      st.sel = new Set([...st.sel].filter((id) => rows.find((r) => r.id === id)));
      $("#accbulk").innerHTML = st.sel.size ? `<div class="row"><span class="small muted">${st.sel.size} selected</span>
        <button class="btn btn-sm" data-b="dns">${icon("shield")}Validate DNS</button><button class="btn btn-sm" data-b="reconnect">${icon("refresh")}(Re)connect</button>
        <button class="btn btn-sm btn-danger" data-b="delete">${icon("trash")}Delete</button></div>` : "";
      $$("[data-b]", $("#accbulk")).forEach((b) => (b.onclick = () => bulk(b.dataset.b)));
      const t = $("#acctable");
      if (!rows.length) {
        t.innerHTML = emptyState({ icon: "accounts", title: "Connect your first sender account", text: "Add the mailboxes your campaigns will send from. Sign in with Google, Microsoft or Yahoo, or connect any provider with an app password.",
          action: `<button class="btn btn-primary" id="accadd2">${icon("plus")}Add Account(s)</button>` });
        $("#accadd2").onclick = () => openAddAccount(() => load());
        return;
      }
      t.innerHTML = `<div class="card-h"><h3>Email List (${list.length})</h3></div><div class="table-wrap"><table class="table"><thead><tr>
        <th style="width:36px"><input type="checkbox" id="accall" ${list.length && list.every((r) => st.sel.has(r.id)) ? "checked" : ""} style="accent-color:var(--red)"></th>
        <th>Name</th><th>Email</th><th>Daily Limit</th><th>Warmup Enabled</th><th>Warmup Reputation</th><th>DNS</th><th>Status</th><th>Type</th><th></th></tr></thead><tbody>
        ${list.map((r) => {
          const lim = r.daily_limit || 0, used = r.sent_today || 0;
          return `<tr><td><input type="checkbox" data-sel="${r.id}" ${st.sel.has(r.id) ? "checked" : ""} style="accent-color:var(--red)"></td>
          <td><a href="#/account/${r.id}/overview" class="bold" style="color:var(--text)">${esc(r.name || r.email.split("@")[0])}</a> <a href="#/account/${r.id}/overview" class="icon-btn sm" title="Open">${icon("external")}</a>
            ${(r.tags || []).map((g) => `<span class="chip outline tiny">${esc(g)}</span>`).join(" ")}</td>
          <td>${esc(r.email)}</td>
          <td style="min-width:120px"><div class="small"><b>${used}</b> / ${lim}</div><div class="progress thin mt-4"><i style="width:${Math.min(100, pct(used, lim))}%"></i></div></td>
          <td>${(r.warmup || {}).enabled ? `<span class="chip green">Yes</span>` : `<span class="chip">No</span>`}</td>
          <td>${repPill(r.warmup_reputation)}</td>
          <td class="nowrap">${dnsChips(r.dns)}</td>
          <td>${mbStatus(r)}</td>
          <td><span class="chip dark">${esc(provLabel(r.provider))}</span>${r.auth_type === "oauth" ? ` <span class="chip outline" title="Signed in with ${esc(r.signed_in_with)} (no password stored)">${icon("key")}Signed in</span>` : ""}</td>
          <td class="right"><button class="icon-btn sm" data-m="${r.id}">${icon("more")}</button></td></tr>`;
        }).join("")}</tbody></table></div>
        ${list.length ? "" : `<div class="muted center" style="padding:24px">No accounts match your search or filters.</div>`}`;
      $("#accall").onchange = (e) => { list.forEach((r) => (e.target.checked ? st.sel.add(r.id) : st.sel.delete(r.id))); draw(); };
      $$("[data-sel]", t).forEach((c) => (c.onchange = () => { c.checked ? st.sel.add(+c.dataset.sel) : st.sel.delete(+c.dataset.sel); draw(); }));
      $$("[data-m]", t).forEach((b) => (b.onclick = (e) => {
        const r = rows.find((x) => x.id === +b.dataset.m);
        menu(e.currentTarget, [
          { label: "Open", icon: "external", onClick: () => navigate(`#/account/${r.id}/overview`) },
          { label: "Settings", icon: "settings", onClick: () => navigate(`#/account/${r.id}/general`) },
          { label: "Validate DNS", icon: "shield", onClick: async () => { await act(() => POST(`/api/mailboxes/${r.id}/dns`), "DNS validated"); load(); } },
          { label: "Test connection", icon: "zap", onClick: () => testConnection(r.id) },
          ...(r.auth_type === "oauth" ? [{ label: `Reconnect (sign in with ${r.signed_in_with})`, icon: "key", onClick: () => reconnectOAuth(r, () => load()) }] : []),
          { label: r.status === "disabled" ? "Resume account" : "Pause account", icon: r.status === "disabled" ? "play" : "pause", onClick: async () => {
            await act(() => PUT(`/api/mailboxes/${r.id}`, { status: r.status === "disabled" ? "active" : "disabled" })); load();
          } },
          { sep: true },
          { label: "Delete", icon: "trash", danger: true, onClick: async () => { if (await deleteAccount(r)) load(); } },
        ]);
      }));
    };
    const bulk = async (kind) => {
      const ids = [...st.sel];
      if (kind === "delete") {
        if (!(await confirmDialog({ title: `Delete ${ids.length} account(s)?`, message: "Campaigns using these mailboxes will stop sending from them. Sent history is kept.", confirmText: "Delete", danger: true, typeToConfirm: "DELETE" }))) return;
        for (const id of ids) await act(() => DEL(`/api/mailboxes/${id}`));
        toast(`${ids.length} account(s) deleted`, "ok"); st.sel.clear(); load(); return;
      }
      if (kind === "dns") { await runDnsAll(ids); load(); return; }
      if (kind === "reconnect") { await runReconnect(ids); load(); }
    };
    $("#accq").oninput = debounce(() => { st.q = $("#accq").value.trim(); draw(); }, 200);
    $("#accadd").onclick = () => openAddAccount(() => load());
    const q0 = currentQuery();
    if (q0.add) openAddAccount(() => load(), { signin: q0.signin, step: q0.prov ? 2 : 1, prov: q0.prov });
    $("#accadv").onclick = () => advancedModal(load);
    $("#accfilter").onclick = (e) => popover(e.currentTarget, `<div class="card-b" style="width:300px">
      <h3 class="mb-12">Filter</h3>
      <div class="field"><label>Tag</label><select class="select sm" data-k="tag"><option value="">Any tag</option>${opts(tags.mailbox || [], st.tag)}</select></div>
      <div class="field"><label>Status</label><select class="select sm" data-k="status"><option value="">Any status</option>${opts([{ value: "active", label: "Connected" }, { value: "error", label: "Error" }, { value: "disabled", label: "Paused" }], st.status)}</select></div>
      <div class="field"><label>Warmup enabled</label><select class="select sm" data-k="warmup"><option value="">Any</option>${opts([{ value: "true", label: "Yes" }, { value: "false", label: "No" }], st.warmup)}</select></div>
      <div class="row"><button class="btn btn-sm btn-ghost" data-clear>Clear all</button><span class="grow"></span><button class="btn btn-sm btn-primary" data-apply>Apply</button></div></div>`, {
      onOpen: (el) => {
        $("[data-clear]", el).onclick = () => { st.tag = st.status = st.warmup = ""; closePopover(); draw(); };
        $("[data-apply]", el).onclick = () => { $$("[data-k]", el).forEach((s) => (st[s.dataset.k] = s.value)); closePopover(); draw(); };
      },
    });
    await load();
  }, "accounts");

  async function deleteAccount(mb) {
    if (!(await confirmDialog({ title: "Delete this account?", message: `<b>${esc(mb.email)}</b> will be removed. Campaigns using it will stop sending from it. Sent history is kept.`, confirmText: "Delete", danger: true }))) return false;
    const r = await act(() => DEL(`/api/mailboxes/${mb.id}`), "Account deleted");
    await loadMailboxes(true);
    return !!r;
  }
  async function testConnection(id) {
    const m = modal({ title: "Testing connection…", width: 480, body: loadingHTML("Connecting to SMTP and IMAP…") });
    try {
      const r = await POST("/api/mailboxes/test", { id });
      m.setTitle("Connection test");
      m.setBody(connResult(r));
    } catch (e) { m.setBody(`<div class="info red">${icon("bounce")}<div>${esc(e.message)}</div></div>`); }
  }
  function connResult(r) {
    const line = (lab, v) => {
      const ok = v === "ok", na = v === "not configured";
      return `<div class="row top" style="padding:8px 0"><span class="chip ${ok ? "green" : na ? "" : "red"}">${ok ? icon("check") : na ? icon("minus") : icon("x")}${lab}</span><span class="small grow" style="word-break:break-word">${ok ? "Connected successfully" : esc(v || "")}</span></div>`;
    };
    return line("SMTP (sending)", r.smtp) + line("IMAP (reply sync)", r.imap);
  }

  /* ---------------------------------------------------------------- advanced settings */
  function advancedModal(onDone) {
    const m = modal({
      title: "Advanced Settings", width: 720,
      body: `<div class="col gap-16">
        <div class="card pad"><div class="row top"><div class="kpi ic" style="background:var(--red-50);color:var(--red);width:36px;height:36px;border-radius:10px;display:grid;place-items:center">${icon("shield")}</div>
          <div class="grow"><h3>Bulk Validate your DKIM/DMARC/SPF</h3><div class="small muted">Look up the DNS records for every sender domain. Missing records hurt deliverability.</div></div>
          <button class="btn btn-primary" data-dns>Validate DNS</button></div><div data-dnsres class="mt-12"></div></div>
        <div class="card pad"><div class="row top"><div style="background:var(--red-50);color:var(--red);width:36px;height:36px;border-radius:10px;display:grid;place-items:center">${icon("refresh")}</div>
          <div class="grow"><h3>Bulk (Re)connect email accounts</h3><div class="small muted">Test SMTP and IMAP login for every account and clear errors on the ones that work.</div></div>
          <button class="btn btn-dark" data-rc>(Re)connect Emails</button></div><div data-rcres class="mt-12"></div></div></div>`,
      onClose: () => onDone && onDone(),
      onOpen: (el) => {
        $("[data-dns]", el).onclick = async (e) => {
          e.target.disabled = true; $("[data-dnsres]", el).innerHTML = loadingHTML("Checking DNS records…");
          try {
            const list = await POST("/api/mailboxes/dns-all", {});
            $("[data-dnsres]", el).innerHTML = dnsTable(list);
          } catch (er) { $("[data-dnsres]", el).innerHTML = `<div class="info red">${esc(er.message)}</div>`; }
          e.target.disabled = false;
        };
        $("[data-rc]", el).onclick = async (e) => {
          e.target.disabled = true; $("[data-rcres]", el).innerHTML = loadingHTML("Connecting to each mailbox…");
          try {
            const list = await POST("/api/mailboxes/reconnect-all", {});
            $("[data-rcres]", el).innerHTML = reconnectTable(list);
          } catch (er) { $("[data-rcres]", el).innerHTML = `<div class="info red">${esc(er.message)}</div>`; }
          e.target.disabled = false;
        };
      },
    });
    return m;
  }
  function dnsTable(list) {
    if (!list.length) return `<div class="small muted">No accounts to check.</div>`;
    return `<div class="table-wrap" style="max-height:260px"><table class="table"><thead><tr><th>Email</th><th>Domain</th><th>SPF</th><th>DKIM</th><th>DMARC</th></tr></thead><tbody>
      ${list.map((r) => { const d = r.dns || {}; const c = (k) => `<span class="chip ${d[k] ? "green" : "red"}">${d[k] ? "Found" : "Missing"}</span>`;
        return `<tr><td>${esc(r.email)}</td><td class="muted">${esc(d.domain || r.email.split("@")[1])}</td><td>${c("spf")}</td><td>${c("dkim")}${d.dkim_selector ? ` <span class="tiny muted">${esc(d.dkim_selector)}</span>` : ""}</td><td>${c("dmarc")}</td></tr>`; }).join("")}</tbody></table></div>`;
  }
  function reconnectTable(list) {
    if (!list.length) return `<div class="small muted">No accounts to reconnect.</div>`;
    const c = (v) => `<span class="chip ${v === "ok" ? "green" : v === "not configured" ? "" : "red"}" title="${esc(v)}">${v === "ok" ? "OK" : v === "not configured" ? "Not set" : "Failed"}</span>`;
    return `<div class="table-wrap" style="max-height:260px"><table class="table"><thead><tr><th>Email</th><th>SMTP</th><th>IMAP</th><th>Details</th></tr></thead><tbody>
      ${list.map((r) => `<tr><td>${esc(r.email)}</td><td>${c(r.smtp)}</td><td>${c(r.imap)}</td><td class="small muted" style="max-width:280px;word-break:break-word">${esc([r.smtp, r.imap].filter((x) => x !== "ok" && x !== "not configured").join(" · "))}</td></tr>`).join("")}</tbody></table></div>`;
  }
  async function runDnsAll(ids) {
    const m = modal({ title: "Validate DNS", width: 680, body: loadingHTML("Checking DNS records…") });
    try { m.setBody(dnsTable(await POST("/api/mailboxes/dns-all", { ids }))); } catch (e) { m.setBody(`<div class="info red">${esc(e.message)}</div>`); }
  }
  async function runReconnect(ids) {
    const m = modal({ title: "(Re)connect accounts", width: 680, body: loadingHTML("Connecting…") });
    try { m.setBody(reconnectTable(await POST("/api/mailboxes/reconnect-all", { ids }))); } catch (e) { m.setBody(`<div class="info red">${esc(e.message)}</div>`); }
  }

  /* ================================================================== sign in (OAuth) */
  const SIGNIN = [
    { key: "google", name: "Google", sub: "Gmail & Google Workspace", preset: "gmail", mark: "G", bg: "#fff", fg: "#e10e20" },
    { key: "microsoft", name: "Microsoft", sub: "Outlook.com, Hotmail & Microsoft 365", preset: "outlook", mark: "M", bg: "#fff", fg: "#0b0b0d" },
    { key: "yahoo", name: "Yahoo", sub: "Yahoo Mail", preset: "yahoo", mark: "Y!", bg: "#fff", fg: "#5f01d1" },
  ];
  const openExternal = (url) => POST("/api/open-url", { url }).catch((e) => toast(e.message, "error"));

  function oauthNotReady(m, sp, info, onBack, onAppPassword) {
    const pre = S.meta.providers[sp.preset] || {};
    m.setBody(`<div class="col gap-12">
      <div class="info warn">${icon("info")}<div><b>Sign in with ${esc(sp.name)} isn't set up yet.</b><div class="mt-4">Signing in with ${esc(sp.name)} needs your own
        ${esc(sp.name)} app registration (a free, one-time setup). Add its client ID in <b>Settings &gt; Sign-in apps</b> and this button starts working.</div></div></div>
      <div class="grid g2">
        <div class="acc-card" data-ap><h3>${icon("key")} Use an app password now</h3><div class="small muted mt-4">${esc(sp.preset === "outlook"
          ? "Works for Microsoft 365 mailboxes whose admin allows SMTP sign-in. Personal Outlook.com accounts need Sign in with Microsoft."
          : `Works today: create an app password in your ${sp.name} account and paste it in the next step.`)}</div></div>
        <div class="acc-card" data-setup><h3>${icon("settings")} Set up ${esc(sp.name)} sign-in</h3><div class="small muted mt-4">Opens Settings &gt; Sign-in apps with step-by-step instructions.</div></div>
      </div>
      <details class="small"><summary class="bold" style="cursor:pointer">What the setup involves</summary><ol class="mt-8">${(info.setup || []).map((s) => `<li class="mb-4">${esc(s)}</li>`).join("")}</ol></details>
      <div class="row"><button class="btn" data-back>${icon("back")}Back</button></div></div>`);
    $("[data-back]", m.el).onclick = onBack;
    $("[data-ap]", m.el).onclick = () => onAppPassword(sp.preset);
    $("[data-setup]", m.el).onclick = () => { m.close(); navigate("#/settings?section=signin"); };
    if (pre.app_password_url) $("[data-ap]", m.el).title = pre.app_password_url;
  }

  async function runOAuth(m, sp, email, onBack, onDone, mailboxId = null) {
    let flow;
    try { flow = await POST("/api/oauth/start", { provider: sp.key, email, mailbox_id: mailboxId }); }
    catch (e) { m.setBody(`<div class="info red">${icon("bounce")}<div>${esc(e.message)}</div></div><div class="row mt-12"><button class="btn" data-back>${icon("back")}Back</button></div>`); $("[data-back]", m.el).onclick = onBack; return; }
    let stopped = false;
    const stop = () => { stopped = true; POST("/api/oauth/cancel", { flow_id: flow.flow_id }).catch(() => {}); };
    const oob = flow.mode === "oob";
    m.setBody(`<div class="col gap-12" style="align-items:stretch">
      <div class="row gap-12"><span class="spinner"></span><div><div class="bold" data-msg>Waiting for you to sign in with ${esc(sp.name)} in your browser…</div>
        <div class="small muted">A browser window has opened. ${oob ? `After you allow access, ${esc(sp.name)} shows a code: paste it below.` : "Come back here when it says you're signed in."}</div></div></div>
      ${oob ? `<div class="field"><label>Code from ${esc(sp.name)}</label><div class="row gap-8"><input class="input grow" data-code placeholder="Paste the code here"><button class="btn btn-primary" data-submit>${icon("check")}Continue</button></div></div>` : ""}
      <div class="small muted">Browser didn't open? <a style="cursor:pointer" data-copy>Copy the sign-in link</a> and paste it into your browser.</div>
      <div data-res></div>
      <div class="row"><button class="btn" data-cancel>Cancel</button><span class="grow"></span><button class="btn btn-primary hidden" data-done>${icon("check")}Done</button></div></div>`);
    $("[data-copy]", m.el).onclick = async () => { try { await navigator.clipboard.writeText(flow.url); toast("Sign-in link copied", "ok"); } catch { promptDialog({ title: "Sign-in link", value: flow.url, okText: "Close" }); } };
    $("[data-cancel]", m.el).onclick = () => { stop(); onBack(); };
    if (oob) $("[data-submit]", m.el).onclick = async (e) => {
      const code = $("[data-code]", m.el).value.trim(); if (!code) return toast("Paste the code first", "error");
      e.currentTarget.disabled = true;
      try { await POST("/api/oauth/code", { flow_id: flow.flow_id, code }); } catch (err) { toast(err.message, "error"); e.target.closest("button").disabled = false; }
    };
    const finish = async (st) => {
      const mb = st.mailbox || {};
      $(".spinner", m.el)?.remove();
      $("[data-msg]", m.el).innerHTML = `${icon("check")} Connected <b>${esc(mb.email || "")}</b> with ${esc(sp.name)}`;
      $("[data-res]", m.el).innerHTML = `${st.note ? `<div class="info warn mb-8">${icon("info")}<div>${esc(st.note)}</div></div>` : ""}<div class="card pad">${connResult(st.test || {})}</div>`;
      ["[data-copy]", "[data-code]", "[data-submit]", "[data-cancel]"].forEach((s) => { const x = $(s, m.el); if (x) (x.closest(".field") || x.closest(".small") || x).remove(); });
      const d = $("[data-done]", m.el); d.classList.remove("hidden");
      d.onclick = async () => { m.close(); await loadMailboxes(true); onDone && onDone(mb); };
    };
    while (!stopped && m.el.isConnected) {
      await new Promise((r) => setTimeout(r, 1200));
      let st; try { st = await GET(`/api/oauth/status/${flow.flow_id}`); } catch { continue; }
      if (st.status === "testing") $("[data-msg]", m.el).textContent = `Signed in as ${(st.mailbox || {}).email || ""}. Testing the connection…`;
      if (st.status === "done") { finish(st); return; }
      if (st.status === "error") {
        $(".spinner", m.el)?.remove();
        $("[data-msg]", m.el).textContent = "Sign-in didn't finish";
        $("[data-res]", m.el).innerHTML = `<div class="info red">${icon("bounce")}<div>${esc(st.error || "Unknown error")}</div></div>`;
        const c = $("[data-cancel]", m.el); if (c) { c.textContent = "Back"; c.onclick = onBack; }
        return;
      }
    }
    if (!m.el.isConnected) stop();
  }

  function reconnectOAuth(mb, onDone) {
    const prov = { google: "google", microsoft: "microsoft", yahoo: "yahoo" }[mb.oauth_provider] ||
      (SIGNIN.find((x) => x.name === mb.signed_in_with) || {}).key;
    const sp = SIGNIN.find((x) => x.key === prov);
    if (!sp) return toast("Unknown sign-in provider for this account", "error");
    const m = modal({ title: `Reconnect ${mb.email}`, width: 640, body: "", footer: false });
    runOAuth(m, sp, mb.email, () => m.close(), () => onDone && onDone(), mb.id);
  }
  window.reconnectOAuth = reconnectOAuth;

  /* ================================================================== add account */
  window.openAddAccount = function (onDone, startWith = {}) {
    let step = startWith.step || 1, prov = startWith.prov || "gmail";
    const m = modal({ title: "Add Your Email Account", width: 820, body: "", footer: false });
    const stepper = () => `<div class="small muted mb-12">Sign in with your email provider, or connect any mailbox with an app password (SMTP / IMAP).</div>
      <div class="stepper mb-16"><div class="st ${step === 1 ? "cur" : "done"}" data-step="1"><span class="n">${step > 1 ? "✓" : 1}</span>Choose how to connect</div><span class="bar"></span>
      <div class="st ${step === 2 ? "cur" : "locked"}"><span class="n">2</span>Select Provider &amp; Connect</div></div>`;
    const toAppPassword = (preset) => { prov = preset || "smtp"; step = 2; draw(); };
    const draw = async () => {
      if (step === 1) {
        let info = {};
        try { info = await GET("/api/oauth/providers"); } catch { /* keep going without sign-in */ }
        m.setBody(stepper() + `
          <div class="acc-sec">${icon("key")}Sign in with your provider <span class="chip outline" style="margin-left:4px">No password stored</span></div>
          <div class="field mb-8"><input class="input" data-oemail placeholder="Your email address (optional — helps pick the right account)"></div>
          <div class="grid g3 mb-8">${SIGNIN.map((sp) => `<button type="button" class="acc-card acc-signin" data-signin="${sp.key}">
              <span class="mark" style="background:${sp.bg};color:${sp.fg}">${sp.mark}</span>
              <span style="text-align:left"><span class="bold">Sign in with ${esc(sp.name)}</span><span class="small muted d-block">${esc(sp.sub)}</span></span>
              ${(info[sp.key] || {}).configured ? `<span class="chip green">Ready</span>` : `<span class="chip" title="Needs a one-time setup in Settings">Setup needed</span>`}</button>`).join("")}</div>
          <div class="acc-sec mt-16">${icon("mail")}Or connect with an app password</div>
          <div class="acc-card" data-cfg="smtp"><div class="row"><div style="background:var(--red);color:#fff;width:38px;height:38px;border-radius:10px;display:grid;place-items:center">${icon("mail")}</div>
            <div class="grow"><h3>SMTP / IMAP <span class="chip green" style="margin-left:4px">Works with any provider</span></h3><div class="small muted">Gmail, Outlook, Yahoo, AOL, iCloud, Zoho, Fastmail, GMX, Yandex, Proton Bridge or your own server</div></div>${icon("chevronr")}</div>
            <div class="acc-prov mt-12">${Object.entries(S.meta.providers).map(([k, p]) => `<button type="button" data-quick="${k}">${esc(p.label)}</button>`).join("")}</div></div>
          <hr class="sep">
          <div class="row between mb-8"><h3>${icon("upload", "")} Bulk upload email accounts</h3><a style="cursor:pointer" class="small" data-sample>${icon("download", "")} Download sample CSV</a></div>
          <div class="drop" data-drop>${icon("upload")}<div class="bold mt-8">Drop a CSV file here or click to upload</div><div class="small muted">Columns: name, email, provider, smtp_host, smtp_port, smtp_security, smtp_user, smtp_pass, imap_host, imap_port, imap_security, imap_user, imap_pass, daily_limit, min_gap</div></div>
          <div data-bulkres class="mt-12"></div>`);
        const el = m.el;
        $$("[data-signin]", el).forEach((b) => (b.onclick = () => {
          const sp = SIGNIN.find((x) => x.key === b.dataset.signin);
          const back = () => { step = 1; draw(); };
          if (!(info[sp.key] || {}).configured) return oauthNotReady(m, sp, info[sp.key] || {}, back, toAppPassword);
          runOAuth(m, sp, $("[data-oemail]", el).value.trim().toLowerCase(), back, onDone);
        }));
        $('[data-cfg="smtp"]', el).onclick = (e) => { if (!e.target.closest("[data-quick]")) toAppPassword(prov); };
        $$("[data-quick]", el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); toAppPassword(b.dataset.quick); }));
        $("[data-sample]", el).onclick = async () => {
          const r = await act(() => GET("/api/mailboxes/sample.csv"));
          if (!r) return;
          const s = await act(() => POST("/api/save-text", { name: "sample_email_accounts.csv", text: r.text }));
          if (s) savedPathToast(s.path);
        };
        const drop = $("[data-drop]", el);
        const upload = async (f) => {
          if (!f) return;
          const text = await readFileText(f);
          $("[data-bulkres]", el).innerHTML = loadingHTML("Adding accounts…");
          const r = await act(() => POST("/api/mailboxes/bulk", { text }));
          if (!r) { $("[data-bulkres]", el).innerHTML = ""; return; }
          $("[data-bulkres]", el).innerHTML = `<div class="info ${r.errors.length ? "warn" : ""}">${icon("info")}<div><b>${r.created}</b> account(s) added.${r.errors.length ? `<div class="mt-4">${r.errors.map(esc).join("<br>")}</div>` : ""}</div></div>`;
          if (r.created) { await loadMailboxes(true); onDone && onDone(null); }
        };
        drop.onclick = async () => upload(await pickFile(".csv,text/csv"));
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
        drop.ondragleave = () => drop.classList.remove("over");
        drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); upload(e.dataTransfer.files[0]); };
        if (startWith.signin) { const b = $(`[data-signin="${startWith.signin}"]`, el); startWith.signin = null; if (b) b.click(); }
        return;
      }
      const P = S.meta.providers;
      m.setBody(stepper() + `<form autocomplete="off" onsubmit="return false">
        <div class="field"><label>Provider</label><div class="acc-prov">${Object.keys(P).map((k) => `<button data-p="${k}" class="${k === prov ? "on" : ""}">${esc(P[k].label)}</button>`).join("")}</div></div>
        <div class="info mb-16" data-help>${icon("info")}<div>${esc(P[prov].help)}</div></div>
        <div class="grid g2" style="gap:0 14px">
          <div class="field"><label class="req">Sender name</label><input class="input" data-k="name" placeholder="e.g. Afzal Khan"></div>
          <div class="field"><label class="req">Email</label><input class="input" data-k="email" placeholder="you@yourdomain.com"></div></div>
        <div class="acc-sec">${icon("send")}SMTP (sending)</div>
        <div class="grid g3" style="gap:0 14px">
          <div class="field"><label class="req">SMTP host</label><input class="input" data-k="smtp_host"></div>
          <div class="field"><label>Port</label><input class="input" type="number" data-k="smtp_port"></div>
          <div class="field"><label>Security</label><select class="select" data-k="smtp_security">${opts(SEC_OPTS, "ssl")}</select></div>
          <div class="field"><label>Username</label><input class="input" data-k="smtp_user" placeholder="Defaults to the email"></div>
          <div class="field" style="grid-column:span 2"><label class="req">Password / app password</label><input class="input" type="text" style="-webkit-text-security:disc" spellcheck="false" data-k="smtp_pass" autocomplete="new-password"></div></div>
        <div class="acc-sec">${icon("inbox")}IMAP (reply sync)</div>
        <div class="grid g3" style="gap:0 14px">
          <div class="field"><label>IMAP host</label><input class="input" data-k="imap_host"></div>
          <div class="field"><label>Port</label><input class="input" type="number" data-k="imap_port"></div>
          <div class="field"><label>Security</label><select class="select" data-k="imap_security">${opts(SEC_OPTS, "ssl")}</select></div></div>
        <label class="check mb-12"><input type="checkbox" data-same checked><span>Use the same username and password as SMTP</span></label>
        <div class="grid g2 hidden" data-imapcred style="gap:0 14px">
          <div class="field"><label>IMAP username</label><input class="input" data-k="imap_user"></div>
          <div class="field"><label>IMAP password</label><input class="input" type="text" style="-webkit-text-security:disc" spellcheck="false" data-k="imap_pass" autocomplete="new-password"></div></div>
        <div class="acc-sec">${icon("clock")}Sending limits</div>
        <div class="grid g2" style="gap:0 14px">
          <div class="field"><label>Daily limit (emails / day)</label><input class="input" type="number" min="1" data-k="daily_limit" value="40"></div>
          <div class="field"><label>Minimum time gap (min)</label><input class="input" type="number" min="0" data-k="min_gap" value="10"></div></div>
        <div data-testres></div>
        <div class="row mt-12"><button class="btn" data-back>${icon("back")}Back</button><span class="grow"></span>
          <button class="btn" data-test>${icon("zap")}Test connection</button><button class="btn btn-primary" data-connect>${icon("check")}Connect</button></div></form>`);
      const el = m.el;
      $$("form button", el).forEach((b) => (b.type = "button"));
      const k = (n) => $(`[data-k="${n}"]`, el);
      const applyPreset = () => {
        const p = P[prov];
        ["smtp_host", "smtp_port", "smtp_security", "imap_host", "imap_port", "imap_security"].forEach((f) => (k(f).value = p[f] ?? ""));
        const sp = SIGNIN.find((x) => x.key === p.oauth);
        $("[data-help]", el).innerHTML = `${icon("info")}<div>${esc(p.help)}
          <div class="row wrap gap-8 mt-8">${p.app_password_url ? `<button type="button" class="btn btn-sm" data-appw>${icon("key")}Open the app-password page</button>` : ""}
          ${sp ? `<button type="button" class="btn btn-sm" data-signin2>Sign in with ${esc(sp.name)} instead</button>` : ""}</div></div>`;
        const ap = $("[data-appw]", el); if (ap) ap.onclick = () => openExternal(p.app_password_url);
        const s2 = $("[data-signin2]", el); if (s2) s2.onclick = () => { startWith.signin = sp.key; step = 1; draw(); };
      };
      applyPreset();
      $$("[data-p]", el).forEach((b) => (b.onclick = () => {
        const vals = Object.fromEntries($$("[data-k]", el).map((i) => [i.dataset.k, i.value]));
        prov = b.dataset.p; draw();
        ["name", "email", "smtp_user", "smtp_pass", "imap_user", "imap_pass", "daily_limit", "min_gap"].forEach((f) => (k(f).value = vals[f]));
      }));
      $("[data-same]", el).onchange = (e) => $("[data-imapcred]", el).classList.toggle("hidden", e.target.checked);
      $("[data-back]", el).onclick = () => { step = 1; draw(); };
      const collect = () => {
        const d = Object.fromEntries($$("[data-k]", el).map((i) => [i.dataset.k, i.value.trim()]));
        d.provider = prov;
        d.email = d.email.toLowerCase();
        if (!d.smtp_user) d.smtp_user = d.email;
        if ($("[data-same]", el).checked) { d.imap_user = d.smtp_user; d.imap_pass = d.smtp_pass; }
        ["smtp_port", "imap_port", "daily_limit", "min_gap"].forEach((f) => (d[f] = d[f] === "" ? null : Number(d[f])));
        if (!d.imap_host) { d.imap_host = ""; }
        return d;
      };
      $("[data-test]", el).onclick = async (e) => {
        const d = collect();
        if (!d.smtp_host) { toast("Enter the SMTP host", "error"); return; }
        e.currentTarget.disabled = true;
        $("[data-testres]", el).innerHTML = loadingHTML("Testing SMTP and IMAP…");
        const r = await act(() => POST("/api/mailboxes/test", d));
        $("[data-testres]", el).innerHTML = r ? `<div class="card pad">${connResult(r)}</div>` : "";
        $("[data-test]", el).disabled = false;
      };
      $("[data-connect]", el).onclick = async (e) => {
        const d = collect();
        if (!d.name) { toast("Enter a sender name", "error"); return; }
        e.currentTarget.disabled = true;
        const r = await act(() => POST("/api/mailboxes", d), `${d.email} connected`);
        const btn = $("[data-connect]", el); if (btn) btn.disabled = false;
        if (r) { m.close(); await loadMailboxes(true); onDone && onDone(r); }
      };
    };
    draw();
    return m;
  };

  /* ================================================================== detail */
  const TABS = [{ key: "overview", label: "Overview" }, { key: "general", label: "General" }, { key: "warmup", label: "Warm Up" },
    { key: "management", label: "Management" }, { key: "campaigns", label: "Campaigns" }];

  route("/account/:id/:tab", async (v, p) => {
    const id = +p.id, tab = TABS.find((t) => t.key === p.tab) ? p.tab : "overview";
    const mb = await GET(`/api/mailboxes/${id}`);
    v.innerHTML = `<div class="page">
      <div class="crumbs"><a href="#/accounts">Sender Accounts</a> / ${esc(mb.email)}</div>
      <div class="page-h"><div class="avatar">${esc(initials(mb.name, mb.email))}</div>
        <div><h1>${esc(mb.name || mb.email.split("@")[0])} <span class="muted" style="font-weight:500;font-size:16px">(${esc(mb.email)})</span></h1>
          <div class="row mt-4">${mbStatus(mb)}<span class="chip dark">${esc(provLabel(mb.provider))}</span><span class="small muted">Sent today: <b>${mb.sent_today}</b> / ${mb.daily_limit}</span>
          ${mb.last_sync ? `<span class="small muted">· Last reply sync ${esc(timeAgo(mb.last_sync))}</span>` : ""}</div></div>
        <span class="grow"></span>
        ${mb.imap_host ? `<button class="btn" id="accsync">${icon("refresh")}Sync now</button>` : ""}
        <button class="btn" id="acctest">${icon("zap")}Test connection</button>
        <button class="btn btn-danger" id="accdel">${icon("trash")}Delete</button></div>
      ${mb.status === "error" && mb.last_error ? `<div class="info red mb-16">${icon("bounce")}<div><b>Last error:</b> ${esc(mb.last_error)}</div></div>` : ""}
      ${tabsHTML(TABS, tab, (k) => `#/account/${id}/${k}`)}
      <div id="acctab">${loadingHTML()}</div></div>`;
    const sync = $("#accsync");
    if (sync) sync.onclick = async () => {
      sync.disabled = true; sync.innerHTML = `<span class="spinner"></span>Syncing…`;
      const r = await act(() => POST(`/api/mailboxes/${id}/sync`));
      sync.disabled = false; sync.innerHTML = `${icon("refresh")}Sync now`;
      if (r) r.ok ? toast(`Synced: ${r.fetched} new message(s), ${r.processed} matched to leads`, "ok") : toast(r.error || "Sync failed", "error");
      refreshChrome();
    };
    $("#acctest").onclick = () => testConnection(id);
    $("#accdel").onclick = async () => { if (await deleteAccount(mb)) navigate("#/accounts"); };
    const el = $("#acctab");
    await ({ overview: tabOverview, general: tabGeneral, warmup: tabWarmup, management: tabManagement, campaigns: tabCampaigns }[tab])(el, mb);
  }, "accounts");

  /* ---------------------------------------------------------------- overview */
  async function tabOverview(el, mb) {
    const o = await GET(`/api/mailboxes/${mb.id}/overview`);
    const d = o.dns || {};
    const rec = (k, label, val, extra = "") => `<div class="row top" style="padding:10px 0;border-bottom:1px solid var(--line)">
      <span class="chip ${d[k] ? "green" : d.checked_at ? "red" : ""}" style="min-width:74px;justify-content:center">${d[k] ? icon("check") : d.checked_at ? icon("x") : ""}${label}</span>
      <div class="grow small" style="min-width:0">${d.checked_at ? (val ? `<span class="mono" style="word-break:break-all">${esc(val)}</span>` : `<span class="muted">No ${label} record found</span>`) : `<span class="muted">Not checked yet</span>`}${extra}</div></div>`;
    el.innerHTML = `
      <div class="acc-sec">${icon("clock")}Summary (last 7 days)</div>
      <div class="grid g4 mb-16">
        ${kpi({ label: "Campaign emails sent", value: fmtNum(o.sent_7d), iconName: "send" })}
        ${kpi({ label: "Replies received", value: fmtNum(o.received_7d), iconName: "reply", color: "var(--blue)", bg: "var(--blue-50)" })}
        ${kpi({ label: "Bounces", value: fmtNum(o.bounced_7d), iconName: "bounce", color: "var(--purple)", bg: "var(--purple-50)" })}
        ${kpi({ label: "Warmup", value: o.warmup_enabled ? "Enabled" : "Off", sub: "Warmup engine not included", iconName: "fire", color: "var(--amber)", bg: "var(--amber-50)" })}
      </div>
      <div class="grid g2">
        <div class="card"><div class="card-h"><h3>Emails per day</h3><span class="small muted">last 7 days</span></div><div class="card-b" data-chart></div></div>
        <div class="card"><div class="card-h"><h3>Email Performance &amp; DNS health</h3><button class="btn btn-sm" data-val>${icon("shield")}Validate</button></div>
          <div class="card-b">${rec("spf", "SPF", d.spf_record)}${rec("dkim", "DKIM", d.dkim_selector ? `selector: ${d.dkim_selector}` : "")}${rec("dmarc", "DMARC", d.dmarc_record)}
          ${mb.tracking_domain ? rec("cname", "CNAME", d.tracking_domain || mb.tracking_domain, d.checked_at && !d.cname ? `<div class="tiny muted">Point this domain (CNAME) at your tracking server.</div>` : "") : ""}
          <div class="small muted mt-8">${d.checked_at ? `Checked ${esc(timeAgo(d.checked_at))} for ${esc(d.domain || "")}` : "Run a check to see your sending domain's authentication records."}</div></div></div>
      </div>
      <div class="info warn mt-16">${icon("fire")}<div><b>Warmup statistics aren't available.</b> Warmup emails sent, landed in inbox, saved from spam and the inbox-vs-spam split need a warmup network, which isn't included in this version. Your warmup settings are still saved on the Warm Up tab.</div></div>`;
    barChart($("[data-chart]", el), { labels: o.days.map((x) => x.label), series: [
      { name: "Sent", color: COLORS.sent, values: o.days.map((x) => x.sent) },
      { name: "Received", color: COLORS.received, values: o.days.map((x) => x.received) }], height: 220 });
    $("[data-val]", el).onclick = async (e) => {
      e.currentTarget.disabled = true;
      const r = await act(() => POST(`/api/mailboxes/${mb.id}/dns`), "DNS records checked");
      if (r) tabOverview(el, r); else e.currentTarget.disabled = false;
    };
  }

  /* ---------------------------------------------------------------- general */
  function tabGeneral(el, mb) {
    let sig;
    const isOAuth = mb.auth_type === "oauth";
    el.innerHTML = `<form autocomplete="off" onsubmit="return false"><div class="grid g2" style="align-items:start">
      <div class="col gap-16">
        <div class="card"><div class="card-h"><h3>SMTP Settings (sending emails)</h3></div><div class="card-b">
          <div class="grid g2" style="gap:0 14px">
            <div class="field"><label>Message Per Day <span class="muted" style="font-weight:400">(warmups not included)</span></label><input class="input" type="number" min="1" data-k="daily_limit" value="${mb.daily_limit || 40}"></div>
            <div class="field"><label>Minimum time gap (min)</label><input class="input" type="number" min="0" data-k="min_gap" value="${mb.min_gap ?? 10}"></div></div>
          <div class="field"><label>Sender name</label><input class="input" data-k="name" value="${esc(mb.name || "")}"></div>
          <label class="check"><input type="checkbox" data-rt ${mb.reply_to ? "checked" : ""}><span><span class="t">Set a different reply-to address</span><div class="d">Replies go to this address instead of ${esc(mb.email)}.</div></span></label>
          <div class="field mt-8 ${mb.reply_to ? "" : "hidden"}" data-rtbox><input class="input" data-k="reply_to" value="${esc(mb.reply_to || "")}" placeholder="replies@yourdomain.com"></div>
        </div></div>
        <div class="card"><div class="card-h"><h3>Signature</h3></div><div class="card-b"><div data-sig></div></div></div>
      </div>
      <div class="col gap-16">
        <div class="card"><div class="card-h"><h3>BCC to CRM Settings</h3></div><div class="card-b">
          <div class="field"><label>BCC address</label><input class="input" data-k="bcc_crm" value="${esc(mb.bcc_crm || "")}" placeholder="dropbox@yourcrm.com">
          <div class="hint">Every email sent from this mailbox is also copied (BCC) to this address — useful for logging in your CRM.</div></div></div></div>
        <div class="card"><div class="card-h"><h3>Custom tracking domain</h3><span class="chip green">up to 20% better deliverability</span></div><div class="card-b">
          <label class="check"><input type="checkbox" data-td ${mb.tracking_domain ? "checked" : ""}><span><span class="t">Use a custom tracking domain</span><div class="d">Open and click links use your own domain instead of the shared tracking URL.</div></span></label>
          <div class="field mt-8 ${mb.tracking_domain ? "" : "hidden"}" data-tdbox><input class="input" data-k="tracking_domain" value="${esc(mb.tracking_domain || "")}" placeholder="track.yourdomain.com">
          <div class="hint">Create a CNAME record for this domain pointing to your tracking server. ${mb.tracking_domain ? `CNAME status: ${(mb.dns || {}).cname ? `<span class="chip green">Verified</span>` : `<span class="chip red">Not verified</span>`}` : ""}</div></div></div></div>
        <div class="card"><div class="card-h"><h3>Connection</h3></div><div class="card-b">
          ${isOAuth ? `<div class="info ${mb.status === "error" ? "red" : ""} mb-12">${icon("key")}<div class="grow">Signed in with <b>${esc(mb.signed_in_with)}</b> as ${esc(mb.email)}. No password is stored.
            ${mb.status === "error" ? `<div class="mt-4">${esc(mb.last_error || "")}</div>` : ""}</div><button type="button" class="btn btn-sm" data-reconnect>Reconnect</button></div>` : ""}
          <div class="acc-sec">${icon("send")}SMTP</div>
          <div class="grid g3" style="gap:0 12px">
            <div class="field"><label>Host</label><input class="input" data-k="smtp_host" value="${esc(mb.smtp_host || "")}"></div>
            <div class="field"><label>Port</label><input class="input" type="number" data-k="smtp_port" value="${mb.smtp_port || ""}"></div>
            <div class="field"><label>Security</label><select class="select" data-k="smtp_security">${opts(SEC_OPTS, mb.smtp_security)}</select></div>
${isOAuth ? "</div>" : `            <div class="field"><label>Username</label><input class="input" data-k="smtp_user" value="${esc(mb.smtp_user || "")}"></div>
            <div class="field" style="grid-column:span 2"><label>Password</label><input class="input" type="text" style="-webkit-text-security:disc" spellcheck="false" data-k="smtp_pass" value="${esc(mb.smtp_pass || "")}" autocomplete="new-password"></div></div>`}
          <div class="acc-sec">${icon("inbox")}IMAP</div>
          <div class="grid g3" style="gap:0 12px">
            <div class="field"><label>Host</label><input class="input" data-k="imap_host" value="${esc(mb.imap_host || "")}"></div>
            <div class="field"><label>Port</label><input class="input" type="number" data-k="imap_port" value="${mb.imap_port || ""}"></div>
            <div class="field"><label>Security</label><select class="select" data-k="imap_security">${opts(SEC_OPTS, mb.imap_security)}</select></div>
${isOAuth ? "</div>" : `            <div class="field"><label>Username</label><input class="input" data-k="imap_user" value="${esc(mb.imap_user || "")}"></div>
            <div class="field" style="grid-column:span 2"><label>Password</label><input class="input" type="text" style="-webkit-text-security:disc" spellcheck="false" data-k="imap_pass" value="${esc(mb.imap_pass || "")}" autocomplete="new-password"></div></div>`}
          <div class="hint">${isOAuth ? "Server settings for this signed-in account. Use Reconnect if the provider asks you to sign in again." : "Passwords are stored on this computer only. Leave them unchanged to keep the saved ones."}</div></div></div>
      </div></div>
      <div class="row mt-16"><span class="grow"></span><button type="button" class="btn btn-primary" data-save>${icon("check")}Save</button></div></form>`;
    sig = Editor($("[data-sig]", el), { value: mb.signature || "", minimal: true, placeholder: "Your email signature…", height: 120,
      footer: "Added where you type %signature% in a sequence email, or at the end of the email by default." });
    const vb = $('[data-c="vars"]', sig.el); if (vb) vb.remove();
    $$("form button", el).forEach((b) => (b.type = "button"));
    $("[data-rt]", el).onchange = (e) => $("[data-rtbox]", el).classList.toggle("hidden", !e.target.checked);
    const rc = $("[data-reconnect]", el);
    if (rc) rc.onclick = () => reconnectOAuth(mb, () => navigate(`#/account/${mb.id}/general`));
    $("[data-td]", el).onchange = (e) => $("[data-tdbox]", el).classList.toggle("hidden", !e.target.checked);
    $("[data-save]", el).onclick = async (e) => {
      const d = Object.fromEntries($$("[data-k]", el).map((i) => [i.dataset.k, i.value.trim()]));
      if (!$("[data-rt]", el).checked) d.reply_to = "";
      if (!$("[data-td]", el).checked) d.tracking_domain = "";
      d.tracking_domain = d.tracking_domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
      ["smtp_port", "imap_port", "daily_limit", "min_gap"].forEach((f) => (d[f] = d[f] === "" ? null : Number(d[f])));
      d.signature = sig.getHTML();
      e.currentTarget.disabled = true;
      const r = await act(() => PUT(`/api/mailboxes/${mb.id}`, d), "Settings saved");
      e.target.closest("button").disabled = false;
      if (r) {
        Object.assign(mb, r); loadMailboxes(true);
        if (d.tracking_domain) POST(`/api/mailboxes/${mb.id}/dns`).catch(() => {});
      }
    };
  }

  /* ---------------------------------------------------------------- warmup */
  function tabWarmup(el, mb) {
    const w = Object.assign({}, S.meta.default_warmup, mb.warmup || {});
    const tog = (k, title, desc) => `<div class="row top" style="padding:12px 0;border-bottom:1px solid var(--line)"><div class="grow"><div class="bold">${title}</div>${desc ? `<div class="small muted">${desc}</div>` : ""}</div>
      <label class="switch"><input type="checkbox" data-b="${k}" ${w[k] ? "checked" : ""}><span></span></label></div>`;
    el.innerHTML = `<div class="info warn mb-16">${icon("info")}<div><b>Warmup settings are saved, but warmup emails are not sent in this version.</b> Sending and replying to warmup emails needs a network of partner mailboxes, which isn't part of Email Outreach Ultimator yet. The Custom Warmup Identifier Tag is already honoured: reply sync ignores any email that contains it.</div></div>
      <div class="grid g2" style="align-items:start">
      <div class="card"><div class="card-h"><h3>Warm Up</h3></div><div class="card-b">
        <div class="small muted mb-12">Warmup gradually increases how many emails a new mailbox sends and gets replies to, so inbox providers learn to trust it before you run campaigns.</div>
        ${tog("enabled", "Email Warmup Enabled", "Turn warmup on for this mailbox.")}
        <div class="field mt-12"><label>Total number of warm up emails per day</label><input class="input" type="number" min="1" max="200" data-n="per_day" value="${w.per_day}"></div>
        ${tog("rampup", "Daily Rampup", "Start low and add a few warmup emails each day until the daily total is reached.")}
        <div class="field mt-12"><label>Randomise number of warm up emails per day</label>
          <div class="row"><input class="input" type="number" min="1" data-n="random_min" value="${w.random_min}" style="width:110px"><span class="muted">to</span><input class="input" type="number" min="1" data-n="random_max" value="${w.random_max}" style="width:110px"><span class="small muted">emails / day</span></div></div>
        <div class="field"><label>Reply Rate (%)</label><div class="row"><input type="range" min="0" max="100" step="1" data-n="reply_rate" value="${w.reply_rate}"><b data-rr style="width:48px;text-align:right">${w.reply_rate}%</b></div><div class="hint">Suggested: 20%. Maximum 100%.</div></div>
        <div class="field"><label>Daily Target for Replies to Inbound Warmup Emails</label><input class="input" type="number" min="0" data-n="reply_target" value="${w.reply_target}"></div>
      </div></div>
      <div class="card"><div class="card-h"><h3>Advanced</h3></div><div class="card-b">
        <div class="field"><label>Custom Warmup Identifier Tag</label><input class="input" data-s="tag" value="${esc(w.tag || "")}" placeholder="e.g. alpha-crimson">
          <div class="hint">A two-word tag (like <span class="mono">xxx-yyy</span>) added to warmup emails so they can be filtered out of your real inbox. Reply sync skips any email containing it.</div></div>
        ${tog("auto_adjust", "Enable Auto-adjust warmup/sending ratio", "Lower warmup volume automatically as campaign volume grows.")}
        ${tog("warm_tracking", "Warmup the Custom Domain Tracking Link", "Include your custom tracking domain in warmup emails.")}
        ${tog("weekdays_only", "Send warmup emails only on weekdays", "")}
      </div></div></div>
      <div class="row mt-16"><span class="grow"></span><button class="btn btn-primary" data-save>${icon("check")}Update</button></div>`;
    const rr = $('[data-n="reply_rate"]', el);
    rr.oninput = () => ($("[data-rr]", el).textContent = rr.value + "%");
    $("[data-save]", el).onclick = async () => {
      const out = Object.assign({}, w);
      $$("[data-b]", el).forEach((i) => (out[i.dataset.b] = i.checked));
      $$("[data-n]", el).forEach((i) => (out[i.dataset.n] = Number(i.value || 0)));
      $$("[data-s]", el).forEach((i) => (out[i.dataset.s] = i.value.trim()));
      if (out.random_min > out.random_max) { toast("The minimum can't be higher than the maximum", "error"); return; }
      if (out.reply_rate > 100) out.reply_rate = 100;
      if (out.tag && !/^[A-Za-z0-9]+[-\s][A-Za-z0-9]+$/.test(out.tag)) { toast("Use a two-word tag, e.g. alpha-crimson", "error"); return; }
      const r = await act(() => PUT(`/api/mailboxes/${mb.id}`, { warmup: out }), "Warmup settings updated");
      if (r) Object.assign(mb, r);
    };
  }

  /* ---------------------------------------------------------------- management */
  async function tabManagement(el, mb) {
    let tags = [...(mb.tags || [])];
    const all = await GET("/api/tags");
    const disabled = mb.status === "disabled";
    el.innerHTML = `<div class="grid g2" style="align-items:start">
      <div class="card"><div class="card-h"><h3>Add Tags</h3></div><div class="card-b">
        <div class="small muted mb-12">Tags help you filter and group sender accounts (for example by client, domain or team).</div>
        <div class="acc-tags" data-box></div>
        <datalist id="acc-tag-dl">${(all.mailbox || []).map((t) => `<option value="${esc(t)}">`).join("")}</datalist>
        <div class="hint mt-4">Type a tag and press Enter. Pick an existing tag from the suggestions.</div>
        <div class="row mt-16"><span class="grow"></span><button class="btn btn-primary" data-save>${icon("check")}Save</button></div></div></div>
      <div class="card"><div class="card-h"><h3>Account status</h3>${mbStatus(mb)}</div><div class="card-b">
        <div class="small muted mb-12">${disabled ? "This account is paused. Campaigns skip it until you resume it." : "Pausing stops campaigns from sending from this account. Reply sync keeps running."}</div>
        <button class="btn ${disabled ? "btn-primary" : ""}" data-toggle>${icon(disabled ? "play" : "pause")}${disabled ? "Resume this account" : "Pause this account"}</button></div></div></div>`;
    const box = $("[data-box]", el);
    const draw = () => {
      box.innerHTML = tags.map((t, i) => `<span class="chip dark">${esc(t)}<span data-rm="${i}" style="cursor:pointer;display:inline-grid">${icon("x")}</span></span>`).join("") +
        `<input list="acc-tag-dl" placeholder="${tags.length ? "" : "Add a tag…"}" data-in>`;
      const inp = $("[data-in]", box);
      const add = () => { const v = inp.value.trim(); if (v && !tags.includes(v)) tags.push(v); inp.value = ""; draw(); $("[data-in]", box).focus(); };
      inp.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
        else if (e.key === "Backspace" && !inp.value && tags.length) { tags.pop(); draw(); $("[data-in]", box).focus(); }
      };
      inp.onchange = () => { if ((all.mailbox || []).includes(inp.value.trim())) add(); };
      $$("[data-rm]", box).forEach((x) => (x.onclick = () => { tags.splice(+x.dataset.rm, 1); draw(); }));
    };
    draw();
    box.onclick = (e) => { if (e.target === box) $("[data-in]", box).focus(); };
    $("[data-save]", el).onclick = async () => {
      const pending = $("[data-in]", box).value.trim();
      if (pending && !tags.includes(pending)) tags.push(pending);
      const r = await act(() => PUT(`/api/mailboxes/${mb.id}`, { tags }), "Tags saved");
      if (r) { mb.tags = r.tags; draw(); loadMailboxes(true); }
    };
    $("[data-toggle]", el).onclick = async () => {
      const r = await act(() => PUT(`/api/mailboxes/${mb.id}`, { status: disabled ? "active" : "disabled" }), disabled ? "Account resumed" : "Account paused");
      if (r) render();
    };
  }

  /* ---------------------------------------------------------------- campaigns */
  async function tabCampaigns(el, mb) {
    const rows = await GET(`/api/mailboxes/${mb.id}/campaigns`);
    el.innerHTML = `<div class="card"><div class="card-h"><h3>Campaigns This Mailbox Belongs To</h3><span class="muted small">${rows.length}</span></div>
      ${rows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Campaign ID</th><th>Campaign Name</th><th>Campaign Status</th><th>Time Added To Campaign</th></tr></thead><tbody>
        ${rows.map((c) => `<tr><td><a href="#/campaign/${c.id}">#${c.id}</a></td><td><a href="#/campaign/${c.id}" style="color:var(--text)" class="bold">${esc(c.name)}</a></td><td>${statusChip(c.status)}</td><td>${esc(fmtDateTime(c.added_at))}</td></tr>`).join("")}
        </tbody></table></div>` : emptyState({ icon: "campaigns", title: "Not used in any campaign yet", text: "Select this account in a campaign's Setup step to start sending from it." })}</div>`;
  }
})();
