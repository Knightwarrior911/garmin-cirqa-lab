"use strict";
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const numeric = (v) => typeof v === "number" && Number.isFinite(v);
const valid = (v) => numeric(v) && v >= 0;
const num = (v, d = 0) =>
  numeric(v) ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : "—";
const hours = (s) =>
  valid(s)
    ? `${Math.floor(Math.round(s / 60) / 60)}h ${String(Math.round(s / 60) % 60).padStart(2, "0")}m`
    : "—";
const words = (v) =>
  typeof v === "string"
    ? v
        .toLowerCase()
        .replace(/_\d+$/, "")
        .replace(/_/g, " ")
        .replace(/^./, (c) => c.toUpperCase())
    : "";
const dateLabel = (d) =>
  d
    ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      })
    : "Date unavailable";
const fullDateLabel = (d) =>
  d
    ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    : "";
const timeLabel = (t) =>
  new Date(t).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

let days = [],
  overview = {},
  activities = [],
  brief = null,
  baselines = {},
  range = 28,
  refreshing = false,
  syncPending = false,
  hosting = "local",
  lastLoaded = 0,
  lastStatus = {},
  dataSignature = "",
  draft = null,
  detailDate = "";

const RUN_TYPES = new Set([
  "running",
  "treadmill_running",
  "trail_running",
  "indoor_running",
  "track_running",
  "virtual_run",
  "ultra_run",
]);

// Daylight-calibrated high-contrast semantic colors
const DEFINITIONS = [
  {
    id: "readiness",
    title: "Training readiness",
    field: "training_readiness",
    unit: "/100",
    color: "#059669",
    status: "training_readiness_level",
    info: "Garmin readiness combines sleep, recovery, HRV, acute load and recent sleep/stress history. This is a dated snapshot, not a live assessment.",
  },
  {
    id: "sleep",
    title: "Sleep",
    field: "sleep_seconds",
    unit: "",
    color: "#6366f1",
    duration: true,
    info: "Recorded time asleep and sleep stages. Awake time is separate. Timeline times use this device's local time zone.",
  },
  {
    id: "hrv",
    title: "HRV status",
    field: "hrv_weekly_avg",
    unit: "ms",
    color: "#7c3aed",
    status: "hrv_status",
    info: "Seven-day average overnight HRV compared with Garmin's personal balanced baseline. Individual nights are tracked separately.",
  },
  {
    id: "body-battery",
    title: "Body Battery",
    field: "body_battery_current",
    unit: "/100",
    color: "#0284c7",
    info: "Garmin's recorded energy estimate. Intraday points appear only when returned; gaps over 30 minutes stay disconnected.",
  },
  {
    id: "recovery",
    title: "Recovery time",
    field: "recovery_time_hours",
    unit: "h",
    color: "#d97706",
    info: "Garmin's recorded recovery time before the next hard session. Not a live countdown or an instruction to avoid easy movement.",
  },
  {
    id: "heart-rate",
    title: "Resting heart rate",
    field: "resting_hr",
    unit: "bpm",
    color: "#e11d48",
    info: "Daily resting heart rate from Garmin, not your live pulse. Rising RHR above your 28-day norm often flags fatigue or stress.",
  },
  {
    id: "stress",
    title: "Stress",
    field: "stress_avg",
    unit: "/100",
    color: "#d97706",
    info: "Garmin's daily average stress. Missing readings are never treated as low stress.",
  },
  {
    id: "status",
    title: "Training status",
    field: "training_status",
    unit: "",
    color: "#059669",
    text: true,
    info: "Garmin's classification of your training state. Load focus, acute load, VO₂ max and HRV below retain their own dates.",
  },
  {
    id: "steps",
    title: "Steps",
    field: "steps",
    unit: "steps",
    color: "#059669",
    info: "Recorded daily steps compared against the dated Garmin step goal.",
  },
  {
    id: "acute-load",
    title: "Acute load",
    field: "acute_load",
    unit: "load",
    color: "#0284c7",
    info: "Native Garmin acute training load across all recorded activities.",
  },
  {
    id: "load-ratio",
    title: "Load ratio",
    field: "load_ratio",
    unit: "×",
    color: "#0284c7",
    info: "Garmin's acute-to-chronic workload ratio.",
  },
  {
    id: "intensity",
    title: "Intensity minutes",
    field: "intensity_minutes",
    unit: "min",
    color: "#d97706",
    info: "Daily Garmin intensity minutes (vigorous minutes count twice).",
  },
  {
    id: "calories",
    title: "Active calories",
    field: "active_calories",
    unit: "kcal",
    color: "#ea580c",
    info: "Active energy expenditure estimated by Garmin. Total calories are shown separately.",
  },
  {
    id: "vo2",
    title: "VO₂ max",
    field: "vo2_max",
    unit: "ml/kg/min",
    color: "#0284c7",
    info: "Garmin's dated VO₂ max estimate. No estimate is invented by CIRQA.",
  },
  {
    id: "respiration",
    title: "Respiration",
    field: "respiration_avg",
    unit: "brpm",
    color: "#0284c7",
    info: "Average waking respiration from Garmin.",
  },
  {
    id: "pulse-ox",
    title: "Pulse Ox",
    field: "spo2_avg",
    unit: "%",
    color: "#0284c7",
    info: "Native recorded SpO₂ average when available. Not a medical diagnostic reading.",
  },
  {
    id: "skin-temperature",
    title: "Skin temperature",
    field: "skin_temperature",
    extra: true,
    unit: "°C",
    color: "#d97706",
    info: "Garmin's overnight skin-temperature deviation.",
  },
  {
    id: "naps",
    title: "Naps",
    field: "nap_seconds",
    extra: true,
    unit: "",
    duration: true,
    color: "#6366f1",
    info: "Native recorded nap duration.",
  },
];

const DEFAULT_PINS = [
  "readiness",
  "sleep",
  "hrv",
  "body-battery",
  "recovery",
  "heart-rate",
  "stress",
  "status",
  "steps",
];
const DEFAULT_FACE = ["sleep", "hrv", "body-battery", "recovery"];
const PREF_KEY = "cirqa.watch.layout.v2";

const defaults = () => ({
  face: [...DEFAULT_FACE],
  pins: [...DEFAULT_PINS],
  order: DEFINITIONS.map((d) => d.id),
});
const definition = (id) => DEFINITIONS.find((d) => d.id === id);

let prefs = defaults();
try {
  const p = JSON.parse(localStorage.getItem(PREF_KEY));
  if (
    p &&
    Array.isArray(p.face) &&
    p.face.length === 4 &&
    p.face.every(definition) &&
    Array.isArray(p.pins) &&
    Array.isArray(p.order)
  ) {
    prefs = {
      face: p.face,
      pins: [...new Set(p.pins.filter(definition))],
      order: [
        ...new Set([
          ...p.order.filter(definition),
          ...DEFINITIONS.map((d) => d.id),
        ]),
      ],
    };
  }
} catch {}

const raw = (d, def) =>
  def.extra
    ? d?.watch?.metrics?.find((m) => m.key === def.field)?.value
    : d?.[def.field];
const recordedValue = (v, def) =>
  def.text ? typeof v === "string" && v.length > 0 : numeric(v);
const metricDay = (def) =>
  days.findLast((d) => recordedValue(raw(d, def), def));
const stamp = (d) =>
  d
    ? `${dateLabel(d.date)}${d.date === overview.today ? " · today" : ""}`
    : "Not recorded";

const pace = (a) =>
  valid(a?.distance_m) &&
  a.distance_m > 0 &&
  valid(a.duration_s) &&
  a.duration_s > 0
    ? (a.duration_s * 1000) / a.distance_m
    : null;
const paceText = (p) =>
  valid(p)
    ? `${Math.floor(Math.round(p) / 60)}:${String(Math.round(p) % 60).padStart(2, "0")}`
    : "—";

function summary(def) {
  const d = metricDay(def),
    v = raw(d, def);
  const dec = [
    "load_ratio",
    "recovery_time_hours",
    "vo2_max",
    "respiration_avg",
    "skin_temperature",
  ].includes(def.field)
    ? 1
    : 0;
  return {
    value: def.text
      ? words(v) || "—"
      : def.duration
        ? hours(v)
        : num(v, dec),
    unit: def.unit,
    sub: def.status && d?.[def.status] ? words(d[def.status]) : stamp(d),
    date: d?.date,
    text: !!def.text,
    day: d,
    number: v,
  };
}

function formatDelta(def, b) {
  if (!b || !numeric(b.delta)) return "";
  const sign = b.delta > 0 ? "+" : "";
  if (def.id === "sleep") {
    const mins = Math.round(b.delta * 60);
    if (mins === 0) return "On avg";
    return `${mins > 0 ? "+" : ""}${mins}m`;
  }
  if (def.id === "steps" || def.id === "calories") {
    return `${sign}${Math.round(b.delta).toLocaleString()}`;
  }
  const decimals = Math.abs(b.delta) < 10 && b.delta % 1 !== 0 ? 1 : 0;
  return `${sign}${b.delta.toFixed(decimals)}${def.unit === "/100" ? "" : def.unit ? " " + def.unit : ""}`;
}

function deltaBadge(def) {
  const b = baselines[def.id];
  const txt = formatDelta(def, b);
  if (!txt) return "";
  return `<span class="delta-chip ${esc(b.tone || "neutral")}" title="vs ${esc(b.ref_label || "baseline")}">${esc(txt)}</span>`;
}

function sparkline(id, color) {
  const b = baselines[id];
  const pts = b?.spark_7d;
  if (!Array.isArray(pts)) return "";
  const observed = pts.filter(numeric);
  if (observed.length < 2) return "";
  const lo = Math.min(...observed),
    hi = Math.max(...observed);
  const pad = hi === lo ? 1 : (hi - lo) * 0.15;
  const minV = lo - pad,
    maxV = hi + pad;
  const X = (i) => (i / Math.max(1, pts.length - 1)) * 82 + 2;
  const Y = (v) => 26 - ((v - minV) / Math.max(1e-6, maxV - minV)) * 22;
  let path = "",
    prev = false,
    lastPt = null;
  pts.forEach((v, i) => {
    if (!numeric(v)) {
      prev = false;
      return;
    }
    const x = X(i),
      y = Y(v);
    path += `${prev ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    lastPt = { x, y };
    prev = true;
  });
  return `<div class="spark-wrap" aria-hidden="true"><svg viewBox="0 0 86 30"><path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>${lastPt ? `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="3.2" fill="${color}" stroke="#ffffff" stroke-width="1.4"/>` : ""}</svg></div>`;
}

function icon(id) {
  const p = {
    readiness:
      "M12 3v3m-8 6h3m10 0h3M6 6l2 2m8 0 2-2M5 19a9 9 0 1 1 14 0M12 12l4-4",
    status: "M4 19V11m5 8V6m5 13V9m5 10V3",
    sleep: "M19 15A8 8 0 0 1 9 5 8 8 0 1 0 19 15Z",
    "body-battery": "M9 2h6v3h4v16H5V5h4M13 8l-4 6h4l-2 5 6-8h-4z",
    hrv: "M2 12h4l3-7 4 14 3-9 2 2h4",
    "heart-rate": "M12 20S2 14 2 8c0-5 7-6 10-1 3-5 10-4 10 1 0 6-10 12-10 12Z",
    steps:
      "M8 3c-2 0-3 3-3 6s1 4 3 4 3-1 3-4-1-6-3-6Zm-3 13h6v5H5ZM17 3h-3v5h3m1 3c-2 0-3 3-3 6s1 4 3 4 3-1 3-4-1-6-3-6Z",
    recovery: "M12 4a8 8 0 1 1-7 4M3 3v6h6m3-2v6l3 2",
    stress:
      "M12 2c4 4 7 7 7 11a7 7 0 0 1-14 0c0-2 1-4 3-6l1 5 3-10ZM9 17l2-3 2 2 2-3",
    vo2: "M11 3v7l-3-3C4 9 2 13 3 18c1 4 7 3 8 0V9m2-6v7l3-3c4 2 6 6 5 11-1 4-7 3-8 0V9",
    respiration:
      "M11 3v7l-3-3C4 9 2 13 3 18c1 4 7 3 8 0V9m2-6v7l3-3c4 2 6 6 5 11-1 4-7 3-8 0V9",
    "pulse-ox":
      "M12 2S5 10 5 15a7 7 0 0 0 14 0c0-5-7-13-7-13ZM9 17l6-6m-6 1h.01M15 17h.01",
    calories:
      "M13 2c1 6-5 7-3 11l3-3c6 4 7 10 1 12C3 23 2 13 6 8l1 5C10 10 8 6 13 2Z",
    intensity: "M12 2 4 14h7l-1 8 10-13h-7z",
    "skin-temperature":
      "M10 14V5a2 2 0 0 1 4 0v9a5 5 0 1 1-4 0Zm2-6v9m5-11h3m-3 4h3",
    naps: "M17 15A7 7 0 0 1 9 5a7 7 0 1 0 8 10ZM16 3h5l-5 5h5",
    "acute-load": "M3 18h3v-5h4V9h4V5h4V2M3 22h18",
    "load-ratio": "M12 3v18M3 7h18M6 7l-4 8h8L6 7Zm12 0-4 8h8l-4-8Z",
  };
  return `<span class="metric-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${p[id] || p.hrv}"/></svg></span>`;
}

function readinessColor(v) {
  return !numeric(v)
    ? "#64748b"
    : v >= 95
      ? "#7c3aed"
      : v >= 75
        ? "#0284c7"
        : v >= 50
          ? "#059669"
          : v >= 25
            ? "#d97706"
            : "#e11d48";
}

function metricColor(def, s) {
  return def.id === "readiness" ? readinessColor(s.number) : def.color;
}

function complication(id) {
  const def = definition(id),
    s = summary(def);
  return `<a class="complication" href="#metric/${id}/overview" style="--accent:${metricColor(def, s)}">
    <span class="comp-heading">${icon(id)}<span class="label">${esc(def.title)}</span></span>
    <div class="comp-row">
      <strong class="comp-value ${s.text ? "text-value" : ""}">${esc(s.value)}<small>${esc(s.unit)}</small></strong>
      ${deltaBadge(def)}
    </div>
    ${def.unit === "/100" && valid(s.number) ? `<div class="comp-meter"><i style="width:${Math.min(100, s.number)}%"></i></div>` : ""}
    <div class="comp-foot">
      <span class="stamp">${esc(s.date ? dateLabel(s.date) : "Not recorded")}</span>
      ${baselines[def.id]?.ref_label ? `<span class="stamp">vs ${esc(baselines[def.id].ref_label)}</span>` : ""}
    </div>
  </a>`;
}

function glance(id) {
  const def = definition(id),
    s = summary(def),
    col = metricColor(def, s);
  return `<a class="glance" href="#metric/${id}/overview" style="--accent:${col}">
    <div class="glance-top">
      <div class="glance-id">${icon(id)}<span class="glance-title">${esc(def.title)}</span></div>
      ${deltaBadge(def)}
    </div>
    <div class="glance-body">
      <div class="glance-value ${s.text ? "text-value" : ""}">${esc(s.value)}<small>${esc(s.unit)}</small></div>
      ${sparkline(id, col)}
    </div>
    <div class="glance-foot">
      <span class="glance-sub">${esc(s.sub)}</span>
      <span>${esc(s.date ? dateLabel(s.date) : "—")}</span>
    </div>
  </a>`;
}

function briefSection() {
  const b = brief;
  if (!b) {
    return `<section class="brief-card"><p class="eyebrow">DAILY ACTION BRIEF</p><h2 class="brief-headline">Sync Garmin to unlock insights</h2><p class="brief-summary">Once readings load, CIRQA synthesizes your readiness factors, HRV baseline, sleep debt and load balance into actionable priorities.</p></section>`;
  }
  const stateClass =
    b.state === "ready"
      ? "pill-ready"
      : b.state === "recover"
        ? "pill-recover"
        : b.state === "steady"
          ? "pill-steady"
          : "pill-stale";

  const drivers = [
    ...(b.drivers_caution || []).map(
      (t) => `<span class="pill pill-caution">${esc(t)}</span>`,
    ),
    ...(b.drivers_positive || []).map(
      (t) => `<span class="pill pill-positive">${esc(t)}</span>`,
    ),
  ].join("");

  const actionsHtml = (b.top_actions || []).length
    ? `<div class="action-list">${b.top_actions
        .map((a) => {
          const href = a.metric_id
            ? `#metric/${a.metric_id}/overview`
            : "/insights";
          return `<a class="action-item" href="${href}">
            <span class="action-dot ${esc(a.priority)}" aria-hidden="true"></span>
            <div>
              <strong>${esc(a.title)}</strong>
              <p>${esc(a.action)}</p>
            </div>
            <div class="action-meta">
              ${a.metric_badge ? `<span class="pill pill-${a.priority === "action" ? "action" : a.priority === "positive" ? "positive" : "caution"}">${esc(a.metric_badge)}</span>` : ""}
              <span class="action-arrow" aria-hidden="true">›</span>
            </div>
          </a>`;
        })
        .join("")}</div>`
    : `<p class="muted">No immediate bottlenecks flagged. Open Insights to review weekly and monthly trends.</p>`;

  return `<section class="brief-card" aria-label="Actionable daily brief">
    <div class="brief-top">
      <p class="eyebrow" style="margin:0">TODAY'S ACTION BRIEF</p>
      <span class="pill ${stateClass}">${esc(b.badge)}</span>
    </div>
    <div>
      <h2 class="brief-headline">${esc(b.headline)}</h2>
      <p class="brief-summary" style="margin-top:8px">${esc(b.summary)}</p>
    </div>
    ${drivers ? `<div class="signal-tags">${drivers}</div>` : ""}
    ${actionsHtml}
    <div class="brief-footer">
      <div class="report-pills">
        <a href="#report/morning">Morning brief</a>
        <a href="#report/evening">Evening check</a>
      </div>
      <a class="insights-cta" href="/insights">Full Insights &amp; Review →</a>
    </div>
  </section>`;
}

function home() {
  const pinned = prefs.order.filter((id) => prefs.pins.includes(id));
  const unpinned = DEFINITIONS.filter((d) => !prefs.pins.includes(d.id));
  const sReady = summary(definition("readiness"));
  const sSleep = summary(definition("sleep"));
  const sBB = summary(definition("body-battery"));
  const readyCol = readinessColor(sReady.number);

  return `<div class="hero-grid">
    <section class="watch-face" aria-label="Today snapshot">
      <div class="today-face-head">
        <div>
          <p class="eyebrow">TODAY · 3D BIOMETRIC VITALITY</p>
          <h1 tabindex="-1">Today</h1>
          <p class="today-subdate">${esc(fullDateLabel(overview.today) || dateLabel(overview.today))}</p>
        </div>
        <span class="pill ${brief?.state === "ready" ? "pill-ready" : brief?.state === "recover" ? "pill-recover" : "pill-steady"}">${esc(sReady.sub || "Dated")}</span>
      </div>
      <div class="hero-3d-wrap">
        <div id="hero-3d-stage" class="stage-3d hero-3d-stage" aria-label="Interactive 3D biometric rings for Readiness, Sleep and Body Battery">
          <span class="stage-hint">Drag 3D</span>
        </div>
        <div class="rings-legend">
          <a class="ring-leg-item" href="#metric/readiness/overview">
            <span class="ring-leg-left"><i class="ring-swatch" style="background:${readyCol}"></i><span>Readiness</span></span>
            <strong>${esc(sReady.value)}<small>/100</small></strong>
          </a>
          <a class="ring-leg-item" href="#metric/sleep/overview">
            <span class="ring-leg-left"><i class="ring-swatch" style="background:#6366f1"></i><span>Sleep</span></span>
            <strong>${esc(sSleep.value)}</strong>
          </a>
          <a class="ring-leg-item" href="#metric/body-battery/overview">
            <span class="ring-leg-left"><i class="ring-swatch" style="background:#0284c7"></i><span>Body Battery</span></span>
            <strong>${esc(sBB.value)}<small>/100</small></strong>
          </a>
        </div>
      </div>
      <div class="complications">${prefs.face.map(complication).join("")}</div>
    </section>
    ${briefSection()}
  </div>
  <section aria-label="Pinned biometric glances">
    <div class="section-head">
      <h2>Glances <span class="section-head-sub">7-day trend &amp; personal baseline delta</span></h2>
      <button type="button" class="btn-ghost" data-customize>Edit layout</button>
    </div>
    <div class="glances-grid">
      ${pinned.map(glance).join("") || '<p class="empty">No pinned glances. Click Edit layout to pin metrics.</p>'}
    </div>
    <details class="advanced">
      <summary>All metrics (${unpinned.length} more) &amp; data provenance</summary>
      <div class="metric-links">
        ${unpinned
          .map((d) => {
            const s = summary(d);
            return `<a href="#metric/${d.id}/overview" style="--accent:${metricColor(d, s)}"><span>${esc(d.title)}</span><strong>${esc(s.value)} ${esc(s.unit)}</strong></a>`;
          })
          .join("")}
      </div>
      <p>Every metric reflects dated native Garmin measurements. Baseline deltas compare your latest recorded value against your rolling 28-day (or 7-day) personal mean. Missing days remain gaps and are never treated as zero.</p>
    </details>
  </section>`;
}

const stat = (label, value, unit = "") =>
  `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)} <small>${esc(unit)}</small></strong></div>`;

function related(ids) {
  return `<div class="metric-links">${ids
    .map((id) => {
      const d = definition(id),
        s = summary(d);
      return `<a href="#metric/${id}/overview" style="--accent:${metricColor(d, s)}"><span>${esc(d.title)}<small class="stamp"> · ${esc(s.date ? dateLabel(s.date) : "Not recorded")}</small></span><strong>${esc(s.value)} ${esc(s.unit)}</strong></a>`;
    })
    .join("")}</div>`;
}

function baselineContextBanner(def) {
  const b = baselines[def.id];
  if (!b || (b.avg_7d === null && b.avg_28d === null)) return "";
  const fmt = (v) =>
    v === null
      ? "—"
      : def.id === "sleep"
        ? hours(v * 3600)
        : `${num(v, Math.abs(v) < 10 ? 1 : 0)} ${def.unit}`;
  const deltaTxt = formatDelta(def, b);
  return `<div class="context-banner">
    <div class="context-banner-stats">
      <div class="context-stat"><span>Latest</span><strong>${esc(fmt(b.latest))}</strong></div>
      <div class="context-stat"><span>7-day avg (${b.count_7d}d)</span><strong>${esc(fmt(b.avg_7d))}</strong></div>
      <div class="context-stat"><span>28-day avg (${b.count_28d}d)</span><strong>${esc(fmt(b.avg_28d))}</strong></div>
    </div>
    ${deltaTxt ? `<span class="pill pill-${b.tone === "positive" ? "positive" : b.tone === "caution" ? "caution" : "neutral"}">${esc(deltaTxt)} vs ${esc(b.ref_label || "baseline")}</span>` : ""}
  </div>`;
}

function calendarRows(field, def) {
  const end = overview.today || days.at(-1)?.date;
  if (!end) return [];
  const start = Date.parse(end + "T12:00:00Z") - (range - 1) * 86400000;
  const map = new Map(days.map((d) => [d.date, d]));
  return Array.from({ length: range }, (_, i) => {
    const date = new Date(start + i * 86400000).toISOString().slice(0, 10),
      d = map.get(date);
    return { date, value: def ? raw(d, def) : d?.[field] };
  });
}

let chartSeq = 0;
function historyChart(
  def,
  field = def.field,
  title = def.title,
  unit = def.unit,
) {
  const rows = calendarRows(field, field === def.field ? def : null),
    observed = rows.filter((r) => numeric(r.value));
  if (def.text)
    return valueTable(
      rows.filter((r) => typeof r.value === "string"),
      unit,
      true,
    );
  if (!observed.length)
    return `<p class="empty">No readings in these ${range} days.</p>`;

  const duration = def.duration && field === def.field;
  const vals = observed.map((r) => (duration ? r.value / 3600 : r.value));
  const avgVal = vals.reduce((a, b) => a + b, 0) / vals.length;
  const fixed = unit === "/100";
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const low = fixed
    ? 0
    : minVal >= 0
      ? Math.max(0, minVal - (maxVal - minVal) * 0.25 - 1)
      : minVal * 1.2;
  const high = fixed
    ? 100
    : Math.max(low + 1, maxVal + (maxVal - minVal) * 0.18 + 0.5);

  const W = 520,
    H = 200,
    L = 44,
    R = 496,
    T = 22,
    B = 162;
  const X = (i) => L + (i * (R - L)) / Math.max(1, range - 1);
  const Y = (v) => B - ((v - low) / Math.max(1e-6, high - low)) * (B - T);
  const cid = `hc-${++chartSeq}`;

  let svg = `<defs><linearGradient id="${cid}-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${def.color}" stop-opacity="0.22"/><stop offset="100%" stop-color="${def.color}" stop-opacity="0.01"/></linearGradient></defs>`;

  [low, (low + high) / 2, high].forEach((v) => {
    svg += `<path d="M${L} ${Y(v).toFixed(1)}H${R}" stroke="rgba(15,23,42,0.08)"/><text x="${L - 8}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${num(v, 1)}</text>`;
  });

  const avgY = Y(avgVal);
  svg += `<path d="M${L} ${avgY.toFixed(1)}H${R}" stroke="${def.color}" stroke-opacity="0.5" stroke-dasharray="4 4"/><text x="${R}" y="${Math.max(12, avgY - 5).toFixed(1)}" text-anchor="end" fill="${def.color}" font-weight="600">avg ${duration ? hours(avgVal * 3600) : num(avgVal, 1)}</text>`;

  let segs = [],
    cur = [];
  rows.forEach((row, i) => {
    if (!numeric(row.value)) {
      if (cur.length) {
        segs.push(cur);
        cur = [];
      }
      return;
    }
    const v = duration ? row.value / 3600 : row.value;
    cur.push({ i, v, row });
  });
  if (cur.length) segs.push(cur);

  segs.forEach((seg) => {
    const lineD = seg
      .map((p, idx) => `${idx ? "L" : "M"}${X(p.i).toFixed(1)} ${Y(p.v).toFixed(1)}`)
      .join("");
    if (seg.length > 1) {
      const areaD = `${lineD}L${X(seg.at(-1).i).toFixed(1)} ${B}L${X(seg[0].i).toFixed(1)} ${B}Z`;
      svg += `<path d="${areaD}" fill="url(#${cid}-grad)"/>`;
      svg += `<path d="${lineD}" fill="none" stroke="${def.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    seg.forEach((p) => {
      svg += `<circle cx="${X(p.i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="${range <= 14 ? 3.8 : 2.8}" fill="${def.color}" stroke="#ffffff" stroke-width="1.3"/>`;
    });
  });

  svg += `<line class="crosshair" x1="0" y1="${T}" x2="0" y2="${B}" stroke="rgba(15,23,42,0.35)" stroke-dasharray="3 3" visibility="hidden"/>`;
  svg += `<circle class="crossdot" cx="0" cy="0" r="5.5" fill="${def.color}" stroke="#ffffff" stroke-width="2" visibility="hidden"/>`;

  const ticks =
    range === 7
      ? [0, 2, 4, 6]
      : [0, Math.floor((range - 1) / 3), Math.floor(((range - 1) * 2) / 3), range - 1];
  ticks.forEach((i) => {
    if (rows[i])
      svg += `<text x="${X(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${dateLabel(rows[i].date)}</text>`;
  });

  const pointsMeta = rows.map((r, i) => ({
    x: Number(X(i).toFixed(1)),
    y: numeric(r.value) ? Number(Y(duration ? r.value / 3600 : r.value).toFixed(1)) : null,
    label: dateLabel(r.date),
    text: numeric(r.value)
      ? duration
        ? hours(r.value)
        : `${num(r.value, 1)}${unit ? " " + unit : ""}`
      : "No reading",
  }));

  const latestObs = observed.at(-1);
  const defaultReadout = `${dateLabel(latestObs.date)} · ${duration ? hours(latestObs.value) : num(latestObs.value, 1) + (unit ? " " + unit : "")}`;

  return `<div class="chart" data-interactive-chart="${cid}">
    <div class="chart-head">
      <div>
        <h3>${esc(title)} · ${duration ? "hours" : esc(unit || "value")}</h3>
        <p class="stamp">${observed.length}/${range} days recorded · Period avg ${duration ? hours(avgVal * 3600) : num(avgVal, 1)} ${duration ? "" : esc(unit)} · Gaps preserved</p>
      </div>
      <div class="chart-readout" data-readout="${cid}">${esc(defaultReadout)}</div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)} over ${range} days" data-points="${esc(JSON.stringify(pointsMeta))}" data-default="${esc(defaultReadout)}">${svg}</svg>
    <details id="recorded-values-${cid}"><summary>Recorded values (${observed.length})</summary>${valueTable(rows, unit, false, duration)}</details>
  </div>`;
}

function valueTable(rows, unit, text = false, duration = false) {
  return `<div class="table-scroll"><table><thead><tr><th>Date</th><th>Recorded value</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${dateLabel(r.date)}</td><td>${text ? esc(words(r.value)) : duration ? hours(r.value) : num(r.value, 1)} ${esc(unit)}</td></tr>`).join("")}</tbody></table></div>`;
}

const dayDetails = new Map();
function nativeKey(def, day) {
  if (def.id === "body-battery")
    return day?.watch?.body_battery_timeline?.point_count
      ? "body_battery_timeline"
      : "body_battery";
  return { sleep: "sleep", "heart-rate": "heart_rate", stress: "stress" }[
    def.id
  ];
}
function nativeCount(day, def) {
  const group = day?.watch?.[nativeKey(def, day)];
  return group?.point_count || group?.points?.length || 0;
}
function detailDay(day) {
  return dayDetails.get(day?.date)?.day || day;
}
async function refreshDay(day) {
  if (!day || dayDetails.has(day.date)) return;
  const entry = { day: null, error: null };
  dayDetails.set(day.date, entry);
  try {
    entry.day = (
      await get(`/api/day?date=${encodeURIComponent(day.date)}`)
    ).day;
  } catch (e) {
    entry.error = e.message;
  }
  if (dayDetails.get(day.date) === entry && route().page === "metric") render();
}

function detailNotice(day) {
  const entry = dayDetails.get(day?.date);
  if (entry?.error)
    return `<p class="empty">${esc(entry.error)} <button type="button" data-retry-day="${esc(day.date)}">Retry detail</button></p>`;
  if (entry && !entry.day)
    return '<p class="muted" role="status">Loading recorded detail…</p>';
  return '<p class="empty">No intraday points stored for this date. Sync now to collect native detail; older daily summaries remain intact.</p>';
}

function intradayTimeline(day, def, title, unit, fixed = false) {
  const p = detailDay(day)?.watch?.[nativeKey(def, day)]?.points || [];
  if (!p.length) return detailNotice(day);
  const observed = p.filter((r) => valid(r.value));
  if (!observed.length)
    return '<p class="empty">Garmin returned no usable measurements in this recorded series.</p>';

  const start = Date.parse(p[0].time),
    end = Date.parse(p.at(-1).time);
  const high = fixed
    ? 100
    : Math.ceil(Math.max(...observed.map((r) => r.value)) / 20) * 20;
  const W = 520,
    H = 200,
    L = 40,
    R = 496,
    T = 22,
    B = 162;
  const X = (t) =>
    L + ((Date.parse(t) - start) / Math.max(1, end - start)) * (R - L);
  const Y = (v) => B - (v / Math.max(1, high)) * (B - T);
  const cid = `it-${++chartSeq}`;

  let prev = null,
    path = "",
    dots = "";
  for (const row of p) {
    if (!valid(row.value)) {
      prev = null;
      continue;
    }
    const connected =
      prev && Date.parse(row.time) - Date.parse(prev.time) <= 1800000;
    path += `${connected ? "L" : "M"}${X(row.time).toFixed(1)} ${Y(row.value).toFixed(1)}`;
    if (!connected)
      dots += `<circle cx="${X(row.time).toFixed(1)}" cy="${Y(row.value).toFixed(1)}" r="2.2" fill="${def.color}"/>`;
    prev = row;
  }

  const last = observed.at(-1);
  const defaultReadout = `Last ${num(last.value)} ${unit} · ${timeLabel(last.time)}`;
  const step = Math.max(1, Math.floor(observed.length / 160));
  const hoverPts = [];
  for (let i = 0; i < observed.length; i += step) {
    const r = observed[i];
    hoverPts.push({
      x: Number(X(r.time).toFixed(1)),
      y: Number(Y(r.value).toFixed(1)),
      label: timeLabel(r.time),
      text: `${num(r.value)} ${unit}`,
    });
  }

  return `<div class="chart" data-interactive-chart="${cid}">
    <div class="chart-head">
      <div>
        <h3>${esc(title)} · ${dateLabel(day.date)}</h3>
        <p class="stamp">Local times · Gaps over 30 minutes stay disconnected · Not live</p>
      </div>
      <div class="chart-readout" data-readout="${cid}">${esc(defaultReadout)}</div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" data-points="${esc(JSON.stringify(hoverPts))}" data-default="${esc(defaultReadout)}">
      <path d="M${L} ${T}H${R}M${L} ${(T + B) / 2}H${R}M${L} ${B}H${R}" stroke="rgba(15,23,42,0.08)" fill="none"/>
      <path d="${path}" stroke="${def.color}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      ${dots}
      <line class="crosshair" x1="0" y1="${T}" x2="0" y2="${B}" stroke="rgba(15,23,42,0.35)" stroke-dasharray="3 3" visibility="hidden"/>
      <circle class="crossdot" cx="0" cy="0" r="5" fill="${def.color}" stroke="#ffffff" stroke-width="2" visibility="hidden"/>
      <text x="${L - 8}" y="${T + 4}" text-anchor="end">${high}</text>
      <text x="${L - 8}" y="${(T + B) / 2 + 4}" text-anchor="end">${Math.round(high / 2)}</text>
      <text x="${L - 8}" y="${B + 4}" text-anchor="end">0</text>
      <text x="${L}" y="${H - 10}">${timeLabel(p[0].time)}</text>
      <text x="${R}" y="${H - 10}" text-anchor="end">${timeLabel(p.at(-1).time)}</text>
    </svg>
    <details id="intraday-values"><summary>Recorded points (${p.length})</summary><div class="table-scroll"><table><thead><tr><th>Time</th><th>${esc(unit || "Value")}</th></tr></thead><tbody>${p.map((v) => `<tr><td>${timeLabel(v.time)}</td><td>${num(v.value)}</td></tr>`).join("")}</tbody></table></div></details>
  </div>`;
}

const SLEEP_STAGES = [
  ["Deep", "sleep_deep_s", "#4338ca"],
  ["Light", "sleep_light_s", "#0284c7"],
  ["REM", "sleep_rem_s", "#7c3aed"],
  ["Awake", "sleep_awake_s", "#d97706"],
];

function sleepTimeline(d) {
  const p = detailDay(d)?.watch?.sleep?.points || [];
  if (!p.length) return detailNotice(d);
  const start = Math.min(...p.map((r) => Date.parse(r.start))),
    end = Math.max(...p.map((r) => Date.parse(r.end)));
  let svg = "";
  for (const row of p) {
    const stage = SLEEP_STAGES.findIndex((s) => s[0] === row.stage);
    if (stage < 0) continue;
    const x =
        52 + ((Date.parse(row.start) - start) / Math.max(1, end - start)) * 440,
      w =
        ((Date.parse(row.end) - Date.parse(row.start)) /
          Math.max(1, end - start)) *
        440;
    svg += `<rect x="${x.toFixed(1)}" y="${20 + stage * 28}" width="${Math.max(1.2, w).toFixed(1)}" height="20" rx="4" fill="${SLEEP_STAGES[stage][2]}"><title>${esc(row.stage)} ${timeLabel(row.start)}–${timeLabel(row.end)}</title></rect>`;
  }
  SLEEP_STAGES.forEach(
    ([name], i) =>
      (svg += `<text x="44" y="${34 + i * 28}" text-anchor="end">${name}</text>`),
  );
  svg += `<text x="52" y="152">${timeLabel(new Date(start).toISOString())}</text><text x="492" y="152" text-anchor="end">${timeLabel(new Date(end).toISOString())}</text>`;
  return `<div class="chart"><h3>Sleep stages · ${dateLabel(d.date)}</h3><p class="stamp">Native Garmin stage intervals in local time</p><svg viewBox="0 0 520 165" role="img" aria-label="Native sleep-stage intervals">${svg}</svg><details id="sleep-values"><summary>Recorded intervals (${p.length})</summary><div class="table-scroll"><table><thead><tr><th>Window</th><th>Stage</th></tr></thead><tbody>${p.map((r) => `<tr><td>${timeLabel(r.start)}–${timeLabel(r.end)}</td><td>${esc(r.stage)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
}

function nativeDateSelect(def) {
  const available = days.filter((d) => nativeCount(d, def));
  if (!available.length) return "";
  return `<label class="date-picker-label">Recorded detail date <select id="detail-date">${[
    ...available,
  ]
    .reverse()
    .map(
      (d) =>
        `<option value="${d.date}" ${d.date === detailDate ? "selected" : ""}>${dateLabel(d.date)}</option>`,
    )
    .join("")}</select></label>`;
}

function factorRows(d) {
  const factors = d?.watch?.readiness_factors || [];
  return factors.length
    ? `<div class="factor-panel"><h3>Garmin readiness factors</h3>${factors
        .map((f) => {
          const col = !numeric(f.value)
            ? "#64748b"
            : f.value >= 75
              ? "#059669"
              : f.value >= 50
                ? "#0284c7"
                : "#d97706";
          return `<div class="factor" style="--accent:${col}"><div class="factor-head"><span>${esc(f.label)}</span><strong>${esc(words(f.status) || "Not recorded")}</strong></div>${numeric(f.value) ? `<div class="factor-rail"><i style="width:${Math.max(0, Math.min(100, f.value))}%"></i></div><small>Native rating ${num(f.value)}/100</small>` : ""}</div>`;
        })
        .join("")}<p class="stamp" style="margin-top:12px">Native Garmin factor ratings (not percentage weights).</p></div>`
    : '<p class="empty">Factor detail has not been stored for this reading. Sync to retrieve available native factors.</p>';
}

function loadFocus(d) {
  const f = d?.watch?.load_focus || [];
  return f.length
    ? `<div class="chart"><h3>Native load focus · ${dateLabel(d.date)}</h3><p class="stamp">Garmin's 4-week distribution vs native target bands</p>${f
        .map((v, i) => {
          const max = Math.max(1, v.value, v.max || 0) * 1.15;
          const inBand =
            numeric(v.min) && numeric(v.max)
              ? v.value >= v.min && v.value <= v.max
              : null;
          const status =
            inBand === null
              ? ""
              : inBand
                ? "In target"
                : v.value < v.min
                  ? `Below by ${Math.round(v.min - v.value)}`
                  : `Above by ${Math.round(v.value - v.max)}`;
          return `<div class="factor" style="--accent:${["#0284c7", "#d97706", "#7c3aed"][i]}"><div class="factor-head"><span>${esc(v.label)}</span><strong>${num(v.value)} ${status ? "· " + status : ""}</strong></div><div class="factor-rail"><i style="width:${Math.min(100, (v.value / max) * 100)}%"></i></div><small>Native target ${num(v.min)}–${num(v.max)} · Garmin load units</small></div>`;
        })
        .join("")}</div>`
    : '<p class="muted">No native load-focus breakdown stored for this date.</p>';
}

function baselineBand(d) {
  const low = d?.hrv_baseline_low,
    high = d?.hrv_baseline_high,
    value = d?.hrv_weekly_avg;
  if (!valid(low) || !valid(high) || high <= low) return "";
  const start = Math.min(low * 0.55, valid(value) ? value * 0.9 : low),
    end = Math.max(high * 1.4, valid(value) ? value * 1.1 : high);
  const position = (v) => ((v - start) / Math.max(1e-6, end - start)) * 100;
  return `<div class="baseline"><p class="eyebrow" style="margin-bottom:4px">GARMIN BALANCED BASELINE</p><div class="baseline-rail"><span style="left:${position(low)}%;width:${position(high) - position(low)}%"></span>${valid(value) ? `<i style="left:${position(value)}%" aria-label="Seven-day average ${value} milliseconds"></i>` : ""}</div><p class="stamp">${num(low)}–${num(high)} ms balanced band · ${num(value)} ms 7-day average</p></div>`;
}

function activityRows(items) {
  return items.length
    ? items
        .map(
          (a) =>
            `<a class="activity-row" href="/activity?id=${encodeURIComponent(a.activity_id)}"><div>${esc(a.name || words(a.type) || "Activity")}<span>${dateLabel(a.start_local || a.start_iso)} · ${num(valid(a.duration_s) ? a.duration_s / 60 : null)} min${valid(a.distance_m) && a.distance_m > 0 ? " · " + num(a.distance_m / 1000, 2) + " km" : ""}${valid(a.training_load) ? " · Load " + num(a.training_load) : ""}</span></div><b>${RUN_TYPES.has(a.type) && pace(a) ? paceText(pace(a)) + " /km" : num(a.avg_hr) + " bpm"}</b></a>`,
        )
        .join("")
    : '<p class="empty">No recorded activities on this day.</p>';
}

function details(def, view) {
  const s = summary(def);
  let d = s.day;
  const isHistory = view === "history";
  const available = days.filter((r) => nativeCount(r, def));
  if (available.length && !available.some((r) => r.date === detailDate))
    detailDate = available.at(-1).date;
  const timelineDay = available.find((r) => r.date === detailDate);
  if (!isHistory && timelineDay) refreshDay(timelineDay);

  let body = baselineContextBanner(def);

  if (isHistory) {
    body += `<div class="ranges" aria-label="History range">${[7, 28, 90].map((n) => `<button type="button" data-range="${n}" aria-pressed="${range === n}">${n} days</button>`).join("")}</div>${
      def.text
        ? valueTable(
            calendarRows(def.field, def).filter(
              (r) => typeof r.value === "string",
            ),
            "",
            true,
          )
        : historyChart(def)
    }${def.id === "hrv" ? historyChart({ ...def, extra: false }, "hrv_last_night", "Overnight HRV", "ms") : ""}`;
    if (def.id === "body-battery")
      body +=
        historyChart(def, "body_battery_high", "Daily peak", "/100") +
        historyChart(def, "body_battery_low", "Daily low", "/100");
    if (def.id === "sleep")
      body += historyChart(
        { ...def, duration: false },
        "sleep_score",
        "Sleep score",
        "/100",
      );
    if (def.id === "calories")
      body += historyChart(def, "total_calories", "Total calories", "kcal");
  } else {
    let right = "",
      below = "";
    if (def.id === "readiness") {
      right = factorRows(d);
      below = related(["recovery", "hrv", "acute-load", "sleep"]);
    } else if (def.id === "status") {
      right = related(["vo2", "acute-load", "load-ratio", "hrv", "recovery"]);
      below = loadFocus(days.findLast((r) => r.watch?.load_focus?.length));
    } else if (def.id === "hrv") {
      right = `<div class="stats">${stat("Last night", num(d?.hrv_last_night), "ms")}${stat("7-day average", num(d?.hrv_weekly_avg), "ms")}${stat("Baseline low", num(d?.hrv_baseline_low), "ms")}${stat("Baseline high", num(d?.hrv_baseline_high), "ms")}</div>${baselineBand(d)}`;
      below = historyChart(
        { ...def, extra: false },
        "hrv_last_night",
        "Overnight HRV",
        "ms",
      );
    } else if (def.id === "body-battery") {
      right = `<div class="stats">${stat("Daily high", num(d?.body_battery_high))}${stat("Daily low", num(d?.body_battery_low))}${stat("Charged", num(d?.watch?.body_battery?.charged), "pts")}${stat("Drained", num(d?.watch?.body_battery?.drained), "pts")}</div>`;
      below =
        nativeDateSelect(def) +
        intradayTimeline(
          timelineDay || d,
          def,
          "Recorded Body Battery",
          "pts",
          true,
        );
    } else if (def.id === "sleep") {
      const total = d?.sleep_seconds || 0;
      const deepRem = (d?.sleep_deep_s || 0) + (d?.sleep_rem_s || 0);
      const pct =
        total > 0 && deepRem > 0 ? Math.round((deepRem / total) * 100) : null;
      right = `<div class="stats">${stat("Sleep score", num(d?.sleep_score), "/100")}${stat("Deep + REM share", pct !== null ? num(pct) : "—", "%")}${SLEEP_STAGES.map(([name, key]) => stat(name, hours(d?.[key]))).join("")}</div>`;
      below =
        nativeDateSelect(def) +
        sleepTimeline(timelineDay || d) +
        related(["skin-temperature", "naps", "hrv", "readiness"]);
      const metrics = (timelineDay || d)?.watch?.metrics || [];
      below += `<div class="stats" style="margin-top:16px">${stat("Sleep recharge", num(metrics.find((m) => m.key === "sleep_battery_gain")?.value), "pts")}${stat("Restless moments", num(metrics.find((m) => m.key === "restless_moments")?.value))}</div>`;
    } else if (["heart-rate", "stress"].includes(def.id)) {
      right = historyChart(def);
      below =
        nativeDateSelect(def) +
        intradayTimeline(
          timelineDay || d,
          def,
          def.id === "heart-rate" ? "Recorded heart rate" : "Recorded stress",
          def.id === "heart-rate" ? "bpm" : "/100",
          def.id === "stress",
        );
    } else if (def.id === "steps") {
      right = `<div class="stats">${stat("Garmin goal", num(d?.steps_goal), "steps")}${stat("Goal progress", valid(d?.steps_goal) && d.steps_goal > 0 ? num((s.number / d.steps_goal) * 100) : "—", "%")}</div>${historyChart(def)}`;
    } else if (def.id === "calories") {
      right = `<div class="stats">${stat("Active", num(d?.active_calories), "kcal")}${stat("Total", num(d?.total_calories), "kcal")}</div>${historyChart(def)}`;
    } else if (def.id === "acute-load") {
      right = related(["status", "load-ratio", "recovery"]);
      below = loadFocus(days.findLast((r) => r.watch?.load_focus?.length));
    }
    if (!right) right = historyChart(def);
    const nativeMessage =
      def.id === "readiness" ? words(d?.watch?.readiness_message) : "";
    const has3dDial = [
      "readiness",
      "body-battery",
      "sleep",
      "stress",
      "steps",
      "recovery",
    ].includes(def.id);

    const heroVisual = has3dDial
      ? `<div id="metric-3d-dial" class="stage-3d dial-3d-shell" data-metric-id="${esc(def.id)}">
          <div class="dial-3d-overlay">
            <div class="metric-big">${esc(s.value)}</div>
            <div class="dial-unit">${esc(def.unit || (def.duration ? "TIME ASLEEP" : "RECORDED"))}</div>
          </div>
          <span class="stage-hint">3D</span>
        </div>`
      : `<p class="eyebrow">${def.id === "hrv" ? "SEVEN-DAY OVERNIGHT AVERAGE" : esc(def.title)}</p><div class="metric-big ${def.text ? "text-value" : ""}">${esc(s.value)} <small>${esc(s.unit)}</small></div>`;

    body += `<div class="detail-grid"><section class="instrument">${heroVisual}${def.status && !def.text ? `<div class="classification">${esc(words(d?.[def.status]) || "Status not recorded")}</div>` : ""}${nativeMessage ? `<p class="muted">${esc(nativeMessage)}</p>` : ""}<p class="stamp">${esc(stamp(d))}${d?.readiness_updated_at && def.id === "readiness" ? " · " + esc(d.readiness_updated_at.slice(11, 16)) : ""}</p><p class="detail-copy">${esc(def.info || "Native Garmin measurement.")}</p>${!d ? '<p class="empty">No reading returned in stored history. Missing does not mean zero.</p>' : ""}</section><section>${right}</section></div>${below}`;
  }

  return `<div class="detail" style="--accent:${metricColor(def, s)}">
    <div class="detail-head">
      <a class="back" href="#watch" aria-label="Back to overview">‹</a>
      <h1 tabindex="-1">${esc(def.title)}</h1>
    </div>
    <div class="detail-nav" aria-label="Metric pages">
      <button type="button" data-view="overview" aria-pressed="${!isHistory}">Overview</button>
      <button type="button" data-view="history" aria-pressed="${isHistory}">History &amp; trends</button>
    </div>
    <div id="metric-pages">${body}</div>
  </div>`;
}

function report(kind) {
  const morning = kind === "morning";
  const ids = morning
    ? ["sleep", "hrv", "readiness", "recovery"]
    : ["body-battery", "stress", "steps", "intensity"];
  const items = ids
    .map((id, i) => {
      const def = definition(id),
        s = summary(def);
      return `<a class="report-card" href="#metric/${id}/overview" style="--accent:${metricColor(def, s)}">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span class="report-number">0${i + 1} · ${esc(def.title.toUpperCase())}</span>
          ${deltaBadge(def)}
        </div>
        <div class="report-value">${esc(s.value)} <small>${esc(s.unit)}</small></div>
        <p class="muted" style="margin:0">${esc(s.sub)} · ${esc(s.date ? dateLabel(s.date) : "Not recorded")}</p>
      </a>`;
    })
    .join("");

  const todayActs = activities.filter(
    (a) => (a.start_local || a.start_iso || "").slice(0, 10) === overview.today,
  );
  const topAction = brief?.top_actions?.[0];

  return `<div class="detail-head">
      <a class="back" href="#watch" aria-label="Back to overview">‹</a>
      <span class="eyebrow" style="margin:0">CIRQA DAILY BRIEF</span>
    </div>
    <section class="report-header">
      <h1 tabindex="-1">${morning ? "Morning brief" : "Evening check"}</h1>
      <p class="muted">${esc(fullDateLabel(overview.today))} · Summary of your latest dated Garmin metrics and personal baselines.</p>
    </section>
    <div class="report-grid">${items}</div>
    ${
      topAction
        ? `<div class="card" style="margin-bottom:16px">
            <p class="eyebrow">TOP FOCUS</p>
            <h2 style="margin-bottom:8px">${esc(topAction.title)}</h2>
            <p class="muted" style="margin-bottom:12px">${esc(topAction.action)}</p>
            <a class="insights-cta" href="/insights">Review all insights →</a>
          </div>`
        : ""
    }
    ${!morning ? `<div class="card"><p class="eyebrow">TODAY'S RECORDED ACTIVITIES</p>${activityRows(todayActs)}</div>` : ""}
    <div class="report-switch">
      <a class="btn primary" href="#report/${morning ? "evening" : "morning"}">${morning ? "Evening check" : "Morning brief"} →</a>
      <a class="btn" href="/insights">Open Insights &amp; Review</a>
    </div>`;
}

function mount3DScenes() {
  const api3d = window.Cirqa3D;
  if (!api3d) return;

  const heroStage = $("hero-3d-stage");
  if (heroStage) {
    const sReady = summary(definition("readiness"));
    const sSleep = summary(definition("sleep"));
    const sBB = summary(definition("body-battery"));
    const readyFrac = valid(sReady.number) ? sReady.number / 100 : 0;
    const sleepFrac = valid(sSleep.number)
      ? Math.min(1, sSleep.number / (8 * 3600))
      : 0;
    const bbFrac = valid(sBB.number) ? sBB.number / 100 : 0;
    const coreColor =
      brief?.state === "ready"
        ? "#059669"
        : brief?.state === "recover"
          ? "#e11d48"
          : "#0284c7";
    api3d.mountVitalityRings(heroStage, {
      coreColor,
      rings: [
        { fraction: readyFrac, color: readinessColor(sReady.number) },
        { fraction: sleepFrac, color: "#6366f1" },
        { fraction: bbFrac, color: "#0284c7" },
      ],
    });
  }

  const dialStage = $("metric-3d-dial");
  if (dialStage) {
    const def = definition(dialStage.dataset.metricId);
    if (!def) return;
    const s = summary(def);
    if (def.id === "readiness") {
      api3d.mountMetricDial(dialStage, {
        fraction: valid(s.number) ? s.number / 100 : null,
        segments: [
          [0, 24, "#e11d48"],
          [25, 49, "#d97706"],
          [50, 74, "#059669"],
          [75, 94, "#0284c7"],
          [95, 100, "#7c3aed"],
        ],
      });
    } else {
      let frac = null;
      if (def.unit === "/100" && valid(s.number)) frac = s.number / 100;
      else if (def.id === "sleep" && valid(s.number))
        frac = Math.min(1, s.number / (8 * 3600));
      else if (def.id === "steps" && valid(s.number) && valid(s.day?.steps_goal) && s.day.steps_goal > 0)
        frac = Math.min(1, s.number / s.day.steps_goal);
      else if (def.id === "recovery" && valid(s.number))
        frac = Math.min(1, s.number / 48);
      api3d.mountMetricDial(dialStage, {
        fraction: frac,
        color: metricColor(def, s),
      });
    }
  }
}

function bindInteractiveCharts() {
  document.querySelectorAll("[data-interactive-chart]").forEach((wrap) => {
    const cid = wrap.dataset.interactiveChart;
    const svg = wrap.querySelector("svg[data-points]");
    const readout = wrap.querySelector(`[data-readout="${cid}"]`);
    if (!svg || !readout) return;
    let pts = [];
    try {
      pts = JSON.parse(svg.dataset.points || "[]");
    } catch {
      return;
    }
    if (!pts.length) return;
    const line = svg.querySelector(".crosshair");
    const dot = svg.querySelector(".crossdot");
    const defText = svg.dataset.default || "";

    const inspect = (clientX) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const vb = svg.viewBox.baseVal;
      const svgX = ((clientX - rect.left) / rect.width) * vb.width;
      let best = pts[0],
        bestDist = Infinity;
      for (const p of pts) {
        const d = Math.abs(p.x - svgX);
        if (d < bestDist) {
          bestDist = d;
          best = p;
        }
      }
      readout.textContent = `${best.label} · ${best.text}`;
      if (line) {
        line.setAttribute("x1", best.x);
        line.setAttribute("x2", best.x);
        line.setAttribute("visibility", "visible");
      }
      if (dot) {
        if (best.y !== null) {
          dot.setAttribute("cx", best.x);
          dot.setAttribute("cy", best.y);
          dot.setAttribute("visibility", "visible");
        } else {
          dot.setAttribute("visibility", "hidden");
        }
      }
    };

    const reset = () => {
      readout.textContent = defText;
      if (line) line.setAttribute("visibility", "hidden");
      if (dot) dot.setAttribute("visibility", "hidden");
    };

    svg.addEventListener("pointermove", (e) => inspect(e.clientX));
    svg.addEventListener("pointerdown", (e) => inspect(e.clientX));
    svg.addEventListener("pointerleave", reset);
  });
}

function route() {
  const p = location.hash.slice(1).split("/");
  return { page: p[0] || "watch", id: p[1], view: p[2] || "overview" };
}

function render() {
  const focusedId = $("content").contains(document.activeElement)
    ? document.activeElement.id
    : null;
  const opened = Array.from(
    document.querySelectorAll("#content details[open][id]"),
  ).map((e) => e.id);
  const r = route();
  $("content").innerHTML =
    r.page === "metric" && definition(r.id)
      ? details(definition(r.id), r.view)
      : r.page === "report" && ["morning", "evening"].includes(r.id)
        ? report(r.id)
        : home();
  bindInteractiveCharts();
  mount3DScenes();
  opened.forEach((id) => {
    if ($(id)) $(id).open = true;
  });
  if (focusedId) $(focusedId)?.focus({ preventScroll: true });
}

window.addEventListener("cirqa3d-ready", () => mount3DScenes());

function settings() {
  draft = structuredClone(prefs);
  drawSettings();
  $("custom-message").textContent = "";
  $("custom-dialog").showModal();
}

function drawSettings() {
  const options = (selected) =>
    DEFINITIONS.map(
      (d) =>
        `<option value="${d.id}" ${selected === d.id ? "selected" : ""}>${esc(d.title)}</option>`,
    ).join("");
  $("face-fields").innerHTML = draft.face
    .map(
      (id, i) =>
        `<label>Slot ${i + 1}<select data-face="${i}">${options(id)}</select></label>`,
    )
    .join("");
  $("glance-settings").innerHTML = draft.order
    .map(
      (id, i) =>
        `<div class="setting-row"><label><input type="checkbox" data-pin="${id}" ${draft.pins.includes(id) ? "checked" : ""}>${esc(definition(id).title)}</label><button type="button" data-move="${id}" data-direction="-1" ${i === 0 ? "disabled" : ""} aria-label="Move ${esc(definition(id).title)} up">↑</button><button type="button" data-move="${id}" data-direction="1" ${i === draft.order.length - 1 ? "disabled" : ""} aria-label="Move ${esc(definition(id).title)} down">↓</button></div>`,
    )
    .join("");
}

$("customize").onclick = settings;
$("custom-close").onclick = () => $("custom-dialog").close();
$("custom-reset").onclick = () => {
  draft = defaults();
  drawSettings();
};
$("custom-form").addEventListener("change", (e) => {
  if (e.target.matches("[data-face]"))
    draft.face[Number(e.target.dataset.face)] = e.target.value;
  if (e.target.matches("[data-pin]")) {
    const id = e.target.dataset.pin;
    draft.pins = e.target.checked
      ? [...new Set([...draft.pins, id])]
      : draft.pins.filter((v) => v !== id);
  }
});
$("custom-form").addEventListener("click", (e) => {
  const b = e.target.closest("[data-move]");
  if (!b) return;
  const i = draft.order.indexOf(b.dataset.move),
    j = i + Number(b.dataset.direction);
  if (j < 0 || j >= draft.order.length) return;
  [draft.order[i], draft.order[j]] = [draft.order[j], draft.order[i]];
  drawSettings();
  const moved = $("glance-settings").querySelector(
    `[data-move="${b.dataset.move}"][data-direction="${b.dataset.direction}"]`,
  );
  (moved?.disabled
    ? $("glance-settings").querySelector(
        `[data-move="${b.dataset.move}"]:not(:disabled)`,
      )
    : moved
  )?.focus();
});
$("custom-form").onsubmit = (e) => {
  e.preventDefault();
  prefs = structuredClone(draft);
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    $("custom-dialog").close();
  } catch {
    $("custom-message").textContent =
      "Applied for this tab. Browser storage is unavailable.";
  }
  render();
};

$("content").addEventListener("click", (e) => {
  const retry = e.target.closest("[data-retry-day]");
  if (retry) {
    dayDetails.delete(retry.dataset.retryDay);
    render();
  }
  if (e.target.closest("[data-customize]")) settings();
  const b = e.target.closest("[data-view]");
  if (b) {
    const r = route();
    location.hash = `metric/${r.id}/${b.dataset.view}`;
  }
  const n = e.target.closest("[data-range]");
  if (n) {
    range = Number(n.dataset.range);
    render();
    $("content").querySelector(`[data-range="${range}"]`)?.focus();
  }
});

$("content").addEventListener("change", (e) => {
  if (e.target.id === "detail-date") {
    detailDate = e.target.value;
    render();
    $("detail-date")?.focus();
  }
});

let touchStart = null;
$("content").addEventListener(
  "touchstart",
  (e) => {
    if (
      route().page === "metric" &&
      !e.target.closest("select,button,a,table,details,svg,canvas,.stage-3d")
    )
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    else touchStart = null;
  },
  { passive: true },
);
$("content").addEventListener(
  "touchend",
  (e) => {
    if (!touchStart) return;
    const dx = e.changedTouches[0].clientX - touchStart.x,
      dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    const r = route();
    if (
      Math.abs(dx) > 65 &&
      Math.abs(dx) > Math.abs(dy) * 1.5 &&
      r.page === "metric"
    )
      location.hash = `metric/${r.id}/${dx < 0 ? "history" : "overview"}`;
  },
  { passive: true },
);

window.addEventListener("hashchange", () => {
  detailDate = "";
  render();
  window.scrollTo(0, 0);
  document.querySelector("h1")?.focus({ preventScroll: true });
});

async function get(url, options) {
  const r = await fetch(url, options);
  if (r.status === 401) {
    location.replace("/login");
    throw Error("Sign in to continue");
  }
  const data = await r.json();
  if (!r.ok || data.ok === false) throw Error(data.error || "Request failed");
  return data;
}

function syncStatus(s) {
  lastStatus = s;
  const running = syncPending || !!s.running;
  $("refresh").disabled = running || !!s.busy;
  $("refresh").textContent = running
    ? "Syncing…"
    : s.busy
      ? "Activity syncing…"
      : "Sync now";
  const dot = $("syncDot");
  if (dot) dot.classList.toggle("busy", running || !!s.busy);
  const t = overview.last_sync?.finished_at;
  $("syncStatus").textContent = running
    ? "Updating from Garmin Connect…"
    : t
      ? `Synced ${new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
      : "Not synced yet";
  if (s.error) {
    $("error").hidden = false;
    $("error").textContent = s.error;
  }
}

async function load() {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await get("/api/dashboard");
    const signature = JSON.stringify([
      data.overview,
      data.days,
      data.activities,
      data.brief,
    ]);
    overview = data.overview;
    days = data.days;
    activities = data.activities;
    brief = data.brief || null;
    baselines = data.baselines || {};
    hosting = data.hosting;
    lastLoaded = Date.now();
    $("error").hidden = true;
    if (signature !== dataSignature) {
      dataSignature = signature;
      dayDetails.clear();
      render();
    }
    syncStatus(data.sync);
    return true;
  } catch (e) {
    $("error").hidden = false;
    $("error").textContent =
      `Unable to update the dashboard: ${e.message}. Existing data has not been deleted.`;
    return false;
  } finally {
    refreshing = false;
  }
}

async function sync() {
  if (syncPending || lastStatus.running || lastStatus.busy) return;
  syncPending = true;
  syncStatus(lastStatus);
  try {
    const s = await get("/api/sync", {
      method: "POST",
      headers: { "X-CIRQA-Request": "1" },
    });
    syncPending = false;
    await load();
    syncStatus(s);
    if (s.cooldown_seconds && !s.running) {
      $("syncStatus").textContent =
        `Next cloud refresh available in ${Math.ceil(s.cooldown_seconds / 60)} min`;
    }
  } catch (e) {
    $("error").hidden = false;
    $("error").textContent = e.message;
  } finally {
    syncPending = false;
    syncStatus(lastStatus);
  }
}

$("refresh").onclick = sync;
load().then((loaded) => {
  if (loaded) sync();
});
setInterval(() => {
  if (
    !document.hidden &&
    (hosting !== "cloud" ||
      syncPending ||
      lastStatus.running ||
      Date.now() - lastLoaded >= 60000)
  )
    load();
}, 15000);
setInterval(
  () => {
    if (!document.hidden) sync();
  },
  30 * 60 * 1000,
);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden)
    load().then((loaded) => {
      if (loaded) sync();
    });
});
