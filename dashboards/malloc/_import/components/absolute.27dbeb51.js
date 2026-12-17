// Absolute values: one metric's medians per benchmark, with configurations as
// columns. No baseline, ratios or aggregates across benchmarks.

import {html} from "../../_npm/htl@1.0.0/11521f02.js";
import {valueLabel} from "./views.eaaf981b.js";
import {varyingDims, bang} from "./overview.c1a21fe2.js";
import {median, values, unitOf, fmtAbs, metricUnit} from "./stats.2b90d2bd.js";

export const ALL = "all";
const MAX_ALL = 6;
const keyOf = (x) => JSON.stringify(x ?? null);

// Column choices: every configuration when there are few, else one varying dimension.
export function columnChoices(exp) {
  const dims = varyingDims(exp);
  return [...(Object.keys(exp.configs).length <= MAX_ALL ? [ALL] : []), ...dims.map((d) => d.name)];
}

export function defaultColumns(exp) {
  const cs = columnChoices(exp);
  if (cs[0] === ALL) return ALL;
  const over = exp.compare?.[0]?.over?.[0];
  return cs.includes(over) ? over : cs[0];
}

// The values each pinned dimension can take, and the default pin: its
// declared default when present, else the first value.
export function pinChoices(exp, cols) {
  if (cols === ALL) return [];
  return varyingDims(exp).filter((d) => d.name !== cols).map((d) => {
    const vs = [...new Map(Object.values(exp.configs).map((c) => [keyOf(c[d.name]), c[d.name]])).values()];
    const def = vs.some((v) => keyOf(v) === keyOf(d.default)) ? d.default : vs[0];
    return { d, vs, def };
  });
}

// A configuration by what differs from the declared defaults: "+flambda" for a
// boolean turned on, "no X" for one turned off, the value otherwise.
function cfgLabel(exp, id) {
  const parts = varyingDims(exp).flatMap((d) => {
    const v = exp.configs[id][d.name];
    if (d.default !== undefined && keyOf(v) === keyOf(d.default)) return [];
    if (d.kind === "boolean" && v !== undefined) return [v ? `+${d.label ?? d.name}` : `no ${d.label ?? d.name}`];
    return [valueLabel(d, v)];
  });
  return parts.join(" ") || "default";
}

// The columns shown: [{label, cfg}], cfg null when no configuration has those values.
export function columns(exp, cols, pins) {
  const ids = Object.keys(exp.configs);
  if (cols === ALL) return ids.map((id) => ({ label: cfgLabel(exp, id), cfg: id }));
  const d = varyingDims(exp).find((x) => x.name === cols);
  const matches = ids.filter((id) => Object.entries(pins).every(([n, v]) => keyOf(exp.configs[id][n]) === keyOf(v)));
  return d.present.map((v) => ({ label: valueLabel(d, v), cfg: matches.find((id) => keyOf(exp.configs[id][cols]) === keyOf(v)) ?? null }));
}

// One cell: the median of valid invocations, and what was left out.
export function cell(inv, bench, cfg, k) {
  if (cfg == null) return { status: "not_measured", note: "no configuration with these values" };
  const ps = values(inv, bench, cfg, k);
  if (!ps.length) return { status: "not_measured", note: "" };
  const ok = ps.filter((p) => p.valid).map((p) => p.x);
  const bad = ps.filter((p) => !p.valid);
  const reasons = new Map();
  for (const p of bad) {
    const w = p.why ?? "not a valid value";
    reasons.set(w, (reasons.get(w) ?? 0) + 1);
  }
  const note = [...reasons].map(([w, n]) => `${n} invocation${n === 1 ? "" : "s"} excluded (${w})`).join("; ");
  if (!ok.length) return { status: "invalid", note, valid: 0, excluded: bad.length };
  return { status: bad.length ? "partial" : "valid", note, median: median(ok), lo: Math.min(...ok), hi: Math.max(...ok), valid: ok.length, excluded: bad.length };
}

export function table(rows, cols, k, { sort, onSort, onBench, onCell }) {
  const head = html`<tr>${["Benchmark", ...cols.map((c) => c.label)].map((t, i) => {
    const col = i === 0 ? "bench" : i - 1;
    const th = html`<th class=${i ? "ab-num" : "ab-name"}>${t}${sort.col === col ? (sort.dir < 0 ? " ▾" : " ▴") : ""}</th>`;
    th.onclick = () => onSort(col);
    return th;
  })}</tr>`;
  const body = rows.map((r) => {
    const name = html`<td class="ab-name"><span class="ab-bench">${r.benchmark}</span>${bang(r.cells.filter((c) => c.status === "partial").map((c) => c.note))}<div class="ab-suite">${r.suite}</div></td>`;
    name.onclick = () => onBench(r.benchmark);
    return html`<tr>${name}${r.cells.map((c, i) => {
      const tip = c.status === "valid" || c.status === "partial"
        ? `median of ${c.valid} invocation${c.valid === 1 ? "" : "s"}\nrange ${fmtAbs(k, c.lo)} – ${fmtAbs(k, c.hi)}${c.note ? `\n${c.note}` : ""}`
        : c.status === "invalid" ? `no valid invocation\n${c.note}` : c.note || "not measured";
      const td = html`<td class="ab-num" title=${tip}>${c.median != null ? fmtAbs(k, c.median) : html`<span class="ov-muted">–</span>`}${c.status === "partial" || c.status === "invalid" ? html`<span class="ab-bang">!</span>` : ""}</td>`;
      if (cols[i].cfg) td.onclick = () => onCell(r.benchmark, cols[i].cfg);
      return td;
    })}</tr>`;
  });
  return html`<div class="ab-scroll"><table class="ab-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

export function sortRows(rows, sort) {
  const v = (r) => (sort.col === "bench" ? r.benchmark : r.cells[sort.col]?.median);
  return [...rows].sort((a, b) => {
    const x = v(a), y = v(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
  });
}

// The table as CSV, in the contract's canonical unit.
export function csv(exp, rows, cols, k) {
  const dims = varyingDims(exp);
  const q = (s) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  const head = ["benchmark", "suite", ...dims.map((d) => d.name), "config_id", "metric", "unit", "median", "valid_invocations", "excluded_invocations", "status", "note"];
  const unit = unitOf(k) === "ratio" ? "ratio" : metricUnit(k) ?? "";
  const lines = [head.join(",")];
  for (const r of rows)
    r.cells.forEach((c, i) => {
      const id = cols[i].cfg;
      const vals = dims.map((d) => (id ? exp.configs[id][d.name] ?? "" : ""));
      lines.push([r.benchmark, r.suite, ...vals, id ?? "", k, unit, c.median ?? "", c.valid ?? 0, c.excluded ?? 0, c.status, c.note ?? ""].map(q).join(","));
    });
  return lines.join("\n") + "\n";
}

