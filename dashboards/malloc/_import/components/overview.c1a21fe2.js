// The Overview: one experiment view at a time, wall time and peak RSS side by
// side, and a selected comparison (a variant against its baseline, over all the
// view's matched settings or in one of them) that drives the summary cards,
// the notable workloads and the space x time chart. Per-benchmark charts are on
// the Comparisons page. Statistics: docs/DASHBOARD.md.
//
// Three properties are kept apart throughout: the size of a change (against
// the threshold), its consistency across invocations (the envelope excludes
// 1.0), and its consistency across matched settings. A benchmark counts as
// better or worse only when it is large and consistent; the rest is neutral,
// split into small, noisy (or mixed across settings) and unchanged.
import * as Plot from "../../_npm/@observablehq/plot@0.6.17/93ce672e.js";
import {html} from "../../_npm/htl@1.0.0/11521f02.js";
import {THRESHOLD, quantile, compare, constantDims, valueLabel, viewGroups, viewTitle} from "./views.eaaf981b.js";
import {fmtPct, familyClass, heatBound, label, heatText, inkOn} from "./stats.2b90d2bd.js";
export {fmtPct, familyClass};

export const WALL = "wall_time";
export const RSS = "max_rss";
export const METRIC_NAMES = { [WALL]: "Wall time", [RSS]: "Peak RSS" };
export const STATUS = { better: "#0ca30c", worse: "#d03b3b", other: "#a3a3a0", mixed: "#d08a00" };
const STYLE = { fontSize: "12px" };
const T = THRESHOLD * 100;
const FEW = 5; // fewer benchmarks than this: summarise over settings instead

const pct = (r) => (r - 1) * 100;

const geomean = (xs) => (xs.length ? Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length) : null);
const bin = (cls) => (cls === "better" || cls === "worse" ? cls : "other");
const sizeClass = (g) => (g == null || Math.abs(pct(g)) < T ? "other" : g < 1 ? "better" : "worse");
const dimLabel = (d) => d.label ?? d.name;
export const shortNum = (v) =>
  typeof v !== "number" ? String(v) : v >= 1e6 ? `${+(v / 1048576).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1024)}K` : String(v);
const groupBy = (xs, key) => {
  const m = new Map();
  for (const x of xs) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---- the model: views, their comparisons, and per-benchmark statistics ----------

function stats(cell, benches, baseline, variant, metric) {
  const values = (b, id) => cell.get(b + "\u0000" + id)?.[metric] ?? [];
  const rows = [], excluded = [];
  for (const b of benches) {
    const bs = values(b, baseline), vs = values(b, variant);
    if (!bs.length && !vs.length) continue;
    const r = compare(bs, vs);
    if (!r) excluded.push({ benchmark: b, reason: !bs.length || !vs.length ? "measured on one side only" : "no valid measurement" });
    else rows.push({ benchmark: b, ...r });
  }
  return { rows, excluded, geomean: geomean(rows.map((r) => r.ratio)) };
}

// Every view with its groups and comparisons, each comparison with its stats.
export function model(exp, cell, benches) {
  return exp.compare.map((view, vi) => {
    const decl = (n) => exp.dimensions.find((d) => d.name === n);
    const groups = viewGroups(exp, view);
    const cmps = [];
    for (const g of groups)
      for (const v of g.variants)
        cmps.push({
          vi, group: g.label, groupKey: g.key, baseline: g.baseline, variant: v.id, variantLabel: v.label,
          values: exp.configs[v.id], baseValues: exp.configs[g.baseline],
          [WALL]: stats(cell, benches, g.baseline, v.id, WALL),
          [RSS]: stats(cell, benches, g.baseline, v.id, RSS),
        });
    const variants = [...new Set(cmps.map((c) => c.variantLabel))];
    return { vi, view, title: viewTitle(exp, view), groups, cmps, variants,
      baseLabel: view.over.map((n) => valueLabel(decl(n), view.baseline[n])).join(", "),
      shape: viewShape(exp, view, cmps) };
  });
}


// The setting part of a selection is a pattern over the view's matched
// dimensions: a JSON array of values in the order of a group key, ANY standing
// for every value. null is every setting; a pattern without ANY is one setting
// (its group key).
export const ANY = "*";
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export function inSetting(pattern, key) {
  if (pattern == null) return true;
  const p = JSON.parse(pattern), k = JSON.parse(key);
  return p.every((x, i) => x === ANY || same(x, k[i]));
}
export const narrowed = (pattern) => pattern != null && JSON.parse(pattern).some((x) => x !== ANY);
const normal = (p) => (p.every((x) => x === ANY) ? null : JSON.stringify(p));

// One select per matched dimension ("all" or a value), offering only values
// that some setting has given the other choices.
export function settingPicker(exp, v, pattern, onChange) {
  const dims = v.shape.matched.map((n) => exp.dimensions.find((d) => d.name === n));
  if (!dims.length || v.groups.length < 2) return "";
  const keys = v.groups.map((g) => JSON.parse(g.key));
  const cur = pattern == null ? dims.map(() => ANY) : JSON.parse(pattern);
  const show = (d, x) => (x == null ? "n/a" : d.kind === "boolean" ? (x ? "on" : "off") : d.kind === "numeric" ? shortNum(x) : String(x));
  return html`<span class="ov-settings">${dims.map((d, i) => {
    const ok = (x) => keys.some((k) => same(k[i], x) && cur.every((y, j) => j === i || y === ANY || same(y, k[j])));
    const vals = [...new Map(keys.map((k) => [JSON.stringify(k[i]), k[i]])).values()].filter(ok);
    const s = html`<select><option value="-1">all</option>${vals.map((x, j) => html`<option value=${j} selected=${cur[i] !== ANY && same(cur[i], x)}>${show(d, x)}</option>`)}</select>`;
    s.onchange = () => { const p = [...cur]; p[i] = +s.value < 0 ? ANY : vals[+s.value]; onChange(normal(p)); };
    return html`<label>${dimLabel(d)} ${s}</label>`;
  })}</span>`;
}

// A selection {vi, variant, group}: group is a setting pattern (above).
// Per-benchmark rows either way: one comparison's, or each benchmark's geomean
// over the settings it was measured in.
export function selected(m, sel) {
  const v = m[sel.vi];
  const cs = v.cmps.filter((c) => c.variantLabel === sel.variant && inSetting(sel.group, c.groupKey));
  const family = cs.length > 1;
  const metric = (k) => {
    if (!family) {
      const s = cs[0][k];
      return summarise(s.rows.map((r) => ({ ...r, bin: bin(r.cls) })), s.excluded, ["small", "noisy", "neutral"]);
    }
    const per = groupBy(cs.flatMap((c) => c[k].rows.map((r) => ({ ...r, c }))), (r) => r.benchmark);
    const rows = [...per].map(([benchmark, rs]) => {
      const better = rs.filter((r) => r.cls === "better").length, worse = rs.filter((r) => r.cls === "worse").length;
      const ratio = geomean(rs.map((r) => r.ratio));
      const lo = rs.reduce((a, b) => (b.ratio < a.ratio ? b : a)), hi = rs.reduce((a, b) => (b.ratio > a.ratio ? b : a));
      const cls = familyClass(ratio, better, worse, rs.length);
      return { benchmark, ratio, per: rs, settings: rs.length, better, worse, lo, hi, cls, bin: bin(cls),
        dropped: rs.reduce((s, r) => s + r.dropped, 0) };
    });
    const partial = rows.filter((r) => r.settings < cs.length).map((r) => `${r.benchmark} in ${r.settings}/${cs.length} settings`);
    const allExcluded = cs.flatMap((c) => c[k].excluded);
    const missing = [...new Set(allExcluded.map((e) => e.benchmark))].filter((b) => !per.has(b))
      .map((b) => allExcluded.find((e) => e.benchmark === b));
    const s = summarise(rows, missing, ["mixed", "noisy", "small", "neutral"]);
    s.partial = partial;
    return s;
  };
  const s = { view: v, cs, family, [WALL]: metric(WALL), [RSS]: metric(RSS) };
  s.few = s[WALL].n + s[WALL].excluded.length < FEW;
  return s;
}

function summarise(rows, excluded, split) {
  const byMag = [...rows].sort((a, b) => Math.abs(Math.log(b.ratio)) - Math.abs(Math.log(a.ratio)));
  const count = (b) => rows.filter((r) => r.bin === b).length;
  return {
    rows, excluded, n: rows.length, geomean: geomean(rows.map((r) => r.ratio)),
    top3: rows.length > 6 ? byMag.slice(0, 3).map((r) => r.benchmark) : null,
    withoutTop3: rows.length > 6 ? geomean(byMag.slice(3).map((r) => r.ratio)) : null,
    better: count("better"), worse: count("worse"), other: count("other"),
    split: split.map((c) => [c, rows.filter((r) => r.cls === c).length]),
    dropped: rows.reduce((s, r) => s + (r.dropped ?? 0), 0),
  };
}

// Per setting of a selection, for experiments with few benchmarks: the
// setting's geomean, classified like a benchmark (with one benchmark, its own
// classification, which includes invocation consistency).
function settingsOf(s, k) {
  return s.cs.map((c) => {
    const st = c[k];
    const cls = st.rows.length === 1 ? st.rows[0].cls : sizeClass(st.geomean);
    return { c, ratio: st.geomean, row: st.rows.length === 1 ? st.rows[0] : null, cls, bin: bin(cls) };
  }).filter((x) => x.ratio != null);
}

// The selection the page opens on for a view: all its settings, for the
// variant with the largest wall-time effect.
export function defaultSelection(m, vi) {
  const v = m[vi];
  const effect = (label) => {
    const g = geomean(v.cmps.filter((c) => c.variantLabel === label && c[WALL].geomean != null).map((c) => c[WALL].geomean));
    return g == null ? 0 : Math.abs(Math.log(g));
  };
  const variant = [...v.variants].sort((a, b) => effect(b) - effect(a))[0];
  return { vi, variant, group: v.groups.length === 1 ? v.groups[0].key : null };
}

// How a view is summarised: bars per comparison, a response curve over a numeric
// dimension, or a heatmap over two numeric dimensions.
function viewShape(exp, view, cmps) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const numeric = (n) => decl(n)?.kind === "numeric";
  const fixed = new Set(constantDims(exp).map((d) => d.name));
  const matched = exp.dimensions.map((d) => d.name)
    .filter((n) => !fixed.has(n) && !view.over.includes(n) && !(n in (view.fix ?? {})));
  if (view.over.every(numeric) && view.over.length === 2)
    return { kind: "heatmap", x: view.over[0], y: view.over[1], panelBy: matched, matched };
  if (view.over.every(numeric) && view.over.length === 1)
    return { kind: "curve", x: view.over[0], lineBy: matched, matched };
  const nums = matched.filter(numeric), rest = matched.filter((n) => !numeric(n));
  if (cmps.length > 12 && nums.length >= 2)
    return { kind: "heatmap", x: nums[0], y: nums[1], panelBy: [...rest, ...nums.slice(2)], byVariant: true, matched };
  if (cmps.length > 12 && nums.length === 1) return { kind: "curve", x: nums[0], lineBy: rest, byVariant: true, matched };
  return { kind: "bars", matched };
}

// ---- header ------------------------------------------------------------------------

function distinctValues(exp, d) {
  const vals = Object.values(exp.configs).filter((vs) => d.name in vs).map((vs) => vs[d.name]);
  const out = vals.filter((v, i) => vals.findIndex((w) => JSON.stringify(w) === JSON.stringify(v)) === i);
  if (d.kind === "categorical" && d.values?.length) out.sort((a, b) => d.values.indexOf(a) - d.values.indexOf(b));
  if (d.kind === "numeric") out.sort((a, b) => a - b);
  return out;
}

export function varyingDims(exp) {
  const fixed = new Set(constantDims(exp).map((d) => d.name));
  return exp.dimensions.filter((d) => !fixed.has(d.name)).map((d) => ({ ...d, present: distinctValues(exp, d) }));
}

const range = (d) => `${shortNum(d.present[0])} – ${shortNum(d.present.at(-1))}${d.units ? ` ${d.units}` : ""}`;

// Metrics invalid for the whole run, once per reason.
export function wholeNote(whole) {
  return [...whole].map(([reason, ks]) => html`<div class="ov-fixed">Not shown: ${[...ks].map(label).join(", ")}. ${reason}.</div>`);
}

export function header(exp, manifest, benches, whole = new Map()) {
  const vary = varyingDims(exp);
  const chips = [
    ...vary.map((d) => (d.kind === "boolean" ? `${dimLabel(d)} on/off` : `${d.present.length} ${dimLabel(d)}${d.kind === "numeric" ? " values" : "s"}`)),
    `${Object.keys(exp.configs).length} configs`,
    plural(benches.length, "benchmark"),
    manifest.machine?.hostname,
  ].filter(Boolean);
  const describe = (d) => {
    const def = d.default;
    if (d.kind === "boolean") return `on / off${def != null ? ` (default ${def ? "on" : "off"})` : ""}`;
    if (d.kind === "numeric") return `${range(d)} (${d.present.length} values${def != null ? `, default ${shortNum(def)}` : ""})`;
    const vs = d.present.map(String);
    return vs.length <= 5 ? vs.join(" / ") : `${vs.length} choices: ${vs.slice(0, 4).join(", ")}, …`;
  };
  const fixed = constantDims(exp).filter((d) => d.value !== undefined);
  return html`<div class="ov-header">
    <h1>${exp.title ?? manifest.run_id}</h1>
    ${exp.question ? html`<p class="ov-question">${exp.question}</p>` : ""}
    <div class="ov-chips">${chips.map((c) => html`<span class="ov-chip">${c}</span>`)}</div>
    <div class="ov-vary">${vary.map((d) => html`<div class="ov-tile"><div class="ov-k">${dimLabel(d)}</div><div>${describe(d)}</div></div>`)}</div>
    ${fixed.length ? html`<div class="ov-fixed">Fixed: ${fixed.map((d) => (d.kind === "categorical" ? `${dimLabel(d)} = ${d.value}` : valueLabel(d, d.value))).join(" · ")}</div>` : ""}
    ${wholeNote(whole)}
  </div>`;
}

// ---- the selected comparison ------------------------------------------------------------

function distBar(counts, title) {
  const n = counts.better + counts.other + counts.worse || 1;
  const seg = (k) => html`<span style="width:${(100 * counts[k]) / n}%; background:${STATUS[k]}"></span>`;
  return html`<div class="ov-dist" title=${title}>${seg("better")}${seg("other")}${seg("worse")}</div>`;
}

const WORDS = { [WALL]: ["faster", "slower"], [RSS]: ["lower", "higher"] };
export const TAG = { small: "small", noisy: "variable", mixed: "mixed", neutral: "within threshold" };

function metricCard(k, s) {
  const m = s[k];
  const cls = sizeClass(m.geomean);
  let counts, line, split;
  if (s.few && s.family) {
    const st = settingsOf(s, k);
    counts = { better: st.filter((x) => x.bin === "better").length, worse: st.filter((x) => x.bin === "worse").length };
    counts.other = st.length - counts.better - counts.worse;
    line = `${counts.better} ${WORDS[k][0]} · ${counts.other} neutral · ${counts.worse} ${WORDS[k][1]} settings`;
    const by = (c) => st.filter((x) => x.cls === c).length;
    split = ["small", "noisy", "neutral"].filter(by).map((c) => `${by(c)} ${TAG[c]}`).join(", ");
  } else {
    counts = m;
    line = `${m.better} better · ${m.other} neutral · ${m.worse} worse`;
    split = m.split.filter(([, n]) => n).map(([c, n]) => `${n} ${TAG[c]}`).join(", ");
  }
  return html`<div class="ov-metric">
    <div class="ov-mk">${METRIC_NAMES[k]}</div>
    <div class="ov-big" style="color:${cls === "other" ? "inherit" : STATUS[cls]}">${m.geomean == null ? "n/a" : fmtPct(m.geomean)}</div>
    ${distBar(counts, split ? `neutral: ${split}` : "")}
    <div class="ov-counts">${line}</div>
    ${m.withoutTop3 != null ? html`<div class="ov-top3" title=${`excluded: ${m.top3.join(", ")}`}>Excluding <span class="ov-hover">top 3 contributors</span>: ${fmtPct(m.withoutTop3)}</div>` : ""}
  </div>`;
}

export function selectionCard(exp, m, sel, manifest, notes = () => []) {
  const s = selected(m, sel);
  const v = m[sel.vi];
  const vary = varyingDims(exp);
  const spelled = (id) => {
    const x = (manifest.configs ?? []).find((x) => x.config_id === id);
    return x ? [x._runtime_name ?? x.runtime?.version, ...(x.modifiers ?? [])].join("|") : id;
  };
  const what = s.few ? s[WALL].rows.map((r) => r.benchmark).join(", ") : plural(s[WALL].n, "benchmark");
  let head;
  if (s.family) {
    const matched = vary.filter((d) => v.shape.matched.includes(d.name));
    const pin = sel.group == null ? [] : JSON.parse(sel.group);
    const fixedAt = (d) => { const x = pin[v.shape.matched.indexOf(d.name)]; return x === undefined || x === ANY ? undefined : [x]; };
    const at = (d, x) => (x == null ? `${dimLabel(d)} n/a` : d.kind === "numeric" ? `${dimLabel(d)} ${shortNum(x)}${d.units ? ` ${d.units}` : ""}` : valueLabel(d, x));
    const desc = (d) => (fixedAt(d) ? at(d, fixedAt(d)[0]) : `${dimLabel(d)} ${d.kind === "numeric" ? range(d) : d.kind === "boolean" ? "on/off" : d.present.join("/")}`);
    head = html`<div class="ov-title">${sel.variant} <span class="ov-vs">vs</span> ${v.baseLabel}</div>
      <div class="ov-sub">${what} · ${s.cs.length} matched settings · ${matched.map(desc).join(" · ")}</div>`;
  } else {
    const c = s.cs[0];
    const show = (d, x) => (x === undefined ? "n/a" : d.kind === "boolean" ? (x ? "on" : "off") : shortNum(x));
    const side = (title, values, id) => html`<div><div class="ov-mk">${title}</div>
      <div>${vary.map((d) => html`<span class="ov-val ${JSON.stringify(c.values[d.name]) !== JSON.stringify(c.baseValues[d.name]) ? "ov-diff" : ""}">${dimLabel(d)} <b>${show(d, values[d.name])}</b></span>`)}</div>
      <div class="ov-cfg">${spelled(id)}</div></div>`;
    head = html`<div class="ov-title">${sel.variant} <span class="ov-vs">vs</span> ${v.baseLabel}${c.group ? html` <span class="ov-vs">· ${c.group}</span>` : ""}</div>
      <div class="ov-sub">${what}</div>
      <div class="ov-cmp">${side("Baseline", c.baseValues, c.baseline)}<div class="ov-arrow">→</div>${side("Variant", c.values, c.variant)}</div>`;
  }
  return html`<div class="card ov-sel">
    ${head}
    <div class="ov-metrics">${metricCard(WALL, s)}${metricCard(RSS, s)}</div>
    ${missing(s, notes)}
  </div>`;
}

const cfgsOf = (s) => s.cs.flatMap((c) => [c.baseline, c.variant]);

function missing(s, notes) {
  const parts = ["Geometric mean change"];
  const ex = [...new Map([...s[WALL].excluded, ...s[RSS].excluded].map((e) => [e.benchmark, e])).values()];
  for (const e of ex) parts.push(`${e.benchmark} not compared (${e.reason})`);
  for (const p of s[WALL].partial ?? []) parts.push(`${p} measured`);
  const dropped = s[WALL].dropped + s[RSS].dropped;
  if (dropped) parts.push(`${plural(dropped, "invalid invocation")} excluded`);
  const benches = new Set([...s[WALL].rows, ...s[WALL].excluded].map((r) => r.benchmark));
  const flagged = [...benches].filter((b) => notes(b, cfgsOf(s)).length);
  if (flagged.length) parts.push(html`<span class="ov-hover" title=${flagged.map((b) => `${b}: ${notes(b, cfgsOf(s)).join("; ")}`).join("\n")}>Unreliable invocations excluded from ${plural(flagged.length, "benchmark")}</span>`);
  return html`<div class="ov-foot">${parts.flatMap((p, i) => (i ? [" · ", p] : [p]))}</div>`;
}

// ---- overall effects of one view, both metrics, clickable ---------------------------------

// Diverging colours by log ratio (percentage points for percentage metrics),
// grey within the threshold, saturating at the 90th percentile of the changes
// (at most x2) so pathological values do not wash out the rest. The legend is drawn
// from the same function; saturated cells are reported by `saturated`.
export function heatScale(cells, { points = false } = {}) {
  const { f, back, m, saturated, anySaturated: anySat } = heatBound(cells.filter((d) => !d.base).map((d) => d.change), { points });
  const sc = Plot.scale({ color: { type: "diverging", scheme: "RdYlGn", reverse: true, domain: [-m, m], pivot: 0 } });
  const grey = (x) => !points && Math.abs(x) < T;
  const of = (x) => (grey(x) ? "#e4e4e1" : sc.apply(Math.max(-m, Math.min(m, f(x)))));
  const steps = Array.from({ length: 120 }, (_, i) => -m + (2 * m * i) / 120);
  const pct = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x) < 10 ? +Math.abs(x).toFixed(1) : Math.round(Math.abs(x))}${points ? " pp" : "%"}`;
  const fmt = (y) => (Math.abs(y) >= m * 0.999 && anySat ? (y < 0 ? "≤" : "≥") : "") + pct(back(y));
  const tT = points ? [] : [Math.log1p(-T / 100), Math.log1p(T / 100)];
  const legend = Plot.plot({
    width: 300, height: 44, marginTop: 4, marginBottom: 22, marginLeft: 24, marginRight: 24, style: STYLE,
    x: { domain: [-m, m], ticks: !points && tT[1] / m > 0.2 ? [-m, ...tT, m] : [-m, 0, m], tickFormat: fmt, tickSize: 4, label: null },
    y: { axis: null },
    marks: [Plot.rectX(steps, { x1: (y) => y, x2: (y) => y + (2 * m) / 120 + 0.0001, y1: 0, y2: 1, fill: (y) => of(back(y)) })],
  });
  const note = points ? "percentage points · lower is better" : `grey: within ±${T}% · lower is better${anySat ? " · bold: beyond the scale" : ""}`;
  return { color: (d) => (d.base ? "transparent" : of(d.change)), saturated, legend: html`<div class="ov-legend">${legend}<span>${note}</span></div>` };
}

const isSel = (sel, c) => c && c.variantLabel === sel.variant && inSetting(sel.group, c.groupKey);
// Worth marking: with all settings selected and one variant, everything is.
const marked = (v, sel, c) => isSel(sel, c) && (narrowed(sel.group) || v.variants.length > 1);

function clickable(plot, onPick) {
  plot.style.cursor = "pointer";
  plot.addEventListener("click", () => plot.value?.c && onPick(plot.value.c));
  return plot;
}

// Heatmap panels shown at once; with more, a selector picks the one to show.
const MAX_PANELS = 2;

function heatmaps(exp, v, metric, sel, onPick, { width }) {
  const shape = v.shape;
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const panelKey = (c) => [...(shape.byVariant ? [c.variantLabel] : []), ...shape.panelBy.map((n) => valueLabel(decl(n), c.values[n]))].join(" · ");
  const cells = v.cmps.filter((c) => c[metric].geomean != null)
    .map((c) => ({ panel: panelKey(c), x: c.values[shape.x], y: c.values[shape.y], change: pct(c[metric].geomean), c }));
  if (!shape.byVariant)
    for (const panel of new Set(cells.map((d) => d.panel)))
      cells.push({ panel, x: v.view.baseline[shape.x], y: v.view.baseline[shape.y], change: 0, base: true });
  const { color, legend, saturated } = heatScale(cells);
  const xs = [...new Set(cells.map((d) => d.x))].sort((a, b) => a - b);
  const ys = [...new Set(cells.map((d) => d.y))].sort((a, b) => a - b);
  const panels = [...new Set(cells.map((d) => d.panel))];
  const cellW = Math.min(panels.length === 1 ? 64 : 52, Math.floor((width / Math.min(MAX_PANELS, panels.length) - 90) / xs.length));
  const rot = cellW < 40;
  const one = (panel) => {
    const data = cells.filter((d) => d.panel === panel);
    const plot = Plot.plot({
      width: cellW * xs.length + 80, height: ys.length * 28 + (rot ? 62 : 50), marginLeft: 60, marginBottom: rot ? 50 : 38, marginTop: 4,
      padding: 0.05, style: STYLE,
      x: { domain: xs, label: dimLabel(decl(shape.x)), tickFormat: shortNum, labelAnchor: "center", tickRotate: rot ? -40 : 0 },
      y: { domain: ys, label: dimLabel(decl(shape.y)), tickFormat: shortNum, reverse: true },
      marks: [
        Plot.cell(data, { x: "x", y: "y", fill: color,
          stroke: (d) => (d.base ? "currentColor" : isSel(sel, d.c) && (narrowed(sel.group) || !shape.byVariant) ? "#1f5fd1" : "none"),
          strokeWidth: (d) => (d.base ? 1.5 : 3) }),
        Plot.text(data, { x: "x", y: "y", fontSize: cellW >= 48 ? 12 : 11, fontWeight: (d) => (!d.base && saturated(d.change) ? 700 : 400), fill: (d) => (d.base ? "currentColor" : inkOn(color(d))), text: (d) => (d.base ? "default" : heatText(d.change)) }),
        Plot.tip(data.filter((d) => !d.base), Plot.pointer({ x: "x", y: "y",
          title: (d) => `${d.c.variantLabel} vs ${v.baseLabel}${d.c.group ? `\n${d.c.group}` : ""}\n${fmtPct(1 + d.change / 100, 2)} geomean over ${plural(d.c[metric].rows.length, "benchmark")}\nclick to select` })),
      ],
    });
    return html`<div>${panel ? html`<div class="ov-heat-t">${panel}</div>` : ""}${clickable(plot, onPick)}</div>`;
  };
  return { panels, legend, render: (shown) => html`<div class="ov-heat">${shown.map(one)}</div>` };
}

function bars(v, metric, sel, onPick, { width }) {
  const multi = v.groups.length > 1;
  const rows = v.cmps.filter((c) => c[metric].geomean != null).map((c) => {
    const s = c[metric];
    const b = s.rows.filter((r) => r.cls === "better").length, w = s.rows.filter((r) => r.cls === "worse").length;
    return { c, label: multi ? `${c.variantLabel} · ${c.group}` : c.variantLabel, change: pct(s.geomean), cls: sizeClass(s.geomean),
      text: `${fmtPct(s.geomean)}   ${b}↓ ${w}↑`, n: s.rows.length };
  });
  const ext = Math.max(T, ...rows.map((r) => Math.abs(r.change))) * 1.25;
  return clickable(Plot.plot({
    width, height: rows.length * 30 + 64, marginTop: 8, marginBottom: 48,
    marginLeft: Math.min(240, 16 + 7 * Math.max(...rows.map((r) => r.label.length))), marginRight: 110,
    style: STYLE,
    x: { domain: [-ext, ext], label: "geomean change (%)", labelAnchor: "center", labelOffset: 40, ticks: 4, tickFormat: (x) => `${x > 0 ? "+" : ""}${x}` },
    y: { label: null, domain: rows.map((r) => r.label) },
    marks: [
      Plot.rect([0], { x1: -T, x2: T, fill: "currentColor", fillOpacity: 0.06 }),
      Plot.barX(rows, { y: "label", x: "change", fill: (d) => STATUS[d.cls], insetTop: 5, insetBottom: 5,
        stroke: (d) => (marked(v, sel, d.c) ? "#1f5fd1" : "none"), strokeWidth: 2.5 }),
      Plot.ruleX([0], { stroke: "currentColor", strokeOpacity: 0.6 }),
      Plot.text(rows, { y: "label", x: ext, dx: 8, text: "text", textAnchor: "start", fontSize: 12, fill: "currentColor" }),
      Plot.tip(rows, Plot.pointerY({ y: "label", x: "change",
        title: (d) => `${d.label} vs ${v.baseLabel}\n${fmtPct(1 + d.change / 100, 2)} geomean over ${plural(d.n, "benchmark")}\nclick to select` })),
    ],
  }), onPick);
}

function curves(exp, v, metric, sel, onPick, { width }) {
  const shape = v.shape;
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const lineKey = (c) => [...(shape.byVariant ? [c.variantLabel] : []), ...shape.lineBy.map((n) => valueLabel(decl(n), c.values[n]))].join(" · ") || "all";
  const pts = v.cmps.filter((c) => c[metric].geomean != null).map((c) => ({ line: lineKey(c), x: c.values[shape.x], change: pct(c[metric].geomean), c }));
  pts.sort((a, b) => a.x - b.x);
  return clickable(Plot.plot({
    width, height: 240, marginLeft: 52, style: STYLE,
    x: { type: "log", label: dimLabel(decl(shape.x)), tickFormat: shortNum },
    y: { label: "geomean change (%)", grid: true, tickFormat: (y) => `${y > 0 ? "+" : ""}${y}` },
    color: { legend: new Set(pts.map((p) => p.line)).size > 1 },
    marks: [
      Plot.ruleY([0], { stroke: "currentColor", strokeOpacity: 0.5 }),
      Plot.line(pts, { x: "x", y: "change", stroke: "line" }),
      Plot.dot(pts, { x: "x", y: "change", stroke: "line", fill: "line", r: (d) => (marked(v, sel, d.c) ? 6 : 3.5) }),
      Plot.tip(pts, Plot.pointer({ x: "x", y: "change", title: (d) => `${d.c.variantLabel} · ${d.c.group}\n${fmtPct(1 + d.change / 100, 2)}\nclick to select` })),
    ],
  }), onPick);
}

export function viewPanels(exp, m, sel, onPick, { width }) {
  const v = m[sel.vi];
  const half = Math.max(300, Math.floor(width / 2) - 24);
  const cards = (wall, rss, wl = "", rl = "") => html`<div class="grid grid-cols-2" style="gap:1rem; margin:0;">
    <div class="card ov-card"><div class="ov-card-t">${METRIC_NAMES[WALL]}</div>${wall}${wl}</div>
    <div class="card ov-card"><div class="ov-card-t">${METRIC_NAMES[RSS]}</div>${rss}${rl}</div></div>`;
  let body, note;
  if (v.shape.kind === "heatmap") {
    const w = heatmaps(exp, v, WALL, sel, onPick, { width: half }), r = heatmaps(exp, v, RSS, sel, onPick, { width: half });
    note = "Geomean change (%), one scale per metric. Click to select a setting.";
    if (w.panels.length <= MAX_PANELS) body = cards(w.render(w.panels), r.render(r.panels), w.legend, r.legend);
    else {
      const slot = html`<div></div>`;
      const pick = html`<select>${w.panels.map((p) => html`<option>${p}</option>`)}</select>`;
      const show = () => slot.replaceChildren(cards(w.render([pick.value]), r.render([pick.value]), w.legend, r.legend));
      pick.addEventListener("change", show);
      show();
      body = html`<div class="ov-controls"><label>Showing ${pick}</label><span class="ov-muted">one of ${w.panels.length}</span></div>${slot}`;
    }
  } else if (v.shape.kind === "curve") {
    body = cards(curves(exp, v, WALL, sel, onPick, { width: half }), curves(exp, v, RSS, sel, onPick, { width: half }));
    note = "Geomean change (%). Click to select a setting.";
  } else {
    body = cards(bars(v, WALL, sel, onPick, { width: half }), bars(v, RSS, sel, onPick, { width: half }));
    note = `Geomean change (%); shaded ±${T}%. ↓/↑: benchmarks better/worse. Click to select a setting.`;
  }
  return html`<div>${body}<div class="ov-foot">${note}</div></div>`;
}

// ---- best observed settings ----------------------------------------------------------------

// Within the selected comparison, each side's fastest and lowest-RSS settings
// against its own default. A sweep's sides are its groups, over the swept
// settings; otherwise they are the baseline and the selected variant, over the
// matched settings, and are also compared with each other directly.
export function bestSettings(exp, m, sel, cell, benches) {
  const v = m[sel.vi];
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const sweep = (v.shape.kind === "heatmap" || v.shape.kind === "curve") && !v.shape.byVariant;
  const dims = sweep ? v.view.over : v.shape.matched;
  if (!dims.length || (sweep ? v.variants.length + 1 : v.groups.length) < 3) return "";
  const fmt = (d, x) => (x === undefined ? "–" : d.kind === "boolean" ? (x ? "on" : "off") : d.kind === "numeric" ? shortNum(x) : String(x));
  const at = (vals) => dims.map((n) => fmt(decl(n), vals[n])).join(" / ");
  const geo = (a, b, k) => (a === b ? 1 : stats(cell, benches, a, b, k).geomean);
  const side = (label, def, ids) => {
    const pts = ids.map((id) => ({ id, vals: exp.configs[id], isDefault: id === def, w: geo(def, id, WALL), r: geo(def, id, RSS) }))
      .filter((p) => p.w != null && p.r != null);
    const best = (k) => pts.reduce((a, b) => (b[k] < a[k] ? b : a));
    const pareto = pts.filter((p) => !pts.some((q) => q !== p && q.w <= p.w && q.r <= p.r && (q.w < p.w || q.r < p.r)));
    const [main, ...rest] = label.split(", ");
    return { label, main, rest: rest.join(", "), fastest: best("w"), smallest: best("r"), pareto };
  };
  let sides, defaults, direct = null;
  if (sweep) {
    defaults = v.view.baseline;
    sides = v.groups.map((g) => side(g.label || "all", g.baseline, [g.baseline, ...v.cmps.filter((c) => c.groupKey === g.key).map((c) => c.variant)]));
  } else {
    const cs = v.cmps.filter((c) => c.variantLabel === sel.variant);
    const isDefault = (vals) => dims.every((n) => decl(n)?.default !== undefined && vals[n] === decl(n).default);
    const d = cs.find((c) => isDefault(c.values));
    if (!d) return "";
    defaults = d.values;
    const base = side(v.baseLabel, d.baseline, cs.map((c) => c.baseline));
    const vari = side(sel.variant, d.variant, cs.map((c) => c.variant));
    sides = [base, vari];
    direct = { title: `${sel.variant} vs ${v.baseLabel}`, rows: [
      ["Both at default", d.baseline, d.variant, ""],
      ["Each at fastest", base.fastest.id, vari.fastest.id, `${at(vari.fastest.vals)} vs ${at(base.fastest.vals)}`],
      ["Each at lowest RSS", base.smallest.id, vari.smallest.id, `${at(vari.smallest.vals)} vs ${at(base.smallest.vals)}`],
    ] };
  }
  const cls = (x) => (x < 1 ? "ov-better" : x > 1 ? "ov-worse" : "");
  const val = (x) => html`<span class=${cls(x)}>${x == null ? "n/a" : fmtPct(x)}</span>`;
  const pair = (w, r) => html`${val(w)} time · ${val(r)} RSS`;
  const opt = (p) => html`<b>${p.isDefault ? "default" : at(p.vals)}</b><div class="ov-cellsub">${p.isDefault ? "" : pair(p.w, p.r)}</div>`;
  const head = (f) => html`<th>${f.main}${f.rest ? html`<div class="ov-cellsub">${f.rest}</div>` : ""}</th>`;
  return html`<div class="card ov-card">
    <div class="ov-card-t">Best observed settings <span class="ov-light">${dims.map((n) => dimLabel(decl(n))).join(" / ")} · relative to own default (${at(defaults)})</span></div>
    <table class="ov-best"><thead><tr><th></th>${sides.map(head)}</tr></thead><tbody>
      <tr><th>Fastest</th>${sides.map((f) => html`<td>${opt(f.fastest)}</td>`)}</tr>
      <tr><th>Lowest RSS</th>${sides.map((f) => html`<td>${opt(f.smallest)}</td>`)}</tr>
    </tbody></table>
    ${direct ? html`<div class="ov-card-t" style="margin-top:.9rem;">Direct comparison <span class="ov-light">${direct.title}</span></div>
    <table class="ov-best"><thead><tr><th></th><th>${METRIC_NAMES[WALL]}</th><th>${METRIC_NAMES[RSS]}</th><th></th></tr></thead><tbody>
      ${direct.rows.map(([label, a, b, sub]) => html`<tr><th>${label}</th><td>${val(geo(a, b, WALL))}</td><td>${val(geo(a, b, RSS))}</td><td class="ov-cellsub">${sub}</td></tr>`)}
    </tbody></table>` : ""}
    <div class="ov-foot">Pareto-optimal settings: ${sides.map((f) => `${f.label} ${f.pareto.length}`).join(" · ")}</div>
  </div>`;
}

// ---- notable workloads (or configurations) and space x time, linked ----------------------------

const tag = (cls) => (cls === "better" || cls === "worse" ? "" : html`<span class="ov-tag">${TAG[cls] ?? cls}</span>`);
const TITLES = { [WALL]: ["Largest speedups", "Largest slowdowns"], [RSS]: ["Largest RSS reductions", "Largest RSS increases"] };

export function workloads(exp, m, sel, suiteOf, { width, k = 5, open = null, notes = () => [] }) {
  const s = selected(m, sel);
  const v = m[sel.vi];
  const sc = scatter(scatterPoints(exp, s, suiteOf), { width: width - 40 });
  // a row opens that benchmark (or, with few benchmarks, that setting) in Comparisons
  sc.open = open && ((id, named) => open(named ? { bench: id } : { group: id }));
  const caption = s.few
    ? `One point per setting (${s[WALL].rows.map((r) => r.benchmark).join(", ")}).`
    : `One point per benchmark${s.family ? ", geomean across settings" : ""}.`;
  const scatterCard = html`<div class="card ov-card">
    <div class="ov-card-t" style="display:flex; align-items:center; gap:1rem;">Space × time
      <span class="ov-key"><span><i class="ov-dot"></i>consistent</span><span><i class="ov-dot ov-hollow"></i>not consistent</span><span>▲ outside axes</span><span><i class="ov-sq"></i>±${T}%</span></span>
      ${sc.toggle}</div>
    ${sc.node}
    <div class="ov-foot">${caption}</div>
  </div>`;

  const rankBy = html`<select><option value=${WALL}>Wall time</option><option value=${RSS}>Peak RSS</option></select>`;
  const how = html`<select><option value="aggregate">Aggregate change across settings</option><option value="any">Largest change at any setting</option><option value="spread">Sensitivity to settings</option></select>`;
  const slot = html`<div></div>`;
  const draw = () => slot.replaceChildren(s.few ? configTables(exp, s, rankBy.value, sc, k) : benchTables(s, rankBy.value, s.family ? how.value : "aggregate", sc, suiteOf, k, (b) => notes(b, cfgsOf(s))));
  rankBy.onchange = draw;
  how.onchange = draw;
  draw();
  return html`<div>
    <h2 class="ov-h">${s.few ? "Notable configurations" : "Notable workloads"}</h2>
    <div class="ov-controls"><label>Rank by ${rankBy}</label>${s.family && !s.few ? how : ""}</div>
    ${slot}
    ${scatterCard}
  </div>`;
}

function rowsTable(cols, rows, sc, named = true) {
  return html`<table class="ov-list"><thead><tr>${cols.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${rows.map(([id, cells]) => {
    const tr = html`<tr>${cells.map((c, i) => html`<td class=${i === 0 && named ? "ov-bench" : ""}>${c}</td>`)}</tr>`;
    tr.addEventListener("mouseenter", () => sc.highlight(id));
    tr.addEventListener("mouseleave", () => sc.highlight(null));
    if (sc.open) { tr.style.cursor = "pointer"; tr.title = "open in Comparisons"; tr.addEventListener("click", () => sc.open(id, named)); }
    return tr;
  })}</tbody></table>`;
}

// k rows at a time, with a pager when there are more.
function paged(xs, k, render) {
  const slot = html`<div></div>`;
  let page = 0;
  const pages = Math.ceil(xs.length / k);
  const draw = () => {
    const body = render(xs.slice(page * k, (page + 1) * k));
    if (pages <= 1) return slot.replaceChildren(body);
    const prev = html`<button disabled=${page === 0}>‹</button>`, next = html`<button disabled=${page === pages - 1}>›</button>`;
    prev.onclick = () => { page--; draw(); };
    next.onclick = () => { page++; draw(); };
    slot.replaceChildren(body, html`<div class="ov-pager">${prev}<span>${page * k + 1}–${Math.min(xs.length, (page + 1) * k)} of ${xs.length}</span>${next}</div>`);
  };
  draw();
  return slot;
}

const colour = (r) => html`<span class=${r < 1 ? "ov-better" : r > 1 ? "ov-worse" : ""}>${fmtPct(r)}</span>`;

// The red !: partial coverage and invocations excluded as unreliable.
export function bang(lines) {
  return lines.length ? html`<span class="ov-partial" title=${lines.join("\n")}>!</span>` : "";
}

function benchTables(s, metric, how, sc, suiteOf, k, notes) {
  const other = metric === WALL ? RSS : WALL;
  const otherOf = new Map(s[other].rows.map((r) => [r.benchmark, r]));
  const rows = s[metric].rows;
  const total = s.cs.length;
  const name = (r) => html`${r.benchmark}${bang([...(r.settings < total ? [`measured in ${r.settings} of ${total} settings`] : []), ...notes(r.benchmark)])}<span class="ov-suite">${suiteOf(r.benchmark)}</span>`;
  const both = (r, x) => {
    const o = otherOf.get(r.benchmark);
    const mine = html`<b>${colour(x)}</b>`, theirs = o ? colour(o.ratio) : "";
    return metric === WALL ? [mine, theirs] : [theirs, mine];
  };
  const concentration = (rs) => {
    const top = [...groupBy(rs, (r) => suiteOf(r.benchmark))].sort((a, b) => b[1].length - a[1].length)[0];
    return top && top[1].length >= 3 ? html`<div class="ov-conc">${top[1].length} of ${rs.length} in ${top[0]}</div>` : "";
  };
  const card = (title, body) => html`<div class="card ov-card"><div class="ov-card-t">${title}</div>${body}</div>`;
  if (how === "spread") {
    const top = [...rows].sort((a, b) => b.hi.ratio / b.lo.ratio - a.hi.ratio / a.lo.ratio);
    return html`<div style="margin-bottom:1rem;">${card(`Most sensitive to settings (${METRIC_NAMES[metric].toLowerCase()})`, paged(top, 2 * k, (rs) => rowsTable(
      ["", "lowest", "at", "highest", "at", "geomean"],
      rs.map((r) => [r.benchmark, [name(r), colour(r.lo.ratio), r.lo.c.group, colour(r.hi.ratio), r.hi.c.group, colour(r.ratio)]]), sc)))}</div>`;
  }
  const key = (r, dir) => (how === "any" ? (dir < 0 ? r.lo : r.hi).ratio : r.ratio);
  const list = (dir) => rows.filter((r) => (dir < 0 ? key(r, dir) < 1 : key(r, dir) > 1))
    .sort((a, b) => (dir < 0 ? key(a, dir) - key(b, dir) : key(b, dir) - key(a, dir)));
  const cols = how === "any" ? ["", "wall", "RSS", "at", ""]
    : s.family ? ["", "wall", "RSS", "better", "worse", ""] : ["", "wall", "RSS", "invocation range", ""];
  const table = (rs, dir) => (rs.length ? rowsTable(cols, rs.map((r) => {
    if (how === "any") {
      const p = dir < 0 ? r.lo : r.hi;
      return [r.benchmark, [name(r), ...(metric === WALL ? [html`<b>${colour(p.ratio)}</b>`, ""] : ["", html`<b>${colour(p.ratio)}</b>`]), p.c.group, tag(p.cls)]];
    }
    return [r.benchmark, s.family
      ? [name(r), ...both(r, r.ratio), r.better, r.worse, tag(r.cls)]
      : [name(r), ...both(r, r.ratio), html`<span title="min(variant)/max(baseline) … max(variant)/min(baseline)">${fmtPct(r.lo, 0)} … ${fmtPct(r.hi, 0)}</span>`, tag(r.cls)]];
  }), sc) : html`<p class="ov-muted">None.</p>`);
  const imp = list(-1), reg = list(1);
  const [lo, hi] = TITLES[metric];
  return html`<div>
    <div class="ov-foot" style="margin:0 0 .4rem;">${how === "any" ? "Largest change at any single setting." : "Ranked by aggregate change."}</div>
    <div class="grid grid-cols-2" style="gap:1rem; margin:0 0 1rem;">
      ${card(lo, imp.length ? paged(imp, k, (rs) => html`${table(rs, -1)}${concentration(rs)}`) : table(imp, -1))}
      ${card(hi, reg.length ? paged(reg, k, (rs) => html`${table(rs, 1)}${concentration(rs)}`) : table(reg, 1))}
    </div></div>`;
}

// A setting in a few characters: "no tuned malloc thresholds · minor_heap 1M · custom_major_ratio 11".
function settingLabel(exp, c, v) {
  return v.shape.matched.map((n) => exp.dimensions.find((d) => d.name === n)).filter((d) => d && d.name in c.values).map((d) => {
    const x = c.values[d.name];
    return d.kind === "boolean" ? (x ? dimLabel(d) : `no ${dimLabel(d)}`) : d.kind === "numeric" ? `${dimLabel(d)} ${shortNum(x)}` : String(x);
  }).join(" · ") || c.group || c.variantLabel;
}

function configTables(exp, s, metric, sc, k) {
  const st = settingsOf(s, metric);
  const other = new Map(settingsOf(s, metric === WALL ? RSS : WALL).map((x) => [x.c.groupKey, x]));
  const dims = s.view.shape.matched.map((n) => exp.dimensions.find((d) => d.name === n)).filter(Boolean);
  const short = (d) => dimLabel(d).replace(/_/g, " ");
  const val = (d, x) => (x === undefined ? "–" : d.kind === "boolean" ? (x ? "on" : "off") : shortNum(x));
  const cells = (x) => {
    const o = other.get(x.c.groupKey);
    const pair = metric === WALL ? [html`<b>${colour(x.ratio)}</b>`, o ? colour(o.ratio) : ""] : [o ? colour(o.ratio) : "", html`<b>${colour(x.ratio)}</b>`];
    return [...dims.map((d) => val(d, x.c.values[d.name])), ...pair, x.row ? `${fmtPct(x.row.lo, 0)} … ${fmtPct(x.row.hi, 0)}` : "", tag(x.cls)];
  };
  const cols = () => [...dims.map((d) => html`<span class="ov-colh">${short(d)}</span>`), "wall", "RSS", "range", ""];
  const best = st.filter((x) => x.ratio < 1).sort((a, b) => a.ratio - b.ratio);
  const worst = st.filter((x) => x.ratio > 1).sort((a, b) => b.ratio - a.ratio);
  const t = (xs) => (xs.length ? paged(xs, k, (page) => rowsTable(cols(), page.map((x) => [x.c.groupKey, cells(x)]), sc, false)) : html`<p class="ov-muted">None.</p>`);
  const [lo, hi] = TITLES[metric];
  return html`<div class="grid grid-cols-2" style="gap:1rem; margin:0 0 1rem;">
      <div class="card ov-card"><div class="ov-card-t">${lo}</div>${t(best)}</div>
      <div class="card ov-card"><div class="ov-card-t">${hi}</div>${t(worst)}</div>
    </div>`;
}

function scatterPoints(exp, s, suiteOf) {
  if (s.few) {
    const w = settingsOf(s, WALL), r = new Map(settingsOf(s, RSS).map((x) => [x.c.groupKey, x]));
    return w.filter((x) => r.has(x.c.groupKey)).map((x) => {
      const q = r.get(x.c.groupKey);
      return { id: x.c.groupKey, label: settingLabel(exp, x.c, s.view), wall: x.ratio, rss: q.ratio, wcls: x.cls, rcls: q.cls,
        sel: s.cs.length === 1, detail: x.row ? [`wall range ${fmtPct(x.row.lo)} … ${fmtPct(x.row.hi)}`, `RSS range ${fmtPct(q.row.lo)} … ${fmtPct(q.row.hi)}`] : [] };
    });
  }
  const rss = new Map(s[RSS].rows.map((r) => [r.benchmark, r]));
  return s[WALL].rows.filter((r) => rss.has(r.benchmark)).map((r) => {
    const q = rss.get(r.benchmark);
    return { id: r.benchmark, label: r.benchmark, wall: r.ratio, rss: q.ratio, wcls: r.cls, rcls: q.cls,
      detail: [suiteOf(r.benchmark), ...(s.family ? [`wall: better in ${r.better}, worse in ${r.worse} of ${r.settings} settings`]
        : [`n=${r.n}`, `wall range ${fmtPct(r.lo)} … ${fmtPct(r.hi)}`, `RSS range ${fmtPct(q.lo)} … ${fmtPct(q.hi)}`])] };
  });
}

function quadrant(w, r) {
  const wn = Math.abs(w) < T, rn = Math.abs(r) < T;
  if (wn && rn) return "other";
  if ((w <= 0 || wn) && (r <= 0 || rn)) return "better";
  if ((w >= 0 || wn) && (r >= 0 || rn)) return "worse";
  return "mixed";
}

// Filled when every axis on which the point is beyond the threshold is a
// consistent change.
const solid = (p) => (Math.abs(p.w) < T || bin(p.wcls) !== "other") && (Math.abs(p.r) < T || bin(p.rcls) !== "other");

// The default range is robust: the axes stop at 2.5x the 90th percentile and
// points beyond sit on the edge as triangles labelled with their value.
// "Full range" shows everything.
function scatter(points, { width }) {
  const all = points.map((p) => ({ ...p, w: pct(p.wall), r: pct(p.rss) })).map((p) => ({ ...p, q: quadrant(p.w, p.r) }));
  const slot = html`<div></div>`;
  const box = html`<input type="checkbox">`;
  let hl = null;
  const draw = () => slot.replaceChildren(scatterPlot(all, { width, full: box.checked, hl }));
  box.addEventListener("change", draw);
  draw();
  return { node: slot, toggle: html`<label class="ov-toggle">${box} full range</label>`, highlight: (id) => { hl = id; draw(); } };
}

function scatterPlot(all, { width, full, hl }) {
  const span = (k) => {
    const vs = all.map((p) => p[k]);
    const reach = full ? Infinity : Math.max(T * 2, quantile(vs.map(Math.abs), 0.9) * 2.5);
    const lo = Math.max(-reach, Math.min(-T, ...vs)), hi = Math.min(reach, Math.max(T, ...vs));
    const pad = (hi - lo) * 0.08;
    return [lo - pad, hi + pad];
  };
  const [x0, x1] = span("w"), [y0, y1] = span("r");
  const clamp = (v, a, b) => Math.min(b - (b - a) * 0.01, Math.max(a + (b - a) * 0.01, v));
  const pts = all.map((p) => ({ ...p, cw: clamp(p.w, x0, x1), cr: clamp(p.r, y0, y1) }))
    .map((p) => ({ ...p, clamped: Math.abs(p.cw - p.w) > 1e-9 || Math.abs(p.cr - p.r) > 1e-9 }));
  const nx = (p) => (p.cw - x0) / (x1 - x0);
  const far = (p) => Math.hypot(p.w / (x1 - x0), p.r / (y1 - y0));
  const clippedLabels = [];
  for (const p of pts.filter((p) => p.clamped).sort((a, b) => far(b) - far(a)))
    if (clippedLabels.length < 2 && clippedLabels.every((q) => Math.abs(q.cw - p.cw) / (x1 - x0) > 0.35 || Math.abs(q.cr - p.cr) / (y1 - y0) > 0.15))
      clippedLabels.push(p);
  const labelled = pts.filter((p) => clippedLabels.includes(p) || p.id === hl || p.sel);
  // regions as the dots are classified: a change within ±T counts as none,
  // so the strips along the axes take the colour of the other metric
  const quad = (qx1, qx2, qy1, qy2, fill) => Plot.rect([0], { x1: qx1, x2: qx2, y1: qy1, y2: qy2, fill, fillOpacity: 0.05 });
  const corner = (frameAnchor, text) => Plot.text([text], { frameAnchor, text: (d) => d, dx: frameAnchor.endsWith("left") ? 8 : -8,
    dy: frameAnchor.startsWith("top") ? 8 : -8, fill: "currentColor", fillOpacity: 0.6, fontSize: 13 });
  return Plot.plot({
    width, height: 380, marginLeft: 56, marginRight: 24, marginBottom: 42, style: STYLE,
    x: { domain: [x0, x1], label: "Wall time change (%)", labelAnchor: "center", tickFormat: (x) => `${x > 0 ? "+" : ""}${x}` },
    y: { domain: [y0, y1], label: "Peak RSS change (%)", labelAnchor: "center", tickFormat: (y) => `${y > 0 ? "+" : ""}${y}` },
    marks: [
      quad(x0, -T, y0, T, STATUS.better), quad(-T, T, y0, -T, STATUS.better),
      quad(T, x1, -T, y1, STATUS.worse), quad(-T, T, T, y1, STATUS.worse),
      quad(x0, -T, T, y1, STATUS.mixed), quad(T, x1, y0, -T, STATUS.mixed),
      Plot.rect([0], { x1: -T, x2: T, y1: -T, y2: T, fill: "currentColor", fillOpacity: 0.07 }),
      Plot.ruleX([0], { stroke: "currentColor", strokeOpacity: 0.3 }),
      Plot.ruleY([0], { stroke: "currentColor", strokeOpacity: 0.3 }),
      corner("top-left", "Faster · more memory"), corner("top-right", "Slower · more memory"),
      corner("bottom-left", "Faster · less memory"), corner("bottom-right", "Slower · less memory"),
      Plot.dot(pts, { x: "cw", y: "cr", r: (d) => (d.clamped ? 7 : 4.5), symbol: (d) => (d.clamped ? "triangle" : "circle"),
        fill: (d) => (solid(d) ? STATUS[d.q] : "none"), stroke: (d) => (solid(d) ? "white" : STATUS[d.q]),
        strokeWidth: (d) => (solid(d) ? 0.5 : 1.5), fillOpacity: 0.9, strokeOpacity: (d) => (hl && d.id !== hl ? 0.3 : 1) }),
      Plot.dot(pts.filter((p) => p.id === hl || p.sel), { x: "cw", y: "cr", r: 10, stroke: "#1f5fd1", strokeWidth: 2.5 }),
      ...[["start", (d) => nx(d) < 0.4], ["middle", (d) => nx(d) >= 0.4 && nx(d) <= 0.6], ["end", (d) => nx(d) > 0.6]].map(([anchor, f]) =>
        Plot.text(labelled.filter(f), { x: "cw", y: "cr", dy: -13, fontSize: 12, fill: "currentColor", textAnchor: anchor, stroke: "var(--theme-background)", strokeWidth: 3, paintOrder: "stroke",
          text: (d) => `${d.label}${d.clamped ? ` (${fmtPct(d.wall, 0)}, ${fmtPct(d.rss, 0)})` : ""}` })),
      Plot.tip(pts, Plot.pointer({ x: "cw", y: "cr",
        title: (d) => [d.label, ...(d.detail ?? []), `wall ${fmtPct(d.wall, 2)} (${TAG[d.wcls] ?? d.wcls})`, `RSS ${fmtPct(d.rss, 2)} (${TAG[d.rcls] ?? d.rcls})`,
          ...(d.clamped ? ["beyond the axes: tick full range"] : [])].join("\n") })),
    ],
  });
}
