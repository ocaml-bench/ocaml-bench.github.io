// The Comparisons page: one benchmark of one comparison, in every metric
// (docs/DASHBOARD.md). Selections are those of the Overview: {vi, variant,
// group: a setting pattern}, plus a benchmark.
import * as Plot from "../../_npm/@observablehq/plot@0.6.17/93ce672e.js";
import {html, svg} from "../../_npm/htl@1.0.0/11521f02.js";
import {valueLabel} from "./views.eaaf981b.js";
import {STATUS, TAG, shortNum, heatScale, bang, inSetting} from "./overview.c1a21fe2.js";
import {THRESHOLD, median, fmtPct, GROUPS, isPoints, label, fmtAbs, fmtRatio, changeText, values, stat, profileRow, heatText, inkOn} from "./stats.2b90d2bd.js";
export {GROUPS, label, invocations, benchRows} from "./stats.2b90d2bd.js";

const T = THRESHOLD * 100;
const STYLE = { fontSize: "12px" };
const DIAG = "#5b84c4";
const geomean = (xs) => (xs.length ? Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length) : null);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const dimLabel = (d) => d.label ?? d.name;

// ---- benchmark browser --------------------------------------------------------------

const tone = (r) => (r.cls === "better" ? "ov-better" : r.cls === "worse" ? "ov-worse" : "");

export function browser(rows, objectives, suiteOf, current, onPick, notes = () => []) {
  const state = { q: "", sort: objectives[0], dir: -1, open: new Set([suiteOf(current)]) };
  const key = (r) => {
    const x = r[state.sort];
    return x.missing ? -Infinity : isPoints(state.sort) ? Math.abs(x.d) : x.ratio == null ? -Infinity : Math.abs(Math.log(x.ratio));
  };
  const search = html`<input type="search" placeholder="filter benchmarks" style="width:14rem;">`;
  const box = html`<div class="wl-browse"></div>`;
  const draw = () => {
    const q = state.q.toLowerCase();
    const shown = rows.filter((r) => !q || r.benchmark.toLowerCase().includes(q) || suiteOf(r.benchmark).toLowerCase().includes(q));
    const suites = [...new Set(shown.map((r) => suiteOf(r.benchmark)))];
    const suiteRow = (s, rs) => {
      const cells = objectives.map((k) => {
        const ok = rs.map((r) => r[k]).filter((x) => !x.missing && (isPoints(k) || x.ratio > 0));
        if (!ok.length) return html`<td>–</td>`;
        const agg = isPoints(k) ? { d: mean(ok.map((x) => x.d)) } : { ratio: geomean(ok.map((x) => x.ratio)) };
        return html`<td class="wl-sum">${changeText(k, agg)}</td>`;
      });
      return { s, rs, cells, mag: Math.max(...rs.map(key)) };
    };
    const groups = suites.map((s) => suiteRow(s, shown.filter((r) => suiteOf(r.benchmark) === s))).sort((a, b) => b.mag - a.mag);
    const ordered = (rs) => [...rs].sort((a, b) => state.dir * (key(a) - key(b)) * -1);
    const head = html`<tr><th>benchmark</th>${objectives.map((k) => {
      const th = html`<th class="wl-sort">${label(k)}${state.sort === k ? (state.dir < 0 ? " ▾" : " ▴") : ""}</th>`;
      th.onclick = () => { state.dir = state.sort === k ? -state.dir : -1; state.sort = k; draw(); };
      return th;
    })}<th></th></tr>`;
    const benchRow = (r, suite) => {
      const first = r[objectives[0]];
      const t = html`<tr class=${r.benchmark === current ? "wl-cur" : ""}><td class=${suite ? "" : "wl-name"}>${r.benchmark}${bang([...(r.partial ? [`measured in ${first.settings} of ${first.total} settings`] : []), ...notes(r.benchmark)])}${suite ? html` <span class="ov-muted">${suite}</span>` : ""}</td>${objectives.map((k) => html`<td class=${tone(r[k])}>${changeText(k, r[k])}</td>`)}<td>${first.cls && first.cls !== "better" && first.cls !== "worse" && !first.missing ? html`<span class="ov-tag">${TAG[first.cls] ?? first.cls}</span>` : ""}</td></tr>`;
      t.onclick = () => onPick(r.benchmark);
      return t;
    };
    const body = [];
    for (const g of groups) {
      // A suite of one benchmark is shown as that benchmark.
      if (g.rs.length === 1 && suites.length > 1) { body.push(benchRow(g.rs[0], g.s)); continue; }
      const open = q || suites.length === 1 || state.open.has(g.s);
      const tr = html`<tr class="wl-suite"><td>${open ? "▾" : "▸"} ${g.s || "(no suite)"} <span class="ov-muted">${g.rs.length}</span></td>${g.cells}<td></td></tr>`;
      tr.onclick = () => { state.open.has(g.s) ? state.open.delete(g.s) : state.open.add(g.s); draw(); };
      body.push(tr);
      if (!open) continue;
      for (const r of ordered(g.rs)) body.push(benchRow(r));
    }
    box.replaceChildren(html`<table class="ov-list wl-table"><thead>${head}</thead><tbody>${body}</tbody></table>`);
  };
  search.oninput = () => { state.q = search.value; draw(); };
  draw();
  setTimeout(() => box.querySelector(".wl-cur")?.scrollIntoView({ block: "center" }), 0);
  return html`<div class="card ov-card"><div class="ov-card-t" style="display:flex; gap:1rem; align-items:center;">Benchmarks ${search}<span class="ov-light">click a column to sort, a suite to expand</span></div>${box}</div>`;
}

// ---- metric profile -----------------------------------------------------------------

const RATIO_TICKS = [1.01, 1.02, 1.05, 1.1, 1.25, 1.5, 2, 3, 4, 10, 100, 1000];
const fmtMul = (r) => (r >= 1 ? `×${+r.toFixed(2)}` : `÷${+(1 / r).toFixed(2)}`);
const fmtPP = (d) => `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toFixed(1)}`;

// The change in every metric. Clicking a row picks the metric for the
// measurements below; `full range` is the card's own toggle.
export function profile(inv, bench, cs, objectives, { width, metric, onMetric, whole = new Map() }) {
  // A metric invalid for the whole run is noted once on the page, not listed here.
  const hidden = new Set([...whole.values()].flatMap((ks) => [...ks]));
  const shown = (r) => !hidden.has(r.k) && (!r.missing || r.dropped);
  const rows = GROUPS.map(([g, ks]) => [g, ks.map((k) => profileRow(inv, bench, cs, k)).filter(shown)]).filter(([, rs]) => rs.length);
  const box = html`<div></div>`;
  const toggle = html`<label class="ov-toggle"><input type="checkbox"> full range</label>`;
  toggle.querySelector("input").onchange = (e) => box.replaceChildren(table(rows, cs, objectives, { width, metric, onMetric, full: e.target.checked }));
  box.replaceChildren(table(rows, cs, objectives, { width, metric, onMetric, full: false }));
  return { toggle, node: box };
}

function table(rows, cs, objectives, { width, metric, onMetric, full }) {
  const all = rows.flatMap(([, rs]) => rs);
  const agg = cs.length > 1;
  const coverage = agg && all.some((r) => !r.missing && r.settings < r.total);
  const W = Math.max(200, Math.min(420, width - (coverage ? 680 : 580))), H = 22, mid = W / 2;
  const usable = (r) => !r.missing;
  const ends = (r) => (full ? [r.ratio, r.lo, r.hi] : [r.ratio]);
  const mags = all.filter((r) => usable(r) && !isPoints(r.k) && r.ratio > 0).flatMap((r) => ends(r).filter((x) => x > 0 && isFinite(x)).map((x) => Math.abs(Math.log(x))));
  const L = Math.max(Math.log(1.1), Math.min(full ? Infinity : Math.log(4), Math.max(0, ...mags) * 1.15));
  const xr = (r) => mid + (Math.max(-L, Math.min(L, Math.log(r))) / L) * (mid - 8);
  const pmags = all.filter((r) => usable(r) && isPoints(r.k)).flatMap((r) => (full ? [r.d, r.lo, r.hi] : [r.d]).filter((x) => x != null && isFinite(x)).map(Math.abs));
  const P = Math.max(1, Math.max(0, ...pmags) * 1.15);
  const xp = (d) => mid + (Math.max(-P, Math.min(P, d)) / P) * (mid - 8);
  const ticks = () => {
    const pick = RATIO_TICKS.filter((t) => Math.log(t) <= L * 1.001).slice(-2);
    return [...pick.map((t) => 1 / t).reverse(), 1, ...pick];
  };
  const colour = (r) => (objectives.includes(r.k) ? (r.cls === "better" || r.cls === "worse" ? STATUS[r.cls] : STATUS.other) : DIAG);
  const strong = (r) => (isPoints(r.k) ? r.cls !== "neutral" : r.cls === "better" || r.cls === "worse");
  const bar = (r) => {
    const pts = isPoints(r.k);
    const grid = pts ? [] : ticks().map((t) => svg`<line x1=${xr(t)} x2=${xr(t)} y1=0 y2=${H} stroke="currentColor" stroke-opacity=".08"/>`);
    if (!usable(r) || (!pts && !(r.ratio > 0)))
      return svg`<svg width=${W} height=${H}>${grid}<line x1=${mid} x2=${mid} y1=0 y2=${H} stroke="currentColor" stroke-opacity=".5"/></svg>`;
    const x = pts ? xp : xr, c = pts ? r.d : r.ratio;
    const x0 = x(pts ? 0 : 1), x1 = x(c), clipped = pts ? Math.abs(c) > P : Math.abs(Math.log(c)) > L;
    const hasRange = r.lo != null && isFinite(r.lo) && isFinite(r.hi) && (pts || (r.lo > 0 && r.hi > 0));
    const a = hasRange ? x(r.lo) : 0, b = hasRange ? x(r.hi) : 0;
    const arrow = (at, dir, y0, h) => svg`<path d=${`M${at},${y0} l${6 * dir},${h / 2} l${-6 * dir},${h / 2}z`} fill="currentColor" fill-opacity=".75"/>`;
    return svg`<svg width=${W} height=${H}>${grid}
      ${hasRange ? svg`<rect x=${Math.min(a, b)} width=${Math.max(2, Math.abs(b - a))} y=2 height=${H - 4} fill="currentColor" fill-opacity=".13" rx=2/>` : ""}
      <rect x=${Math.min(x0, x1)} width=${Math.max(1.5, Math.abs(x1 - x0))} y=6 height=${H - 12} fill=${colour(r)} fill-opacity=${strong(r) ? 0.95 : 0.4} rx=2/>
      <line x1=${x0} x2=${x0} y1=0 y2=${H} stroke="currentColor" stroke-opacity=".5"/>
      ${clipped ? arrow(x1, x1 > x0 ? 1 : -1, 5, H - 10) : ""}
    </svg>`;
  };
  const axis = (pts) => svg`<svg width=${W} height=16 class="wl-axis">${pts ? [-P, 0, P].map((d) => svg`<text x=${xp(d)} y=12 text-anchor=${d < 0 ? "start" : d > 0 ? "end" : "middle"}>${d === 0 ? "0" : `${fmtPP(+d.toFixed(1))} pp`}</text>`)
    : ticks().map((t, i, a) => svg`<text x=${xr(t)} y=12 text-anchor=${i === 0 ? "start" : i === a.length - 1 ? "end" : "middle"}>${t === 1 ? "×1" : fmtMul(t)}</text>`)}</svg>`;
  const range = (r) => (r.missing || r.lo == null || !isFinite(r.lo) || !isFinite(r.hi) ? ""
    : isPoints(r.k) ? `${fmtPP(r.lo)} … ${fmtPP(r.hi)}` : r.lo > 0 ? `${fmtRatio(r.lo, 0)} … ${fmtRatio(r.hi, 0)}` : "");
  const line = (r) => {
    const tr = html`<tr class=${`wl-row${r.k === metric ? " wl-on" : ""}`}>
      <td class="wl-m">${label(r.k)}${bang(r.flags)}</td>
      <td>${bar(r)}</td>
      <td class=${`wl-c ${objectives.includes(r.k) ? tone(r) : ""}`}>${r.missing ? html`<span class="ov-muted">not measured</span>` : changeText(r.k, r)}</td>
      <td class="wl-abs">${r.missing ? "" : `${fmtAbs(r.k, r.mb)} → ${fmtAbs(r.k, r.mv)}`}</td>
      <td class="wl-abs">${range(r)}</td>
      ${coverage ? html`<td class=${`wl-abs ${!r.missing && r.settings < r.total ? "wl-short" : ""}`}>${r.missing ? "" : `${r.settings}/${r.total}`}</td>` : ""}
    </tr>`;
    tr.onclick = () => onMetric(r.k);
    return tr;
  };
  const dropped = all.reduce((s, r) => s + r.dropped, 0);
  const span = coverage ? 6 : 5;
  return html`<table class="wl-prof">
    <thead><tr><th></th><th>${axis(false)}</th><th class="wl-c">change</th><th class="wl-abs">baseline → variant${agg ? " (geomean)" : ""}</th><th class="wl-abs">${agg ? "setting range" : "invocation range"}</th>${coverage ? html`<th class="wl-abs">settings</th>` : ""}</tr></thead>
    ${rows.map(([g, rs]) => html`<tbody><tr class="wl-g"><td colspan=${span}>${g}${g === "GC shares" ? html` <span class="ov-light">percentage points</span>` : ""}</td></tr>
      ${g === "GC shares" ? html`<tr><td></td><td>${axis(true)}</td><td colspan=${span - 2}></td></tr>` : ""}
      ${rs.map(line)}</tbody>`)}
  </table>
  <div class="ov-foot">${agg ? `Geomean over the settings each metric was measured in; band: range of per-setting changes.` : "Ratio of medians; band: invocation range."}${dropped ? ` ${dropped} invalid values excluded.` : ""} Click a metric to explore it below.
    <span class="ov-key" style="margin-left:.6rem;"><span><i class="ov-dot" style="background:${STATUS.better}"></i>better</span><span><i class="ov-dot"></i>worse</span><span><i class="ov-dot" style="background:${DIAG}"></i>diagnostic</span><span>faint: within ±${T}% or not consistent</span></span></div>`;
}

// ---- measurements across configurations ---------------------------------------------

// Axes a benchmark can be looked at along: one matched dimension, the view's
// own dimension, or two numeric matched dimensions.
export function axesOf(exp, v) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const m = v.shape.matched.filter((n) => decl(n));
  const one = m.map((n) => ({ key: n, dims: [n], label: dimLabel(decl(n)) }));
  const own = v.view.over.length === 1 && v.variants.length > 1 ? [{ key: "@over", dims: [], over: true, label: `${dimLabel(decl(v.view.over[0]))} (every value)` }] : [];
  const nums = m.filter((n) => decl(n).kind === "numeric");
  const two = [];
  for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++)
    two.push({ key: `${nums[i]}×${nums[j]}`, dims: [nums[i], nums[j]], label: `${dimLabel(decl(nums[i]))} × ${dimLabel(decl(nums[j]))}` });
  return [...two, ...one, ...own];
}

function defaultAxis(v, axes) {
  const s = v.shape;
  const want = s.kind === "heatmap" && s.byVariant ? `${s.x}×${s.y}` : s.kind === "curve" && s.byVariant ? s.x : null;
  return axes.find((a) => a.key === want) ?? axes.find((a) => a.dims.length === 2) ?? axes[0];
}

// The setting held dimensions start at: among the selected settings, the one
// at every dimension's default, else the first.
function anchorGroup(exp, v, sel) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const picked = v.groups.filter((g) => inSetting(sel.group, g.key));
  const isDef = (vals) => v.shape.matched.every((n) => decl(n)?.default === undefined || JSON.stringify(vals[n]) === JSON.stringify(decl(n).default));
  const pool = picked.length ? picked : v.groups;
  return pool.find((g) => isDef(exp.configs[g.baseline])) ?? pool[0];
}

// Each invocation of each config, with medians: rows are [{row, role, cfg}],
// role "base" | "variant" | "other".
function strip(inv, bench, items, k, { width }) {
  const pts = items.flatMap((it) => values(inv, bench, it.cfg, k).map((p) => ({ ...p, row: it.row, role: it.role })));
  if (!pts.length) return html`<p class="ov-muted">Not measured.</p>`;
  const ok = pts.filter((p) => p.valid);
  const med = items.map((it) => {
    const xs = ok.filter((p) => p.row === it.row).map((p) => p.x);
    return xs.length ? { row: it.row, role: it.role, x: median(xs) } : null;
  }).filter(Boolean);
  const ROLE = { base: "#777", variant: "#1f5fd1", other: "currentColor" };
  const bad = pts.filter((p) => !p.valid && p.x != null);
  const plot = Plot.plot({
    width, height: items.length * 26 + 50, marginLeft: Math.min(260, 20 + 6.5 * Math.max(...items.map((it) => it.row.length))), marginRight: 20, style: STYLE,
    x: { label: label(k), grid: true, nice: true, ticks: Math.max(3, Math.floor(width / 110)), tickFormat: (x) => fmtAbs(k, x) },
    y: { domain: items.map((it) => it.row), label: null },
    marks: [
      Plot.dot(ok, { x: "x", y: "row", r: 3.5, fill: (p) => ROLE[p.role], fillOpacity: 0.5, title: (p) => `invocation ${p.invocation}: ${fmtAbs(k, p.x)}` }),
      Plot.tickX(med, { x: "x", y: "row", stroke: (p) => ROLE[p.role], strokeWidth: 2.5, title: (p) => `median ${fmtAbs(k, p.x)}` }),
      Plot.dot(bad, { x: "x", y: "row", symbol: "times", r: 4.5, stroke: STATUS.worse, title: (p) => `invocation ${p.invocation}: ${p.x}\nexcluded: ${p.why ?? "not a valid value"}` }),
    ],
  });
  return html`<div>${plot}<div class="ov-foot">Dots: invocations · tick: median${bad.length ? html` · <span style="color:${STATUS.worse}">×</span> ${bad.length} excluded` : ""}</div></div>`;
}

// Measurements of one benchmark along chosen dimensions, the others held at
// chosen values; invocations inline for categories, else for a picked setting.
export function across(exp, inv, bench, v, sel, k, { width, onSetting }) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const axes = axesOf(exp, v);
  if (!axes.length) {
    const c = v.cmps.find((x) => x.variantLabel === sel.variant);
    return strip(inv, bench, [{ row: v.baseLabel, role: "base", cfg: c.baseline }, { row: c.variantLabel, role: "variant", cfg: c.variant }], k, { width });
  }
  const anchor = exp.configs[anchorGroup(exp, v, sel).baseline];
  const st = { axis: defaultAxis(v, axes), held: Object.fromEntries(v.shape.matched.map((n) => [n, anchor[n]])), mode: null, focus: v.groups.some((g) => g.key === sel.group) ? sel.group : null };
  const root = html`<div></div>`;
  const distinct = (n) => [...new Map(v.groups.map((g) => exp.configs[g.baseline][n]).map((x) => [JSON.stringify(x), x])).values()]
    .sort((a, b) => (typeof a === "number" ? a - b : String(a).localeCompare(String(b))));
  const draw = () => {
    const axis = st.axis;
    const mode = st.mode ?? (axis.dims.length === 2 ? "relative" : "absolute");
    const held = v.shape.matched.filter((n) => !axis.dims.includes(n));
    const same = (vals) => held.every((n) => JSON.stringify(vals[n]) === JSON.stringify(st.held[n]));
    const axSel = html`<select>${axes.map((a) => html`<option selected=${a.key === axis.key}>${a.label}</option>`)}</select>`;
    axSel.onchange = () => { st.axis = axes[axSel.selectedIndex]; st.mode = null; draw(); };
    const heldSel = held.map((n) => {
      const s = html`<select>${distinct(n).map((x) => html`<option selected=${JSON.stringify(x) === JSON.stringify(st.held[n])}>${valueLabel(decl(n), x)}</option>`)}</select>`;
      s.onchange = () => { st.held[n] = distinct(n)[s.selectedIndex]; draw(); };
      return html`<label>${dimLabel(decl(n))} ${s}</label>`;
    });
    const modeSel = html`<span class="wl-seg">${["absolute", "relative"].map((x) => {
      const b = html`<button class=${x === mode ? "on" : ""}>${x}</button>`;
      b.onclick = () => { st.mode = x; draw(); };
      return b;
    })}</span>`;
    const controls = html`<div class="ov-controls"><label>Axes ${axSel}</label>${heldSel.length ? html`<span class="ov-muted">held:</span>` : ""}${heldSel}${modeSel}</div>`;
    const body = chart(exp, inv, bench, v, sel, k, axis, mode, same, st, { width, onFocus: (g) => { st.focus = g; draw(); }, onSetting });
    root.replaceChildren(controls, body);
  };
  draw();
  return root;
}

function chart(exp, inv, bench, v, sel, k, axis, mode, same, st, { width, onFocus, onSetting }) {
  const decl = (n) => exp.dimensions.find((d) => d.name === n);
  const variant = sel.variant;
  const cmps = v.cmps.filter((c) => c.variantLabel === variant && same(c.values));
  const med = (cfg) => {
    const xs = values(inv, bench, cfg, k).filter((p) => p.valid).map((p) => p.x);
    return xs.length ? { m: median(xs), lo: Math.min(...xs), hi: Math.max(...xs) } : null;
  };
  const relOf = (b, c) => {
    const s = stat(inv, bench, b, c, k);
    return s.missing ? null : isPoints(k) ? s.d : s.ratio == null ? null : (s.ratio - 1) * 100;
  };
  const why = (b, c) => {
    const ps = [...values(inv, bench, b, k), ...values(inv, bench, c, k)];
    const flagged = ps.filter((p) => p.why);
    if (flagged.length) return `${flagged.length} values excluded (${[...new Set(flagged.map((p) => p.why))].join("; ")})`;
    return ps.length ? "no valid values on one side" : "not measured";
  };
  const fmtRel = (y) => (isPoints(k) ? `${fmtPP(y)} pp` : fmtPct(1 + y / 100));
  const yLabel = mode === "relative" ? (isPoints(k) ? "change (pp)" : "change (%)") : label(k);
  const clickable = (plot, f) => { plot.style.cursor = "pointer"; plot.addEventListener("click", () => plot.value && f(plot.value)); return plot; };
  const groupOf = (c) => v.groups.find((g) => g.key === c.groupKey);
  const focusStrip = () => {
    const c = cmps.find((x) => x.groupKey === st.focus);
    if (!c) return html`<div class="ov-foot">Click a point or cell for its invocations.</div>`;
    const use = sel.group === c.groupKey ? "" : html`<button class="wl-use">use as Setting</button>`;
    if (use) use.onclick = () => onSetting(c.groupKey);
    return html`<div class="wl-focus"><div class="ov-card-t">${c.group || "the only setting"} ${use}</div>${strip(inv, bench, [{ row: v.baseLabel, role: "base", cfg: c.baseline }, { row: variant, role: "variant", cfg: c.variant }], k, { width })}</div>`;
  };
  if (!cmps.length && !axis.over) return html`<p class="ov-muted">No configuration has these values.</p>`;

  if (axis.over) {
    const g = v.groups.find((x) => same(exp.configs[x.baseline]));
    if (!g) return html`<p class="ov-muted">No configuration has these values.</p>`;
    const items = [{ row: v.baseLabel, role: "base", cfg: g.baseline }, ...v.cmps.filter((c) => c.groupKey === g.key).map((c) => ({ row: c.variantLabel, role: c.variantLabel === variant ? "variant" : "other", cfg: c.variant }))];
    if (mode === "absolute") return strip(inv, bench, items, k, { width });
    const pts = items.slice(1).map((it) => ({ ...it, y: relOf(g.baseline, it.cfg) })).filter((p) => p.y != null);
    return Plot.plot({
      width, height: 50 + pts.length * 26, marginLeft: 140, style: STYLE,
      y: { domain: pts.map((p) => p.row), label: null }, x: { label: `${yLabel} vs ${v.baseLabel}`, grid: true, nice: true, zero: true, ticks: Math.max(3, Math.floor(width / 110)) },
      marks: [Plot.ruleX([0]), Plot.barX(pts, { y: "row", x: "y", fill: (p) => (p.y < 0 ? STATUS.better : STATUS.worse), fillOpacity: 0.8 }),
        Plot.tip(pts, Plot.pointerY({ y: "row", x: "y", title: (p) => `${p.row}: ${fmtRel(p.y)}` }))],
    });
  }

  if (axis.dims.length === 1) {
    const d = decl(axis.dims[0]);
    const numeric = d.kind === "numeric";
    const xv = (c) => (numeric ? c.values[d.name] : valueLabel(d, c.values[d.name]));
    if (!numeric && mode === "absolute")
      return strip(inv, bench, cmps.flatMap((c) => [{ row: `${xv(c)} · ${v.baseLabel}`, role: "base", cfg: c.baseline }, { row: `${xv(c)} · ${variant}`, role: "variant", cfg: c.variant }]), k, { width });
    let pts = mode === "relative"
      ? cmps.map((c) => ({ x: xv(c), y: relOf(c.baseline, c.variant), series: `${variant} vs ${v.baseLabel}`, c })).filter((p) => p.y != null)
      : cmps.flatMap((c) => [[v.baseLabel, c.baseline], [variant, c.variant]].map(([s, cfg]) => ({ x: xv(c), series: s, ...(med(cfg) ?? {}), c }))).filter((p) => p.m != null);
    if (!pts.length) return html`<p class="ov-muted">No data.</p>`;
    const yk = mode === "relative" ? "y" : "m";
    if (numeric) pts.sort((a, b) => a.x - b.x);
    const color = { domain: mode === "relative" ? [`${variant} vs ${v.baseLabel}`] : [v.baseLabel, variant], range: mode === "relative" ? ["#1f5fd1"] : ["#777", "#1f5fd1"], legend: mode !== "relative" };
    const plot = Plot.plot({
      width, height: 240, marginLeft: 70, style: STYLE, color,
      x: numeric ? { type: "log", label: dimLabel(d), tickFormat: shortNum, ticks: [...new Set(pts.map((p) => p.x))] } : { type: "point", label: dimLabel(d), padding: 0.6 },
      y: { label: yLabel, grid: true, nice: true, ...(mode === "relative" ? {} : { tickFormat: (y) => fmtAbs(k, y) }) },
      marks: [
        ...(mode === "relative" ? [Plot.ruleY([0], { strokeOpacity: 0.5 })] : [Plot.ruleX(pts, { x: "x", y1: "lo", y2: "hi", stroke: "series", strokeOpacity: 0.4 })]),
        ...(numeric ? [Plot.line(pts, { x: "x", y: yk, stroke: "series" })] : []),
        Plot.dot(pts, { x: "x", y: yk, fill: "series", r: (p) => (p.c.groupKey === st.focus ? 7 : 4.5) }),
        Plot.tip(pts, Plot.pointer({ x: "x", y: yk, title: (p) => `${p.series} · ${numeric ? shortNum(p.x) : p.x}\n${mode === "relative" ? fmtRel(p.y) : fmtAbs(k, p.m)}\nclick for invocations` })),
      ],
    });
    return html`<div>${clickable(plot, (p) => onFocus(p.c.groupKey))}${focusStrip()}</div>`;
  }

  const [dx, dy] = axis.dims.map(decl);
  const xs = [...new Set(cmps.map((c) => c.values[dx.name]))].sort((a, b) => a - b);
  const ys = [...new Set(cmps.map((c) => c.values[dy.name]))].sort((a, b) => a - b);
  const one = mode === "relative";
  const cellW = Math.min(one ? 88 : 68, Math.floor((width / (one ? 1 : 2) - 120) / xs.length));
  const cellH = Math.round(Math.min(40, Math.max(28, cellW * 0.5)));
  const grid = (cells, fill, text, title, gaps = []) => clickable(Plot.plot({
    width: cellW * xs.length + 100, height: ys.length * cellH + 54, marginLeft: 78, marginBottom: 40, padding: 0.06, style: { fontSize: "13px" },
    x: { domain: xs, label: dimLabel(dx), tickFormat: shortNum }, y: { domain: ys, label: dimLabel(dy), tickFormat: shortNum, reverse: true },
    marks: [
      Plot.cell(cells, { x: "x", y: "y", fill, stroke: (c) => (c.c.groupKey === st.focus ? "#1f5fd1" : "none"), strokeWidth: 3 }),
      Plot.cell(gaps, { x: "x", y: "y", fill: "none", stroke: "currentColor", strokeOpacity: 0.35, strokeDasharray: "3 3" }),
      Plot.text(gaps, { x: "x", y: "y", text: () => "–", fillOpacity: 0.5 }),
      Plot.text(cells, { x: "x", y: "y", text, fill: (c) => inkOn(fill(c)), fontSize: cellW >= 60 ? 13 : cellW >= 46 ? 12 : 10, fontWeight: (c) => (c.sat ? 700 : 400) }),
      Plot.tip([...cells, ...gaps], Plot.pointer({ x: "x", y: "y", title: (c) => (c.gap ? `${shortNum(c.x)} / ${shortNum(c.y)}: no valid comparison\n${c.gap}` : title(c)) })),
    ],
  }), (c) => onFocus(c.c.groupKey));
  if (mode === "relative") {
    const all = cmps.map((c) => ({ x: c.values[dx.name], y: c.values[dy.name], change: relOf(c.baseline, c.variant), c }));
    const cells = all.filter((c) => c.change != null);
    const gaps = all.filter((c) => c.change == null).map((c) => ({ ...c, gap: why(c.c.baseline, c.c.variant) }));
    const { color, legend, saturated } = heatScale(cells, { points: isPoints(k) });
    for (const c of cells) c.sat = saturated(c.change);
    const fmt = (c) => heatText(c.change, isPoints(k));
    return html`<div><div class="ov-heat" style="grid-template-columns:max-content;">${grid(cells, color, fmt, (c) => `${shortNum(c.x)} / ${shortNum(c.y)}: ${fmtRel(c.change)}\nclick for invocations`, gaps)}</div>${legend}<div class="ov-foot" style="text-align:center;">dashed: no valid comparison</div>${focusStrip()}</div>`;
  }
  const sides = [[v.baseLabel, (c) => c.baseline], [variant, (c) => c.variant]];
  const cellsOf = (f) => cmps.map((c) => ({ x: c.values[dx.name], y: c.values[dy.name], ...(med(f(c)) ?? {}), c })).filter((c) => c.m != null);
  const gapsOf = (f) => cmps.filter((c) => !med(f(c))).map((c) => ({ x: c.values[dx.name], y: c.values[dy.name], c, gap: values(inv, bench, f(c), k).some((p) => p.why) ? "values excluded as unreliable" : "not measured" }));
  const all = sides.flatMap(([, f]) => cellsOf(f));
  if (!all.length) return html`<p class="ov-muted">No data.</p>`;
  const sc = Plot.scale({ color: { type: "linear", scheme: "blues", domain: [Math.min(...all.map((c) => c.m)), Math.max(...all.map((c) => c.m))] } });
  const legend = Plot.legend({ color: { type: "linear", scheme: "blues", domain: sc.domain, tickFormat: (y) => fmtAbs(k, y) }, width: 280, style: STYLE });
  return html`<div><div class="ov-heat">${sides.map(([s, f]) => html`<div><div class="ov-heat-t">${s}</div>${grid(cellsOf(f), (c) => sc.apply(c.m), (c) => fmtAbs(k, c.m).replace(/ \S+$/, ""), (c) => `${s} · ${shortNum(c.x)} / ${shortNum(c.y)}: ${fmtAbs(k, c.m)}\nclick for invocations`, gapsOf(f))}</div>`)}</div><div class="ov-legend">${legend}<span>shared scale</span></div>${focusStrip()}</div>`;
}

// ---- shared selection in the URL ------------------------------------------------------

export function readURL(m) {
  const p = new URLSearchParams(location.search);
  const vi = Math.max(0, Math.min(m.length - 1, +(p.get("view") ?? 0) || 0));
  const v = m[vi];
  const variant = v.variants.includes(p.get("variant")) ? p.get("variant") : null;
  let group = null;
  try { group = p.get("setting") && v.groups.some((g) => inSetting(p.get("setting"), g.key)) ? p.get("setting") : null; } catch {}
  return { vi, variant, group, bench: p.get("bench"), metric: p.get("metric") };
}

export function query(sel, bench, metric) {
  const p = new URLSearchParams({ view: sel.vi, variant: sel.variant });
  if (sel.group != null) p.set("setting", sel.group);
  if (bench) p.set("bench", bench);
  if (metric) p.set("metric", metric);
  return "?" + p;
}

export const writeURL = (sel, bench, metric) => history.replaceState(null, "", query(sel, bench, metric) + location.hash);
