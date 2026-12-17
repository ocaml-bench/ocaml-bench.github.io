// The numbers behind the dashboard, with no imports so that they can be tested
// with `node --test` (test/stats.test.js). Statistics: docs/DASHBOARD.md.

// Changes smaller than this are neutral.
export const THRESHOLD = 0.03;

export const median = (xs) => {
  const a = (xs ?? []).filter((v) => v != null).sort((p, q) => p - q);
  if (!a.length) return null;
  const n = a.length;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
};
const T = THRESHOLD * 100;
const pct = (r) => (r - 1) * 100;
const geomean = (xs) => (xs.length ? Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length) : null);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

// A ratio as a change: a percentage, or a multiplier beyond x10.
export const fmtPct = (r, digits = 1) => {
  if (r == null || !isFinite(r)) return "n/a";
  if (r >= 10) return `×${Math.round(r)}`;
  if (r <= 0.1) return r > 0 ? `÷${Math.round(1 / r)}` : "n/a";
  const p = (r - 1) * 100;
  return `${p > 0 ? "+" : p < 0 ? "−" : "±"}${Math.abs(p).toFixed(digits)}%`;
};
export function classify(ratio, lo, hi) {
  const consistent = hi < 1 || lo > 1;
  const large = Math.abs(ratio - 1) >= THRESHOLD;
  if (consistent && large) return ratio < 1 ? "better" : "worse";
  if (consistent) return "small";
  return large ? "noisy" : "neutral";
}

// Non-positive values are broken measurements (olly reports the system uptime
// as a negative wall time when it loses events), not data.
export const valid = (xs) => (xs ?? []).filter((x) => x > 0);

// Baseline and variant invocations -> ratio of medians and the observed
// envelope, min(V)/max(B) to max(V)/min(B): within-run invocation variability,
// not a confidence interval. Null when either side has no valid value.
export function compare(bs, vs) {
  const B = valid(bs), V = valid(vs);
  if (!B.length || !V.length) return null;
  const ratio = median(V) / median(B);
  const lo = Math.min(...V) / Math.max(...B), hi = Math.max(...V) / Math.min(...B);
  return { ratio, lo, hi, n: V.length, nBase: B.length, cls: classify(ratio, lo, hi),
    dropped: (bs?.length ?? 0) - B.length + (vs?.length ?? 0) - V.length };
}

// Over settings, a benchmark is better (worse) when its geomean change is
// large and it is clearly better (worse) in most settings. Large otherwise is
// noisy when no setting is clear, mixed when some are; most settings clearly
// one way but under the threshold overall is small.
export function familyClass(ratio, better, worse, n) {
  const large = Math.abs(pct(ratio)) >= T;
  if (large && ratio < 1 && better > n / 2) return "better";
  if (large && ratio > 1 && worse > n / 2) return "worse";
  if (large) return better + worse === 0 ? "noisy" : "mixed";
  return better > n / 2 || worse > n / 2 ? "small" : "neutral";
}

export const METRICS = [
  { name: "instructions", label: "Instructions", unit: "count" },
  { name: "wall_time", label: "Wall time", unit: "s" },
  { name: "cpu_time", label: "CPU time", unit: "s" },
  { name: "max_rss", label: "Max RSS", unit: "KiB" },
  { name: "gc_overhead", label: "GC overhead", unit: "%" },
  { name: "gc_time", label: "GC time", unit: "s" },
  { name: "major_collections", label: "Major collections", unit: "count" },
  { name: "minor_collections", label: "Minor collections", unit: "count" },
  { name: "promoted_pct", label: "Promoted", unit: "%" },
];
// Rest of the contract's metric catalog (registry.ml). Kept out of METRICS so the
// existing pages' selectors are unchanged, but nameable everywhere: the
// space/time page offers memory-footprint and hardware metrics that the Δ and
// heatmap pages have no use for.
export const MORE_METRICS = [
  { name: "major_words", label: "Major heap words", unit: "words" },
  { name: "minor_words", label: "Minor words", unit: "words" },
  { name: "page_faults", label: "Page faults", unit: "count" },
  { name: "mean_latency", label: "Mean latency", unit: "ms" },
  { name: "cycles", label: "Cycles", unit: "count" },
  { name: "task_clock", label: "Task clock", unit: "ns" },
];
// Every metric in the contract catalog. Selectors that should offer the full
// set (overview Δ, absolute values) use this; METRICS alone is the short list.
export const ALL_METRICS = [...METRICS, ...MORE_METRICS];
export const GC_METRICS = ["gc_overhead", "gc_time", "major_collections", "minor_collections", "promoted_pct"];
export const metricLabel = (name) => ALL_METRICS.find((m) => m.name === name)?.label ?? name;
export const metricUnit = (name) => ALL_METRICS.find((m) => m.name === name)?.unit ?? null;

// Metrics with no valid value anywhere in the run, each under the reason
// given for most of its values: reason -> set of metric names. These are a
// property of the run (e.g. a runtime release's bug), reported once rather
// than per benchmark.
export function wholeMetric(measurements) {
  const valid = new Set(), counts = new Map();
  for (const m of measurements)
    for (const mt of m.metrics) {
      if (!mt.invalid) { valid.add(mt.name); continue; }
      let c = counts.get(mt.name);
      if (!c) counts.set(mt.name, (c = new Map()));
      c.set(mt.invalid, (c.get(mt.invalid) ?? 0) + 1);
    }
  const out = new Map();
  for (const [k, c] of counts) {
    if (valid.has(k)) continue;
    const reason = [...c].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    if (!out.has(reason)) out.set(reason, new Set());
    out.get(reason).add(k);
  }
  return out;
}

// Invocations a tool reported as unreliable (metric.invalid): per benchmark,
// reason -> set of "config_id invocation". Left out of `index`. Reasons in
// `whole` are reported once for the run instead.
export function flagged(measurements, whole = new Map()) {
  const out = new Map();
  for (const m of measurements)
    for (const mt of m.metrics) {
      if (!mt.invalid || whole.get(mt.invalid)?.has(mt.name)) continue;
      let b = out.get(m.benchmark.name);
      if (!b) out.set(m.benchmark.name, (b = new Map()));
      let s = b.get(mt.invalid);
      if (!s) b.set(mt.invalid, (s = new Set()));
      s.add(m.config.config_id + " " + m.invocation);
    }
  return out;
}

// "75 invocations excluded (olly: ...)", over the given configs.
export function flagNotes(fl, bench, cfgs) {
  const ids = new Set(cfgs);
  return [...(fl.get(bench) ?? [])].map(([reason, s]) => [reason, [...s].filter((k) => ids.has(k.split(" ")[0])).length])
    .filter(([, n]) => n).map(([reason, n]) => `${n} invocation${n === 1 ? "" : "s"} excluded (${reason})`);
}
// ---- metrics ------------------------------------------------------------------------

const DERIVED = {
  ipc: { label: "IPC", of: ["instructions", "cycles"], f: (v) => v.instructions / v.cycles },
  cores: { label: "CPU cores used", of: ["cpu_time", "wall_time"], f: (v) => v.cpu_time / v.wall_time },
};
export const GROUPS = [
  ["Time", ["wall_time", "cpu_time", "task_clock", "cycles", "mean_latency"]],
  ["Execution", ["instructions", "ipc", "cores"]],
  ["Memory", ["max_rss", "page_faults"]],
  ["GC", ["gc_time", "minor_collections", "major_collections", "minor_words", "major_words"]],
  ["GC shares", ["gc_overhead", "promoted_pct"]],
];
// Metrics with at least one valid value in the run (derived ones when their
// inputs have), in GROUPS order.
export function shownMetrics(measurements) {
  const ok = new Set(measurements.flatMap((r) => r.metrics.filter((x) => !x.invalid).map((x) => x.name)));
  return GROUPS.flatMap(([, ks]) => ks).filter((k) => (DERIVED[k] ? DERIVED[k].of.every((i) => ok.has(i)) : ok.has(k)));
}
export const unitOf = (k) => (DERIVED[k] ? "ratio" : metricUnit(k));
export const isPoints = (k) => unitOf(k) === "%";
const zeroOk = (k) => ["count", "words"].includes(unitOf(k)) || isPoints(k);
export const label = (k) => DERIVED[k]?.label ?? metricLabel(k);

export function fmtAbs(k, x) {
  if (x == null || !isFinite(x)) return "–";
  const u = unitOf(k);
  const sig = (y) => (Math.abs(y) >= 100 ? Math.round(y).toString() : Math.abs(y) >= 10 ? y.toFixed(1) : y.toFixed(2));
  const big = (y) => (y >= 1e9 ? `${sig(y / 1e9)}G` : y >= 1e6 ? `${sig(y / 1e6)}M` : y >= 1e3 ? `${sig(y / 1e3)}k` : sig(y));
  const secs = (t) => (t === 0 ? "0 s" : t >= 1 ? `${sig(t)} s` : t >= 1e-3 ? `${sig(t * 1e3)} ms` : t >= 1e-6 ? `${sig(t * 1e6)} µs` : `${sig(t * 1e9)} ns`);
  if (u === "s") return secs(x);
  if (u === "ns") return secs(x / 1e9);
  if (u === "ms") return secs(x / 1e3);
  if (u === "KiB") return x >= 1048576 ? `${sig(x / 1048576)} GiB` : x >= 1024 ? `${sig(x / 1024)} MiB` : `${sig(x)} KiB`;
  if (u === "%") return `${sig(x)}%`;
  if (u === "words") return `${big(x)} w`;
  if (u === "ratio") return sig(x);
  return big(x);
}

// Per (benchmark, config): the invocations, each {invocation, v: {metric: value}}.
export function invocations(measurements) {
  const out = new Map();
  for (const m of measurements) {
    const k = m.benchmark.name + "\u0000" + m.config.config_id;
    let a = out.get(k);
    if (!a) out.set(k, (a = []));
    const v = {}, bad = {};
    for (const mt of m.metrics) {
      v[mt.name] = mt.value;
      if (mt.invalid) bad[mt.name] = mt.invalid;
    }
    a.push({ invocation: m.invocation, v, bad });
  }
  return out;
}

const validValue = (k, x) => x != null && isFinite(x) && (zeroOk(k) ? x >= 0 : x > 0);

// One metric's values for a benchmark on a config: [{invocation, x, valid,
// why}], why being the tool's reason when it flagged the value. A derived
// metric is computed within each invocation, from valid inputs only.
export function values(inv, bench, cfg, k) {
  const rs = inv.get(bench + "\u0000" + cfg) ?? [];
  if (DERIVED[k]) {
    const d = DERIVED[k];
    return rs.filter((r) => d.of.every((i) => r.v[i] != null)).map((r) => {
      const why = d.of.map((i) => r.bad[i]).find(Boolean);
      const ok = !why && d.of.every((i) => validValue(i, r.v[i]));
      const x = ok ? d.f(r.v) : null;
      return { invocation: r.invocation, x, valid: ok && validValue(k, x), why };
    });
  }
  return rs.filter((r) => r.v[k] != null).map((r) => ({ invocation: r.invocation, x: r.v[k], why: r.bad[k], valid: !r.bad[k] && validValue(k, r.v[k]) }));
}

// ---- one metric, one benchmark: per setting and across settings -------------------------

// Tool-flagged values by reason: "12 values excluded (olly: ...)".
function flagLines(whys) {
  const n = new Map();
  for (const w of whys) n.set(w, (n.get(w) ?? 0) + 1);
  return [...n].map(([w, c]) => `${c} value${c === 1 ? "" : "s"} excluded (${w})`);
}

// Baseline and variant medians and the change: a ratio, or a difference in
// percentage points for percentage metrics. Ranges are over invocations.
export function stat(inv, bench, b, v, k) {
  const B = values(inv, bench, b, k), V = values(inv, bench, v, k);
  const bs = B.filter((p) => p.valid).map((p) => p.x), vs = V.filter((p) => p.valid).map((p) => p.x);
  const dropped = B.length - bs.length + V.length - vs.length;
  const why = [...B, ...V].filter((p) => p.why).map((p) => p.why);
  if (!bs.length || !vs.length) return { missing: true, dropped, why, mb: median(bs), mv: median(vs) };
  const mb = median(bs), mv = median(vs);
  if (isPoints(k)) {
    const d = mv - mb, lo = Math.min(...vs) - Math.max(...bs), hi = Math.max(...vs) - Math.min(...bs);
    return { mb, mv, d, lo, hi, cls: lo > 0 || hi < 0 ? (d < 0 ? "better" : "worse") : "neutral", dropped, why };
  }
  if (mb === 0) return { mb, mv, ratio: mv === 0 ? 1 : null, cls: "neutral", dropped, why };
  const ratio = mv / mb, lo = Math.min(...vs) / Math.max(...bs), hi = Math.min(...bs) > 0 ? Math.max(...vs) / Math.min(...bs) : Infinity;
  return { mb, mv, ratio, lo, hi, cls: classify(ratio, lo, hi), dropped, why };
}

// Over the selected comparisons (one per setting): the geomean of ratios (mean
// of differences), and the range of per-setting changes.
export function profileRow(inv, bench, cs, k) {
  const per = cs.map((c) => ({ c, s: stat(inv, bench, c.baseline, c.variant, k) }));
  const ok = per.filter((p) => !p.s.missing);
  const dropped = per.reduce((s, p) => s + p.s.dropped, 0);
  const flags = flagLines(per.flatMap((p) => p.s.why));
  const row = { k, dropped, flags, settings: ok.length, total: cs.length };
  if (!ok.length) return { ...row, missing: true };
  const mb = isPoints(k) ? mean(ok.map((p) => p.s.mb)) : geomean(ok.map((p) => p.s.mb).filter((x) => x > 0)) ?? 0;
  const mv = isPoints(k) ? mean(ok.map((p) => p.s.mv)) : geomean(ok.map((p) => p.s.mv).filter((x) => x > 0)) ?? 0;
  if (ok.length === 1) return { ...row, ...ok[0].s, mb: ok[0].s.mb, mv: ok[0].s.mv, single: true };
  if (isPoints(k)) {
    const ds = ok.map((p) => p.s.d);
    const better = ok.filter((p) => p.s.cls === "better").length, worse = ok.filter((p) => p.s.cls === "worse").length;
    return { ...row, mb, mv, d: mean(ds), lo: Math.min(...ds), hi: Math.max(...ds), cls: better > ok.length / 2 ? "better" : worse > ok.length / 2 ? "worse" : "neutral" };
  }
  const rs = ok.map((p) => p.s.ratio).filter((r) => r != null && r > 0);
  if (!rs.length) return { ...row, mb, mv, ratio: null };
  const ratio = geomean(rs);
  const better = ok.filter((p) => p.s.cls === "better").length, worse = ok.filter((p) => p.s.cls === "worse").length;
  return { ...row, mb, mv, ratio, lo: Math.min(...rs), hi: Math.max(...rs), cls: familyClass(ratio, better, worse, ok.length) };
}

// Each benchmark's change in each objective over the selected comparisons.
export function benchRows(inv, benches, cs, objectives) {
  return benches.map((b) => {
    const r = { benchmark: b };
    for (const k of objectives) r[k] = profileRow(inv, b, cs, k);
    r.partial = Math.min(...objectives.map((k) => r[k].settings ?? 0)) < cs.length;
    return r;
  }).filter((r) => objectives.some((k) => !r[k].missing));
}

// Percentages for moderate ratios, multipliers beyond x10.
export const fmtRatio = fmtPct;
export const changeText = (k, r) => (r.missing ? "–" : isPoints(k) ? `${r.d > 0 ? "+" : r.d < 0 ? "−" : ""}${Math.abs(r.d).toFixed(1)} pp`
  : r.ratio == null ? `0 → ${fmtAbs(k, r.mv)}` : fmtRatio(r.ratio));

// Heatmap colour bound in log-ratio space (percentage points for percentage
// metrics): the 90th percentile of the changes, at most x2, at least twice the
// threshold. Changes are in % (pp).
export function heatBound(changes, { points = false } = {}) {
  const f = points ? (x) => x : (x) => Math.log1p(x / 100);
  const back = points ? (y) => y : (y) => Math.expm1(y) * 100;
  const mags = changes.filter((x) => x != null).map((x) => Math.abs(f(x))).sort((a, b) => a - b);
  const p90 = mags.length ? mags[Math.min(mags.length - 1, Math.floor(0.9 * (mags.length - 1) + 0.5))] : 0;
  const m = points ? Math.max(1, p90) : Math.max(Math.log1p((2 * T) / 100), Math.min(Math.log(2), p90));
  return { f, back, m, saturated: (x) => Math.abs(f(x)) > m * 1.0001, anySaturated: mags.length > 0 && mags.at(-1) > m * 1.0001 };
}

// A heatmap cell's change: signed percent (or pp), ×N / ÷N beyond x10.
export function heatText(change, points = false) {
  if (points) return `${change > 0 ? "+" : ""}${change.toFixed(1)}`;
  const r = 1 + change / 100;
  if (r >= 10) return `×${Math.round(r)}`;
  if (r > 0 && r <= 0.1) return `÷${Math.round(1 / r)}`;
  return `${change > 0 ? "+" : ""}${change.toFixed(Math.abs(change) < 10 ? 1 : 0)}`;
}

// Text colour readable on a cell of colour `c` ("rgb(...)" or "#rrggbb").
export function inkOn(c) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c) ?? /rgb\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  if (!m) return "currentColor";
  const [r, g, b] = m.slice(1, 4).map((x) => (c.startsWith("#") ? parseInt(x, 16) : +x) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? "white" : "#222";
}
