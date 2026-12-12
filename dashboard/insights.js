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
const numeric = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d = 0) =>
  numeric(v) ? v.toLocaleString(undefined, { maximumFractionDigits: d }) : "—";
const dateLabel = (d) =>
  d
    ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      })
    : "—";
const fmtHours = (h) => {
  if (!numeric(h)) return "—";
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
};
const fmtHoursShort = (h) => (numeric(h) ? `${h.toFixed(1)}h` : "—");
const fmtPace = (sec) =>
  numeric(sec) && sec > 0
    ? `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")} /km`
    : "—";

// All 11 customizable Weekly Rhythm (Mon-Sun) metrics
const RHYTHM_SPECS = [
  { key: "sleep_h", label: "Sleep", name: "sleep", fmt: (v) => fmtHoursShort(v), longFmt: (v) => fmtHours(v), higherGood: true, countKey: "sleep_n" },
  { key: "readiness", label: "Readiness", name: "readiness", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)}/100`, higherGood: true, countKey: "readiness_n" },
  { key: "recovery_h", label: "Recovery time", name: "recovery time", fmt: (v) => `${num(v, 0)}h`, longFmt: (v) => `${num(v, 1)}h`, higherGood: false, countKey: "recovery_n" },
  { key: "intensity", label: "Intensity min", name: "intensity minutes", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)} min`, higherGood: true, countKey: "intensity_n" },
  { key: "stress", label: "Stress", name: "stress", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)}/100`, higherGood: false, countKey: "stress_n" },
  { key: "run_km", label: "Running km", name: "running distance", fmt: (v) => `${num(v, 1)}k`, longFmt: (v) => `${num(v, 1)} km`, higherGood: null, countKey: "run_sessions" },
  { key: "hrv", label: "Overnight HRV", name: "overnight HRV", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)} ms`, higherGood: true, countKey: "hrv_n" },
  { key: "resting_hr", label: "Resting HR", name: "resting HR", fmt: (v) => `${num(v, 0)}`, longFmt: (v) => `${num(v, 1)} bpm`, higherGood: false, countKey: "resting_hr_n" },
  { key: "body_battery", label: "Body Battery", name: "Body Battery peak", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)}/100`, higherGood: true, countKey: "body_battery_n" },
  { key: "steps", label: "Steps", name: "steps", fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : num(v)), longFmt: (v) => `${num(v)} steps`, higherGood: true, countKey: "steps_n" },
  { key: "load_avg", label: "Exercise load", name: "training load", fmt: (v) => `${num(v)}`, longFmt: (v) => `${num(v)} load`, higherGood: null, countKey: "sessions" },
];

const COMP_KEYS = [
  { key: "exercise_load", label: "Recorded exercise load" },
  { key: "active_minutes", label: "Recorded workout time" },
  { key: "training_readiness", label: "Training readiness" },
  { key: "sleep_seconds", label: "Sleep duration" },
  { key: "sleep_score", label: "Sleep score" },
  { key: "hrv_last_night", label: "Overnight HRV" },
  { key: "resting_hr", label: "Resting heart rate" },
  { key: "body_battery_high", label: "Body Battery peak" },
  { key: "stress_avg", label: "Daily stress" },
  { key: "intensity_minutes", label: "Intensity minutes" },
  { key: "steps", label: "Daily steps" },
  { key: "acute_load", label: "Acute load" },
];

const SERIES_METRICS = [
  { key: "sleep_h", label: "Sleep duration", unit: "h", fmt: (v) => fmtHours(v) },
  { key: "readiness", label: "Readiness", unit: "/100", fmt: (v) => `${num(v)}/100` },
  { key: "recovery_h", label: "Recovery time", unit: "h", fmt: (v) => `${num(v, 1)}h` },
  { key: "intensity", label: "Intensity minutes", unit: "min", fmt: (v) => `${num(v)} min` },
  { key: "run_km", label: "Daily running km", unit: "km", fmt: (v) => `${num(v, 1)} km` },
  { key: "hrv", label: "Overnight HRV", unit: "ms", fmt: (v) => `${num(v)} ms` },
  { key: "resting_hr", label: "Resting heart rate", unit: "bpm", fmt: (v) => `${num(v)} bpm` },
  { key: "sleep_score", label: "Sleep score", unit: "/100", fmt: (v) => `${num(v)}/100` },
  { key: "body_battery_high", label: "Body Battery peak", unit: "/100", fmt: (v) => `${num(v)}/100` },
  { key: "stress", label: "Daily stress", unit: "/100", fmt: (v) => `${num(v)}/100` },
  { key: "exercise_load", label: "Daily exercise load", unit: "load", fmt: (v) => `${num(v)} load` },
  { key: "acute_load", label: "Acute load", unit: "load", fmt: (v) => `${num(v)} load` },
  { key: "steps", label: "Daily steps", unit: "steps", fmt: (v) => num(v) },
  { key: "fitness_age", label: "Fitness age", unit: "yrs", fmt: (v) => `${num(v, 1)} yrs` },
];

const EXPLORER_PRESETS = [
  { label: "Sleep vs Readiness", a: "sleep_h", b: "readiness" },
  { label: "Exercise Load vs Recovery", a: "exercise_load", b: "recovery_h" },
  { label: "Running km vs HRV", a: "run_km", b: "hrv" },
  { label: "Stress vs Resting HR", a: "stress", b: "resting_hr" },
];

const PATTERNS_PREF_KEY = "cirqa.patterns.prefs.v1";
const defaultPatternPrefs = () => ({
  rhythm: ["sleep_h", "readiness", "recovery_h", "intensity", "stress", "run_km"],
  comparisons: COMP_KEYS.map((c) => c.key),
});

let pPrefs = defaultPatternPrefs();
try {
  const saved = JSON.parse(localStorage.getItem(PATTERNS_PREF_KEY));
  if (saved && Array.isArray(saved.rhythm) && Array.isArray(saved.comparisons)) {
    const rValid = saved.rhythm.filter((k) => RHYTHM_SPECS.some((s) => s.key === k));
    const cValid = saved.comparisons.filter((k) => COMP_KEYS.some((c) => c.key === k));
    if (rValid.length) pPrefs.rhythm = [...new Set(rValid)];
    if (cValid.length) pPrefs.comparisons = [...new Set(cValid)];
  }
} catch {}

let period = 28;
let cardFilter = "all";
let rhythmKey = pPrefs.rhythm[0] || "sleep_h";
let metricA = "sleep_h";
let metricB = "readiness";
let payload = null;
let pDraft = null;

async function api(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    location.replace("/login");
    throw new Error("Sign in to continue");
  }
  const data = await res.json();
  if (!res.ok || data.ok === false)
    throw new Error(data.error || "Request failed");
  return data;
}

function renderRhythm() {
  const wp = payload?.weekday_patterns;
  if (!wp) return;
  const activeSpecs = pPrefs.rhythm
    .map((k) => RHYTHM_SPECS.find((s) => s.key === k))
    .filter(Boolean);
  if (!activeSpecs.some((s) => s.key === rhythmKey)) {
    rhythmKey = activeSpecs[0]?.key || "sleep_h";
  }

  $("rhythm-tabs").innerHTML = activeSpecs
    .map(
      (s) =>
        `<button type="button" data-rhythm="${s.key}" aria-pressed="${s.key === rhythmKey}">${esc(s.label)}</button>`,
    )
    .join("");
  $("rhythm-sub").textContent =
    `Your average by day of the week across the last ${wp.window_days} days.`;

  const cfg = RHYTHM_SPECS.find((s) => s.key === rhythmKey) || RHYTHM_SPECS[0];
  const validDays = wp.days.filter((d) => numeric(d[rhythmKey]));
  const vals = validDays.map((d) => d[rhythmKey]);
  const minV = vals.length ? Math.min(...vals) : 0;
  const maxV = vals.length ? Math.max(...vals) : 1;

  let bestDay = null,
    worstDay = null;
  if (validDays.length >= 3 && maxV > minV) {
    bestDay =
      cfg.higherGood === false
        ? validDays.reduce((a, b) => (b[rhythmKey] < a[rhythmKey] ? b : a))
        : validDays.reduce((a, b) => (b[rhythmKey] > a[rhythmKey] ? b : a));
    worstDay =
      cfg.higherGood === false
        ? validDays.reduce((a, b) => (b[rhythmKey] > a[rhythmKey] ? b : a))
        : validDays.reduce((a, b) => (b[rhythmKey] < a[rhythmKey] ? b : a));
  }

  if (bestDay && worstDay) {
    if (rhythmKey === "sleep_h") {
      const gapMins = Math.round((bestDay.sleep_h - worstDay.sleep_h) * 60);
      $("rhythm-takeaway").textContent =
        `Longest sleep on ${bestDay.label} (${cfg.longFmt(bestDay.sleep_h)}), shortest on ${worstDay.label} (${cfg.longFmt(worstDay.sleep_h)}) — a ${fmtHours(gapMins / 60)} swing across the week.`;
    } else if (rhythmKey === "stress") {
      $("rhythm-takeaway").textContent =
        `Calmest on ${bestDay.label} (${cfg.longFmt(bestDay.stress)}) and highest daytime stress on ${worstDay.label} (${cfg.longFmt(worstDay.stress)}).`;
    } else if (rhythmKey === "recovery_h") {
      $("rhythm-takeaway").textContent =
        `Lowest recovery debt on ${bestDay.label} (${cfg.longFmt(bestDay.recovery_h)}) and highest on ${worstDay.label} (${cfg.longFmt(worstDay.recovery_h)}).`;
    } else if (rhythmKey === "run_km") {
      $("rhythm-takeaway").textContent =
        `Longest run days average ${cfg.longFmt(bestDay.run_km)} on ${bestDay.label}; lightest on ${worstDay.label} (${cfg.longFmt(worstDay.run_km)}).`;
    } else if (rhythmKey === "load_avg") {
      $("rhythm-takeaway").textContent =
        `Heaviest training days are ${bestDay.label} (${cfg.longFmt(bestDay.load_avg)} avg) and lightest are ${worstDay.label} (${cfg.longFmt(worstDay.load_avg)} avg).`;
    } else {
      $("rhythm-takeaway").textContent =
        `Strongest ${cfg.name} on ${bestDay.label} (${cfg.longFmt(bestDay[rhythmKey])}) and lowest on ${worstDay.label} (${cfg.longFmt(worstDay[rhythmKey])}).`;
    }
    $("rhythm-takeaway").hidden = false;
  } else {
    $("rhythm-takeaway").hidden = true;
  }

  const floor = rhythmKey === "sleep_h" ? Math.max(0, minV - 1.5) : 0;
  $("rhythm-chart").innerHTML = wp.days
    .map((d) => {
      const v = d[rhythmKey];
      const pct = numeric(v)
        ? Math.max(10, ((v - floor) / Math.max(1e-6, maxV - floor)) * 100)
        : 0;
      const cls =
        !numeric(v)
          ? ""
          : bestDay && d.weekday === bestDay.weekday && cfg.higherGood !== null
            ? "is-best"
            : worstDay &&
                d.weekday === worstDay.weekday &&
                cfg.higherGood !== null
              ? "is-worst"
              : "is-mid";
      const meta =
        rhythmKey === "load_avg" || rhythmKey === "run_km"
          ? `${d[cfg.countKey] || 0}×`
          : `${d[cfg.countKey] || 0}d`;
      return `<div class="rhythm-col ${cls}">
        <span class="rhythm-val">${numeric(v) ? esc(cfg.fmt(v)) : "—"}</span>
        <div class="rhythm-bar-slot">
          <div class="rhythm-bar-fill" style="height:${numeric(v) ? Math.round((pct / 100) * 116) : 4}px"></div>
        </div>
        <span class="rhythm-day">${esc(d.label)}</span>
        <span class="rhythm-meta">${esc(meta)}</span>
      </div>`;
    })
    .join("");
}

function renderRunningInsights() {
  const r = payload?.running_insights;
  if (!r) return;
  const pt = r.period_totals;
  const cw = r.current_week;

  $("running-sub").textContent =
    `Last ${r.period} days: ${pt.runs} recorded run${pt.runs === 1 ? "" : "s"} (${pt.known_distance_runs}/${pt.runs} with recorded kilometres).`;

  $("running-kpis").innerHTML = `
    <div class="kpi-box"><span>This week</span><strong>${numeric(cw.km) ? num(cw.km, 1) : "—"}<small>km</small></strong></div>
    <div class="kpi-box"><span>4-week avg</span><strong>${numeric(r.avg_4w_km) ? num(r.avg_4w_km, 1) : "—"}<small>km/wk</small></strong></div>
    <div class="kpi-box"><span>${r.period}-day total</span><strong>${num(pt.total_km, 1)}<small>km</small></strong></div>
    <div class="kpi-box"><span>Avg pace</span><strong>${pt.avg_pace_s_per_km ? fmtPace(pt.avg_pace_s_per_km).replace(" /km", "") : "—"}<small>/km</small></strong></div>
    <div class="kpi-box"><span>Avg run HR</span><strong>${numeric(pt.avg_hr) ? num(pt.avg_hr) : "—"}<small>bpm</small></strong></div>
  `;

  if (r.efficiency_note) {
    $("running-efficiency").textContent = r.efficiency_note;
    $("running-efficiency").hidden = false;
  } else {
    $("running-efficiency").hidden = true;
  }

  $("running-week-caption").textContent =
    `Monday–Sunday kilometres · Longest run in ${r.period}d: ${numeric(pt.longest_km) ? num(pt.longest_km, 2) + " km" : "—"}${numeric(pt.avg_aerobic_effect) ? " · Mean aerobic effect: " + num(pt.avg_aerobic_effect, 1) : ""}`;

  const weeks = r.weekly_km || [];
  const maxKm = Math.max(5, ...weeks.map((w) => (numeric(w.km) ? w.km : 0)));
  $("running-weeks-chart").innerHTML = weeks
    .map((w) => {
      const hasVal = numeric(w.km) && w.km > 0;
      const h = hasVal ? Math.max(8, Math.round((w.km / maxKm) * 104)) : 4;
      return `<div class="wk-col">
        <span class="wk-col-val">${numeric(w.km) ? num(w.km, 1) : "—"}</span>
        <div class="wk-col-slot">
          <div class="wk-col-bar ${w.is_current ? "is-current" : ""} ${!hasVal ? "is-zero" : ""}" style="height:${h}px"></div>
        </div>
        <span class="wk-col-lbl">${esc(w.is_current ? "This wk" : dateLabel(w.week_start))}</span>
        <span class="wk-col-runs">${w.runs} run${w.runs === 1 ? "" : "s"}</span>
      </div>`;
    })
    .join("");

  const recent = r.recent_runs || [];
  $("running-recent-list").innerHTML = recent.length
    ? recent
        .map((a) => {
          const metaParts = [
            dateLabel(a.date),
            `${num(a.duration_min, 0)} min`,
            numeric(a.avg_hr) ? `${num(a.avg_hr)} bpm` : null,
            numeric(a.training_load) ? `Load ${num(a.training_load)}` : null,
            numeric(a.aerobic_effect) ? `Aerobic ${num(a.aerobic_effect, 1)}` : null,
          ].filter(Boolean);
          return `<div class="list-row">
            <div class="list-row-main">
              <a class="list-row-title" href="/activity?id=${encodeURIComponent(a.activity_id)}">${esc(a.name)}</a>
              <span class="list-row-sub">${esc(metaParts.join(" · "))}</span>
            </div>
            <div class="list-row-right">
              <span class="list-row-primary">${numeric(a.distance_km) ? num(a.distance_km, 2) + " km" : "—"}</span>
              <span class="list-row-secondary">${fmtPace(a.pace_s_per_km)}</span>
            </div>
          </div>`;
        })
        .join("")
    : '<p class="empty">No runs recorded in this window.</p>';
}

function renderWorkoutMix() {
  const act = payload?.activity_summary;
  if (!act) return;
  const pillars = act.pillars_mix || [];
  const colors = { Strength: "#4f46e5", Running: "#1e5aa8", Other: "#94a3b8" };

  $("mix-summary-line").textContent =
    `${act.sessions} sessions (${num(act.total_minutes)} min) across ${act.active_days} of ${act.period} days.`;

  const activePillars = pillars.filter((p) => p.sessions > 0);
  $("mix-split-bar").innerHTML = activePillars.length
    ? `<div class="mix-track">${activePillars.map((p) => `<div style="width:${Math.max(4, p.minutes_pct)}%;background:${colors[p.label]}" title="${esc(p.label)}: ${p.minutes_pct}% of workout time"></div>`).join("")}</div>
       <div class="mix-legend">${activePillars.map((p) => `<span><i style="background:${colors[p.label]}"></i>${esc(p.label)}: ${p.minutes_pct}% of time (${p.sessions} sessions)</span>`).join("")}</div>`
    : '<p class="empty">No workouts recorded in this window.</p>';

  $("mix-pillars").innerHTML = pillars
    .map(
      (p) => `<div class="mix-tile">
        <div class="mix-tile-head">
          <strong style="color:${colors[p.label]}">${esc(p.label)}</strong>
          <span>${p.sessions} sessions (${p.session_pct}%)</span>
        </div>
        <div class="mix-stat-line"><span>Total time</span><strong>${num(p.minutes)} min (${p.minutes_pct}%)</strong></div>
        <div class="mix-stat-line"><span>Avg session</span><strong>${numeric(p.avg_minutes) ? num(p.avg_minutes) + " min" : "—"}</strong></div>
        <div class="mix-stat-line"><span>Garmin load</span><strong>${numeric(p.load) ? num(p.load) + (numeric(p.load_pct) ? " (" + p.load_pct + "%)" : "") : "—"}</strong></div>
        <div class="mix-stat-line"><span>Avg HR / RPE</span><strong>${numeric(p.avg_hr) ? num(p.avg_hr) + " bpm" : "—"}${numeric(p.avg_rpe) ? " · RPE " + num(p.avg_rpe, 1) : ""}</strong></div>
      </div>`,
    )
    .join("");

  const rr = act.recovery_response || {};
  $("mix-recovery").innerHTML = `<h3>How your next-day Readiness responds</h3>
    <p class="stamp" style="margin:0">Average Garmin Readiness the morning after each training day type (${rr.same_day_doubles || 0} same-day Strength + Run doubles in this window).</p>
    <div class="mix-rec-grid">
      <div class="mix-rec-item"><span>After Strength (${rr.after_strength_n || 0}d)</span><strong>${numeric(rr.after_strength) ? num(rr.after_strength) + "/100" : "—"}</strong></div>
      <div class="mix-rec-item"><span>After Running (${rr.after_running_n || 0}d)</span><strong>${numeric(rr.after_running) ? num(rr.after_running) + "/100" : "—"}</strong></div>
      <div class="mix-rec-item"><span>After Both (${rr.after_both_n || 0}d)</span><strong>${numeric(rr.after_both) ? num(rr.after_both) + "/100" : "—"}</strong></div>
      <div class="mix-rec-item"><span>After Rest (${rr.after_rest_n || 0}d)</span><strong>${numeric(rr.after_rest) ? num(rr.after_rest) + "/100" : "—"}</strong></div>
    </div>`;

  const wmix = act.weekly_mix || [];
  $("mix-weekly-list").innerHTML = [...wmix]
    .reverse()
    .map((w) => {
      const parts = [];
      if (w.strength) parts.push(`${w.strength}× Strength (${num(w.strength_min)}m)`);
      if (w.running) parts.push(`${w.running}× Run (${num(w.running_min)}m)`);
      if (w.other) parts.push(`${w.other}× Other`);
      return `<div class="list-row">
        <div class="list-row-main">
          <span class="list-row-title">Week of ${esc(dateLabel(w.week_start))}</span>
          <span class="list-row-sub">${esc(parts.length ? parts.join(" · ") : "No workouts recorded")}</span>
        </div>
        <div class="list-row-right">
          <span class="list-row-primary">${w.running_km > 0 ? num(w.running_km, 1) + " km" : "0 km"}</span>
          <span class="list-row-secondary">${w.load > 0 ? "Load " + num(w.load) : "No load"}</span>
        </div>
      </div>`;
    })
    .join("");
}

function renderFitnessAge() {
  const fa = payload?.fitness_age;
  if (!fa || !fa.available) {
    $("fitness-age-panel").innerHTML =
      '<p class="muted">Garmin Fitness Age has not been synced into your database yet. Go to <strong>Today</strong> and tap <strong>Sync</strong> to pull your latest Garmin Fitness Age and contributing levers.</p>';
    return;
  }
  const diff = fa.diff_from_chronological;
  const diffLabel = numeric(diff)
    ? diff < 0
      ? `<span class="tag tag-positive">${Math.abs(diff).toFixed(1)} yrs younger than ${num(fa.chronological_age)}</span>`
      : diff > 0
        ? `<span class="tag tag-caution">+${diff.toFixed(1)} yrs vs ${num(fa.chronological_age)}</span>`
        : `<span class="tag tag-neutral">Matches age (${num(fa.chronological_age)})</span>`
    : "";

  const comps = (fa.components || [])
    .map(
      (c) => `<div class="bodyage-comp">
        <div class="bodyage-comp-head">
          <span>${esc(c.label)}</span>
          <strong>${numeric(c.value) ? num(c.value, 1) + " " + esc(c.unit) : "—"}</strong>
        </div>
        <small>${numeric(c.target) ? `Target: ${num(c.target, 1)} ${esc(c.unit)}` : ""}${numeric(c.potential_reduction) && c.potential_reduction > 0 ? ` · Potential -${num(c.potential_reduction, 1)} yrs` : ""}</small>
      </div>`,
    )
    .join("");

  $("fitness-age-panel").innerHTML = `
    <div class="bodyage-hero">
      <div class="bodyage-num">${num(fa.fitness_age, 1)}<small>years</small></div>
    </div>
    <div style="margin-bottom:12px">${diffLabel}</div>
    <p class="stamp">${numeric(fa.achievable_fitness_age) ? `Achievable Garmin Fitness Age: ${num(fa.achievable_fitness_age, 1)} yrs · ` : ""}Recorded ${esc(dateLabel(fa.date))}</p>
    ${comps || '<p class="stamp">Component breakdown appears when supplied by Garmin.</p>'}
  `;
}

function renderCards() {
  const cards = payload?.cards || [];
  const counts = {
    all: cards.length,
    action: cards.filter((c) => c.priority === "action").length,
    watch: cards.filter((c) => c.priority === "watch").length,
    positive: cards.filter((c) => c.priority === "positive").length,
  };
  const labels = [
    ["all", `All (${counts.all})`],
    ["action", `Action (${counts.action})`],
    ["watch", `Watch (${counts.watch})`],
    ["positive", `Strong (${counts.positive})`],
  ];
  $("card-filters").innerHTML = labels
    .map(
      ([k, label]) =>
        `<button type="button" data-filter="${k}" aria-pressed="${cardFilter === k}">${esc(label)}</button>`,
    )
    .join("");

  const shown =
    cardFilter === "all" ? cards : cards.filter((c) => c.priority === cardFilter);

  if (!shown.length) {
    $("cards-list").innerHTML =
      '<p class="empty">Nothing flagged in this category for the selected window.</p>';
    return;
  }

  const labelFor = (p) =>
    p === "action"
      ? "Action needed"
      : p === "positive"
        ? "Working well"
        : "Worth watching";

  $("cards-list").innerHTML = shown
    .map((c) => {
      const linkHtml = c.metric_id
        ? `<a class="finding-link" href="/#metric/${encodeURIComponent(c.metric_id)}/overview">Inspect →</a>`
        : c.category === "Session reflection"
          ? `<button type="button" class="btn-ghost" data-open-feedback>Rate session →</button>`
          : "";
      return `<article class="finding-row priority-${esc(c.priority)}">
        <div>
          <div class="finding-kicker">${esc(labelFor(c.priority))} · ${esc(c.category)}</div>
          <h3>${esc(c.title)}</h3>
          <p class="finding-detail">${esc(c.detail)}</p>
          <p class="finding-action">${esc(c.action)}</p>
        </div>
        <div class="finding-side">
          ${c.metric_badge ? `<span class="tag tag-${c.priority === "action" ? "action" : c.priority === "positive" ? "positive" : "caution"}">${esc(c.metric_badge)}</span>` : ""}
          ${linkHtml}
        </div>
      </article>`;
    })
    .join("");
}

function fmtCompValue(item, v) {
  if (!numeric(v)) return "—";
  if (item.key === "sleep_seconds") return fmtHours(v);
  if (item.key === "resting_hr") return num(v, 1);
  return num(v, 0);
}

function fmtCompDelta(item) {
  if (!numeric(item.change)) return "";
  const sign = item.change > 0 ? "+" : "";
  if (item.key === "sleep_seconds") {
    const m = Math.round(item.change * 60);
    return `${m > 0 ? "+" : ""}${m} min`;
  }
  if (item.key === "steps")
    return `${sign}${Math.round(item.change).toLocaleString()}`;
  const d = Math.abs(item.change) < 10 && item.change % 1 !== 0 ? 1 : 0;
  return `${sign}${item.change.toFixed(d)}${item.unit === "/100" ? "" : " " + item.unit}`;
}

function renderScorecard() {
  const comp = payload?.comparisons;
  if (!comp) return;
  $("comparison-dates").textContent =
    `${dateLabel(comp.current_start)}–${dateLabel(comp.current_end)} compared with ${dateLabel(comp.previous_start)}–${dateLabel(comp.previous_end)} (today excluded).`;

  const visible = comp.items.filter((i) => pPrefs.comparisons.includes(i.key));
  $("scorecard-table").innerHTML = visible.length
    ? visible
        .map((item) => {
          const deltaTxt = fmtCompDelta(item);
          const unitShown = item.key === "sleep_seconds" ? "" : item.unit;
          return `<a class="comp-row" href="/#metric/${encodeURIComponent(item.metric_id)}/history">
            <div>
              <span class="comp-name">${esc(item.label)}</span>
              <span class="comp-sub">Prior: ${esc(fmtCompValue(item, item.previous))}${unitShown ? " " + esc(unitShown) : ""} · ${item.current_count}/${item.expected} days</span>
            </div>
            <div class="comp-right">
              <span class="comp-val">${esc(fmtCompValue(item, item.current))}${unitShown ? " " + esc(unitShown) : ""}</span>
              <span class="comp-delta ${esc(item.tone || "")}">${deltaTxt ? esc(deltaTxt) : "Low coverage"}</span>
            </div>
          </a>`;
        })
        .join("")
    : '<p class="empty">No comparison metrics selected. Click Choose metrics to enable them.</p>';
}

function initExplorerSelectors() {
  const opts = (sel) =>
    SERIES_METRICS.map(
      (m) =>
        `<option value="${m.key}" ${m.key === sel ? "selected" : ""}>${esc(m.label)} (${esc(m.unit)})</option>`,
    ).join("");
  $("metric-a").innerHTML = opts(metricA);
  $("metric-b").innerHTML = opts(metricB);
  $("explorer-presets").innerHTML = EXPLORER_PRESETS.map(
    (p, idx) =>
      `<button type="button" class="preset-btn" data-preset="${idx}" aria-pressed="${metricA === p.a && metricB === p.b}">${esc(p.label)}</button>`,
  ).join("");
}

function renderExplorer() {
  initExplorerSelectors();
  const series = payload?.series || [];
  const specA = SERIES_METRICS.find((m) => m.key === metricA) || SERIES_METRICS[0];
  const specB = SERIES_METRICS.find((m) => m.key === metricB) || SERIES_METRICS[1];

  const valsA = series.map((r) => r[specA.key]).filter(numeric);
  const valsB = series.map((r) => r[specB.key]).filter(numeric);
  if (!valsA.length && !valsB.length) {
    $("explorer-chart").innerHTML =
      '<p class="empty">No recorded values for these metrics in this window.</p>';
    return;
  }

  const W = 760,
    H = 264,
    L = 52,
    R = 708,
    T = 22,
    B = 220;
  const X = (i) => L + (i * (R - L)) / Math.max(1, series.length - 1);

  const bounds = (vals, unit) => {
    if (!vals.length) return [0, 1];
    if (unit === "/100") return [0, 100];
    const lo = Math.min(...vals),
      hi = Math.max(...vals);
    const pad = hi === lo ? Math.max(1, Math.abs(lo) * 0.1) : (hi - lo) * 0.16;
    return [lo >= 0 ? Math.max(0, lo - pad) : lo - pad, hi + pad];
  };

  const [loA, hiA] = bounds(valsA, specA.unit);
  const [loB, hiB] = bounds(valsB, specB.unit);
  const YA = (v) => B - ((v - loA) / Math.max(1e-6, hiA - loA)) * (B - T);
  const YB = (v) => B - ((v - loB) / Math.max(1e-6, hiB - loB)) * (B - T);

  const buildPath = (key, Yfn) => {
    let d = "",
      prev = false,
      dots = "";
    series.forEach((row, i) => {
      const v = row[key];
      if (!numeric(v)) {
        prev = false;
        return;
      }
      const x = X(i).toFixed(1),
        y = Yfn(v).toFixed(1);
      d += `${prev ? "L" : "M"}${x} ${y}`;
      if (series.length <= 35) {
        dots += `<circle cx="${x}" cy="${y}" r="3" fill="currentColor" stroke="#ffffff" stroke-width="1.2"/>`;
      }
      prev = true;
    });
    return { d, dots };
  };

  const pathA = buildPath(specA.key, YA);
  const pathB = buildPath(specB.key, YB);

  let grid = "";
  [0, 0.5, 1].forEach((f) => {
    const y = B - f * (B - T);
    grid += `<path d="M${L} ${y.toFixed(1)}H${R}" stroke="#e7e5e0"/>`;
    if (valsA.length)
      grid += `<text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#1d6f42" font-weight="600">${num(loA + f * (hiA - loA), 1)}</text>`;
    if (valsB.length)
      grid += `<text x="${R + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="#1e5aa8" font-weight="600">${num(loB + f * (hiB - loB), 1)}</text>`;
  });

  const tickCount = Math.min(6, series.length);
  let xTicks = "";
  for (let t = 0; t < tickCount; t++) {
    const idx = Math.round((t * (series.length - 1)) / Math.max(1, tickCount - 1));
    if (series[idx]) {
      xTicks += `<text x="${X(idx).toFixed(1)}" y="${H - 12}" text-anchor="middle">${dateLabel(series[idx].date)}</text>`;
    }
  }

  $("explorer-chart").innerHTML = `<svg id="explorer-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(specA.label)} compared with ${esc(specB.label)}">
    ${grid}
    <g style="color:#1d6f42"><path d="${pathA.d}" fill="none" stroke="#1d6f42" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>${pathA.dots}</g>
    <g style="color:#1e5aa8"><path d="${pathB.d}" fill="none" stroke="#1e5aa8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>${pathB.dots}</g>
    <line id="exp-line" x1="0" y1="${T}" x2="0" y2="${B}" stroke="#736f68" stroke-dasharray="3 3" visibility="hidden"/>
    <circle id="exp-dot-a" cx="0" cy="0" r="5.5" fill="#1d6f42" stroke="#ffffff" stroke-width="2" visibility="hidden"/>
    <circle id="exp-dot-b" cx="0" cy="0" r="5.5" fill="#1e5aa8" stroke="#ffffff" stroke-width="2" visibility="hidden"/>
    ${xTicks}
  </svg>`;

  const svg = $("explorer-svg");
  const readout = $("explorer-readout");
  const inspect = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !series.length) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    const idx = Math.max(
      0,
      Math.min(
        series.length - 1,
        Math.round(((svgX - L) / (R - L)) * (series.length - 1)),
      ),
    );
    const row = series[idx];
    const vA = row[specA.key],
      vB = row[specB.key];
    const x = X(idx).toFixed(1);
    const line = $("exp-line"),
      dA = $("exp-dot-a"),
      dB = $("exp-dot-b");
    line.setAttribute("x1", x);
    line.setAttribute("x2", x);
    line.setAttribute("visibility", "visible");
    if (numeric(vA)) {
      dA.setAttribute("cx", x);
      dA.setAttribute("cy", YA(vA).toFixed(1));
      dA.setAttribute("visibility", "visible");
    } else dA.setAttribute("visibility", "hidden");
    if (numeric(vB)) {
      dB.setAttribute("cx", x);
      dB.setAttribute("cy", YB(vB).toFixed(1));
      dB.setAttribute("visibility", "visible");
    } else dB.setAttribute("visibility", "hidden");

    readout.innerHTML = `<span>${esc(dateLabel(row.date))}</span><span style="color:#1d6f42">${esc(specA.label)}: ${numeric(vA) ? esc(specA.fmt(vA)) : "—"}</span><span style="color:#1e5aa8">${esc(specB.label)}: ${numeric(vB) ? esc(specB.fmt(vB)) : "—"}</span>`;
  };
  svg.addEventListener("pointermove", (e) => inspect(e.clientX));
  svg.addEventListener("pointerdown", (e) => inspect(e.clientX));
}

function renderLoadAndMix() {
  const act = payload?.activity_summary;
  if (!act) return;
  const daily = act.daily || [];

  $("load-summary-line").textContent =
    `${act.sessions} sessions across ${act.active_days} of ${act.period} days${numeric(act.total_load) ? " · " + num(act.total_load) + " Garmin load" : ""}`;

  const loads = daily.map((d) => d.load).filter(numeric);
  const acutes = daily.map((d) => d.acute_load).filter(numeric);

  if (!loads.length && !acutes.length) {
    $("load-chart").innerHTML =
      '<p class="empty">No recorded training load in this window.</p>';
  } else {
    const W = 560,
      H = 220,
      L = 44,
      R = 540,
      T = 20,
      B = 180;
    const maxLoad = Math.max(10, ...loads) * 1.15;
    const maxAcute = Math.max(10, ...acutes) * 1.12;
    const stepW = (R - L) / Math.max(1, daily.length);
    const barW = Math.max(3, Math.min(20, stepW * 0.62));
    const X = (i) => L + (i + 0.5) * stepW;
    const YL = (v) => B - (v / maxLoad) * (B - T);
    const YA = (v) => B - (v / maxAcute) * (B - T);

    let bars = "",
      acutePath = "",
      prev = false;
    daily.forEach((d, i) => {
      if (numeric(d.load)) {
        const y = YL(d.load);
        bars += `<rect x="${(X(i) - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, B - y).toFixed(1)}" rx="3" fill="#93c5fd"/>`;
      }
      if (numeric(d.acute_load)) {
        acutePath += `${prev ? "L" : "M"}${X(i).toFixed(1)} ${YA(d.acute_load).toFixed(1)}`;
        prev = true;
      } else {
        prev = false;
      }
    });

    const tickIdx = [0, Math.floor(daily.length / 2), daily.length - 1];
    const ticks = tickIdx
      .filter((i) => daily[i])
      .map(
        (i) =>
          `<text x="${X(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${dateLabel(daily[i].date)}</text>`,
      )
      .join("");

    $("load-chart").innerHTML = `<svg id="load-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily exercise load and acute load trend">
      <path d="M${L} ${T}H${R}M${L} ${(T + B) / 2}H${R}M${L} ${B}H${R}" stroke="#e7e5e0"/>
      <text x="${L - 6}" y="${T + 4}" text-anchor="end">${num(maxLoad)}</text>
      <text x="${L - 6}" y="${B + 4}" text-anchor="end">0</text>
      ${bars}
      ${acutePath ? `<path d="${acutePath}" fill="none" stroke="#1d6f42" stroke-width="2.4" stroke-linecap="round"/>` : ""}
      <line id="load-cross" x1="0" y1="${T}" x2="0" y2="${B}" stroke="#736f68" stroke-dasharray="3 3" visibility="hidden"/>
      ${ticks}
    </svg>
    <p class="stamp" style="margin-top:6px"><span style="color:#1e5aa8">■</span> Daily exercise load · <span style="color:#1d6f42">—</span> Garmin acute load</p>`;

    const lsvg = $("load-svg");
    const lread = $("load-readout");
    const inspectLoad = (clientX) => {
      const rect = lsvg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const idx = Math.max(
        0,
        Math.min(daily.length - 1, Math.floor((svgX - L) / stepW)),
      );
      const d = daily[idx];
      const cross = $("load-cross");
      cross.setAttribute("x1", X(idx).toFixed(1));
      cross.setAttribute("x2", X(idx).toFixed(1));
      cross.setAttribute("visibility", "visible");
      lread.textContent = `${dateLabel(d.date)} · Load ${numeric(d.load) ? num(d.load) : "—"} · Acute ${numeric(d.acute_load) ? num(d.acute_load) : "—"}`;
    };
    lsvg.addEventListener("pointermove", (e) => inspectLoad(e.clientX));
    lsvg.addEventListener("pointerdown", (e) => inspectLoad(e.clientX));
  }

  const lf = act.load_focus;
  if (lf?.bands?.length) {
    const colors = ["#1e5aa8", "#b45309", "#4f46e5"];
    $("load-focus-box").innerHTML = `<p class="kicker">Garmin 4-week load focus (${esc(dateLabel(lf.date))})</p>${lf.bands
      .map((b, i) => {
        const cap = Math.max(1, b.value || 0, b.max || 0) * 1.2;
        const valW = Math.min(100, ((b.value || 0) / cap) * 100);
        const minL = numeric(b.min) ? (b.min / cap) * 100 : 0;
        const maxW =
          numeric(b.min) && numeric(b.max)
            ? ((b.max - b.min) / cap) * 100
            : 0;
        const state =
          numeric(b.min) && numeric(b.max)
            ? b.value < b.min
              ? `<span class="tag tag-action">${Math.round(b.min - b.value)} below target</span>`
              : b.value > b.max
                ? `<span class="tag tag-caution">${Math.round(b.value - b.max)} above target</span>`
                : `<span class="tag tag-positive">In target</span>`
            : "";
        return `<div class="lf-row">
          <div class="lf-head">
            <span><strong>${esc(b.label)}</strong> · ${num(b.value)} <span class="muted">(target ${num(b.min)}–${num(b.max)})</span></span>
            ${state}
          </div>
          <div class="lf-track">
            <div class="lf-target" style="left:${minL.toFixed(1)}%;width:${maxW.toFixed(1)}%"></div>
            <div class="lf-fill" style="width:${valW.toFixed(1)}%;background:${colors[i % 3]}"></div>
          </div>
        </div>`;
      })
      .join("")}`;
  } else {
    $("load-focus-box").innerHTML =
      '<p class="stamp">Garmin 4-week Load Focus bands not stored yet.</p>';
  }

  const mix = act.breakdown || [];
  $("all-sports-sub").textContent =
    `${act.rated_sessions} of ${act.sessions} sessions rated with subjective effort.`;
  if (!mix.length) {
    $("sport-mix").innerHTML =
      '<p class="empty">No activities recorded in this window.</p>';
  } else {
    const maxMins = Math.max(1, ...mix.map((s) => s.minutes));
    $("sport-mix").innerHTML = mix
      .map(
        (s) => `<div class="sport-row">
          <div class="sport-head">
            <strong>${esc(s.sport)}</strong>
            <span>${s.sessions}× · ${num(s.minutes)} min</span>
          </div>
          <div class="sport-bar"><i style="width:${Math.max(6, (s.minutes / maxMins) * 100).toFixed(1)}%"></i></div>
          <div class="sport-meta">${numeric(s.load) ? `Load ${num(s.load)}` : "Load n/a"}${numeric(s.distance_km) ? ` · ${num(s.distance_km, 1)} km` : ""}${numeric(s.avg_hr) ? ` · Avg ${num(s.avg_hr)} bpm` : ""}${numeric(s.avg_rpe) ? ` · Avg RPE ${num(s.avg_rpe, 1)}` : ""}</div>
        </div>`,
      )
      .join("");
  }

  const recent = (payload?.recent_activities || []).slice(0, 6);
  $("recent-list").innerHTML = recent.length
    ? recent
        .map((a) => {
          const fb = a.feedback;
          const badge = numeric(fb?.rpe)
            ? `<span class="tag tag-cobalt">RPE ${num(fb.rpe, 1)}</span>`
            : `<button type="button" class="btn-ghost" data-rate-id="${esc(a.activity_id)}">Rate</button>`;
          return `<div class="recent-item">
            <div>
              <a href="/activity?id=${encodeURIComponent(a.activity_id)}">${esc(a.name || String(a.type || "Activity").replaceAll("_", " "))}</a>
              <small>${esc(dateLabel(a.start_local || a.start_iso))} · ${numeric(a.duration_s) ? num(a.duration_s / 60) + " min" : "—"}${numeric(a.training_load) ? " · Load " + num(a.training_load) : ""}</small>
            </div>
            ${badge}
          </div>`;
        })
        .join("")
    : '<p class="empty">No recent sessions recorded.</p>';
}

function openCustomizeDialog() {
  pDraft = clone(pPrefs);
  drawCustomizeDialog();
  $("pc-msg").textContent = "";
  $("patterns-custom-dialog").showModal();
}

function drawCustomizeDialog() {
  $("pc-rhythm-list").innerHTML = RHYTHM_SPECS.map(
    (s) =>
      `<label class="chip-check"><input type="checkbox" data-pc-rhythm="${s.key}" ${pDraft.rhythm.includes(s.key) ? "checked" : ""}><span>${esc(s.label)}</span></label>`,
  ).join("");
  $("pc-comp-list").innerHTML = COMP_KEYS.map(
    (c) =>
      `<label class="chip-check"><input type="checkbox" data-pc-comp="${c.key}" ${pDraft.comparisons.includes(c.key) ? "checked" : ""}><span>${esc(c.label)}</span></label>`,
  ).join("");
}

function openFeedbackDialog(activityId = null) {
  const acts = payload?.recent_activities || [];
  if (!acts.length) return;
  $("feedback-activity").innerHTML = acts
    .map(
      (a) =>
        `<option value="${esc(a.activity_id)}">${esc(dateLabel(a.start_local || a.start_iso))} · ${esc(a.name || a.type || "Activity")}</option>`,
    )
    .join("");
  if (activityId) $("feedback-activity").value = activityId;
  populateFeedbackFields();
  $("feedback-msg").textContent = "";
  $("feedback-dialog").showModal();
}

function populateFeedbackFields() {
  const id = $("feedback-activity").value;
  const act = (payload?.recent_activities || []).find(
    (a) => a.activity_id === id,
  );
  const fb = act?.feedback || {};
  const form = $("feedback-form");
  form.rpe.value = numeric(fb.rpe) ? fb.rpe : "";
  form.soreness.value = numeric(fb.soreness) ? fb.soreness : "";
  form.notes.value = fb.notes || "";
}

async function load() {
  $("error").hidden = true;
  $("status").textContent = `Loading ${period}-day review…`;
  document.querySelectorAll("[data-period]").forEach((b) => {
    b.setAttribute("aria-pressed", String(Number(b.dataset.period) === period));
  });
  try {
    payload = await api(`/api/insights?period=${period}`);
    $("status").textContent = "";
    $("insights-content").hidden = false;
    $("review-date").textContent = `As of ${dateLabel(payload.today)}`;
    renderRhythm();
    renderRunningInsights();
    renderWorkoutMix();
    renderCards();
    renderFitnessAge();
    renderScorecard();
    renderExplorer();
    renderLoadAndMix();
  } catch (err) {
    $("status").textContent = "";
    $("error").hidden = false;
    $("error").textContent = `Unable to load patterns: ${err.message}`;
  }
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-open-customize]") || e.target.id === "customize-patterns") {
    openCustomizeDialog();
    return;
  }
  const pBtn = e.target.closest("[data-period]");
  if (pBtn) {
    period = Number(pBtn.dataset.period);
    load();
    return;
  }
  const fBtn = e.target.closest("[data-filter]");
  if (fBtn) {
    cardFilter = fBtn.dataset.filter;
    renderCards();
    return;
  }
  const rBtn = e.target.closest("[data-rhythm]");
  if (rBtn) {
    rhythmKey = rBtn.dataset.rhythm;
    renderRhythm();
    return;
  }
  const pre = e.target.closest("[data-preset]");
  if (pre) {
    const p = EXPLORER_PRESETS[Number(pre.dataset.preset)];
    if (p) {
      metricA = p.a;
      metricB = p.b;
      renderExplorer();
    }
    return;
  }
  const rate = e.target.closest("[data-rate-id]");
  if (rate) {
    openFeedbackDialog(rate.dataset.rateId);
    return;
  }
  if (e.target.closest("[data-open-feedback]")) {
    openFeedbackDialog();
  }
});

$("pc-close").onclick = () => $("patterns-custom-dialog").close();
$("pc-reset").onclick = () => {
  pDraft = defaultPatternPrefs();
  drawCustomizeDialog();
};
$("pc-form").addEventListener("change", (e) => {
  if (e.target.matches("[data-pc-rhythm]")) {
    const k = e.target.dataset.pcRhythm;
    if (e.target.checked) {
      pDraft.rhythm = [...new Set([...pDraft.rhythm, k])];
    } else if (pDraft.rhythm.length > 1) {
      pDraft.rhythm = pDraft.rhythm.filter((x) => x !== k);
    } else {
      e.target.checked = true;
      $("pc-msg").textContent = "Keep at least one Weekly Rhythm metric.";
    }
  }
  if (e.target.matches("[data-pc-comp]")) {
    const k = e.target.dataset.pcComp;
    if (e.target.checked) {
      pDraft.comparisons = [...new Set([...pDraft.comparisons, k])];
    } else if (pDraft.comparisons.length > 1) {
      pDraft.comparisons = pDraft.comparisons.filter((x) => x !== k);
    } else {
      e.target.checked = true;
      $("pc-msg").textContent = "Keep at least one Period Comparison metric.";
    }
  }
});
$("pc-form").onsubmit = (e) => {
  e.preventDefault();
  pPrefs = clone(pDraft);
  if (!pPrefs.rhythm.includes(rhythmKey)) rhythmKey = pPrefs.rhythm[0];
  try {
    localStorage.setItem(PATTERNS_PREF_KEY, JSON.stringify(pPrefs));
    $("patterns-custom-dialog").close();
  } catch {
    $("pc-msg").textContent = "Applied for this tab; browser storage unavailable.";
  }
  renderRhythm();
  renderScorecard();
};

$("metric-a").onchange = () => {
  metricA = $("metric-a").value;
  renderExplorer();
};
$("metric-b").onchange = () => {
  metricB = $("metric-b").value;
  renderExplorer();
};
$("reload").onclick = load;
$("open-feedback").onclick = () => openFeedbackDialog();
$("feedback-close").onclick = () => $("feedback-dialog").close();
$("feedback-cancel").onclick = () => $("feedback-dialog").close();
$("feedback-activity").onchange = populateFeedbackFields;

$("feedback-form").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  const rpe = form.rpe.value === "" ? null : Number(form.rpe.value);
  const soreness =
    form.soreness.value === "" ? null : Number(form.soreness.value);
  $("feedback-msg").textContent = "Saving…";
  try {
    await api("/api/training/feedback", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CIRQA-Request": "1",
      },
      body: JSON.stringify({
        activity_id: form.activity_id.value,
        rpe,
        soreness,
        notes: form.notes.value.trim(),
      }),
    });
    $("feedback-dialog").close();
    await load();
  } catch (err) {
    $("feedback-msg").textContent = err.message;
  }
};

load();
