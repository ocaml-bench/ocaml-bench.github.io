// Experiment views (docs/EXPERIMENTS.md, section 3) for the Overview: each view
// compares configs that differ only on its `over` dimensions with the baseline,
// within groups that share every other non-constant dimension. Input is the
// output of `ingest experiment`; the statistics are described in
// docs/DASHBOARD.md.
import * as Plot from "../../_npm/@observablehq/plot@0.6.17/93ce672e.js";
import * as Inputs from "../../_observablehq/stdlib/inputs.2f3bf1e0.js";
import {html} from "../../_npm/htl@1.0.0/11521f02.js";
import {median, seriesRange, metricLabel} from "./bench.e95f4d59.js";
import {THRESHOLD, classify, valid, compare} from "./stats.2b90d2bd.js";
export {THRESHOLD, classify, valid, compare};

export const quantile = (xs, p) => {
  const a = (xs ?? []).filter((v) => v != null).sort((x, y) => x - y);
  if (!a.length) return null;
  const i = (a.length - 1) * p;
  const lo = Math.floor(i);
  return a[lo] + (a[Math.ceil(i)] - a[lo]) * (i - lo);
};

const same = (a, b) => (typeof a === "number" && typeof b === "number" ? a === b : JSON.stringify(a) === JSON.stringify(b));
const has = (vs, k) => Object.prototype.hasOwnProperty.call(vs, k);

export function constantDims(exp) {
  const out = [];
  for (const d of exp.dimensions) {
    const vals = Object.values(exp.configs).filter((vs) => has(vs, d.name)).map((vs) => vs[d.name]);
    const distinct = vals.filter((v, i) => vals.findIndex((w) => same(v, w)) === i);
    if (distinct.length <= 1) out.push({ ...d, value: distinct[0] });
  }
  return out;
}

const dimLabel = (d) => d.label ?? d.name;

// How one dimension value reads on its own: a boolean by its name, a number with
// its dimension, a categorical by its value.
export function valueLabel(d, v) {
  if (v === undefined) return `${dimLabel(d)} n/a`;
  if (d.kind === "boolean") return v ? dimLabel(d) : `no ${dimLabel(d)}`;
  if (d.kind === "numeric") return `${dimLabel(d)} ${v}${d.units ? " " + d.units : ""}`;
  return String(v);
}

// A view's name: its title, or one from what it varies. Baseline values are
// left to the comparison itself.
export function viewTitle(exp, view) {
  if (view.title) return view.title;
  const ds = view.over.map((n) => exp.dimensions.find((d) => d.name === n));
  const names = ds.map(dimLabel);
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  if (ds.length === 1) {
    if (ds[0].kind === "boolean") return `Effect of ${names[0]}`;
    if (ds[0].kind === "numeric") return `${cap(names[0])} sweep`;
    return `${cap(names[0])} comparison`;
  }
  if (ds.every((d) => d.kind === "numeric")) return `${cap(names.join(" and "))} tuning`;
  if (ds.every((d) => d.kind === "boolean")) return `${cap(names.join(" and "))} configurations`;
  return cap(names.join(" and "));
}

// Configs of a view, grouped: [{key, label, baseline: config_id, variants: [{id, label}]}].
// Configs that are n/a on an `over` dimension, or differ from `fix`, are left out.
export function viewGroups(exp, view) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const constant = new Set(constantDims(exp).map((d) => d.name));
  const matched = exp.dimensions
    .map((d) => d.name)
    .filter((n) => !constant.has(n) && !view.over.includes(n) && !has(view.fix ?? {}, n));
  const selected = Object.entries(exp.configs).filter(
    ([, vs]) =>
      view.over.every((n) => has(vs, n)) &&
      Object.entries(view.fix ?? {}).every(([k, v]) => same(vs[k], v)),
  );
  const groups = new Map();
  for (const [id, vs] of selected) {
    const key = JSON.stringify(matched.map((n) => vs[n] ?? null));
    if (!groups.has(key))
      groups.set(key, { key, label: matched.map((n) => valueLabel(decl(n), vs[n])).join(", "), members: [] });
    groups.get(key).members.push([id, vs]);
  }
  const out = [];
  for (const g of groups.values()) {
    const isBase = (vs) => view.over.every((n) => same(vs[n], view.baseline[n]));
    const base = g.members.find(([, vs]) => isBase(vs));
    if (!base) continue;
    const variants = g.members
      .filter(([, vs]) => !isBase(vs))
      .map(([id, vs]) => ({
        id,
        label: view.over
          .filter((n) => !same(vs[n], view.baseline[n]))
          .map((n) => valueLabel(decl(n), vs[n]))
          .join(" + "),
        order: view.over.map((n) => {
          const d = decl(n);
          return d.kind === "categorical" && d.values?.length ? d.values.indexOf(vs[n]) : vs[n];
        }),
      }))
      .sort((a, b) => (JSON.stringify(a.order) < JSON.stringify(b.order) ? -1 : 1));
    out.push({ key: g.key, label: g.label, baseline: base[0], variants });
  }
  return out;
}

// Two questions, answered independently: is the change consistent across
// invocations (the envelope excludes 1.0), and is it large (at least the
// threshold)? better/worse need both; small is consistent but under the
// threshold, noisy is large but inconsistent.
// One row per (group, variant, benchmark): ratio of medians and its envelope.
export function viewRows(groups, { cell, benches, metric }) {
  const values = (bench, id) => cell.get(bench + "\u0000" + id)?.[metric] ?? [];
  const rows = [];
  for (const g of groups)
    for (const v of g.variants)
      for (const bench of benches) {
        const r = compare(values(bench, g.baseline), values(bench, v.id));
        if (r) rows.push({ group: g.label, variant: v.label, benchmark: bench, ...r, verdict: r.cls });
      }
  return rows;
}

export function summary(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = r.group + "\u0000" + r.variant;
    if (!by.has(k)) by.set(k, { group: r.group, variant: r.variant, logs: [], better: 0, worse: 0, other: 0 });
    const s = by.get(k);
    s.logs.push(Math.log(r.ratio));
    s[r.verdict === "better" || r.verdict === "worse" ? r.verdict : "other"]++;
  }
  return [...by.values()].map((s) => ({ ...s, geomean: Math.exp(s.logs.reduce((a, x) => a + x, 0) / s.logs.length) }));
}

const fmtRatio = (x) => `×${x.toFixed(3)}`;

// A log axis over a narrow range gets almost no default ticks.
const TICKS = [0.1, 0.2, 0.25, 0.33, 0.5, 0.67, 0.8, 0.9, 0.95, 1, 1.05, 1.1, 1.25, 1.5, 2, 3, 4, 5, 10];
function ratioTicks(rows) {
  const lo = Math.min(1, ...rows.map((r) => Math.min(r.lo, r.ratio)));
  const hi = Math.max(1, ...rows.map((r) => Math.max(r.hi, r.ratio)));
  const inside = TICKS.filter((t) => t >= lo && t <= hi);
  const steps = [lo, hi].filter((x) => !inside.includes(x));
  return inside.length >= 3 ? inside : [...new Set([...inside, ...TICKS.filter((t) => t >= lo / 1.05 && t <= hi * 1.05), ...steps.map((x) => +x.toFixed(2))])].sort((a, b) => a - b);
}

export function summaryTable(rows, groups) {
  const s = summary(rows);
  const multi = groups.length > 1;
  return Inputs.table(
    s.map((r) => ({ ...(multi ? { group: r.group } : {}), variant: r.variant, geomean: r.geomean,
      better: r.better, worse: r.worse, "small, noisy or neutral": r.other })),
    { format: { geomean: fmtRatio }, layout: "auto", select: false, maxHeight: 40 + 24 * s.length },
  );
}

export function viewChart(rows, groups, { metric, width = 640, dark = false }) {
  const variants = [...new Set(groups.flatMap((g) => g.variants.map((v) => v.label)))];
  const colors = seriesRange(variants.length, dark);
  // benchmarks ordered by their mean log ratio across the view
  const score = new Map();
  for (const r of rows) {
    const s = score.get(r.benchmark) ?? [0, 0];
    score.set(r.benchmark, [s[0] + Math.log(r.ratio), s[1] + 1]);
  }
  const order = [...score].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([b]) => b);
  const multi = groups.length > 1;
  const step = variants.length > 1 ? Math.min(4, 12 / variants.length) : 0;
  const marks = [Plot.ruleX([1], { stroke: "currentColor", strokeOpacity: 0.5 })];
  variants.forEach((v, i) => {
    const data = rows.filter((r) => r.variant === v);
    const dy = (i - (variants.length - 1) / 2) * step;
    const c = colors[i];
    marks.push(
      Plot.ruleY(data, { y: "benchmark", x1: "lo", x2: "hi", fx: multi ? "group" : null, stroke: c, strokeOpacity: 0.6, dy }),
      Plot.dot(data, {
        y: "benchmark", x: "ratio", fx: multi ? "group" : null, dy, r: 3.5, stroke: c,
        fill: (d) => (d.verdict === "better" || d.verdict === "worse" ? c : "none"),
        tip: true,
        title: (d) => `${d.benchmark}\n${d.variant}${multi ? ` (${d.group})` : ""}\n${fmtRatio(d.ratio)}  [${d.lo.toFixed(3)}, ${d.hi.toFixed(3)}]\n${d.verdict}, n=${d.n}`,
      }),
    );
  });
  const nB = order.length || 1;
  return html`<div>
    ${variants.length > 1
      ? Plot.legend({ color: { domain: variants, range: colors }, swatchSize: 10 })
      : ""}
    ${Plot.plot({
      marginLeft: 190,
      marginTop: multi ? 30 : 10,
      width,
      height: Math.max(140, nB * 16 + 60),
      x: { type: "log", label: `${metricLabel(metric)}, ratio to baseline *`, grid: true, ticks: ratioTicks(rows), tickFormat: (x) => `×${x}` },
      y: { label: null, domain: order },
      fx: { label: null, domain: groups.map((g) => g.label) },
      marks,
    })}
  </div>`;
}
