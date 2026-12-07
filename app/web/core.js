/* Email Outreach Ultimator - core UI toolkit: API client, router, shell, overlays, editor, charts. */
"use strict";

const S = { meta: null, settings: null, mailboxes: null, counts: {} };

/* ------------------------------------------------------------------ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtNum = (n) => (n == null || isNaN(n) ? "0" : Number(n).toLocaleString());
const fmtPct = (n) => `${(Number(n) || 0).toFixed(Number(n) % 1 === 0 ? 0 : 1)}%`;
const fmtMoney = (n) => "$" + (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const pct = (a, b) => (b ? Math.round((a * 1000) / b) / 10 : 0);
const cap = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const initials = (name, email) => {
  const s = (name || "").trim() || (email || "?").split("@")[0];
  const p = s.split(/[\s._-]+/).filter(Boolean);
  return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase();
};
function fmtDate(ts, tz) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric", timeZone: tz || undefined });
}
function fmtDateTime(ts, tz) {
  if (!ts) return "—";
  try {
    return new Date(ts * 1000).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: tz || undefined });
  } catch (e) { return new Date(ts * 1000).toLocaleString(); }
}
function fmtTime(ts) { return ts ? new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "—"; }
function timeAgo(ts) {
  if (!ts) return "—";
  const d = Date.now() / 1000 - ts, a = Math.abs(d), fut = d < 0;
  const f = (n, u) => (fut ? `in ${n}${u}` : `${n}${u} ago`);
  if (a < 60) return fut ? "in a moment" : "just now";
  if (a < 3600) return f(Math.round(a / 60), "m");
  if (a < 86400) return f(Math.round(a / 3600), "h");
  if (a < 86400 * 7) return f(Math.round(a / 86400), "d");
  return fmtDate(ts);
}
const nowTs = () => Date.now() / 1000;
function toLocalInput(ts) {
  if (!ts) return "";
  const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const fromLocalInput = (s) => (s ? new Date(s).getTime() / 1000 : null);
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const opts = (list, sel, labelFn) => list.map((o) => {
  const v = typeof o === "object" ? o.value : o, l = typeof o === "object" ? o.label : (labelFn ? labelFn(o) : o);
  return `<option value="${esc(v)}" ${String(v) === String(sel ?? "") ? "selected" : ""}>${esc(l)}</option>`;
}).join("");
function readFileText(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(file); });
}
function readFileDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
function pickFile(accept) {
  return new Promise((res) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = accept || "";
    i.onchange = () => res(i.files[0] || null);
    i.click();
  });
}
function htmlToText(html) { const d = document.createElement("div"); d.innerHTML = html || ""; return (d.innerText || d.textContent || "").trim(); }

/* ------------------------------------------------------------------ API */
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", "X-EOU-Token": window.EOU_TOKEN },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
const GET = (p) => api("GET", p);
const POST = (p, b) => api("POST", p, b || {});
const PUT = (p, b) => api("PUT", p, b || {});
const DEL = (p) => api("DELETE", p);
const qs = (o) => {
  const p = Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? "?" + p.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&") : "";
};
/** Run an async action with error toast; returns result or undefined. */
async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg, "ok"); return r; }
  catch (e) { toast(e.message || String(e), "error"); return undefined; }
}
async function exportCsv(body) {
  const r = await act(() => POST("/api/export", body));
  if (r && r.path) toast(`Saved to ${r.path} <a data-open="1">Open folder</a>`, "ok", 7000, (el) => {
    $("a[data-open]", el).onclick = () => POST("/api/open-path", { path: r.path });
  });
}

/* ------------------------------------------------------------------ icons */
const ICONS = {
  campaigns: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/>',
  accounts: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 7l-10 6L2 7"/>',
  analytics: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  moreh: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4 12.5-12.5z"/>',
  external: '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"/>',
  folder: '<path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 7l-10 6L2 7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M20 6L9 17l-5-5"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>', chevronr: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  archive: '<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>',
  reply: '<path d="M9 17l-5-5 5-5"/><path d="M20 18v-2a4 4 0 00-4-4H4"/>',
  forward: '<path d="M15 17l5-5-5-5"/><path d="M4 18v-2a4 4 0 014-4h12"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  click: '<path d="M9 9l5 12 1.8-5.2L21 14 9 9z"/><path d="M7.2 2.2L8 5.1M5.1 8l-2.9-.8M14 4.1L12 6M6 12l-1.9 2"/>',
  bounce: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
  play: '<path d="M6 4l14 8-14 8z"/>', pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z"/>', stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
  download: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8z"/><circle cx="7" cy="7" r="1.5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  user: '<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8"/>',
  link: '<path d="M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  bold: '<path d="M6 4h8a4 4 0 010 8H6zM6 12h9a4 4 0 010 8H6z"/>', italic: '<path d="M19 4h-9M14 20H5M15 4L9 20"/>',
  underline: '<path d="M6 3v7a6 6 0 0012 0V3M4 21h16"/>', strike: '<path d="M16 4H9a3 3 0 00-2.8 4M14 12a4 4 0 010 8H6M4 12h16"/>',
  ol: '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  ul: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  alignl: '<path d="M17 10H3M21 6H3M21 14H3M17 18H3"/>', alignc: '<path d="M18 10H6M21 6H3M21 14H3M18 18H6"/>',
  alignr: '<path d="M21 10H7M21 6H3M21 14H3M21 18H7"/>', alignj: '<path d="M21 10H3M21 6H3M21 14H3M21 18H3"/>',
  quote: '<path d="M3 21c3 0 7-1 7-8V5H3v8h4M14 21c3 0 7-1 7-8V5h-7v8h4"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 00-15-6.7L3 13"/>', redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0115-6.7L21 13"/>',
  code: '<path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/>', eraser: '<path d="M20 20H7L3 16l10-10 7 7-6.5 6.5M6.5 11.5l7 7"/>',
  brush: '<path d="M9.06 11.9l8.07-8.06a2.85 2.85 0 114.03 4.03l-8.06 8.08M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 00-3-3.02z"/>',
  layers: '<path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
  braces: '<path d="M8 3H7a2 2 0 00-2 2v5a2 2 0 01-2 2 2 2 0 012 2v5a2 2 0 002 2h1M16 21h1a2 2 0 002-2v-5a2 2 0 012-2 2 2 0 01-2-2V5a2 2 0 00-2-2h-1"/>',
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>', palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 000 20c.9 0 1.7-.7 1.7-1.7 0-.4-.2-.8-.4-1.1a1.7 1.7 0 011.3-2.8H17a5 5 0 005-5C22 6 17.5 2 12 2z"/>',
  indent: '<path d="M3 8l4 4-4 4M21 12H11M21 6H11M21 18H11"/>', outdent: '<path d="M7 8l-4 4 4 4M21 12H11M21 6H11M21 18H11"/>',
  heading: '<path d="M6 4v16M18 4v16M6 12h12"/>', omega: '<path d="M4 20h5v-2a7 7 0 116 0v2h5"/>',
  zap: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>', shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 010 20 15 15 0 010-20z"/>',
  dollar: '<path d="M12 1v22M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/>', task: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/>',
  note: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  bell: '<path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0"/>', calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  menu: '<path d="M3 12h18M3 6h18M3 18h18"/>', refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0114.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0020.5 15"/>',
  logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>', columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
  key: '<path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 11-7.8 7.8 5.5 5.5 0 017.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>', ban: '<circle cx="12" cy="12" r="10"/><path d="M4.9 4.9l14.2 14.2"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  fire: '<path d="M8.5 14.5A2.5 2.5 0 0011 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 11-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 002.5 2.5z"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  hand: '<path d="M18 11V6a2 2 0 00-4 0v0M14 10V4a2 2 0 00-4 0v2M10 10.5V6a2 2 0 00-4 0v8"/><path d="M18 8a2 2 0 114 0v6a8 8 0 01-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 012.83-2.82L7 15"/>',
};
function icon(name, cls = "") {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
}

/* ------------------------------------------------------------------ status chips */
const STATUS_CHIP = {
  draft: ["Drafted", "outline"], active: ["Active", "green"], paused: ["Paused", "amber"], stopped: ["Stopped", "red"],
  archived: ["Archived", ""], completed: ["Completed", "blue"],
  not_started: ["Not started", ""], in_progress: ["In progress", "blue"], replied: ["Replied", "green"],
  blocked: ["Blocked", "red"], bounced: ["Bounced", "red"], unsubscribed: ["Unsubscribed", "pink"],
  queued: ["Queued", "amber"], scheduled: ["Scheduled", "amber"], sent: ["Sent", "green"], failed: ["Failed", "red"],
  failed_rescheduled: ["Rescheduled", "amber"], skipped: ["Skipped", ""], received: ["Received", "blue"], cancelled: ["Cancelled", ""],
  error: ["Error", "red"], disabled: ["Paused", "amber"],
};
function statusChip(s) { const [l, c] = STATUS_CHIP[s] || [cap(s), ""]; return `<span class="chip ${c}">${esc(l)}</span>`; }
const CAT_COLOR = {
  "Interested": "green", "Meeting Request": "teal", "Information Request": "blue", "Not Interested": "amber",
  "Do Not Contact": "red", "Out Of Office": "purple", "Wrong Person": "pink", "Uncategorizable by AI": "", "Sender Originated Bounce": "red",
};
function catChip(c) { return c ? `<span class="chip ${CAT_COLOR[c] || "outline"}">${esc(c)}</span>` : ""; }
function ring(pctv, opts2 = {}) {
  const r = 18, C = 2 * Math.PI * r, v = Math.max(0, Math.min(100, pctv || 0));
  const inner = opts2.draft ? icon("edit") : `${Math.round(v)}%`;
  return `<div class="ring" title="${opts2.draft ? "Draft" : Math.round(v) + "% of campaign completed"}"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="${r}" fill="none" stroke="#eee" stroke-width="4"/>
  <circle cx="22" cy="22" r="${r}" fill="none" stroke="${opts2.color || "var(--red)"}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(C * v) / 100} ${C}"/></svg><div class="lbl">${inner}</div></div>`;
}
function tipIcon(text) { return `<span class="tip" title="${esc(text)}">?</span>`; }
function emptyState({ icon: ic = "inbox", title, text, action = "" }) {
  return `<div class="empty"><div class="ico">${icon(ic)}</div><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}${action}</div>`;
}
const loadingHTML = (t = "Loading…") => `<div class="loading"><span class="spinner"></span>${esc(t)}</div>`;

/* ------------------------------------------------------------------ toasts */
function toast(msg, type = "", ms = 3800, onEl) {
  let wrap = $(".toasts");
  if (!wrap) { wrap = document.createElement("div"); wrap.className = "toasts"; document.body.appendChild(wrap); }
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = type === "error" ? esc(msg) : msg;
  wrap.appendChild(el);
  if (onEl) onEl(el);
  setTimeout(() => el.remove(), ms);
}

/* ------------------------------------------------------------------ modal / drawer / dialogs */
function modal({ title, body = "", footer, width, onOpen, onClose, drawer = false, closeOnBackdrop = true }) {
  const back = document.createElement("div");
  back.className = drawer ? "drawer-backdrop" : "backdrop";
  const box = document.createElement("div");
  box.className = drawer ? "drawer" : "modal";
  if (width) box.style.width = typeof width === "number" ? width + "px" : width;
  box.innerHTML = `<div class="modal-h"><h2>${title || ""}</h2><button class="icon-btn" data-x>${icon("x")}</button></div>
    <div class="modal-b">${body}</div>${footer === false ? "" : `<div class="modal-f">${footer || `<button class="btn" data-x>Close</button>`}</div>`}`;
  let closed = false;
  const close = (v) => {
    if (closed) return; closed = true;
    back.remove(); if (drawer) box.remove();
    document.removeEventListener("keydown", onKey);
    onClose && onClose(v);
  };
  const onKey = (e) => { if (e.key === "Escape" && $$(".backdrop,.drawer-backdrop").pop() === back) close(); };
  document.addEventListener("keydown", onKey);
  if (closeOnBackdrop) back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  $$("[data-x]", box).forEach((b) => (b.onclick = () => close()));
  if (drawer) { document.body.appendChild(back); document.body.appendChild(box); } else { back.appendChild(box); document.body.appendChild(back); }
  const api2 = { el: box, close, body: $(".modal-b", box), setBody(h) { $(".modal-b", box).innerHTML = h; }, setTitle(h) { $(".modal-h h2", box).innerHTML = h; } };
  onOpen && onOpen(box, api2);
  const f = $("input:not([type=hidden]),textarea,select", $(".modal-b", box));
  if (f && !drawer) setTimeout(() => f.focus(), 30);
  return api2;
}
const drawer = (o) => modal({ ...o, drawer: true });

function confirmDialog({ title = "Are you sure?", message = "", confirmText = "Confirm", danger = false, typeToConfirm = null }) {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal({
      title: esc(title), width: 460,
      body: `<div class="col gap-12"><div>${message}</div>${typeToConfirm ? `<input class="input" data-type placeholder="Type ${esc(typeToConfirm)} to confirm">` : ""}</div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn ${danger ? "btn-primary" : "btn-dark"}" data-ok ${typeToConfirm ? "disabled" : ""}>${esc(confirmText)}</button>`,
      onClose: () => resolve(ok),
      onOpen: (el) => {
        const okb = $("[data-ok]", el);
        okb.onclick = () => { ok = true; m.close(); };
        const t = $("[data-type]", el);
        if (t) t.oninput = () => (okb.disabled = t.value.trim() !== typeToConfirm);
      },
    });
  });
}
function promptDialog({ title, label = "", value = "", placeholder = "Type here", okText = "Save", textarea = false }) {
  return new Promise((resolve) => {
    let out = null;
    const m = modal({
      title: esc(title), width: 460,
      body: `<div class="field">${label ? `<label>${esc(label)}</label>` : ""}${textarea ? `<textarea class="textarea" data-v placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input class="input" data-v value="${esc(value)}" placeholder="${esc(placeholder)}">`}</div>`,
      footer: `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-ok>${esc(okText)}</button>`,
      onClose: () => resolve(out),
      onOpen: (el) => {
        const go = () => { out = $("[data-v]", el).value.trim(); m.close(); };
        $("[data-ok]", el).onclick = go;
        if (!textarea) $("[data-v]", el).onkeydown = (e) => { if (e.key === "Enter") go(); };
      },
    });
  });
}

/* ------------------------------------------------------------------ popovers / menus */
let _pop = null;
function closePopover() { if (_pop) { _pop.remove(); _pop = null; } }
function popover(anchor, html, { onOpen, align = "left", width } = {}) {
  closePopover();
  const el = document.createElement("div");
  el.className = "popover";
  if (width) el.style.width = width + "px";
  el.innerHTML = html;
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  let left = align === "right" ? r.right - w : r.left;
  left = Math.max(8, Math.min(left, innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
  el.style.left = left + "px"; el.style.top = top + "px";
  _pop = el;
  setTimeout(() => {
    const off = (e) => { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) { el.remove(); if (_pop === el) _pop = null; document.removeEventListener("mousedown", off); } };
    document.addEventListener("mousedown", off);
  });
  onOpen && onOpen(el);
  return el;
}
/** items: [{label, icon, danger, disabled, hint (kbd keys string like "R L"), onClick, sep, header}] */
function menu(anchor, items, o = {}) {
  const html = `<div class="menu">${items.map((it, i) => it.sep ? `<div class="sep"></div>` : it.header ? `<div class="mh">${esc(it.header)}</div>` :
    `<div class="mi ${it.danger ? "danger" : ""} ${it.disabled ? "disabled" : ""}" data-i="${i}" title="${esc(it.title || "")}">${it.icon ? icon(it.icon) : ""}<span>${esc(it.label)}</span>${it.hint ? `<span class="kbd">${it.hint.split(" ").map((k) => `<b>${esc(k)}</b>`).join("")}</span>` : ""}</div>`).join("")}</div>`;
  return popover(anchor, html, {
    align: o.align || "right",
    onOpen: (el) => $$(".mi", el).forEach((mi) => (mi.onclick = () => { closePopover(); const it = items[+mi.dataset.i]; it.onClick && it.onClick(); })),
  });
}

/* ------------------------------------------------------------------ router */
const ROUTES = [];
let _routeCleanup = null;
function route(pattern, handler, navKey) {
  const keys = [];
  const rx = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
  ROUTES.push({ rx, keys, handler, navKey });
}
function navigate(hash) { if (location.hash === hash) render(); else location.hash = hash; }
function currentQuery() { const i = location.hash.indexOf("?"); return Object.fromEntries(new URLSearchParams(i >= 0 ? location.hash.slice(i + 1) : "")); }
async function render() {
  closePopover();
  if (_routeCleanup) { try { _routeCleanup(); } catch (e) { /* ignore */ } _routeCleanup = null; }
  const raw = location.hash.replace(/^#/, "") || "/campaigns";
  const path = raw.split("?")[0];
  const view = $("#view");
  for (const r of ROUTES) {
    const m = path.match(r.rx);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      $$(".sidebar .nav").forEach((n) => n.classList.toggle("active", n.dataset.nav === r.navKey));
      view.innerHTML = loadingHTML();
      view.scrollTop = 0;
      try {
        const cleanup = await r.handler(view, params, currentQuery());
        if (typeof cleanup === "function") _routeCleanup = cleanup;
      } catch (e) {
        console.error(e);
        view.innerHTML = `<div class="page">${emptyState({ icon: "bounce", title: "Something went wrong", text: e.message })}</div>`;
      }
      return;
    }
  }
  navigate("#/campaigns");
}
/** register cleanup for intervals etc. created by a view after its first render */
function onLeave(fn) { const prev = _routeCleanup; _routeCleanup = () => { prev && prev(); fn(); }; }

/* ------------------------------------------------------------------ shell */
function renderShell() {
  const ws = (S.settings && S.settings.workspace_name) || "My Workspace";
  const un = (S.settings && S.settings.user_name) || "You";
  $("#app").innerHTML = `
  <header class="topbar">
    <button class="icon-btn" id="hamb" style="color:#d4d4d8">${icon("menu")}</button>
    <div class="brand"><img src="assets/icon.png" alt=""><div><div class="name">Email Outreach <b>Ultimator</b></div><div class="by">by Afzal</div></div></div>
    <div class="ws" id="wsbtn" title="Workspace">${icon("globe")}<span>${esc(ws)}</span>${icon("chevron")}</div>
    <div class="spacer"></div>
    <div class="engine-chip" id="engchip" title="Sending engine status"><span class="dot"></span><span id="engtxt">Engine running</span></div>
    <div class="avatar" id="avbtn" title="${esc(un)}">${esc(initials(un, S.settings && S.settings.user_email))}</div>
  </header>
  <div class="body">
    <nav class="sidebar" id="side">
      <div class="sec">Engage</div>
      <a class="nav" data-nav="campaigns" href="#/campaigns">${icon("campaigns")}<span>Campaigns</span></a>
      <a class="nav" data-nav="inbox" href="#/inbox">${icon("inbox")}<span>Master Inbox</span><span class="count hidden" id="unreadcount"></span></a>
      <a class="nav" data-nav="accounts" href="#/accounts">${icon("accounts")}<span>Sender Accounts</span></a>
      <div class="sec">Performance</div>
      <a class="nav" data-nav="analytics" href="#/analytics">${icon("analytics")}<span>Analytics</span></a>
      <a class="nav pin" data-nav="settings" href="#/settings">${icon("settings")}<span>Settings</span></a>
    </nav>
    <main class="main" id="view"></main>
  </div>`;
  $("#hamb").onclick = () => $("#side").classList.toggle("open");
  $("#wsbtn").onclick = (e) => menu(e.currentTarget, [
    { header: "Workspace" }, { label: ws, icon: "check" }, { sep: true },
    { label: "Rename workspace", icon: "edit", onClick: async () => {
      const v = await promptDialog({ title: "Rename workspace", value: ws });
      if (v) { S.settings = await PUT("/api/settings", { workspace_name: v }); renderShell(); render(); }
    } },
  ], { align: "left" });
  $("#avbtn").onclick = (e) => menu(e.currentTarget, [
    { header: `${un}${S.settings && S.settings.user_email ? " · " + S.settings.user_email : ""}` },
    { label: "Settings", icon: "settings", onClick: () => navigate("#/settings") },
    { label: `About ${S.meta.name}`, icon: "info", onClick: aboutDialog },
    { sep: true },
    { label: "Logout", icon: "logout", onClick: () => toast("This is a local desktop app — there is no account to log out of. Close the window to quit.") },
  ]);
  $("#engchip").onclick = () => navigate("#/settings");
}
function aboutDialog() {
  modal({ title: "About", width: 440, body: `<div class="col gap-12" style="align-items:center;text-align:center">
    <img src="assets/icon.png" style="width:84px;height:84px;border-radius:18px">
    <h2>${esc(S.meta.name)}</h2><div class="muted">Version ${esc(S.meta.version)} · by <b>${esc(S.meta.author)}</b></div>
    <div class="small muted">Multi-mailbox cold email outreach: sequences, scheduling, reply tracking, master inbox and analytics.<br>Your data is stored locally in:<br><span class="mono">${esc(S.meta.data_dir)}</span></div></div>` });
}
async function refreshChrome() {
  try {
    const [c, e] = await Promise.all([GET("/api/inbox/counts"), GET("/api/engine")]);
    S.counts = c;
    const uc = $("#unreadcount");
    if (uc) { uc.textContent = c.unread; uc.classList.toggle("hidden", !c.unread); }
    const chip = $("#engchip");
    if (chip) {
      const on = e.enabled && e.running;
      chip.classList.toggle("off", !on);
      $("#engtxt").textContent = on ? "Sending engine on" : "Sending engine paused";
      chip.title = on ? `Last check ${timeAgo(e.last_tick)}. Emails only send while this app is open.` : "Turn the engine on in Settings";
    }
  } catch (e) { /* ignore */ }
}

/* ------------------------------------------------------------------ rich text editor */
const EMOJIS = "😀 😃 😄 😁 😊 🙂 😉 😍 🤩 🤔 😅 😂 🙌 👏 👍 👌 🙏 💪 🚀 🔥 ✨ 🎉 ✅ ❌ ⭐ 💡 📈 📊 📅 ⏰ 📞 📧 💼 🤝 💰 🎯 👋 ❤️ 😎".split(" ");
const SPECIAL = "€ £ ¥ © ® ™ ° ± × ÷ ≈ ≠ ≤ ≥ ← → ↑ ↓ • … – — « » ¶ § ✓ ✔ ✗ ☐ ☑".split(" ");
/**
 * Editor(container, {value, placeholder, variables:[{label,value}], onChange, templates:bool, footer, minimal, height})
 * returns {getHTML, setHTML, insertText, focus, el}
 */
function Editor(container, o = {}) {
  const vars = o.variables || defaultVariables();
  const minimal = !!o.minimal;
  container.innerHTML = `<div class="editor">
    <div class="editor-tb">
      <button class="tb" data-c="clean" title="Clean HTML">${icon("brush")}</button>
      <button class="tb" data-c="vars" title="Insert variables">${icon("braces")}<span>Variables</span></button>
      ${o.templates ? `<button class="tb" data-c="templates" title="Email templates">${icon("layers")}<span>Templates</span></button>` : ""}
      <span class="div"></span>
      <button class="tb" data-c="bold" title="Bold (Ctrl+B)">${icon("bold")}</button>
      <button class="tb" data-c="italic" title="Italic (Ctrl+I)">${icon("italic")}</button>
      <button class="tb" data-c="underline" title="Underline (Ctrl+U)">${icon("underline")}</button>
      <button class="tb" data-c="moretext" title="More text">${icon("type")}${icon("chevron")}</button>
      <span class="div"></span>
      <button class="tb" data-c="image" title="Insert image">${icon("image")}</button>
      <button class="tb" data-c="link" title="Insert link">${icon("link")}</button>
      <button class="tb" data-c="emoji" title="Emoticons">${icon("smile")}</button>
      <button class="tb" data-c="special" title="Special characters">${icon("omega")}</button>
      <span class="div"></span>
      <button class="tb" data-c="justifyLeft" title="Align left">${icon("alignl")}</button>
      <button class="tb" data-c="justifyCenter" title="Align center">${icon("alignc")}</button>
      <button class="tb" data-c="olmenu" title="Ordered list">${icon("ol")}</button>
      <button class="tb" data-c="morepara" title="More paragraph">${icon("ul")}${icon("chevron")}</button>
      <span class="div"></span>
      <button class="tb" data-c="undo" title="Undo">${icon("undo")}</button>
      <button class="tb" data-c="redo" title="Redo">${icon("redo")}</button>
      <button class="tb" data-c="html" title="Code view">${icon("code")}</button>
      <div class="tb-row hidden" data-row="text">
        <button class="tb" data-c="strikeThrough" title="Strikethrough">${icon("strike")}</button>
        <button class="tb" data-c="subscript" title="Subscript">x<sub>2</sub></button>
        <button class="tb" data-c="superscript" title="Superscript">x<sup>2</sup></button>
        <select class="select sm" data-c="fontName" style="width:130px"><option value="">Font family</option>${["Arial", "Georgia", "Impact", "Tahoma", "Times New Roman", "Verdana"].map((f) => `<option style="font-family:${f}">${f}</option>`).join("")}</select>
        <select class="select sm" data-c="fontSize" style="width:96px"><option value="">Size</option>${[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72, 96].map((s) => `<option>${s}</option>`).join("")}</select>
        <label class="tb" title="Text color">${icon("palette")}<input type="color" data-c="foreColor" style="width:20px;height:18px;border:0;padding:0;background:none"></label>
        <label class="tb" title="Background color">BG<input type="color" data-c="hiliteColor" value="#fff59d" style="width:20px;height:18px;border:0;padding:0;background:none"></label>
        <select class="select sm" data-c="inline" style="width:110px"><option value="">Inline style</option><option value="bigred">Big Red</option><option value="smallblue">Small Blue</option></select>
        <button class="tb" data-c="removeFormat" title="Clear formatting">${icon("eraser")}</button>
      </div>
      <div class="tb-row hidden" data-row="para">
        <button class="tb" data-c="ulmenu" title="Unordered list">${icon("ul")}</button>
        <button class="tb" data-c="justifyRight" title="Align right">${icon("alignr")}</button>
        <button class="tb" data-c="justifyFull" title="Justify">${icon("alignj")}</button>
        <select class="select sm" data-c="formatBlock" style="width:120px"><option value="">Paragraph</option><option value="p">Normal</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option><option value="h4">Heading 4</option><option value="pre">Code</option></select>
        <select class="select sm" data-c="pstyle" style="width:120px"><option value="">Para style</option><option value="gray">Gray</option><option value="bordered">Bordered</option><option value="spaced">Spaced</option><option value="upper">Uppercase</option></select>
        <select class="select sm" data-c="lineh" style="width:110px"><option value="">Line height</option><option value="normal">Default</option><option value="1">Single</option><option value="1.15">1.15</option><option value="1.5">1.5</option><option value="2">Double</option></select>
        <button class="tb" data-c="indent" title="Indent">${icon("indent")}</button>
        <button class="tb" data-c="outdent" title="Outdent">${icon("outdent")}</button>
        <button class="tb" data-c="quote" title="Quote">${icon("quote")}</button>
        <button class="tb" data-c="selectAll" title="Select all">All</button>
      </div>
    </div>
    <div class="editor-body" contenteditable="true" data-ph="${esc(o.placeholder || "Start typing your email…")}" style="${o.height ? `min-height:${o.height}px` : ""}"></div>
    <textarea class="editor-code hidden" spellcheck="false"></textarea>
    ${o.footer ? `<div class="editor-foot">${o.footer}</div>` : ""}
  </div>`;
  const ed = $(".editor", container), body = $(".editor-body", ed), code = $(".editor-code", ed);
  if (minimal) $$('[data-c="templates"],[data-c="special"]', ed).forEach((b) => b.remove());
  body.innerHTML = o.value || "";
  let savedRange = null;
  const save = () => { const s = getSelection(); if (s.rangeCount && body.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); };
  const restore = () => { body.focus(); if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } };
  body.addEventListener("keyup", save); body.addEventListener("mouseup", save); body.addEventListener("blur", save);
  const changed = () => o.onChange && o.onChange(getHTML());
  body.addEventListener("input", changed);
  body.addEventListener("paste", (e) => {
    const html = e.clipboardData.getData("text/html");
    if (html) { e.preventDefault(); document.execCommand("insertHTML", false, sanitize(html)); }
  });
  const exec = (cmd, val = null) => { restore(); document.execCommand("styleWithCSS", false, true); document.execCommand(cmd, false, val); save(); changed(); };
  const insertHTML = (h) => { restore(); document.execCommand("insertHTML", false, h); save(); changed(); };
  const wrapBlockStyle = (style) => {
    restore();
    const s = getSelection(); if (!s.rangeCount) return;
    let n = s.anchorNode; while (n && n !== body && !(n.nodeType === 1 && /^(P|DIV|H\d|LI|BLOCKQUOTE|PRE)$/.test(n.nodeName))) n = n.parentNode;
    if (!n || n === body) { document.execCommand("formatBlock", false, "p"); n = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentNode; }
    Object.assign(n.style, style); changed();
  };
  function getHTML() { return code.classList.contains("hidden") ? body.innerHTML : code.value; }
  function setHTML(h) { body.innerHTML = h || ""; code.value = h || ""; }
  const handlers = {
    clean: () => { setHTML(sanitize(getHTML())); changed(); toast("HTML cleaned", "ok"); },
    vars: (b) => menu(b, vars.map((v) => ({ label: v.label, onClick: () => insertHTML(`{{${v.value}}}`) })), { align: "left" }),
    templates: () => templatePicker((t) => {
      if (getHTML().trim() && !confirm("Replace the current email with this template?")) return;
      setHTML(t.body); changed(); o.onTemplate && o.onTemplate(t);
    }, { current: { subject: o.getSubject ? o.getSubject() : "", body: getHTML() } }),
    moretext: () => { $('[data-row="text"]', ed).classList.toggle("hidden"); $('[data-row="para"]', ed).classList.add("hidden"); },
    morepara: () => { $('[data-row="para"]', ed).classList.toggle("hidden"); $('[data-row="text"]', ed).classList.add("hidden"); },
    image: (b) => popover(b, `<div class="card-b col" style="width:300px"><div class="drop" data-drop style="padding:18px">${icon("upload")}<div class="small mt-8">Drop image or click to upload</div></div>
      <div class="row"><input class="input sm" placeholder="…or paste image URL" data-url><button class="btn btn-sm btn-primary" data-ins>Insert</button></div></div>`, {
      onOpen: (el) => {
        const drop = $("[data-drop]", el);
        const use = async (f) => { if (f) { insertHTML(`<img src="${await readFileDataURL(f)}" style="max-width:100%">`); closePopover(); } };
        drop.onclick = async () => use(await pickFile("image/*"));
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
        drop.ondragleave = () => drop.classList.remove("over");
        drop.ondrop = (e) => { e.preventDefault(); use(e.dataTransfer.files[0]); };
        $("[data-ins]", el).onclick = () => { const u = $("[data-url]", el).value.trim(); if (u) { insertHTML(`<img src="${esc(u)}" style="max-width:100%">`); closePopover(); } };
      },
    }),
    link: (b) => {
      const sel = getSelection().toString();
      popover(b, `<div class="card-b col" style="width:320px"><input class="input sm" placeholder="https://" data-url><input class="input sm" placeholder="Text" data-t value="${esc(sel)}"><button class="btn btn-sm btn-primary" data-ins>Insert link</button></div>`, {
        onOpen: (el) => {
          setTimeout(() => $("[data-url]", el).focus());
          $("[data-ins]", el).onclick = () => {
            let u = $("[data-url]", el).value.trim(); if (!u) return;
            if (!/^(https?:|mailto:)/.test(u)) u = "https://" + u;
            const t = $("[data-t]", el).value.trim() || u;
            insertHTML(`<a href="${esc(u)}">${esc(t)}</a>`); closePopover();
          };
        },
      });
    },
    emoji: (b) => popover(b, `<div class="card-b" style="width:260px;display:flex;flex-wrap:wrap;gap:4px">${EMOJIS.map((e) => `<button class="tb" style="font-size:18px;border:0;background:none;cursor:pointer" data-e="${e}">${e}</button>`).join("")}</div>`,
      { onOpen: (el) => $$("[data-e]", el).forEach((x) => (x.onclick = () => { insertHTML(x.dataset.e); closePopover(); })) }),
    special: (b) => popover(b, `<div class="card-b" style="width:250px;display:flex;flex-wrap:wrap;gap:4px">${SPECIAL.map((e) => `<button style="width:28px;height:28px;border:1px solid var(--line);background:#fff;border-radius:6px;cursor:pointer" data-e="${e}">${e}</button>`).join("")}</div>`,
      { onOpen: (el) => $$("[data-e]", el).forEach((x) => (x.onclick = () => { insertHTML(x.dataset.e); closePopover(); })) }),
    olmenu: (b) => menu(b, [["Default", "decimal"], ["Lower alpha", "lower-alpha"], ["Lower greek", "lower-greek"], ["Lower roman", "lower-roman"], ["Upper alpha", "upper-alpha"], ["Upper roman", "upper-roman"]]
      .map(([l, t]) => ({ label: l, onClick: () => { exec("insertOrderedList"); const s = getSelection(); let n = s.anchorNode; while (n && n.nodeName !== "OL" && n !== body) n = n.parentNode; if (n && n.nodeName === "OL") n.style.listStyleType = t; } })), { align: "left" }),
    ulmenu: (b) => menu(b, [["Default", "disc"], ["Circle", "circle"], ["Disc", "disc"], ["Square", "square"]]
      .map(([l, t]) => ({ label: l, onClick: () => { exec("insertUnorderedList"); const s = getSelection(); let n = s.anchorNode; while (n && n.nodeName !== "UL" && n !== body) n = n.parentNode; if (n && n.nodeName === "UL") n.style.listStyleType = t; } })), { align: "left" }),
    quote: () => exec("formatBlock", "blockquote"),
    html: (b) => {
      const toCode = code.classList.contains("hidden");
      if (toCode) { code.value = body.innerHTML; code.style.minHeight = body.offsetHeight + "px"; }
      else { body.innerHTML = code.value; }
      code.classList.toggle("hidden", !toCode); body.classList.toggle("hidden", toCode); b.classList.toggle("on", toCode); changed();
    },
  };
  $$("button.tb", ed).forEach((b) => {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.onclick = () => { const c = b.dataset.c; if (handlers[c]) handlers[c](b); else exec(c); };
  });
  $$("select[data-c],input[data-c]", ed).forEach((s) => {
    s.onchange = () => {
      const c = s.dataset.c, v = s.value; if (!v && c !== "foreColor") return;
      if (c === "fontSize") { exec("fontSize", 7); $$('font[size="7"]', body).forEach((f) => { f.removeAttribute("size"); f.style.fontSize = v + "px"; }); }
      else if (c === "inline") { const st = v === "bigred" ? "font-size:20px;color:#e10e20" : "font-size:12px;color:#2563eb"; const t = getSelection().toString() || "text"; insertHTML(`<span style="${st}">${esc(t)}</span>`); }
      else if (c === "pstyle") wrapBlockStyle({ gray: { color: "#71717a" }, bordered: { borderTop: "1px solid #ddd", borderBottom: "1px solid #ddd", padding: "8px 0" }, spaced: { letterSpacing: "1px" }, upper: { textTransform: "uppercase" } }[v]);
      else if (c === "lineh") wrapBlockStyle({ lineHeight: v });
      else exec(c, v);
      if (s.tagName === "SELECT") s.value = "";
    };
  });
  return { el: ed, getHTML, setHTML, insertText: (t) => insertHTML(esc(t)), insertHTML, focus: () => body.focus() };
}
function defaultVariables(extra = []) {
  const base = [
    { label: "First name", value: "first_name" }, { label: "Last name", value: "last_name" }, { label: "Email", value: "email" },
    { label: "Company", value: "company" }, { label: "Day of week", value: "sl_day_of_week" }, { label: "Time of day", value: "sl_time_of_day" },
    { label: "Time of day (capitalised)", value: "sl_time_of_day_cap" },
  ];
  const have = new Set(base.map((b) => b.value));
  extra.forEach((f) => { const k = String(f).trim().toLowerCase().replace(/\s+/g, "_"); if (!have.has(k)) { have.add(k); base.push({ label: f, value: k }); } });
  return base;
}
function sanitize(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  $$("script,style,meta,link,iframe,object,embed,xml,o\\:p", d).forEach((n) => n.remove());
  $$("*", d).forEach((n) => {
    [...n.attributes].forEach((a) => { if (/^on/i.test(a.name) || a.name === "class" || /^data-/.test(a.name) || (a.name === "href" && /^javascript:/i.test(a.value))) n.removeAttribute(a.name); });
  });
  return d.innerHTML.replace(/<!--[\s\S]*?-->/g, "");
}

/* ------------------------------------------------------------------ template picker */
async function templatePicker(onSelect, o = {}) {
  let list = await GET("/api/templates");
  let current = null;
  const m = modal({
    title: "Email Templates <span class='muted small' style='font-weight:400'>Browse and select from your template library</span>", width: 920,
    body: `<div class="row top gap-16" style="min-height:440px">
      <div style="width:290px;flex-shrink:0" class="col"><div class="input-icon">${icon("search")}<input class="input" placeholder="Search templates" data-s></div><div data-tree style="overflow:auto;max-height:420px"></div></div>
      <div class="grow card" style="min-height:440px" data-prev>${emptyState({ icon: "layers", title: "Select a template", text: "Pick a template on the left to preview it here." })}</div></div>`,
    footer: `<button class="btn" data-new>${icon("plus")}Create New Template</button><span class="grow"></span><button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-sel disabled>Select this template</button>`,
    onOpen: (el) => {
      const tree = $("[data-tree]", el), prev = $("[data-prev]", el);
      const draw = () => {
        const s = $("[data-s]", el).value.toLowerCase();
        const groups = {};
        list.filter((t) => !s || (t.name + t.subject + t.body).toLowerCase().includes(s)).forEach((t) => {
          const g = t.builtin ? "Template Library" : "My Templates";
          ((groups[g] ||= {})[t.category] ||= []).push(t);
        });
        tree.innerHTML = Object.entries(groups).map(([g, cats]) => `<div class="mh tiny muted bold" style="padding:10px 4px 4px;text-transform:uppercase;letter-spacing:.06em">${esc(g)}${g === "Template Library" ? " <span style='font-weight:400;text-transform:none'>· ready-to-use</span>" : ""}</div>` +
          Object.entries(cats).map(([c, ts]) => `<details open><summary class="bold small" style="padding:6px 4px;cursor:pointer">${esc(c)} <span class="muted">(${ts.length})</span></summary>
          ${ts.map((t) => `<div class="list-item ${current && current.id === t.id ? "active" : ""}" style="padding:7px 10px;border:0;border-radius:8px" data-t="${t.id}"><span class="grow ellipsis small">${esc(t.name)}</span>${!t.builtin ? `<button class="icon-btn sm" data-del="${t.id}" title="Delete">${icon("trash")}</button>` : ""}</div>`).join("")}</details>`).join("")).join("") || `<div class="muted small" style="padding:12px">No templates match.</div>`;
        $$("[data-t]", tree).forEach((it) => (it.onclick = (e) => {
          if (e.target.closest("[data-del]")) return;
          current = list.find((t) => t.id === +it.dataset.t);
          $("[data-sel]", el).disabled = false; draw();
          prev.innerHTML = `<div class="card-h"><div class="col gap-4"><div class="tiny muted">SUBJECT</div><div class="bold">${esc(current.subject || "(empty — replies in the same thread)")}</div></div></div><div class="card-b email-render">${current.body}</div>`;
        }));
        $$("[data-del]", tree).forEach((b) => (b.onclick = async () => {
          if (!(await confirmDialog({ title: "Delete template?", confirmText: "Delete", danger: true }))) return;
          await DEL(`/api/templates/${b.dataset.del}`); list = await GET("/api/templates"); draw();
        }));
      };
      $("[data-s]", el).oninput = draw; draw();
      $("[data-sel]", el).onclick = () => { if (current) { onSelect(current); m.close(); } };
      $("[data-new]", el).onclick = async () => {
        const name = await promptDialog({ title: "Save template", label: "Template Name", placeholder: "e.g. My follow-up" });
        if (!name) return;
        const cur = o.current || { subject: "", body: "" };
        if (!htmlToText(cur.body)) { toast("Write the email first, then save it as a template.", "error"); return; }
        await act(() => POST("/api/templates", { name, subject: cur.subject, body: cur.body }), "Template saved");
        list = await GET("/api/templates"); draw();
      };
    },
  });
}

/* ------------------------------------------------------------------ charts */
const COLORS = { sent: "#e10e20", opened: "#16a34a", clicked: "#d97706", replied: "#2563eb", positive: "#0d9488", bounced: "#7c3aed", unsubscribed: "#db2777", predicted: "#fca5ad", received: "#2563eb" };
function chartTip() { let t = $(".chart-tip"); if (!t) { t = document.createElement("div"); t.className = "chart-tip hidden"; document.body.appendChild(t); } return t; }
/** barChart(el, {labels:[], series:[{key,name,color,values:[]}], height}) grouped bars */
function barChart(el, { labels, series, height = 240 }) {
  const W = Math.max(el.clientWidth || 800, 300), H = height, padL = 36, padB = 26, padT = 10, padR = 8;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; })();
  const n = labels.length, gw = (W - padL - padR) / Math.max(1, n), bw = Math.max(2, Math.min(14, (gw * 0.78) / series.length));
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const y = padT + ((H - padT - padB) * i) / 4, v = Math.round(nice - (nice * i) / 4);
    g += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="#eee"/><text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#a1a1aa">${v}</text>`;
  }
  const step = Math.ceil(n / Math.floor((W - padL) / 54));
  labels.forEach((l, i) => {
    const x0 = padL + gw * i + (gw - bw * series.length) / 2;
    series.forEach((s, j) => {
      const v = s.values[i] || 0, h = ((H - padT - padB) * v) / nice;
      if (v > 0) g += `<rect x="${x0 + j * bw}" y="${H - padB - h}" width="${bw - 1}" height="${h}" rx="2" fill="${s.color}" ${s.dashed ? 'opacity=".9" stroke="' + s.color + '" stroke-dasharray="2 2" fill-opacity=".35"' : ""}/>`;
    });
    g += `<rect x="${padL + gw * i}" y="${padT}" width="${gw}" height="${H - padT - padB}" fill="transparent" data-i="${i}"/>`;
    if (i % step === 0) g += `<text x="${padL + gw * i + gw / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#71717a">${esc(l)}</text>`;
  });
  el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" height="${H}">${g}</svg></div><div class="legend mt-8">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>`;
  const tip = chartTip();
  $$("rect[data-i]", el).forEach((r) => {
    r.onmousemove = (e) => {
      const i = +r.dataset.i;
      tip.innerHTML = `<b>${esc(labels[i])}</b>` + series.map((s) => `<div><i style="background:${s.color}"></i>${esc(s.name)}: ${fmtNum(s.values[i])}</div>`).join("");
      tip.classList.remove("hidden"); tip.style.left = e.clientX + 12 + "px"; tip.style.top = e.clientY + 12 + "px";
    };
    r.onmouseleave = () => tip.classList.add("hidden");
  });
}
/** donut(el, {items:[{label,value,color}], size, center}) */
function donut(el, { items, size = 160, center }) {
  const total = items.reduce((a, b) => a + b.value, 0), r = size / 2 - 12, C = 2 * Math.PI * r;
  let off = 0, arcs = "";
  items.forEach((it) => {
    const len = total ? (C * it.value) / total : 0;
    if (len > 0) arcs += `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${it.color}" stroke-width="18" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}"><title>${esc(it.label)}: ${it.value}</title></circle>`;
    off += len;
  });
  if (!total) arcs = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#eee" stroke-width="18"/>`;
  el.innerHTML = `<div class="row gap-16"><svg width="${size}" height="${size}" style="transform:rotate(-90deg);flex-shrink:0">${arcs}</svg>
    <div class="col gap-4 small" style="min-width:0">${center ? `<div class="bold" style="font-size:20px">${center}</div>` : ""}${items.map((it) => `<div class="row"><i class="dot" style="background:${it.color}"></i><span class="ellipsis grow">${esc(it.label)}</span><b>${fmtNum(it.value)}</b><span class="muted">${fmtPct(pct(it.value, total))}</span></div>`).join("")}</div></div>`;
}
const PALETTE = ["#e10e20", "#16a34a", "#2563eb", "#d97706", "#7c3aed", "#0d9488", "#db2777", "#52525b", "#f97316", "#0ea5e9", "#a1a1aa"];

/* ------------------------------------------------------------------ shared small UI */
function metricCell({ value, pctv, label, color, iconName, zero, title }) {
  return `<div class="metric-cell ${zero ? "zero" : ""}" title="${esc(title || "")}"><div class="mv" style="color:${color || "inherit"}">${iconName ? icon(iconName) : ""}${fmtNum(value)}</div>${pctv !== undefined ? `<div class="mp">${fmtPct(pctv)}</div>` : ""}<div class="ml">${esc(label)}</div></div>`;
}
function kpi({ label, value, sub, iconName, color = "var(--red)", bg = "var(--red-50)", title }) {
  return `<div class="card kpi" title="${esc(title || "")}"><div class="row between"><div class="k">${esc(label)}</div>${iconName ? `<div class="ic" style="background:${bg};color:${color}">${icon(iconName)}</div>` : ""}</div><div class="v">${value}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`;
}
function tabsHTML(tabs, active, hrefFn) {
  return `<div class="tabs">${tabs.map((t) => `<a class="tab ${t.key === active ? "active" : ""}" href="${hrefFn(t.key)}">${esc(t.label)}</a>`).join("")}</div>`;
}
async function loadMailboxes(force) { if (!S.mailboxes || force) S.mailboxes = await GET("/api/mailboxes"); return S.mailboxes; }
function tzSelect(sel, attrs = "") { return `<select class="select" ${attrs}>${opts(S.meta.timezones, sel)}</select>`; }

/* ------------------------------------------------------------------ keyboard two-key shortcuts */
const SHORTCUTS = {};
let _kbuf = "", _kt = 0;
function shortcut(seq, fn) { SHORTCUTS[seq] = fn; }
function clearShortcuts() { Object.keys(SHORTCUTS).forEach((k) => delete SHORTCUTS[k]); }
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return;
  const k = e.key.toUpperCase(); if (k.length !== 1) return;
  const now = Date.now(); _kbuf = now - _kt < 900 ? _kbuf + k : k; _kt = now;
  const fn = SHORTCUTS[_kbuf.slice(-2)]; if (fn) { e.preventDefault(); _kbuf = ""; fn(); }
});

/* ------------------------------------------------------------------ boot */
async function boot() {
  try {
    [S.meta, S.settings] = await Promise.all([GET("/api/meta"), GET("/api/settings")]);
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif">Could not reach the app engine: ${esc(e.message)}</div>`;
    return;
  }
  renderShell();
  window.addEventListener("hashchange", render);
  render();
  refreshChrome();
  setInterval(refreshChrome, 20000);
}
