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
const clone = (v) => JSON.parse(JSON.stringify(v));
const findLast = (arr, fn) => {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i], i)) return arr[i];
  return undefined;
};
const numeric = (v) => typeof v === "number" && Number.isFinite(v);
const valid = (v) => numeric(v) && v >= 0;
const num = (v, d = 0) =>
  numeric(v) ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : "—";
const hours = (s) =>
  valid(s)
    ? `${Math.floor(Math.round(s / 60) / 60)}h ${String(Math.round(s / 60) % 60).padStart(2, "0")}m`
    : "—";
const hoursShort = (h) => (numeric(h) ? `${h.toFixed(1)}h` : "—");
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
    : "No date";
const weekdayShort = (d) =>
  d
    ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        weekday: "short",
      })
    : "";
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
  runningWeek = null,
  runningWeeks = [],
  fitnessAge = null,
  range = 28,
  stripMetric = "readiness",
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

const DEFINITIONS = [
  {
    id: "readiness",
    title: "Readiness",
    field: "training_readiness",
    unit: "/100",
    color: "#1d6f42",
    status: "training_readiness_level",
    info: "Garmin readiness combines sleep, recovery, HRV, acute load and recent sleep/stress history. This is a dated snapshot, not a live assessment.",
  },
  {
    id: "sleep",
    title: "Sleep",
    field: "sleep_seconds",
    unit: "",
    color: "#4f46e5",
    duration: true,
    info: "Recorded time asleep and sleep stages. Awake time is separate. Timeline times use this device's local time zone.",
  },
  {
    id: "recovery",
    title: "Recovery time",
    field: "recovery_time_hours",
    unit: "h",
    color: "#b45309",
    info: "Garmin's recorded recovery time before your next hard session. Not a live countdown.",
  },
  {
    id: "intensity",
    title: "Intensity minutes",
    field: "intensity_minutes",
    unit: "min",
    color: "#b45309",
    info: "Daily Garmin intensity minutes (vigorous minutes count twice).",
  },
  {
    id: "running-week",
    title: "Weekly running",
    unit: "km",
    color: "#1e5aa8",
    info: "Monday–Sunday recorded running distance in kilometres across synced Garmin runs.",
  },
  {
    id: "hrv",
    title: "HRV",
    field: "hrv_weekly_avg",
    unit: "ms",
    color: "#4f46e5",
    status: "hrv_status",
    info: "Seven-day average overnight HRV compared with Garmin's personal balanced baseline. Individual nights are tracked separately.",
  },
  {
    id: "body-battery",
    title: "Body Battery",
    field: "body_battery_current",
    unit: "/100",
    color: "#1e5aa8",
    info: "Garmin's recorded energy estimate. Intraday points appear only when returned; gaps over 30 minutes stay disconnected.",
  },
  {
    id: "heart-rate",
    title: "Resting heart rate",
    field: "resting_hr",
    unit: "bpm",
    color: "#b91c1c",
    info: "Daily resting heart rate from Garmin, not your live pulse. Rising RHR above your 28-day norm often reflects fatigue or stress.",
  },
  {
    id: "stress",
    title: "Daily stress",
    field: "stress_avg",
    unit: "/100",
    color: "#b45309",
    info: "Garmin's daily average stress. Missing readings are never treated as low stress.",
  },
  {
    id: "fitness-age",
    title: "Fitness age",
    field: "fitness_age",
    unit: "yrs",
    color: "#1d6f42",
    info: "Garmin's native Fitness Age estimate based on your resting heart rate, vigorous activity and body composition inputs.",
  },
  {
    id: "status",
    title: "Training status",
    field: "training_status",
    unit: "",
    color: "#1d6f42",
    text: true,
    info: "Garmin's classification of your training state. Load focus, acute load, VO₂ max and HRV below retain their own dates.",
  },
  {
    id: "steps",
    title: "Steps",
    field: "steps",
    unit: "steps",
    color: "#1d6f42",
    info: "Recorded daily steps compared against the dated Garmin step goal.",
  },
  {
    id: "acute-load",
    title: "Acute load",
    field: "acute_load",
    unit: "load",
    color: "#1e5aa8",
    info: "Native Garmin acute training load across all recorded activities.",
  },
  {
    id: "load-ratio",
    title: "Load ratio",
    field: "load_ratio",
    unit: "×",
    color: "#1e5aa8",
    info: "Garmin's acute-to-chronic workload ratio.",
  },
  {
    id: "calories",
    title: "Active calories",
    field: "active_calories",
    unit: "kcal",
    color: "#b45309",
    info: "Active energy expenditure estimated by Garmin. Total calories are shown separately.",
  },
  {
    id: "vo2",
    title: "VO₂ max",
    field: "vo2_max",
    unit: "ml/kg/min",
    color: "#1e5aa8",
    info: "Garmin's dated VO₂ max estimate. No estimate is invented by CIRQA.",
  },
  {
    id: "respiration",
    title: "Respiration",
    field: "respiration_avg",
    unit: "brpm",
    color: "#1e5aa8",
    info: "Average waking respiration from Garmin.",
  },
  {
    id: "pulse-ox",
    title: "Pulse Ox",
    field: "spo2_avg",
    unit: "%",
    color: "#1e5aa8",
    info: "Native recorded SpO₂ average when available. Not a medical diagnostic reading.",
  },
  {
    id: "skin-temperature",
    title: "Skin temperature",
    field: "skin_temperature",
    extra: true,
    unit: "°C",
    color: "#b45309",
    info: "Garmin's overnight skin-temperature deviation.",
  },
  {
    id: "naps",
    title: "Naps",
    field: "nap_seconds",
    extra: true,
    unit: "",
    duration: true,
    color: "#4f46e5",
    info: "Native recorded nap duration.",
  },
];

const WEEK_STRIP_SPECS = [
  { id: "readiness", label: "Readiness", fmt: (v) => `${Math.round(v)}`, unit: "/100", color: "#1d6f42", fixedMax: 100 },
  { id: "sleep", label: "Sleep", fmt: (v) => hoursShort(v), unit: "h", color: "#4f46e5", fixedMax: 9.5 },
  { id: "recovery", label: "Recovery time", fmt: (v) => `${num(v, 0)}h`, unit: "h", color: "#b45309", fixedMax: null },
  { id: "intensity", label: "Intensity min", fmt: (v) => `${Math.round(v)}`, unit: "min", color: "#b45309", fixedMax: null },
  { id: "hrv-night", label: "Overnight HRV", fmt: (v) => `${Math.round(v)}`, unit: "ms", color: "#4f46e5", fixedMax: null },
  { id: "heart-rate", label: "Resting HR", fmt: (v) => `${Math.round(v)}`, unit: "bpm", color: "#b91c1c", fixedMax: null },
  { id: "stress", label: "Stress", fmt: (v) => `${Math.round(v)}`, unit: "/100", color: "#b45309", fixedMax: 100 },
  { id: "body-battery-high", label: "Body Battery peak", fmt: (v) => `${Math.round(v)}`, unit: "/100", color: "#1e5aa8", fixedMax: 100 },
  { id: "steps", label: "Steps", fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`), unit: "steps", color: "#1d6f42", fixedMax: null },
  { id: "acute-load", label: "Acute load", fmt: (v) => `${Math.round(v)}`, unit: "load", color: "#1e5aa8", fixedMax: null },
  { id: "calories", label: "Active kcal", fmt: (v) => `${Math.round(v)}`, unit: "kcal", color: "#b45309", fixedMax: null },
];

const DEFAULT_FACE = ["readiness", "sleep", "recovery", "intensity"];
const DEFAULT_PINS = [
  "running-week",
  "hrv",
  "body-battery",
  "heart-rate",
  "stress",
  "fitness-age",
  "status",
  "steps",
  "acute-load",
];
const DEFAULT_STRIP = [
  "readiness",
  "sleep",
  "recovery",
  "intensity",
  "hrv-night",
  "heart-rate",
  "stress",
];
const PREF_KEY = "cirqa.watch.layout.v4";

const defaults = () => ({
  face: [...DEFAULT_FACE],
  pins: [...DEFAULT_PINS],
  order: DEFINITIONS.map((d) => d.id),
  strip: [...DEFAULT_STRIP],
});
const definition = (id) => DEFINITIONS.find((d) => d.id === id);
const stripSpec = (id) => WEEK_STRIP_SPECS.find((s) => s.id === id);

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
    const validStrip = Array.isArray(p.strip)
      ? [...new Set(p.strip.filter(stripSpec))]
      : [];
    prefs = {
      face: p.face,
      pins: [...new Set(p.pins.filter(definition))],
      order: [
        ...new Set([
          ...p.order.filter(definition),
          ...DEFINITIONS.map((d) => d.id),
        ]),
      ],
      strip: validStrip.length ? validStrip : [...DEFAULT_STRIP],
    };
  }
} catch {}
if (!prefs.strip.includes(stripMetric)) stripMetric = prefs.strip[0];

const raw = (d, def) =>
  def.extra
    ? d?.watch?.metrics?.find((m) => m.key === def.field)?.value
    : d?.[def.field];
const recordedValue = (v, def) =>
  def.text ? typeof v === "string" && v.length > 0 : numeric(v);
const metricDay = (def) =>
  findLast(days, (d) => recordedValue(raw(d, def), def));
const stamp = (d) =>
  d
    ? `${dateLabel(d.date)}${d.date === overview.today ? " · today" : ""}`
    : "Not recorded";

const runs = () =>
  activities.filter(
    (a) =>
      RUN_TYPES.has(a.type) &&
      String(a.start_local || a.start_iso || "").slice(0, 10) <=
        (overview.today || "9999"),
  );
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
  if (def.id === "running-week") {
    const cw = runningWeek;
    if (cw) {
      const kmVal = numeric(cw.km) ? num(cw.km, 1) : "—";
      const sub =
        cw.runs > 0
          ? `${cw.runs} run${cw.runs === 1 ? "" : "s"} this week` +
            (cw.known_distance_runs < cw.runs
              ? ` (${cw.known_distance_runs}/${cw.runs} with km)`
              : "")
          : "No runs recorded this week";
      return {
        value: kmVal,
        unit: "km",
        sub,
        date: overview.today,
        text: false,
        number: cw.km,
      };
    }
    return {
      value: "0",
      unit: "km",
      sub: "Monday–Sunday",
      date: overview.today,
      text: false,
      number: 0,
    };
  }

  const d = metricDay(def),
    v = raw(d, def);
  const dec = [
    "load_ratio",
    "recovery_time_hours",
    "vo2_max",
    "respiration_avg",
    "skin_temperature",
    "fitness_age",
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
    sub:
      def.id === "fitness-age" && fitnessAge?.available && numeric(fitnessAge.diff_from_chronological)
        ? `${fitnessAge.diff_from_chronological <= 0 ? Math.abs(fitnessAge.diff_from_chronological).toFixed(1) + " yrs younger" : "+" + fitnessAge.diff_from_chronological.toFixed(1) + " yrs vs age"}`
        : def.status && d?.[def.status]
          ? words(d[def.status])
          : stamp(d),
    date: d?.date,
    text: !!def.text,
    day: d,
    number: v,
  };
}

function formatDeltaPhrase(def, b) {
  if (def.id === "running-week") {
    if (numeric(runningWeek?.avg_4w_km)) {
      return `4-week avg: ${num(runningWeek.avg_4w_km, 1)} km/wk`;
    }
    return "Monday–Sunday recorded km";
  }
  if (!b || !numeric(b.delta)) return "";
  const ref = b.ref_label || "baseline";
  if (def.id === "sleep") {
    const mins = Math.round(b.delta * 60);
    if (Math.abs(mins) < 4) return `Right on your ${ref}`;
    return `${mins > 0 ? "+" : ""}${mins} min vs ${ref}`;
  }
  if (def.id === "steps" || def.id === "calories") {
    const sign = b.delta > 0 ? "+" : "";
    return `${sign}${Math.round(b.delta).toLocaleString()} vs ${ref}`;
  }
  const decimals = Math.abs(b.delta) < 10 && b.delta % 1 !== 0 ? 1 : 0;
  const sign = b.delta > 0 ? "+" : "";
  const unitTxt = def.unit === "/100" ? "" : def.unit ? " " + def.unit : "";
  return `${sign}${b.delta.toFixed(decimals)}${unitTxt} vs ${ref}`;
}

function formatShortDelta(def, b) {
  if (def.id === "running-week") {
    return numeric(runningWeek?.avg_4w_km)
      ? `avg ${num(runningWeek.avg_4w_km, 1)} km`
      : "";
  }
  if (!b || !numeric(b.delta)) return "";
  if (def.id === "sleep") {
    const m = Math.round(b.delta * 60);
    return m === 0 ? "On avg" : `${m > 0 ? "+" : ""}${m}m`;
  }
  if (def.id === "steps" || def.id === "calories") {
    return `${b.delta > 0 ? "+" : ""}${Math.round(b.delta).toLocaleString()}`;
  }
  const d = Math.abs(b.delta) < 10 && b.delta % 1 !== 0 ? 1 : 0;
  return `${b.delta > 0 ? "+" : ""}${b.delta.toFixed(d)}${def.unit === "/100" ? "" : def.unit ? " " + def.unit : ""}`;
}

function readinessColor(v) {
  return !numeric(v)
    ? "#6b665f"
    : v >= 95
      ? "#4f46e5"
      : v >= 75
        ? "#1e5aa8"
        : v >= 50
          ? "#1d6f42"
          : v >= 25
            ? "#b45309"
            : "#b91c1c";
}

function metricColor(def, s) {
  return def.id === "readiness" ? readinessColor(s.number) : def.color;
}

function pillarVisual(def, s) {
  const d = s.day;
  if (def.id === "readiness") {
    const pct = valid(s.number) ? Math.min(100, s.number) : null;
    return `<div class="scale-zones" aria-hidden="true">
      <span style="width:24%;background:#fecaca"></span>
      <span style="width:25%;background:#fde68a"></span>
      <span style="width:25%;background:#bbf7d0"></span>
      <span style="width:20%;background:#bfdbfe"></span>
      <span style="width:6%;background:#ddd6fe"></span>
      ${pct !== null ? `<i class="scale-pin" style="left:${pct}%"></i>` : ""}
    </div>`;
  }
  if (
    def.id === "hrv" &&
    d &&
    valid(d.hrv_baseline_low) &&
    valid(d.hrv_baseline_high) &&
    d.hrv_baseline_high > d.hrv_baseline_low
  ) {
    const lo = d.hrv_baseline_low,
      hi = d.hrv_baseline_high,
      v = d.hrv_weekly_avg;
    const min = Math.min(lo * 0.65, valid(v) ? v * 0.9 : lo);
    const max = Math.max(hi * 1.35, valid(v) ? v * 1.1 : hi);
    const pos = (x) => ((x - min) / Math.max(1e-6, max - min)) * 100;
    return `<div class="scale-track" aria-hidden="true">
      <div class="scale-band" style="left:${pos(lo).toFixed(1)}%;width:${(pos(hi) - pos(lo)).toFixed(1)}%"></div>
      ${valid(v) ? `<i class="scale-pin" style="left:${pos(v).toFixed(1)}%"></i>` : ""}
    </div>`;
  }
  if (def.id === "sleep" && valid(s.number)) {
    const pct = Math.min(100, (s.number / (8 * 3600)) * 100);
    return `<div class="scale-track" aria-hidden="true"><div class="scale-fill" style="width:${pct.toFixed(1)}%;background:#4f46e5"></div></div>`;
  }
  if (def.id === "recovery" && valid(s.number)) {
    const pct = Math.min(100, (s.number / 48) * 100);
    const col = s.number >= 24 ? "#b45309" : "#1d6f42";
    return `<div class="scale-track" aria-hidden="true"><div class="scale-fill" style="width:${pct.toFixed(1)}%;background:${col}"></div></div>`;
  }
  if (def.id === "running-week" && valid(s.number) && valid(runningWeek?.avg_4w_km) && runningWeek.avg_4w_km > 0) {
    const pct = Math.min(100, (s.number / (runningWeek.avg_4w_km * 1.2)) * 100);
    return `<div class="scale-track" aria-hidden="true"><div class="scale-fill" style="width:${pct.toFixed(1)}%;background:#1e5aa8"></div></div>`;
  }
  if (def.unit === "/100" && valid(s.number)) {
    return `<div class="scale-track" aria-hidden="true"><div class="scale-fill" style="width:${Math.min(100, s.number)}%;background:${metricColor(def, s)}"></div></div>`;
  }
  return "";
}

function pillarCard(id) {
  const def = definition(id),
    s = summary(def),
    b = baselines[def.id],
    col = metricColor(def, s);

  let context = "";
  let tone = b?.tone || "neutral";
  if (def.id === "hrv" && s.day?.hrv_baseline_low && s.day?.hrv_baseline_high) {
    context = `${words(s.day.hrv_status) || "Recorded"} · ${num(s.day.hrv_baseline_low)}–${num(s.day.hrv_baseline_high)} ms`;
    if (String(s.day.hrv_status || "").toUpperCase() === "BALANCED")
      tone = "positive";
    else if (
      ["LOW", "UNBALANCED"].includes(String(s.day.hrv_status || "").toUpperCase())
    )
      tone = "caution";
  } else if (def.id === "sleep" && valid(s.day?.sleep_score)) {
    const delta = formatDeltaPhrase(def, b);
    context = `Score ${num(s.day.sleep_score)}/100${delta ? " · " + delta : ""}`;
  } else if (def.id === "body-battery" && valid(s.day?.body_battery_high)) {
    context = `High ${num(s.day.body_battery_high)} · Low ${num(s.day.body_battery_low)}`;
    tone = "neutral";
  } else if (def.id === "readiness") {
    const delta = formatDeltaPhrase(def, b);
    context = `${words(s.day?.training_readiness_level) || "Recorded"}${delta ? " · " + delta : ""}`;
  } else if (def.id === "running-week") {
    context = `${s.sub}${numeric(runningWeek?.avg_4w_km) ? " · 4w avg " + num(runningWeek.avg_4w_km, 1) + " km" : ""}`;
    tone = "neutral";
  } else if (def.id === "fitness-age") {
    context = fitnessAge?.available
      ? s.sub + (numeric(fitnessAge.achievable_fitness_age) ? ` · Target ${num(fitnessAge.achievable_fitness_age, 1)}` : "")
      : "Sync to fetch from Garmin";
    tone =
      fitnessAge?.available && fitnessAge.diff_from_chronological <= -1
        ? "positive"
        : "neutral";
  } else {
    context = formatDeltaPhrase(def, b) || s.sub;
  }

  return `<a class="pillar" href="#metric/${id}/overview" style="--accent:${col}">
    <div class="pillar-head">
      <span class="pillar-name">${esc(def.title)}</span>
      <span class="pillar-date">${esc(def.id === "running-week" ? "This week" : s.date === overview.today ? "Today" : dateLabel(s.date))}</span>
    </div>
    <div class="pillar-value ${s.text ? "text-value" : ""}">${esc(s.value)}<small>${esc(s.unit)}</small></div>
    ${pillarVisual(def, s)}
    <div class="pillar-context ${esc(tone)}">${esc(context)}</div>
  </a>`;
}

function weekStripPanel() {
  const activeSpecs = prefs.strip.map(stripSpec).filter(Boolean);
  if (!activeSpecs.some((s) => s.id === stripMetric)) {
    stripMetric = activeSpecs[0]?.id || "readiness";
  }
  const spec = stripSpec(stripMetric) || WEEK_STRIP_SPECS[0];
  const b = baselines[spec.id];
  const vals = b?.spark_7d || [];
  const dates = b?.spark_dates || [];
  const observed = vals.filter(numeric);
  const maxVal =
    spec.fixedMax || (observed.length ? Math.max(...observed, 1) * 1.15 : 100);
  const minBase =
    spec.id === "heart-rate" && observed.length
      ? Math.max(0, Math.min(...observed) - 12)
      : 0;

  const avg28 = b?.avg_28d;
  const pctFor = (v) =>
    Math.max(8, Math.min(100, ((v - minBase) / Math.max(1e-6, maxVal - minBase)) * 100));

  // Position avg line cleanly inside the 112px bar slot (26px top value + 112px slot)
  const avgBottomInSlot =
    numeric(avg28) && observed.length
      ? Math.round((pctFor(avg28) / 100) * 104)
      : null;

  const cols = dates
    .map((dt, i) => {
      const v = vals[i];
      const isToday = dt === overview.today;
      const barH = numeric(v) ? Math.max(8, Math.round((pctFor(v) / 100) * 104)) : 4;
      const lineMarkup =
        avgBottomInSlot !== null
          ? `<span class="week-avg-line" style="bottom:${avgBottomInSlot}px" aria-hidden="true"></span>`
          : "";
      return `<div class="week-col ${isToday ? "is-today-col" : ""}">
        <span class="week-col-val">${numeric(v) ? esc(spec.fmt(v)) : "—"}</span>
        <div class="week-col-slot">
          ${lineMarkup}
          <div class="week-col-bar ${isToday ? "is-today" : ""} ${!numeric(v) ? "is-missing" : ""}" style="height:${barH}px;${numeric(v) && !isToday ? `background:${spec.color}` : ""}"></div>
        </div>
        <span class="week-col-day">${esc(isToday ? "Today" : weekdayShort(dt))}</span>
      </div>`;
    })
    .join("");

  const avg7Txt = numeric(b?.avg_7d)
    ? `7-day avg: ${spec.fmt(b.avg_7d)}${spec.unit === "h" ? "" : " " + spec.unit}`
    : "No readings in the last 7 days";
  const avg28Txt = numeric(avg28)
    ? ` · Dashed line = 28-day avg (${spec.fmt(avg28)}${spec.unit === "h" ? "" : " " + spec.unit})`
    : "";

  return `<section class="card" aria-label="Last 7 days">
    <div class="section-header">
      <h2>Last 7 days</h2>
      <div style="display:flex;gap:12px;align-items:center">
        <button type="button" class="btn-ghost" data-customize style="padding:4px 8px;font-size:13px">Customize</button>
        <a class="text-link" href="/insights">Weekly rhythm →</a>
      </div>
    </div>
    <div class="week-strip-tabs" role="group" aria-label="7-day metric">
      ${activeSpecs.map((s) => `<button type="button" data-strip="${s.id}" aria-pressed="${s.id === stripMetric}">${esc(s.label)}</button>`).join("")}
    </div>
    <div class="week-bars-outer">
      <div class="week-bars">${cols}</div>
    </div>
    <p class="week-strip-note">${esc(avg7Txt + avg28Txt)}</p>
  </section>`;
}

function focusPanel() {
  const actions = brief?.top_actions || [];
  const labelFor = (p) =>
    p === "action"
      ? "Needs attention"
      : p === "positive"
        ? "Going well"
        : "Worth watching";
  return `<section class="card" aria-label="Key takeaways">
    <div class="section-header">
      <h2>Key takeaways</h2>
      <a class="text-link" href="/insights">All patterns →</a>
    </div>
    <div class="focus-list">
      ${
        actions.length
          ? actions
              .map((a) => {
                const href = a.metric_id
                  ? `#metric/${a.metric_id}/overview`
                  : "/insights";
                return `<a class="focus-item priority-${esc(a.priority)}" href="${href}">
                  <div class="focus-kicker">${esc(labelFor(a.priority))} · ${esc(a.category)}</div>
                  <h3>${esc(a.title)}</h3>
                  <p>${esc(a.action)}</p>
                </a>`;
              })
              .join("")
          : '<p class="muted">Everything looks steady today. Open Patterns to review your weekly rhythm, running volume, and strength/running mix.</p>'
      }
    </div>
    <div class="brief-links-row">
      <a class="text-link" href="#report/morning">Morning summary</a>
      <a class="text-link" href="#report/evening">Evening check</a>
    </div>
  </section>`;
}

function ledgerRow(id) {
  const def = definition(id),
    s = summary(def),
    b = baselines[def.id];
  const delta = formatShortDelta(def, b);
  return `<a class="ledger-row" href="#metric/${id}/overview">
    <div>
      <span class="ledger-title">${esc(def.title)}</span>
      <span class="ledger-sub">${esc(s.sub)}</span>
    </div>
    <div class="ledger-right">
      <span class="ledger-val">${esc(s.value)}${s.unit ? " " + esc(s.unit) : ""}</span>
      ${delta ? `<span class="ledger-delta ${esc(b?.tone || "")}">${esc(delta)}</span>` : `<span class="ledger-delta">${esc(s.date ? dateLabel(s.date) : "—")}</span>`}
    </div>
  </a>`;
}

function home() {
  const b = brief;
  const stateClass =
    b?.state === "ready"
      ? "tag-ready"
      : b?.state === "recover"
        ? "tag-recover"
        : b?.state === "steady"
          ? "tag-steady"
          : "tag-stale";

  const secondaryIds = prefs.order.filter(
    (id) => prefs.pins.includes(id) && !prefs.face.includes(id),
  );
  const moreIds = DEFINITIONS.filter(
    (d) => !prefs.face.includes(d.id) && !secondaryIds.includes(d.id),
  );

  return `
    <section class="daily-lead">
      <div class="lead-meta">
        <span class="lead-date">${esc(fullDateLabel(overview.today) || dateLabel(overview.today))}</span>
        ${b ? `<span class="tag ${stateClass}">${esc(b.badge)}</span>` : ""}
      </div>
      <h1 tabindex="-1">${esc(b?.headline || "Your daily briefing")}</h1>
      <p class="lead-summary">${esc(b?.summary || "Native Garmin readings compared against your personal 7-day and 28-day baselines.")}</p>
    </section>

    <section class="pillars-grid" aria-label="Core metrics">
      ${prefs.face.map(pillarCard).join("")}
    </section>

    <div class="home-sections">
      ${weekStripPanel()}
      ${focusPanel()}
    </div>

    <section class="ledger-section" aria-label="Supporting metrics">
      <div class="section-header">
        <h2>Supporting metrics</h2>
        <button type="button" class="btn-ghost" data-customize>Edit layout</button>
      </div>
      <div class="ledger-grid">
        ${secondaryIds.map(ledgerRow).join("") || '<p class="empty">No supporting metrics selected. Use Edit layout to add any metric.</p>'}
      </div>
      ${
        moreIds.length
          ? `<details class="advanced">
              <summary>More recorded metrics (${moreIds.length})</summary>
              <div class="metric-links">
                ${moreIds
                  .map((d) => {
                    const s = summary(d);
                    return `<a href="#metric/${d.id}/overview"><span>${esc(d.title)}</span><strong>${esc(s.value)} ${esc(s.unit)}</strong></a>`;
                  })
                  .join("")}
              </div>
            </details>`
          : ""
      }
    </section>`;
}

const stat = (label, value, unit = "") =>
  `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)} <small>${esc(unit)}</small></strong></div>`;

function related(ids) {
  return `<div class="metric-links">${ids
    .map((id) => {
      const d = definition(id),
        s = summary(d);
      return `<a href="#metric/${id}/overview"><span>${esc(d.title)} · ${esc(s.date ? dateLabel(s.date) : "Not recorded")}</span><strong>${esc(s.value)} ${esc(s.unit)}</strong></a>`;
    })
    .join("")}</div>`;
}

function baselineContextBanner(def) {
  if (def.id === "running-week") {
    const cw = runningWeek;
    if (!cw) return "";
    return `<div class="context-banner">
      <div class="context-banner-stats">
        <div class="context-stat"><span>This week</span><strong>${numeric(cw.km) ? num(cw.km, 1) + " km" : "—"}</strong></div>
        <div class="context-stat"><span>4-week avg</span><strong>${numeric(cw.avg_4w_km) ? num(cw.avg_4w_km, 1) + " km" : "—"}</strong></div>
        <div class="context-stat"><span>Runs this week</span><strong>${cw.runs}</strong></div>
      </div>
      <a class="text-link" href="/insights">Full running insights →</a>
    </div>`;
  }
  const b = baselines[def.id];
  if (!b || (b.avg_7d === null && b.avg_28d === null)) return "";
  const fmt = (v) =>
    v === null
      ? "—"
      : def.id === "sleep"
        ? hours(v * 3600)
        : `${num(v, Math.abs(v) < 10 ? 1 : 0)} ${def.unit}`;
  const phrase = formatDeltaPhrase(def, b);
  return `<div class="context-banner">
    <div class="context-banner-stats">
      <div class="context-stat"><span>Latest</span><strong>${esc(fmt(b.latest))}</strong></div>
      <div class="context-stat"><span>7-day avg (${b.count_7d}d)</span><strong>${esc(fmt(b.avg_7d))}</strong></div>
      <div class="context-stat"><span>28-day avg (${b.count_28d}d)</span><strong>${esc(fmt(b.avg_28d))}</strong></div>
    </div>
    ${phrase ? `<span class="tag tag-${b.tone === "positive" ? "positive" : b.tone === "caution" ? "caution" : "neutral"}">${esc(phrase)}</span>` : ""}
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

  const W = 560,
    H = 220,
    L = 48,
    R = 536,
    T = 22,
    B = 178;
  const X = (i) => L + (i * (R - L)) / Math.max(1, range - 1);
  const Y = (v) => B - ((v - low) / Math.max(1e-6, high - low)) * (B - T);
  const cid = `hc-${++chartSeq}`;

  let svg = `<defs><linearGradient id="${cid}-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${def.color}" stop-opacity="0.16"/><stop offset="100%" stop-color="${def.color}" stop-opacity="0.01"/></linearGradient></defs>`;

  [low, (low + high) / 2, high].forEach((v) => {
    svg += `<path d="M${L} ${Y(v).toFixed(1)}H${R}" stroke="#e7e5e0"/><text x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${num(v, 1)}</text>`;
  });

  const avgY = Y(avgVal);
  svg += `<path d="M${L} ${avgY.toFixed(1)}H${R}" stroke="${def.color}" stroke-opacity="0.5" stroke-dasharray="4 4"/><text x="${R}" y="${Math.max(14, avgY - 6).toFixed(1)}" text-anchor="end" fill="${def.color}" font-weight="600">avg ${duration ? hours(avgVal * 3600) : num(avgVal, 1)}</text>`;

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
      svg += `<circle cx="${X(p.i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="${range <= 14 ? 4 : 3}" fill="${def.color}" stroke="#ffffff" stroke-width="1.5"/>`;
    });
  });

  svg += `<line class="crosshair" x1="0" y1="${T}" x2="0" y2="${B}" stroke="#736f68" stroke-dasharray="3 3" visibility="hidden"/>`;
  svg += `<circle class="crossdot" cx="0" cy="0" r="5.5" fill="${def.color}" stroke="#ffffff" stroke-width="2" visibility="hidden"/>`;

  const ticks =
    range === 7
      ? [0, 2, 4, 6]
      : [0, Math.floor((range - 1) / 3), Math.floor(((range - 1) * 2) / 3), range - 1];
  ticks.forEach((i) => {
    if (rows[i])
      svg += `<text x="${X(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${dateLabel(rows[i].date)}</text>`;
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
        <p class="stamp">${observed.length}/${range} days recorded · Period avg ${duration ? hours(avgVal * 3600) : num(avgVal, 1)} ${duration ? "" : esc(unit)}</p>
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
  return '<p class="empty">No intraday points stored for this date. Sync to collect native detail; daily summaries remain intact.</p>';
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
  const W = 560,
    H = 220,
    L = 44,
    R = 536,
    T = 22,
    B = 178;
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
      <path d="M${L} ${T}H${R}M${L} ${(T + B) / 2}H${R}M${L} ${B}H${R}" stroke="#e7e5e0" fill="none"/>
      <path d="${path}" stroke="${def.color}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      ${dots}
      <line class="crosshair" x1="0" y1="${T}" x2="0" y2="${B}" stroke="#736f68" stroke-dasharray="3 3" visibility="hidden"/>
      <circle class="crossdot" cx="0" cy="0" r="5" fill="${def.color}" stroke="#ffffff" stroke-width="2" visibility="hidden"/>
      <text x="${L - 8}" y="${T + 4}" text-anchor="end">${high}</text>
      <text x="${L - 8}" y="${(T + B) / 2 + 4}" text-anchor="end">${Math.round(high / 2)}</text>
      <text x="${L - 8}" y="${B + 4}" text-anchor="end">0</text>
      <text x="${L}" y="${H - 12}">${timeLabel(p[0].time)}</text>
      <text x="${R}" y="${H - 12}" text-anchor="end">${timeLabel(p.at(-1).time)}</text>
    </svg>
    <details id="intraday-values"><summary>Recorded points (${p.length})</summary><div class="table-scroll"><table><thead><tr><th>Time</th><th>${esc(unit || "Value")}</th></tr></thead><tbody>${p.map((v) => `<tr><td>${timeLabel(v.time)}</td><td>${num(v.value)}</td></tr>`).join("")}</tbody></table></div></details>
  </div>`;
}

const SLEEP_STAGES = [
  ["Deep", "sleep_deep_s", "#3730a3"],
  ["Light", "sleep_light_s", "#1e5aa8"],
  ["REM", "sleep_rem_s", "#6d28d9"],
  ["Awake", "sleep_awake_s", "#b45309"],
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
        58 + ((Date.parse(row.start) - start) / Math.max(1, end - start)) * 474,
      w =
        ((Date.parse(row.end) - Date.parse(row.start)) /
          Math.max(1, end - start)) *
        474;
    svg += `<rect x="${x.toFixed(1)}" y="${20 + stage * 30}" width="${Math.max(1.5, w).toFixed(1)}" height="22" rx="4" fill="${SLEEP_STAGES[stage][2]}"><title>${esc(row.stage)} ${timeLabel(row.start)}–${timeLabel(row.end)}</title></rect>`;
  }
  SLEEP_STAGES.forEach(
    ([name], i) =>
      (svg += `<text x="48" y="${35 + i * 30}" text-anchor="end">${name}</text>`),
  );
  svg += `<text x="58" y="164">${timeLabel(new Date(start).toISOString())}</text><text x="532" y="164" text-anchor="end">${timeLabel(new Date(end).toISOString())}</text>`;
  return `<div class="chart"><h3>Sleep stages · ${dateLabel(d.date)}</h3><p class="stamp">Native Garmin stage intervals in local time</p><svg viewBox="0 0 560 176" role="img" aria-label="Native sleep-stage intervals">${svg}</svg><details id="sleep-values"><summary>Recorded intervals (${p.length})</summary><div class="table-scroll"><table><thead><tr><th>Window</th><th>Stage</th></tr></thead><tbody>${p.map((r) => `<tr><td>${timeLabel(r.start)}–${timeLabel(r.end)}</td><td>${esc(r.stage)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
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
            ? "#6b665f"
            : f.value >= 75
              ? "#1d6f42"
              : f.value >= 50
                ? "#1e5aa8"
                : "#b45309";
          return `<div class="factor" style="--accent:${col}"><div class="factor-head"><span>${esc(f.label)}</span><strong>${esc(words(f.status) || "Not recorded")}</strong></div>${numeric(f.value) ? `<div class="factor-rail"><i style="width:${Math.max(0, Math.min(100, f.value))}%"></i></div><small>Native rating ${num(f.value)}/100</small>` : ""}</div>`;
        })
        .join("")}<p class="stamp" style="margin-top:12px">Native Garmin factor ratings (not percentage weights).</p></div>`
    : '<p class="empty">Factor detail has not been stored for this reading.</p>';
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
          return `<div class="factor" style="--accent:${["#1e5aa8", "#b45309", "#4f46e5"][i]}"><div class="factor-head"><span>${esc(v.label)}</span><strong>${num(v.value)} ${status ? "· " + status : ""}</strong></div><div class="factor-rail"><i style="width:${Math.min(100, (v.value / max) * 100)}%"></i></div><small>Native target ${num(v.min)}–${num(v.max)} · Garmin load units</small></div>`;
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
  return `<div class="baseline"><p class="kicker">Garmin balanced baseline</p><div class="baseline-rail"><span style="left:${position(low)}%;width:${position(high) - position(low)}%"></span>${valid(value) ? `<i style="left:${position(value)}%" aria-label="Seven-day average ${value} milliseconds"></i>` : ""}</div><p class="stamp">${num(low)}–${num(high)} ms balanced band · ${num(value)} ms 7-day average</p></div>`;
}

function activityRows(items) {
  return items.length
    ? items
        .map(
          (a) =>
            `<a class="activity-row" href="/activity?id=${encodeURIComponent(a.activity_id)}"><div>${esc(a.name || words(a.type) || "Activity")}<span>${dateLabel(a.start_local || a.start_iso)} · ${num(valid(a.duration_s) ? a.duration_s / 60 : null)} min${valid(a.distance_m) && a.distance_m > 0 ? " · " + num(a.distance_m / 1000, 2) + " km" : ""}${valid(a.training_load) ? " · Load " + num(a.training_load) : ""}</span></div><b>${RUN_TYPES.has(a.type) && pace(a) ? paceText(pace(a)) + " /km" : num(a.avg_hr) + " bpm"}</b></a>`,
        )
        .join("")
    : '<p class="empty">No recorded activities in this view.</p>';
}

function runningWeekDetail(isHistory) {
  const weeks = runningWeeks || [];
  const maxKm = Math.max(5, ...weeks.map((w) => (numeric(w.km) ? w.km : 0)));
  const bars = weeks
    .map((w) => {
      const h = numeric(w.km) ? Math.max(6, Math.round((w.km / maxKm) * 104)) : 4;
      return `<div class="week-col ${w.is_current ? "is-today-col" : ""}">
        <span class="week-col-val">${numeric(w.km) ? num(w.km, 1) : "—"}</span>
        <div class="week-col-slot">
          <div class="week-col-bar ${w.is_current ? "is-today" : ""} ${!numeric(w.km) ? "is-missing" : ""}" style="height:${h}px"></div>
        </div>
        <span class="week-col-day">${esc(w.is_current ? "This wk" : dateLabel(w.week_start))}</span>
      </div>`;
    })
    .join("");

  const recentRuns = runs().slice(0, isHistory ? 25 : 8);
  return `<div class="card" style="margin-bottom:20px">
    <h3>Weekly running volume (kilometres)</h3>
    <p class="stamp">Monday–Sunday recorded kilometres across the last 8 weeks.</p>
    <div class="wk-km-bars">${bars}</div>
  </div>
  <div class="card">
    <h3>${isHistory ? "Recorded runs" : "Recent runs"}</h3>
    ${activityRows(recentRuns)}
  </div>`;
}

function fitnessAgePanel() {
  const fa = fitnessAge;
  if (!fa || !fa.available) {
    return `<div class="factor-panel"><h3>Body age components</h3><p class="muted">Garmin Fitness Age has not been synced yet. Tap <strong>Sync</strong> to fetch your latest Fitness Age, chronological comparison, and contributing levers from Garmin Connect.</p></div>`;
  }
  const comps = fa.components || [];
  return `<div class="stats">
    ${stat("Fitness age", num(fa.fitness_age, 1), "yrs")}
    ${stat("Chronological age", num(fa.chronological_age, 0), "yrs")}
    ${stat("Achievable target", num(fa.achievable_fitness_age, 1), "yrs")}
    ${stat("Difference", numeric(fa.diff_from_chronological) ? (fa.diff_from_chronological > 0 ? "+" : "") + num(fa.diff_from_chronological, 1) : "—", "yrs")}
  </div>
  ${
    comps.length
      ? `<div class="factor-panel"><h3>Contributing factors</h3>${comps
          .map(
            (c) => `<div class="factor" style="--accent:#1d6f42">
              <div class="factor-head">
                <span>${esc(c.label)}</span>
                <strong>${numeric(c.value) ? num(c.value, 1) + " " + esc(c.unit) : "—"}</strong>
              </div>
              <small>${numeric(c.target) ? `Garmin target: ${num(c.target, 1)} ${esc(c.unit)}` : ""}${numeric(c.potential_reduction) && c.potential_reduction > 0 ? ` · Potential -${num(c.potential_reduction, 1)} yrs` : ""}</small>
            </div>`,
          )
          .join("")}</div>`
      : ""
  }`;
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

  if (def.id === "running-week") {
    body += runningWeekDetail(isHistory);
  } else if (isHistory) {
    body += `<div class="segments" aria-label="History range" style="margin-bottom:8px">${[7, 28, 90].map((n) => `<button type="button" data-range="${n}" aria-pressed="${range === n}">${n} days</button>`).join("")}</div>${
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
    } else if (def.id === "fitness-age") {
      right = fitnessAgePanel();
      below = historyChart(def);
    } else if (def.id === "status") {
      right = related(["vo2", "acute-load", "load-ratio", "hrv", "recovery"]);
      below = loadFocus(findLast(days, (r) => r.watch?.load_focus?.length));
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
      below = loadFocus(findLast(days, (r) => r.watch?.load_focus?.length));
    }
    if (!right) right = historyChart(def);
    const nativeMessage =
      def.id === "readiness" ? words(d?.watch?.readiness_message) : "";

    body += `<div class="detail-grid">
      <section class="instrument">
        <p class="kicker">${esc(def.id === "hrv" ? "Seven-day overnight average" : def.title)}</p>
        <div class="metric-big ${def.text ? "text-value" : ""}">${esc(s.value)}<small>${esc(s.unit)}</small></div>
        ${pillarVisual(def, s)}
        ${def.status && !def.text ? `<div class="classification">${esc(words(d?.[def.status]) || "Status not recorded")}</div>` : ""}
        ${nativeMessage ? `<p class="muted">${esc(nativeMessage)}</p>` : ""}
        <p class="stamp">${esc(stamp(d))}${d?.readiness_updated_at && def.id === "readiness" ? " · " + esc(d.readiness_updated_at.slice(11, 16)) : ""}</p>
        <p class="detail-copy">${esc(def.info || "Native Garmin measurement.")}</p>
        ${!d && def.id !== "fitness-age" ? '<p class="empty">No reading returned in stored history. Missing does not mean zero.</p>' : ""}
      </section>
      <section>${right}</section>
    </div>${below}`;
  }

  return `<div class="detail" style="--accent:${metricColor(def, s)}">
    <div class="detail-head">
      <a class="back" href="#watch" aria-label="Back to Today">‹</a>
      <h1 tabindex="-1">${esc(def.title)}</h1>
    </div>
    <div class="segments detail-nav" aria-label="Metric views">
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
    : ["body-battery", "stress", "intensity", "running-week"];
  const items = ids
    .map((id) => {
      const def = definition(id),
        s = summary(def),
        b = baselines[id];
      const delta = formatDeltaPhrase(def, b);
      return `<a class="report-card" href="#metric/${id}/overview">
        <span class="kicker" style="margin:0">${esc(def.title)}</span>
        <div class="report-value">${esc(s.value)}<small>${esc(s.unit)}</small></div>
        <p class="muted" style="margin:0">${esc(delta || s.sub)} · ${esc(s.date ? dateLabel(s.date) : "Not recorded")}</p>
      </a>`;
    })
    .join("");

  const todayActs = activities.filter(
    (a) => (a.start_local || a.start_iso || "").slice(0, 10) === overview.today,
  );
  const topAction = brief?.top_actions?.[0];

  return `<div class="detail-head">
      <a class="back" href="#watch" aria-label="Back to Today">‹</a>
      <span class="kicker" style="margin:0">Daily summary</span>
    </div>
    <section class="report-header">
      <h1 tabindex="-1">${morning ? "Morning summary" : "Evening check"}</h1>
      <p class="muted">${esc(fullDateLabel(overview.today))} · Latest dated Garmin metrics compared against your rolling averages.</p>
    </section>
    <div class="report-grid">${items}</div>
    ${
      topAction
        ? `<div class="card" style="margin-bottom:18px">
            <p class="kicker">Main focus</p>
            <h2 style="margin-bottom:8px">${esc(topAction.title)}</h2>
            <p style="margin-bottom:12px;color:var(--ink-soft)">${esc(topAction.action)}</p>
            <a class="text-link" href="/insights">Review weekly patterns →</a>
          </div>`
        : ""
    }
    ${!morning ? `<div class="card"><p class="kicker">Recorded today</p>${activityRows(todayActs)}</div>` : ""}
    <div class="report-switch">
      <a class="btn primary" href="#report/${morning ? "evening" : "morning"}">${morning ? "Evening check" : "Morning summary"} →</a>
      <a class="btn" href="/insights">Open Patterns &amp; Review</a>
    </div>`;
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
  opened.forEach((id) => {
    if ($(id)) $(id).open = true;
  });
  if (focusedId) $(focusedId)?.focus({ preventScroll: true });
}

function settings() {
  draft = clone(prefs);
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
  $("strip-settings").innerHTML = WEEK_STRIP_SPECS.map(
    (s) =>
      `<label class="chip-check"><input type="checkbox" data-strip-pref="${s.id}" ${draft.strip.includes(s.id) ? "checked" : ""}><span>${esc(s.label)}</span></label>`,
  ).join("");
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
  if (e.target.matches("[data-strip-pref]")) {
    const id = e.target.dataset.stripPref;
    if (e.target.checked) {
      draft.strip = [...new Set([...draft.strip, id])];
    } else if (draft.strip.length > 1) {
      draft.strip = draft.strip.filter((v) => v !== id);
    } else {
      e.target.checked = true;
      $("custom-message").textContent = "Keep at least one metric in the 7-day chart.";
    }
  }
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
  prefs = clone(draft);
  if (!prefs.strip.includes(stripMetric)) stripMetric = prefs.strip[0];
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
  const stripBtn = e.target.closest("[data-strip]");
  if (stripBtn) {
    stripMetric = stripBtn.dataset.strip;
    render();
    return;
  }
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
      !e.target.closest("select,button,a,table,details,svg")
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
  const refreshBtn = $("refresh");
  if (refreshBtn) {
    refreshBtn.disabled = running || !!s.busy;
    refreshBtn.textContent = running ? "Syncing…" : s.busy ? "Busy…" : "Sync";
  }
  const t = overview.last_sync?.finished_at;
  const statusEl = $("syncStatus");
  if (statusEl) {
    statusEl.textContent = running
      ? "Updating from Garmin Connect…"
      : t
        ? `Synced ${new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
        : "Not synced yet";
  }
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
      data.running_week,
      data.fitness_age,
    ]);
    overview = data.overview;
    days = data.days;
    activities = data.activities;
    brief = data.brief || null;
    baselines = data.baselines || {};
    runningWeek = data.running_week || null;
    runningWeeks = data.running_weeks || [];
    fitnessAge = data.fitness_age || null;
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
    if (s.cooldown_seconds && !s.running && $("syncStatus")) {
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
