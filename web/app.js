/* Cantilever Field Ops - dashboard client. Plain JS, no build step.
 * Pages: #/overview, #/quadruped, #/total-station, #/rosmaster.
 * Every panel shows real device data only; with no device connected it shows "–" / "Not connected".
 */
"use strict";

const CFG = window.FIELD_OPS_CONFIG || { apiBase: "" };
const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const DASH = "–";

let S = { quadruped: null, s9: null, rosmaster: null };
let EVENTS = [];
let ws = null;
let TOKEN = localStorage.getItem("fieldops_token") || "";
const authHeaders = () => (TOKEN ? { Authorization: "Bearer " + TOKEN } : {});

const PAGES = {
  overview: "System overview",
  quadruped: "Unitree AS2 quadruped",
  "total-station": "S9 HP total station",
  rosmaster: "ROSMASTER A1",
};

// ------------------------------------------------------------------ helpers
function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), err ? 6000 : 3000);
}

async function api(path, body, btn) {
  btn && btn.classList.add("busy");
  try {
    const r = await fetch(CFG.apiBase + path, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { showLogin(); throw new Error("Please log in again."); }
    if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : `HTTP ${r.status}`);
    return j.result;
  } catch (e) {
    toast(e.message, true);
    throw e;
  } finally {
    btn && btn.classList.remove("busy");
  }
}
const send = (path, body, btn) => api(path, body, btn).catch(() => {});

function fmtDMS(deg) {
  if (deg == null || isNaN(deg)) return DASH;
  let d = ((deg % 360) + 360) % 360;
  let D = Math.floor(d), mF = (d - D) * 60, M = Math.floor(mF), sec = (mF - M) * 60;
  if (sec >= 59.95) { sec = 0; M += 1; }
  if (M >= 60) { M = 0; D = (D + 1) % 360; }
  return `${D}°${String(M).padStart(2, "0")}'${sec.toFixed(1).padStart(4, "0")}"`;
}
const f13 = (v, unit = "") => (v == null ? "N.A" : `${Number(v).toFixed(13)}${unit}`);
const fx = (v, n, unit = "") => (v == null ? DASH : `${Number(v).toFixed(n)}${unit}`);

/** Accepts 123.4567, "123 45 30", "123°45'30\"" or "123-45-30". Returns decimal degrees. */
function parseAngle(txt) {
  const t = String(txt).trim();
  if (!t) throw new Error("Enter an angle.");
  if (/^-?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  const parts = t.split(/[°'"\s:-]+/).filter(Boolean).map(Number);
  if (!parts.length || parts.some(isNaN) || parts.length > 3) throw new Error(`Can't read angle "${t}".`);
  const [d, m = 0, s = 0] = parts;
  return d + m / 60 + s / 3600;
}
function fmtDur(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${x}s` : `${x}s`;
}
const fmtTime = (t) => new Date(t * 1000).toLocaleTimeString([], { hour12: false });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const setClass = (el, cls, on) => el && el.classList.toggle(cls, !!on);
function setPill(el, text, kind) { if (!el) return; el.textContent = text; el.className = el.className.replace(/\b(ok|warn|bad|info)\b/g, "").trim() + (kind ? " " + kind : ""); }
function setText(id, v) { const el = $(id); if (el) el.textContent = v; }
function chip(id, text, kind) { const el = $(id); el.textContent = text; el.className = "chip " + (kind || ""); }
function dot(id, kind) { const el = $(id); if (el) el.className = "dot " + (kind || ""); }

// ------------------------------------------------------------------ router
const keys = new Set();
function route() {
  const page = (location.hash.match(/^#\/([\w-]+)/) || [])[1];
  const name = PAGES[page] ? page : "overview";
  $$(".page").forEach((p) => p.classList.toggle("active", p.dataset.page === name));
  $$("[data-route]").forEach((a) => a.classList.toggle("active", a.dataset.route === name));
  $("crumb-page").textContent = PAGES[name];
  document.title = `${PAGES[name]} · Cantilever Field Ops`;
  keys.clear();
}
const currentPage = () => (document.querySelector(".page.active") || {}).dataset?.page;

// ------------------------------------------------------------------ websocket
let pingTimer = null;
function wsUrl() {
  const base = CFG.apiBase || location.origin;
  return base.replace(/^http/, "ws") + "/ws" + (TOKEN ? "?token=" + encodeURIComponent(TOKEN) : "");
}
function connectWS() {
  $("backend-host").textContent = (CFG.apiBase || location.origin).replace(/^https?:\/\//, "");
  ws = new WebSocket(wsUrl());
  ws.onopen = () => {
    dot("ws-dot", "ok"); $("ws-text").textContent = "Backend live";
    pingTimer = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: "ping", t: performance.now() })), 2000);
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === "rm_claim") {
      RM.claiming = false;
      RM.armed = !!msg.ok;
      if (msg.ok) RM.lock = { mine: true, locked: false };
      else toast("Driving: controlled by another user", true);
      renderRosmaster(S.rosmaster);
      return;
    }
    if (msg.type === "pong") { $("rtt").textContent = `${Math.round(performance.now() - msg.t)} ms`; return; }
    if (msg.type === "state") {
      if (msg.events && msg.events.length) {
        const known = new Set(EVENTS.map((e) => e.id));
        EVENTS = EVENTS.concat(msg.events.filter((e) => !known.has(e.id))).slice(-500);
        msg.events.filter((e) => e.level === "critical").forEach((e) => toast(e.msg, true));
      }
      S = msg.state;
      RM.lock = msg.rm_drive || { mine: false, locked: false };
      // Someone else took over (or our lock timed out): stop sending drive commands
      if (RM.armed && !RM.lock.mine && !RM.claiming) { RM.armed = false; keys.clear(); }
      render();
    }
  };
  ws.onclose = (ev) => {
    clearInterval(pingTimer);
    if (ev.code === 4401) { ws = null; showLogin(); return; }
    dot("ws-dot", "bad"); $("ws-text").textContent = "Backend offline, retrying…";
    $("rtt").textContent = DASH;
    S = { quadruped: null, s9: null, rosmaster: null };
    render();
    setTimeout(() => { if (!$("login").classList.contains("hidden")) return; connectWS(); }, 2000);
  };
}

// ------------------------------------------------------------------ render
function render() {
  renderNav();
  renderOverview();
  renderQuadruped(S.quadruped);
  renderS9(S.s9);
  renderRosmaster(S.rosmaster);
  renderEvents();
}

const quadKind = (r) => (!r ? "" : r.estop ? "bad" : r.online ? "ok" : "");
const s9Kind = (t) => (!t ? "" : t.state === "connected" ? "ok" : t.state === "connecting" ? "warn" : "");
const rmKind = (m) => (!m ? "" : m.driver_node ? "ok" : "warn");
const hostName = (h) => (h === "rosmaster" ? "ROSMASTER A1" : "Unitree AS2");

function renderNav() {
  dot("nav-quad-dot", quadKind(S.quadruped));
  dot("nav-s9-dot", s9Kind(S.s9));
  dot("nav-rm-dot", rmKind(S.rosmaster));
}

// ---------- overview
function renderOverview() {
  const q = S.quadruped, t = S.s9, m = S.rosmaster;
  const n = [q, t && t.state === "connected" ? t : null, m].filter(Boolean).length;
  setPill($("ov-status-pill"), `${n} of 3 devices connected`, n === 3 ? "ok" : n ? "warn" : "");
  $("ov-stop-all").disabled = !(q || m);

  dot("ov-q-dot", quadKind(q));
  setText("ov-q-status", q ? (q.estop ? "E-stop" : "Online") : "Not connected");
  setText("ov-q-mode", q ? q.mode : DASH);
  setText("ov-q-batt", q ? `${q.battery.toFixed(0)}%` : DASH);
  setText("ov-q-pose", q ? `${q.pose.x.toFixed(2)}, ${q.pose.y.toFixed(2)}` : DASH);
  setText("ov-q-hb", q ? `${q.heartbeat_ms} ms` : DASH);

  dot("ov-s9-dot", s9Kind(t));
  setText("ov-s9-status", t ? t.state : "Not connected");
  setText("ov-s9-link", t && t.host ? `${hostName(t.host)} · ${t.link}` : DASH);
  setText("ov-s9-angles", t && t.ha != null ? `${fmtDMS(t.ha)} / ${fmtDMS(t.va)}` : DASH);
  setText("ov-s9-sd", t && t.sd ? `${t.sd.toFixed(4)} m` : DASH);
  setText("ov-s9-search", t && t.search ? t.search : DASH);

  dot("ov-rm-dot", rmKind(m));
  setText("ov-rm-status", m ? "Online" : "Not connected");
  setText("ov-rm-node", m ? (m.driver_node ? "running" : "not running") : DASH);
  setText("ov-rm-volt", m && m.voltage != null ? `${m.voltage.toFixed(2)} V` : DASH);
  setText("ov-rm-speed", m && m.vel ? `${m.vel.x.toFixed(2)} m/s` : DASH);

  const rs = t && t.resection;
  setText("ov-rs-time", rs ? rs.time : "none yet");
  setText("ov-rs-x", rs ? fx(rs.station.x, 1, " mm") : DASH);
  setText("ov-rs-y", rs ? fx(rs.station.y, 1, " mm") : DASH);
  setText("ov-rs-z", rs ? fx(rs.station.z, 1, " mm") : DASH);
  setText("ov-meas-count", t && t.measurements ? String(t.measurements.length) : DASH);
}

// ---------- quadruped
function renderQuadruped(r) {
  const on = !!r;
  const status = !on ? ["Not connected", ""] : r.estop ? ["E-stop", "bad"] : !r.online ? ["Offline", "bad"] : r.battery < 20 ? ["Low battery", "warn"] : ["Operational", "ok"];
  setPill($("q-status-pill"), ...status);
  const modeName = on ? ({ idle: "Idle", teleop: "Teleop", going_home: "Going home", docked: "Docked", estop: "E-stop" }[r.mode] || r.mode) : DASH;

  setText("q-status", on ? `${modeName} · ${r.stance}` : "Not connected");
  setText("q-uptime", on ? fmtDur(r.uptime) : DASH);
  setText("q-hb", on ? `${r.heartbeat_ms} ms` : DASH);
  $("q-batt").innerHTML = on ? `${r.battery.toFixed(0)}% ${r.charging ? "<small>charging</small>" : ""}` : DASH;
  $("q-batt-bar").style.width = on ? r.battery + "%" : "0";
  $("q-batt-bar").style.background = on && r.battery < 20 ? "var(--red)" : "var(--orange)";
  setText("q-temp", on ? `${r.temperature.toFixed(1)} °C` : DASH);
  $("q-speed").innerHTML = on ? `${r.speed.toFixed(2)} <small>m/s</small>` : DASH;
  const j = on && r.jetson;
  setText("q-cpu", j ? `${j.cpu}%` : DASH);
  setText("q-gpu", j ? `${j.gpu}%` : DASH);
  setText("q-mem", j ? `${j.mem}%` : DASH);
  setText("q-soc", j ? `${j.temp} °C` : DASH);

  setText("q-ctrl-mode", on ? r.mode : DASH);
  const es = $("q-estop");
  es.classList.toggle("engaged", on && r.estop);
  es.innerHTML = on && r.estop ? "<span>↺</span> RESET E-STOP" : "<span>⊗</span> E-STOP";
  es.disabled = !on;
  setClass($("q-teleop"), "on", on && r.mode === "teleop");
  $("q-pad").classList.toggle("hidden", !on || r.mode !== "teleop");
  setClass($("q-stand"), "on", on && r.stance === "stand");
  setClass($("q-sit"), "on", on && r.stance === "sit");
  setClass($("q-dock"), "on", on && r.docked);
  setClass($("q-undock"), "on", on && !r.docked);
  $$("[data-quad], #q-teleop").forEach((b) => (b.disabled = !on || r.estop));

  setPill($("q-ops-mode"), on ? modeName : "Not connected", on && r.estop ? "bad" : on && !["idle", "docked"].includes(r.mode) ? "info" : "");
  setText("q-ops-mission", on && r.mode === "going_home" ? "Returning to dock" : "No mission running");

  if (on) {
    setText("q-pose", `pose: (${r.pose.x.toFixed(2)}, ${r.pose.y.toFixed(2)}) ${r.pose.yaw.toFixed(0)}°`);
    setPill($("q-loc-pill"), r.localized ? "Localized" : "Not localized", r.localized ? "ok" : "bad");
  } else {
    setText("q-pose", "pose: –");
    setPill($("q-loc-pill"), "No robot", "");
  }
}

function wireQuadruped() {
  $$("[data-quad]").forEach((b) => b.addEventListener("click", () => send(`/api/quadruped/${b.dataset.quad}`, {}, b)));
  $("q-estop").addEventListener("click", () => send(S.quadruped && S.quadruped.estop ? "/api/quadruped/reset_estop" : "/api/quadruped/estop"));
  $("q-teleop").addEventListener("click", (e) => send("/api/quadruped/teleop", { enabled: !(S.quadruped && S.quadruped.mode === "teleop") }, e.target));
  $("ov-stop-all").addEventListener("click", () => { rmDisarm(); send("/api/stop_all"); });
}

// ---------- total station
const S9_UI = { host: "quadruped", link: "bluetooth" };
let lastMeasKey = "";

function renderS9(t) {
  const conn = !!t && t.state === "connected";
  const state = t ? t.state : "disconnected";
  const label = { connected: "Connected", connecting: "Connecting…", disconnected: "Not connected" }[state] || state;
  setPill($("s9-pill"), label, s9Kind(t));
  setPill($("s9-status-pill"), label, s9Kind(t));
  setText("s9-host-label", t && t.host ? `via ${hostName(t.host)} · ${t.link} ${t.port}` : `via ${hostName(S9_UI.host)} · ${S9_UI.link === "rs232" ? "RS232" : "Bluetooth"}`);

  // host / link / port are fixed while a session is open
  const idle = state === "disconnected";
  $$("#s9-host button, #s9-link button").forEach((b) => (b.disabled = !idle));
  setClass($("s9-host"), "locked", !idle); setClass($("s9-link"), "locked", !idle);
  $("s9-port").disabled = !idle;
  const cb = $("s9-connect");
  cb.textContent = conn ? "Disconnect" : state === "connecting" ? "Connecting…" : "Connect";
  cb.disabled = state === "connecting";
  $$("[data-s9]").forEach((b) => (b.disabled = !conn && b.dataset.s9 !== "resection"));
  $$(".ts-grid .col:nth-child(3) input").forEach((i) => (i.disabled = !conn));
  $("ts-res-btn") && ($("ts-res-btn").disabled = !(t && t.measurements && t.measurements.length >= 3));

  // init steps
  const init = (t && t.init) || {};
  $$("#s9-init li").forEach((li) => {
    const st = init[li.dataset.step];
    li.className = st === "ok" ? "ok" : "";
    li.querySelector(".dot").className = "dot " + (st === "ok" ? "ok" : st === "fail" ? "bad" : st === "pending" ? "warn" : "");
  });

  // live readings
  const has = conn && t.ha != null;
  setText("s9-ha", has ? fmtDMS(t.ha) : DASH);
  setText("s9-va", has ? fmtDMS(t.va) : DASH);
  setText("s9-sd", has && t.sd ? `${t.sd.toFixed(4)} m` : DASH);
  setText("s9-stream-age", has && t.stream_t ? `${(Date.now() / 1000 - t.stream_t).toFixed(1)} s ago` : "no stream");
  if (!has) {
    [["s9-search", "Search"], ["s9-locked", "Prism"], ["s9-motion", "Motion"], ["s9-face", "Face"], ["s9-tiltstat", "Tilt"], ["s9-target", "Target"]]
      .forEach(([id, l]) => chip(id, `${l} –`));
  } else {
    const sc = { idle: ["Search idle", ""], searching: ["Searching…", "info"], locked: ["Search done", "ok"], not_found: ["Not found", "bad"] }[t.search] || [t.search, ""];
    chip("s9-search", ...sc);
    chip("s9-locked", t.prism_locked ? "Prism locked" : "Not locked", t.prism_locked ? "ok" : "");
    chip("s9-motion", t.motion === "moving" ? "Moving" : "Still", t.motion === "moving" ? "warn" : "");
    chip("s9-face", `Face ${t.face}`, t.face === 2 ? "info" : "");
    chip("s9-tiltstat", ...tiltStatus(t.sighting, t.trunnion));
    chip("s9-target", t.target ? `${t.target}${t.target_id ? " " + t.target_id : ""}` : "Target not set");
  }
  const rd = {
    ha: has ? f13(t.ha, "°") : DASH, ha_adj: has ? f13(t.ha_adj, "°") : DASH, va: has ? f13(t.va, "°") : DASH,
    sighting: has ? f13(t.sighting, "°") : DASH, trunnion: has ? f13(t.trunnion, "°") : DASH,
    sd: has ? (t.sd ? f13(t.sd, " m") : "N.A") : DASH,
    tilt_comp: conn && t.tilt_comp != null ? String(t.tilt_comp) : DASH,
    window: conn && t.search_window ? `${f13(t.search_window.x)} / ${f13(t.search_window.y)}` : DASH,
  };
  $$("#s9-readings b").forEach((b) => (b.textContent = rd[b.dataset.k]));
  const c = (conn && t.corrections) || null;
  $$("#s9-corr b").forEach((b) => {
    const k = b.dataset.k;
    b.textContent = !c ? DASH : f13(c[k], k === "pressure" ? " hPa" : k.includes("coll") || k === "trunnion_axis" ? "°" : "");
  });

  // measurements + resection selectors
  const ms = (t && t.measurements) || [];
  const key = ms.length + ":" + (ms.length ? ms[ms.length - 1].index : "");
  if (key !== lastMeasKey) {
    lastMeasKey = key;
    $("meas-body").innerHTML = ms.length ? ms.slice().reverse().map(measRow).join("") : `<tr><td colspan="12" class="muted">No measurements.</td></tr>`;
    const dates = [...new Set(ms.map((m) => (m.time || "").slice(0, 10)))].filter(Boolean);
    const ds = $("rs-date"), prevDate = ds.value;
    ds.innerHTML = dates.length ? dates.map((d) => `<option>${d}</option>`).join("") : `<option value="">–</option>`;
    if (dates.includes(prevDate)) ds.value = prevDate; else if (dates.length) ds.value = dates[dates.length - 1];
    fillResectionSelects();
  }

  // resection
  const rs = t && t.resection;
  const st = (t && t.resection_settings) || null;
  $$("#rs-settings b").forEach((b) => {
    const k = b.dataset.k;
    b.textContent = !st ? DASH
      : k === "passive_pc" || k === "active_pc" ? `${st[k]} mm`
      : k === "temperature" ? `${st.temperature} °C`
      : k === "k" ? String(st.k)
      : `${st.curvature ? "on" : "off"} / ${st.refraction ? "on" : "off"}`;
  });
  const row = (n, p) => `<tr><td>${n}</td><td>${p ? fx(p.x, 1) : DASH}</td><td>${p ? fx(p.y, 1) : DASH}</td><td>${p ? fx(p.z, 1) : DASH}</td></tr>`;
  $("rs-coords").innerHTML = row("TS", rs && rs.station) + row("OP", rs && { x: 0, y: 0, z: 0 }) + row("XP", rs && rs.xp) + row("P3", rs && rs.p3);
  const ck = (rs && rs.checks) || {};
  $$("#rs-checks b").forEach((b) => {
    const v = ck[b.dataset.k];
    b.textContent = v == null ? DASH : Array.isArray(v) ? v.map((x) => x.toFixed(1)).join(" / ") + " mm" : `${v.toFixed(1)} mm`;
  });
}

function tiltStatus(s, t) {
  if (s == null || t == null) return ["Tilt –", ""];
  if (s === 0 && t === 0) return ["Out of tilt (> 0.5°)", "bad"];
  if (Math.abs(s) > 0.1 || Math.abs(t) > 0.1) return ["Out of tilt", "warn"];
  return ["Within tilt", "ok"];
}

function measRow(m) {
  return `<tr><td>${m.index}</td><td>${esc(m.time)}</td><td>${fmtDMS(m.ha)}</td><td>${fmtDMS(m.va)}</td><td>${fx(m.sd, 4)}</td><td>${fx(m.ha_adj, 4)}</td><td>${m.face ?? DASH}</td><td>${fx(m.sighting, 4)}</td><td>${fx(m.trunnion, 4)}</td><td>${esc(m.target)}</td><td>${m.target_id ?? ""}</td><td>${fx(m.pressure, 1)}</td></tr>`;
}

function fillResectionSelects() {
  const ms = ((S.s9 && S.s9.measurements) || []).filter((m) => (m.time || "").startsWith($("rs-date").value));
  ["op", "xp", "p3"].forEach((k, i) => {
    const sel = $("rs-" + k), prev = sel.value;
    sel.innerHTML = ms.map((m) => `<option value="${m.index}">${m.index}</option>`).join("");
    if (ms.some((m) => String(m.index) === prev)) sel.value = prev;
    else if (ms[i]) sel.value = ms[i].index;
  });
}

function s9Body(action) {
  switch (action) {
    case "target_multitrack": {
      const id = parseInt($("s9-mt-id").value, 10);
      if (!(id >= 1 && id <= 8)) throw new Error("Prism ID must be 1 to 8.");
      return { target_id: id };
    }
    case "search_window": {
      const x = parseFloat($("s9-win-x").value), y = parseFloat($("s9-win-y").value);
      if (!(x >= 2 && y >= 2)) throw new Error("Search window must be at least 2 degrees for both HA and VA.");
      return { x, y };
    }
    case "set_ha": return { deg: parseAngle($("s9-setha").value) };
    case "turn": return { ha: parseAngle($("s9-turn-ha").value), va: parseAngle($("s9-turn-va").value) };
    case "resection": {
      const ids = ["op", "xp", "p3"].map((k) => parseInt($("rs-" + k).value, 10));
      if (ids.some(isNaN)) throw new Error("Pick three measurements (OP, XP, P3).");
      return { date: $("rs-date").value, op: ids[0], xp: ids[1], p3: ids[2] };
    }
    default: return {};
  }
}

function wireS9() {
  const seg = (id, key, after) => $$(`#${id} button`).forEach((b) => b.addEventListener("click", () => {
    S9_UI[key] = b.dataset.val;
    $$(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
    after && after();
    renderS9(S.s9);
  }));
  seg("s9-host", "host");
  seg("s9-link", "link", () => ($("s9-port").placeholder = S9_UI.link === "bluetooth" ? "/dev/rfcomm0" : "/dev/ttyUSB0"));
  $("s9-connect").addEventListener("click", (e) => {
    if (S.s9 && S.s9.state === "connected") return send("/api/s9/close", {}, e.target);
    const port = $("s9-port").value.trim() || $("s9-port").placeholder;
    send("/api/s9/connect", { host: S9_UI.host, link: S9_UI.link, port }, e.target);
  });
  $$("[data-s9]").forEach((b) => b.addEventListener("click", () => {
    let body;
    try { body = s9Body(b.dataset.s9); } catch (e) { return toast(e.message, true); }
    send(`/api/s9/${b.dataset.s9}`, body, b);
  }));
  $("rs-date").addEventListener("change", fillResectionSelects);
}

// ---------- rosmaster
const RM = { armed: false, v: 0, w: 0, buzzing: false, claiming: false, lock: { mine: false, locked: false } };

// Only one dashboard user can drive at a time. The server hands out the "driving lock".
function rmDisarm() {
  const was = RM.armed;
  RM.armed = false; RM.claiming = false; keys.clear();
  if (was && ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "rm_release" }));
}

function renderRosmaster(m) {
  const on = !!m;
  setPill($("rm-status-pill"), on ? (m.driver_node ? "Online" : "Driver not running") : "Not connected", rmKind(m));
  setText("rm-volt", on && m.voltage != null ? `${m.voltage.toFixed(2)} V` : DASH);
  setText("rm-ed", on && m.edition != null ? m.edition.toFixed(2) : DASH);
  setText("rm-vx", on && m.vel ? `${m.vel.x.toFixed(2)} m/s` : DASH);
  setText("rm-wz", on && m.vel ? `${m.vel.wz.toFixed(2)} rad/s` : DASH);
  const v3 = (o) => (o ? `${o.x.toFixed(2)}  ${o.y.toFixed(2)}  ${o.z.toFixed(2)}` : DASH);
  setText("rm-acc", on && m.imu ? v3(m.imu.accel) : DASH);
  setText("rm-gyr", on && m.imu ? v3(m.imu.gyro) : DASH);
  setText("rm-mag", on && m.mag ? v3(m.mag) : DASH);
  setText("rm-joints", on && m.joints ? `${m.joints.length} joints` : DASH);
  setText("rm-scan-rate", on && m.scan ? `${m.scan.hz.toFixed(1)} Hz` : "no /scan");


  if (!on) RM.armed = false;
  const other = on && RM.lock.locked && !RM.armed;
  setClass($("rm-drive"), "on", RM.armed);
  $("rm-drive").textContent = RM.armed ? "Driving enabled" : other ? "Driving: controlled by another user" : "Enable driving";
  $("rm-drive").disabled = !on || other || RM.claiming;
  $("rm-stop").disabled = !on;
  $$("[data-pad=rosmaster] button").forEach((b) => (b.disabled = !on || !RM.armed));
  ["rm-servo-send", "rm-buzz-hold", "rm-buzz-off", "rm-s1", "rm-s2"].forEach((id) => ($(id).disabled = !on));
  setText("rm-cmd-v", on && RM.armed ? RM.v.toFixed(2) : DASH);
  setText("rm-cmd-w", on && RM.armed ? RM.w.toFixed(2) : DASH);
  drawScan(on && m.scan);
}

function wireRosmaster() {
  const bindVal = (id, fmt) => { const i = $(id); const f = () => ($(id + "-val").textContent = fmt(+i.value)); i.addEventListener("input", f); f(); };
  bindVal("rm-max-v", (v) => `${v.toFixed(2)} m/s`);
  bindVal("rm-max-w", (v) => `${v.toFixed(2)} rad/s`);
  bindVal("rm-s1", (v) => `${v}`);
  bindVal("rm-s2", (v) => `${v}`);
  $("rm-drive").addEventListener("click", () => {
    if (RM.armed) {
      rmDisarm();
      send("/api/rosmaster/stop");
    } else if (ws && ws.readyState === 1) {
      RM.claiming = true;  // wait for the server to say yes before driving
      ws.send(JSON.stringify({ type: "rm_claim" }));
    }
    renderRosmaster(S.rosmaster);
  });
  $("rm-stop").addEventListener("click", () => { rmDisarm(); send("/api/rosmaster/stop"); renderRosmaster(S.rosmaster); });
  $("rm-servo-send").addEventListener("click", (e) => send("/api/rosmaster/servo", { s1: +$("rm-s1").value, s2: +$("rm-s2").value }, e.target));
  const hold = $("rm-buzz-hold");
  hold.addEventListener("pointerdown", () => { RM.buzzing = true; send("/api/rosmaster/buzzer", { on: true }); });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => hold.addEventListener(ev, () => {
    if (RM.buzzing) { RM.buzzing = false; send("/api/rosmaster/buzzer", { on: false }); }
  }));
  $("rm-buzz-off").addEventListener("click", () => send("/api/rosmaster/buzzer", { on: false }));
}

function drawScan(scan) {
  const svg = $("rm-scan");
  if (!svg.dataset.built) {
    svg.dataset.built = "1";
    let h = "";
    for (const r of [1, 2, 3, 4, 5, 6]) h += `<circle r="${r}" fill="none" stroke="#222935" stroke-width="0.03"/><text x="${(r * 0.71 + 0.05).toFixed(2)}" y="${(-r * 0.71).toFixed(2)}" font-size="0.28" fill="#4a5568">${r} m</text>`;
    h += `<line x1="-6.2" x2="6.2" stroke="#222935" stroke-width="0.03"/><line y1="-6.2" y2="6.2" stroke="#222935" stroke-width="0.03"/>`;
    h += `<g id="rm-pts"></g><polygon points="0,-0.35 0.22,0.25 -0.22,0.25" fill="#3ec7c7"/>`;
    h += `<text id="rm-scan-empty" y="2.8" font-size="0.42" fill="#5c6678" text-anchor="middle">No scan data</text>`;
    svg.innerHTML = h;
  }
  $("rm-scan-empty").style.display = scan ? "none" : "";
  if (!scan) { $("rm-pts").innerHTML = ""; return; }
  // ROS +x (forward) is drawn upwards, +y (left) to the left.
  // The SLAM C1 is mounted facing backwards on the ROSMASTER, so its angle 0 points to the rear:
  // LIDAR_YAW turns the scan 180 degrees so the front of the car is up.
  const LIDAR_YAW = Math.PI;
  const pts = [];
  scan.ranges.forEach((r, i) => {
    if (!(r > 0) || r > 6.2) return;
    const a = scan.angle_min + i * scan.angle_increment + LIDAR_YAW;
    pts.push(`<circle cx="${(-r * Math.sin(a)).toFixed(3)}" cy="${(-r * Math.cos(a)).toFixed(3)}" r="0.04"/>`);
  });
  $("rm-pts").innerHTML = `<g fill="#f08a24">${pts.join("")}</g>`;
}

// ------------------------------------------------------------------ events (alerts / logs)
let lastEvRendered = -1;
function renderEvents() {
  const lastId = EVENTS.length ? EVENTS[EVENTS.length - 1].id : 0;
  if (lastId === lastEvRendered) return;
  lastEvRendered = lastId;
  const row = (e) => `<div class="ev ${e.level}"><span class="mono muted">${fmtTime(e.t)}</span><span class="src">${esc(e.source)}</span><span class="msg">${esc(e.msg)}</span></div>`;
  $$("[data-events]").forEach((box) => {
    const src = box.dataset.events, alertsOnly = box.hasAttribute("data-alerts");
    let list = EVENTS.filter((e) => src === "*" || e.source === src);
    if (alertsOnly) list = list.filter((e) => e.level !== "info" && Date.now() / 1000 - e.t < 12 * 3600);
    list = list.slice(-60).reverse();
    box.innerHTML = list.length ? list.map(row).join("") : `<div class="muted pad">${alertsOnly ? "No alerts in the past 12 h." : "Nothing logged yet."}</div>`;
  });
}

// ------------------------------------------------------------------ keyboard + pads (quadruped and rosmaster)
function wireKeys() {
  const typing = () => ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName) && document.activeElement.type !== "range";
  window.addEventListener("keydown", (e) => {
    const page = currentPage();
    if (e.key === "Escape") {
      // Esc = stop for the page you are on
      if (page === "quadruped" && S.quadruped && !S.quadruped.estop) send("/api/quadruped/estop");
      if (page === "rosmaster" && S.rosmaster) { rmDisarm(); send("/api/rosmaster/stop"); }
      if (page === "overview" && (S.quadruped || S.rosmaster)) send("/api/stop_all");
      return;
    }
    if (typing()) return;
    const k = e.key.toLowerCase();
    if (k.length === 1 && "wasdqe".includes(k) && (page === "quadruped" || page === "rosmaster")) { keys.add(k); e.preventDefault(); }
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener("blur", () => keys.clear());

  const PAD = { rosmaster: { w: ["w"], s: ["s"], q: ["w", "a"], e: ["w", "d"], z: ["s", "a"], c: ["s", "d"] } };
  $$(".pad-grid").forEach((grid) => {
    const map = PAD[grid.dataset.pad] || {};
    $$("button", grid).forEach((b) => {
      const ks = b.dataset.v === "stop" ? [] : map[b.dataset.v] || [b.dataset.v];
      const down = (e) => { e.preventDefault(); if (b.dataset.v === "stop") keys.clear(); ks.forEach((k) => keys.add(k)); b.classList.add("held"); };
      const up = () => { ks.forEach((k) => keys.delete(k)); b.classList.remove("held"); };
      b.addEventListener("pointerdown", down);
      ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => b.addEventListener(ev, up));
    });
  });

  // 10 Hz velocity stream for whichever robot is being driven
  setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    const page = currentPage(), k = (c) => (keys.has(c) ? 1 : 0);
    if (page === "quadruped" && S.quadruped && S.quadruped.mode === "teleop") {
      ws.send(JSON.stringify({ type: "velocity", target: "quadruped", vx: 0.6 * (k("w") - k("s")), vy: 0.3 * (k("a") - k("d")), wz: 0.8 * (k("q") - k("e")) }));
    }
    if (page === "rosmaster" && S.rosmaster && RM.armed) {
      const vmax = +$("rm-max-v").value, wmax = +$("rm-max-w").value;
      const drive = k("w") - k("s"), steer = k("a") - k("d");
      RM.v = vmax * drive;
      // Ackermann: angular.z only turns the car while it moves; flip the sign in reverse so "left" keeps the wheels left.
      RM.w = drive === 0 ? 0 : wmax * steer * Math.sign(drive);
      ws.send(JSON.stringify({ type: "velocity", target: "rosmaster", vx: RM.v, wz: RM.w }));
      setText("rm-cmd-v", RM.v.toFixed(2)); setText("rm-cmd-w", RM.w.toFixed(2));
    }
  }, 100);
}

// ------------------------------------------------------------------ maps
function emptyMap(svg) {
  svg.setAttribute("viewBox", "0 0 100 60");
  svg.innerHTML = `<text x="50" y="30" font-size="3" fill="#5c6678" text-anchor="middle">No map loaded</text>`;
}

async function buildMaps() {
  let site = null;
  try { site = await fetch(CFG.apiBase + "/api/map", { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)); } catch (e) { /* backend offline */ }
  if (!site) {
    setText("q-site-name", "No map loaded");
    setText("ov-site-name", "No map loaded");
    emptyMap($("map")); emptyMap($("ov-map"));
    return;
  }
  // A real site map (e.g. BIM plan view) will be drawn here once the backend provides one.
  setText("q-site-name", site.name || "");
  setText("ov-site-name", site.name || "");
}

// ------------------------------------------------------------------ cameras
function buildCams() {
  // Each tile will show a stream from the backend once one exists; until then "No feed".
  $$("[data-cams]").forEach((wrap) => {
    wrap.dataset.cams.split("|").forEach((name) => {
      const d = document.createElement("div");
      d.className = "cam";
      d.innerHTML = `<span class="cam-label">${esc(name)}</span><div class="cam-empty">No feed</div>`;
      d.addEventListener("click", () => openModal(name, () => {
        const big = document.createElement("div"); big.className = "cam"; big.style.margin = "0 12px";
        big.innerHTML = `<div class="cam-empty">No feed</div>`;
        return big;
      }));
      wrap.appendChild(d);
    });
  });
}

// ROSMASTER depth camera: fetch the latest JPEG from the backend about 5 times a second
// while the ROSMASTER page is open. The robot only streams while someone is watching.
let rmCamUrl = null, rmCamBusy = false;
function rmCamShow(text) {
  $("rm-cam-img").style.display = text ? "none" : "block";
  $("rm-cam-empty").style.display = text ? "flex" : "none";
  if (text) $("rm-cam-empty").textContent = text;
}
async function pollRmCam() {
  if (rmCamBusy || document.hidden || currentPage() !== "rosmaster") return;
  const tab = $$("[data-tabs=rmcam] .tab.active")[0];
  const view = tab && tab.dataset.tab === "depth" ? "depth" : "colour";
  $("rm-cam-label").textContent = `Nuwa camera · ${view}`;
  if (!S.rosmaster) { rmCamShow("No feed"); return; }
  rmCamBusy = true;
  try {
    const r = await fetch(CFG.apiBase + `/api/rosmaster/camera/${view}`, { headers: authHeaders(), cache: "no-store" });
    if (r.status === 200) {
      const url = URL.createObjectURL(await r.blob());
      $("rm-cam-img").src = url;
      if (rmCamUrl) URL.revokeObjectURL(rmCamUrl);
      rmCamUrl = url;
      rmCamShow(null);
    } else {
      rmCamShow("Waiting for camera…");
    }
  } catch (e) {
    rmCamShow("No feed");
  } finally {
    rmCamBusy = false;
  }
}
setInterval(pollRmCam, 200);

// ------------------------------------------------------------------ modal
function openModal(title, build) {
  $("modal-title").textContent = title;
  const body = $("modal-body"); body.innerHTML = "";
  const content = build(); if (content) body.appendChild(content);
  $("modal").classList.remove("hidden");
}
const closeModal = () => $("modal").classList.add("hidden");

function wireModals() {
  $("modal-close").addEventListener("click", closeModal);
  $("modal").addEventListener("click", (e) => e.target.id === "modal" && closeModal());
  $$("[data-open]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    if (a.dataset.open === "audit") {
      openModal("Audit log", () => {
        const d = document.createElement("div");
        d.innerHTML = EVENTS.slice().reverse().map((ev) => `<div class="ev ${ev.level}"><span class="mono muted">${fmtTime(ev.t)}</span><span class="src">${esc(ev.source)}</span><span class="msg">${esc(ev.msg)}</span></div>`).join("") || `<div class="muted pad">Empty.</div>`;
        return d;
      });
    } else {
      openModal("S9 HP measurements", () => {
        const ms = (S.s9 && S.s9.measurements) || [];
        const t = document.createElement("table"); t.className = "meas wide";
        t.innerHTML = `<thead><tr><th>#</th><th>Time</th><th>HA</th><th>VA</th><th>SD (m)</th><th>HA adj</th><th>F</th><th>Sighting</th><th>Trunnion</th><th>Target</th><th>ID</th><th>P (hPa)</th></tr></thead><tbody>` +
          (ms.map(measRow).join("") || `<tr><td colspan="12" class="muted">No measurements.</td></tr>`) + "</tbody>";
        return t;
      });
    }
  }));
}

// ------------------------------------------------------------------ tabs + clock
function wireTabs() {
  $$("[data-tabs]").forEach((tabs) => {
    const group = tabs.dataset.tabs;
    $$(".tab", tabs).forEach((t) => t.addEventListener("click", () => {
      $$(".tab", tabs).forEach((x) => x.classList.toggle("active", x === t));
      $$(`[data-pane^="${group}:"]`).forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== `${group}:${t.dataset.tab}`));
    }));
  });
  const tick = () => ($("clock").textContent = new Date().toLocaleTimeString([], { hour12: false }));
  tick(); setInterval(tick, 1000);
}

// ------------------------------------------------------------------ login
function showLogin(msg) {
  TOKEN = ""; localStorage.removeItem("fieldops_token");
  if (ws) { const w = ws; ws = null; w.onclose = null; w.close(); }
  $("login-err").textContent = msg || "";
  $("login").classList.remove("hidden");
  setTimeout(() => $("login-user").focus(), 50);
}
function wireLogin() {
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-err").textContent = "";
    const btn = $("login-btn"); btn.disabled = true;
    try {
      const r = await fetch(CFG.apiBase + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: $("login-user").value, password: $("login-pass").value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || `HTTP ${r.status}`);
      TOKEN = j.token; localStorage.setItem("fieldops_token", TOKEN);
      $("login-pass").value = "";
      $("login").classList.add("hidden");
      buildMaps(); connectWS();
    } catch (err) {
      $("login-err").textContent = err.message === "Failed to fetch" ? "Can't reach the backend." : err.message;
    } finally { btn.disabled = false; }
  });
  $("logout").addEventListener("click", (e) => { e.preventDefault(); showLogin(); });
}

async function start() {
  let need = false;
  try { need = (await fetch(CFG.apiBase + "/api/auth").then((r) => r.json())).login_required; } catch (e) { /* offline: connectWS retries */ }
  $("logout").classList.toggle("hidden", !need);
  if (need && !TOKEN) return showLogin();
  buildMaps();
  connectWS();
}

// ------------------------------------------------------------------ boot
window.addEventListener("hashchange", route);
route();
wireTabs();
wireModals();
wireQuadruped();
wireS9();
wireRosmaster();
wireKeys();
buildCams();
wireLogin();
render();
start();
