"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ACTIVITY_STATUSES, beneficiariesText, BENEFICIARY_TYPES, coverage, defaultVulnerableClasses, emptyCounts,
  hasSsl, placesSummary, provinceOf, SSL_BREAKS, SSL_CLASS_LABELS, SSL_COLORS, SSL_CROPS, statusLabel, worstClasses,
  type Activity, type ActivityStatus, type SslCropId, type SslData,
} from "@/lib/activities";
import { fmtDate, fmtNumber, sortIssues, withoutTotals } from "@/lib/format";
import { type CatalogEntry, type Gazetteer, type Layer, type Payload, type ProductType } from "@/lib/types";
import { dateRange, StatusChip } from "./ActivityBits";
import TopNav from "./TopNav";

const ALL = "__all__"; // every month / day of the issue: the highest class an area reaches
const GOOD = "#3d8361";
const BAD = "#c8402b";
const CALM = "#e2e4e1";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAGE_SIZE = 15;

/** Months / days of an issue (one map each); season and %-of-normal maps are left out of "all". */
const periodLayers = (p: Payload) => p.layers.filter((l) => /^(m|d)_/.test(l.id));

const money = (n: number) =>
  n >= 1e9 ? `₱${fmtNumber(n / 1e9, 2)}B` : n >= 1e6 ? `₱${fmtNumber(n / 1e6, 1)}M` : n >= 1e4 ? `₱${fmtNumber(n / 1e3, 0)}K` : `₱${fmtNumber(n, 0)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${fmtNumber(n, 0)} ${n === 1 ? one : many}`;
/** "3 interventions" – the Action Plan calls its activities interventions. */
const nInt = (n: number) => plural(n, "intervention");
const pctOf = (n: number, of: number) => (of ? `${fmtNumber((n / of) * 100, n / of < 0.1 && n > 0 ? 1 : 0)}%` : "–");

// ------------------------------------------------------------ plan components ---

/** The four components of the El Niño Plan of Action, in the plan's order. Colours: the first four slots of the
 * validated categorical palette (adjacent pairs pass the colour-blind checks); anything else folds into Other. */
const COMPONENTS = [
  { id: "I", label: "Water management", full: "I. Water Management", color: "#2a78d6" },
  { id: "II", label: "Production", full: "II. Maximization/Optimization of Production Areas", color: "#eb6834" },
  { id: "III", label: "Consumer access", full: "III. Access of Consumers to Affordable Food Commodities Expanded", color: "#1baf7a" },
  { id: "IV", label: "Cross-cutting", full: "IV. Cross-cutting Activities", color: "#eda100" },
  { id: "other", label: "Other", full: "Other", color: "#898781" },
] as const;
type Component = (typeof COMPONENTS)[number];
const compOf = (category: string | null | undefined): Component => {
  const m = /^\s*(IV|III|II|I)\s*\./i.exec(category ?? "");
  return COMPONENTS.find((c) => c.id === m?.[1].toUpperCase()) ?? COMPONENTS[4];
};

/** Baguio City is its own entry in the plan (and a Benguet municipality on the map): the page treats it as a
 * province of its own everywhere, so places, interventions and money add up the same way. */
const BAGUIO = "BENGUET|BAGUIO";
const planGeo = (g: Gazetteer): Gazetteer => ({
  ...g,
  gazetteer: g.gazetteer.map((t) => (t.area_key === BAGUIO ? { ...t, province: "Baguio City" } : t)),
});
const provinceOrder = (a: string, b: string) =>
  Number(a === "Baguio City") - Number(b === "Baguio City") || a.localeCompare(b);

// ------------------------------------------------------------------ tooltip ---

/** One tooltip for every chart: it follows the pointer, so a mark only says what to show. */
type TipData = { x: number; y: number; title: string; rows: { label: string; value: string; color?: string }[]; note?: string };
const TipContext = createContext<(t: TipData | null) => void>(() => {});
function useTip() {
  const set = useContext(TipContext);
  return {
    show: (e: React.MouseEvent, t: Omit<TipData, "x" | "y">) => set({ ...t, x: e.clientX, y: e.clientY }),
    hide: () => set(null),
  };
}
function Tooltip({ tip }: { tip: TipData | null }) {
  if (!tip) return null;
  const left = Math.min(tip.x + 16, (typeof window !== "undefined" ? window.innerWidth : 1200) - 280);
  return (
    <div className="eap-tip" style={{ left, top: tip.y + 16 }} role="status">
      <strong>{tip.title}</strong>
      {tip.rows.map((r) => (
        <span key={r.label} className="eap-tip-row">
          {r.color && <i style={{ background: r.color }} aria-hidden />}
          <span>{r.label}</span>
          <b>{r.value}</b>
        </span>
      ))}
      {tip.note && <small>{tip.note}</small>}
    </div>
  );
}

function ComponentKey({ ids }: { ids?: string[] }) {
  return (
    <ul className="eap-key eap-comp-key">
      {COMPONENTS.filter((c) => (ids ? ids.includes(c.id) : c.id !== "other")).map((c) => (
        <li key={c.id}><i style={{ background: c.color }} /> {c.label}</li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- charts ---

/** Rows of label, bar and number; a row is a filter. */
function BarList({ items, active, onPick }: {
  items: { id: string; label: string; value: number; color: string }[];
  active: string[];
  onPick: (id: string) => void;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="eap-bars">
      {items.map((i) => (
        <li key={i.id} className={active.length && !active.includes(i.id) ? "dim" : ""}>
          <button onClick={() => onPick(i.id)} aria-pressed={active.includes(i.id)}>
            <span>{i.label}</span>
            <span className="eap-bar"><i style={{ width: `${(i.value / max) * 100}%`, background: i.color }} /></span>
            <b>{fmtNumber(i.value, 0)}</b>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The municipalities at risk by name, per province; red = no intervention yet. */
function RiskTable({ rows, names, onPick, onProvince, picked }: {
  rows: { province: string; keys: string[]; gaps: Set<string> }[];
  names: Map<string, { name: string }>;
  onPick: (key: string) => void;
  onProvince: (p: string) => void;
  picked: string;
}) {
  return (
    <table className="eap-risk">
      <thead>
        <tr><th>Province</th><th>At risk</th><th className="num">With an intervention</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.province} className={picked && picked !== r.province ? "dim" : ""}>
            <th scope="row">
              <button className="eap-text" onClick={() => onProvince(r.province)} aria-pressed={picked === r.province}>{r.province}</button>
            </th>
            <td>
              {r.keys.length === 0 ? <span className="eap-muted">None</span> : r.keys.map((k, i) => (
                <span key={k}>
                  <button className={`eap-text${r.gaps.has(k) ? " gap" : ""}`} onClick={() => onPick(k)}>{names.get(k)?.name}</button>
                  {i < r.keys.length - 1 ? ", " : ""}
                </span>
              ))}
            </td>
            <td className="num">{r.keys.length ? `${r.keys.length - r.gaps.size} of ${r.keys.length}` : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Money of the plan per province: one total per component, the number of interventions and those without a cost. */
export interface ProvinceMoney {
  province: string;
  total: number;
  byComp: Record<string, number>; // component id → PHP
  countByComp: Record<string, number>;
  count: number;
  noCost: number;
}

/** Pesos in millions with one decimal, so a column of amounts lines up. */
const millions = (n: number) =>
  n > 0 && n < 5e4 ? "<0.1" : (n / 1e6).toLocaleString("en-PH", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** The plan's budget: one row per province with its total, a bar split by component, and each component's amount.
 * A province or a component heading filters the page. */
function BudgetTable({ rows, picked, onPick, comp, onComp }: {
  rows: ProvinceMoney[];
  picked: string;
  onPick: (p: string) => void;
  comp: string;
  onComp: (id: string) => void;
}) {
  const tip = useTip();
  const comps = COMPONENTS.filter((c) => c.id !== "other" || rows.some((r) => r.byComp.other));
  const sorted = [...rows].sort((a, b) => b.total - a.total || provinceOrder(a.province, b.province));
  const max = Math.max(1, ...rows.map((r) => r.total));
  const colTotal = (id: string) => rows.reduce((s, r) => s + (r.byComp[id] ?? 0), 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const exact = (n: number) => `₱${fmtNumber(n, 0)}`;
  return (
    <div className="eap-scroll">
      <table className="eap-budget">
        <thead>
          <tr>
            <th>Province</th>
            <th className="num">Total, ₱ million</th>
            <th className="eap-budget-bar"><span className="sr-only">Split by component</span></th>
            {comps.map((c) => (
              <th key={c.id} className={`num${comp && comp !== c.id ? " dim" : ""}`}>
                <button className="eap-text" onClick={() => onComp(c.id)} aria-pressed={comp === c.id} title={c.full}>
                  <i style={{ background: c.color }} aria-hidden />{c.label}
                </button>
              </th>
            ))}
            <th className="num">Interventions</th>
            <th className="num">No cost given</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.province} className={picked && picked !== r.province ? "dim" : ""}>
              <th scope="row">
                <button className="eap-text" onClick={() => onPick(r.province)} aria-pressed={picked === r.province}>{r.province}</button>
              </th>
              <td className="num total" title={exact(r.total)}>{r.total ? millions(r.total) : "–"}</td>
              <td className="eap-budget-bar">
                <span className="eap-split">
                  {comps.map((c) => {
                    const v = r.byComp[c.id] ?? 0;
                    return v ? (
                      <i key={c.id} style={{ width: `${(v / max) * 100}%`, background: c.color }}
                        onMouseMove={(e) => tip.show(e, {
                          title: `${r.province}: ${c.label}`,
                          rows: [{ label: "Budget", value: exact(v) }, { label: "Share of the province", value: pctOf(v, r.total) },
                            { label: "Interventions", value: fmtNumber(r.countByComp[c.id] ?? 0, 0) }],
                        })}
                        onMouseLeave={tip.hide} />
                    ) : null;
                  })}
                </span>
              </td>
              {comps.map((c) => {
                const v = r.byComp[c.id] ?? 0;
                return <td key={c.id} className="num" title={v ? exact(v) : undefined}>{v ? millions(v) : "–"}</td>;
              })}
              <td className="num">{fmtNumber(r.count, 0)}</td>
              <td className="num">{r.noCost ? fmtNumber(r.noCost, 0) : "–"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Cordillera</th>
            <td className="num total" title={exact(total)}>{millions(total)}</td>
            <td className="eap-budget-bar" />
            {comps.map((c) => (
              <td key={c.id} className="num" title={exact(colTotal(c.id))}>
                {millions(colTotal(c.id))}<small>{pctOf(colTotal(c.id), total)}</small>
              </td>
            ))}
            <td className="num">{fmtNumber(rows.reduce((s, r) => s + r.count, 0), 0)}</td>
            <td className="num">{fmtNumber(rows.reduce((s, r) => s + r.noCost, 0), 0)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** The offices and LGUs with the largest budget; a row filters by that office. */
function TopOffices({ rows, active, onPick }: {
  rows: { key: string; office: string; province: string; budget: number; count: number }[];
  active: string;
  onPick: (key: string) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.budget));
  if (!rows.length) return <p className="eap-empty">No budget recorded yet.</p>;
  return (
    <table className="eap-offices">
      <thead>
        <tr><th>Office or LGU</th><th className="num">Interventions</th><th className="num">₱ million</th><th className="eap-offices-bar" /></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={active && active !== r.key ? "dim" : ""}>
            <th scope="row">
              <button className="eap-text" onClick={() => onPick(active === r.key ? "" : r.key)} aria-pressed={active === r.key}>{r.office}</button>
              {r.office !== r.province && <small>{r.province}</small>}
            </th>
            <td className="num">{fmtNumber(r.count, 0)}</td>
            <td className="num total" title={`₱${fmtNumber(r.budget, 0)}`}>{millions(r.budget)}</td>
            <td className="eap-offices-bar"><span className="eap-bar"><i style={{ width: `${(r.budget / max) * 100}%` }} /></span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Interventions per month of their start date (read from the plan's timeline), stacked by component. */
function MonthChart({ acts }: { acts: Activity[] }) {
  const tip = useTip();
  const dated = acts.filter((a) => a.start_date);
  if (!dated.length) return <p className="eap-empty">No readable timeline.</p>;
  const keys = [...new Set(dated.map((a) => a.start_date!.slice(0, 7)))].sort();
  const months: string[] = [];
  let [y, m] = keys[0].split("-").map(Number);
  const last = keys[keys.length - 1];
  while (`${y}-${String(m).padStart(2, "0")}` <= last && months.length < 24) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  const by = new Map(months.map((k) => [k, {} as Record<string, number>]));
  for (const a of dated) {
    const c = by.get(a.start_date!.slice(0, 7));
    if (c) c[compOf(a.category).id] = (c[compOf(a.category).id] ?? 0) + 1;
  }
  const tot = (c: Record<string, number>) => Object.values(c).reduce((s, x) => s + x, 0);
  const max = Math.max(1, ...[...by.values()].map(tot));
  const now = new Date().toISOString().slice(0, 7);
  const used = COMPONENTS.filter((c) => [...by.values()].some((x) => x[c.id]));
  return (
    <>
      <div className="eap-cols" role="img" aria-label="Interventions by the month they start">
        {months.map((k) => {
          const c = by.get(k)!;
          const [yy, mm] = k.split("-").map(Number);
          return (
            <div key={k} className={`eap-col${k === now ? " now" : ""}`}
              onMouseMove={(e) => tot(c) && tip.show(e, {
                title: `${calendarMonth(mm)} ${yy}`,
                rows: [...used.filter((x) => c[x.id]).map((x) => ({ label: x.label, value: fmtNumber(c[x.id], 0), color: x.color })),
                  { label: "Total", value: fmtNumber(tot(c), 0) }],
              })}
              onMouseLeave={tip.hide}>
              <span className="eap-col-n">{tot(c) || ""}</span>
              <span className="eap-col-area">
                <span className="eap-col-bar" style={{ height: `${(tot(c) / max) * 100}%` }}>
                  {used.map((s) => (c[s.id] ? <span key={s.id} style={{ flexGrow: c[s.id], background: s.color }} /> : null))}
                </span>
              </span>
              <span className={`eap-col-lab${mm % 4 === 1 ? " keep" : ""}`}>
                {MONTHS[mm - 1]}
                {(mm === 1 || k === months[0]) && <small>{yy}</small>}
              </span>
            </div>
          );
        })}
      </div>
      <ComponentKey ids={used.map((c) => c.id)} />
    </>
  );
}
const calendarMonth = (m: number) =>
  ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1];

function ClassDot({ label, color }: { label: string; color: string }) {
  return (
    <span className="eap-class">
      <i style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

/** One intervention: status, title, facts, other places, remarks. */
/** "50 set", "12 units", or "" – the quantity with what one unit is. */
const qtyText = (a: Activity) =>
  a.units == null ? "" : `${fmtNumber(a.units, a.units % 1 ? 2 : 0)} ${a.unit_name ?? (a.units === 1 ? "unit" : "units")}`;

function CompTag({ category }: { category: string | null }) {
  const c = compOf(category);
  return (
    <span className="eap-comp" title={c.id === "other" ? category ?? "" : c.full}>
      <i style={{ background: c.color }} aria-hidden />{c.id === "other" ? category || "Other" : c.label}
    </span>
  );
}

function ActivityItem({ a, here, geo, showStatus }: { a: Activity; here?: string; geo: Gazetteer; showStatus: boolean }) {
  return (
    <li className={showStatus ? "" : "no-status"}>
      {showStatus && <StatusChip status={a.status} />}
      <div>
        <div className="eap-item-head">
          <strong>{a.title}</strong>
          <b className={a.budget != null ? "" : "none"}>{a.budget != null ? `₱${fmtNumber(a.budget, 0)}` : "No cost given"}</b>
        </div>
        <div className="eap-meta">
          <CompTag category={a.category} />
          {[a.office, qtyText(a), a.timeline || dateRange(a), a.fund_source && `Fund: ${a.fund_source}`,
            a.beneficiary_type ? null : beneficiariesText(a.beneficiaries, a.beneficiary_type)]
            .filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}
        </div>
        {a.area_keys.length > 1 && (
          <div className="eap-also">
            {here ? "Also in " : "In "}{placesSummary(a.area_keys.filter((x) => x !== here), geo.gazetteer, 4)}
          </div>
        )}
        {a.remarks && <div className="eap-remarks">{a.remarks}</div>}
      </div>
    </li>
  );
}

// ------------------------------------------------------------ coverage map ---

/** What the map is coloured by: coverage (at risk with / without an activity), a total per municipality, or the
 * self-sufficiency loss of rice / corn per province (SSL, from the activities workbook). */
/** One municipality's part of the cost: an intervention in several places is split evenly between them. */
const costShare = (a: Activity) => (a.budget ?? 0) / Math.max(1, a.area_keys.length);

type Measure = "coverage" | "units" | "beneficiaries" | "budget" | "ssl";
const MEASURES: { id: Measure; label: string }[] = [
  { id: "coverage", label: "Intervention coverage" },
  { id: "units", label: "Units delivered" },
  { id: "beneficiaries", label: "Beneficiaries" },
  { id: "budget", label: "Budget" },
  { id: "ssl", label: "Self-sufficiency (SSL)" },
];
const pctText = (n: number | null | undefined, d = 1) => (n == null ? "–" : `${fmtNumber(n, d)}%`);
const SHADES = ["#d7eedb", "#a6d8ae", "#6cbf7a", "#2e9447", "#0b6237"];
const NONE = "#f1f3f2";

export interface Shade {
  label: string; // e.g. "Units delivered"
  values: Map<string, number>;
  breaks: number[]; // upper bound of each class
  fmt: (n: number) => string;
  whole: boolean; // whole numbers: classes read "1–3", "4–7"
  colors?: string[]; // own palette (one per class) instead of the green one
  noneLabel?: string; // legend text for areas without a value (default "None")
  noGaps?: boolean; // do not outline the at-risk places without an activity (the map is about something else)
  classNames?: string[]; // own legend text per class
  tip?: (areaKey: string) => string | null; // hover text instead of "label: value"
}

/** Up to five classes from the quantiles of the values above 0, rounded to readable numbers. */
function makeBreaks(values: number[], whole: boolean): number[] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [];
  const nice = (x: number) => {
    if (whole && x < 10) return Math.ceil(x);
    const p = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1);
    return Math.ceil(x / p) * p;
  };
  const out: number[] = [];
  for (let i = 1; i <= 5; i++) {
    const b = nice(v[Math.min(v.length - 1, Math.ceil((i / 5) * v.length) - 1)]);
    if (!out.length || b > out[out.length - 1]) out.push(b);
  }
  return out;
}
const shadeOf = (sh: Shade, v: number | undefined) => {
  if (v === undefined || (!sh.colors && !(v > 0))) return NONE;
  const i = sh.breaks.findIndex((b) => v <= b);
  const k = i < 0 ? sh.breaks.length - 1 : i;
  if (sh.colors) return sh.colors[Math.min(k, sh.colors.length - 1)];
  // spread the classes over the palette when there are fewer than five
  return SHADES[sh.breaks.length === 1 ? SHADES.length - 1 : Math.round((k / (sh.breaks.length - 1)) * (SHADES.length - 1))];
};
const classLabels = (sh: Shade) =>
  sh.breaks.map((b, i) => {
    if (i === 0) return sh.whole && b === 1 ? sh.fmt(1) : `up to ${sh.fmt(b)}`;
    const lo = sh.breaks[i - 1];
    if (b === Infinity) return `over ${sh.fmt(lo)}`;
    return sh.whole ? (lo + 1 === b ? sh.fmt(b) : `${sh.fmt(lo + 1)}–${sh.fmt(b)}`) : `${sh.fmt(lo)}–${sh.fmt(b)}`;
  });

type Geo = { type: string; features: { properties: Record<string, any>; geometry: { type: string; coordinates: any } }[] };
type MapState = Record<string, "ok" | "bad" | "calm">;

/** CAR municipalities as SVG: green = at risk with an activity, red = at risk without, grey = not at risk. Zooms to a
 * province; the selected place is outlined. */
function CoverageMap({ state, names, onPick, selected, province, counts, shade }: {
  state: MapState;
  names: Map<string, { name: string; province: string }>;
  onPick: (k: string) => void;
  selected: string | null;
  province: string;
  counts: Map<string, number>;
  shade?: Shade | null; // colour by a total per municipality instead of coverage
}) {
  const [geo, setGeo] = useState<{ muni: Geo; prov: Geo } | null>(null);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    Promise.all([fetch("/geo/municipalities.geojson").then((r) => r.json()), fetch("/geo/provinces.geojson").then((r) => r.json())])
      .then(([muni, prov]) => setGeo({ muni, prov }))
      .catch(() => setGeo(null));
  }, []);
  const view = useMemo(() => {
    if (!geo) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const rings = (g: Geo["features"][0]["geometry"]): number[][][] => (g.type === "Polygon" ? g.coordinates : g.coordinates.flat());
    for (const f of geo.muni.features) for (const ring of rings(f.geometry)) for (const [x, y] of ring) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const k = Math.cos(((y0 + y1) / 2) * (Math.PI / 180));
    const W = 1000;
    const s = W / ((x1 - x0) * k);
    const H = (y1 - y0) * s;
    const px = (x: number) => (x - x0) * k * s;
    const py = (y: number) => (y1 - y) * s;
    // minSize drops slivers between neighbouring outlines, which would show as specks
    const path = (g: Geo["features"][0]["geometry"], minSize = 0) =>
      rings(g).filter((ring) => {
        const xs = ring.map(([x]) => px(x));
        return Math.max(...xs) - Math.min(...xs) >= minSize;
      }).map((ring) => "M" + ring.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join("L") + "Z").join("");
    const bounds = (g: Geo["features"][0]["geometry"]) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const ring of rings(g)) for (const [x, y] of ring) {
        a = Math.min(a, px(x)); c = Math.max(c, px(x)); b = Math.min(b, py(y)); d = Math.max(d, py(y));
      }
      return [a, b, c, d];
    };
    return {
      W, H,
      muni: geo.muni.features.map((f) => ({ key: f.properties.area_key as string, d: path(f.geometry), b: bounds(f.geometry) })),
      prov: geo.prov.features.map((f, i) => ({ key: String(i), d: path(f.geometry, 25) })),
    };
  }, [geo]);
  if (!view) return <div className="eap-map-loading">Loading map…</div>;
  // zoom to the province (with a margin), else the whole region
  let vb = `-6 -6 ${view.W + 12} ${view.H + 12}`;
  if (province) {
    const bs = view.muni.filter((m) => names.get(m.key)?.province === province).map((m) => m.b);
    if (bs.length) {
      const a = Math.min(...bs.map((b) => b[0])), b = Math.min(...bs.map((x) => x[1]));
      const c = Math.max(...bs.map((x) => x[2])), d = Math.max(...bs.map((x) => x[3]));
      const pad = Math.max(c - a, d - b) * 0.08;
      vb = `${a - pad} ${b - pad} ${c - a + 2 * pad} ${d - b + 2 * pad}`;
    }
  }
  const h = hover ? names.get(hover.key) : null;
  const fill = (k: string) =>
    shade ? shadeOf(shade, shade.values.get(k)) : state[k] === "ok" ? GOOD : state[k] === "bad" ? BAD : CALM;
  const order = [...view.muni].sort((a, b) => Number(a.key === selected) - Number(b.key === selected));
  return (
    <div className="eap-map" ref={box} onMouseLeave={() => setHover(null)}>
      <svg viewBox={vb} role="img" aria-label="Map of the municipalities: green with an intervention, red needs attention">
        {order.map((m) => {
          const other = province && names.get(m.key)?.province !== province;
          return (
            <path key={m.key} d={m.d} fill={fill(m.key)}
              className={`eap-map-area${hover?.key === m.key ? " hover" : ""}${selected === m.key ? " sel" : ""}${other ? " other" : ""}${shade && !shade.noGaps && state[m.key] === "bad" ? " gap" : ""}`}
              onMouseMove={(e) => {
                const r = box.current?.getBoundingClientRect();
                if (r) setHover({ key: m.key, x: e.clientX - r.left, y: e.clientY - r.top });
              }}
              onClick={() => onPick(m.key)} tabIndex={0} role="button" aria-label={names.get(m.key)?.name}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onPick(m.key))} />
          );
        })}
        {view.prov.map((p) => <path key={p.key} d={p.d} className="eap-map-prov" />)}
      </svg>
      {h && hover && (
        <div className="eap-map-tip on" style={{ left: Math.min(hover.x + 14, (box.current?.clientWidth ?? 400) - 210), top: hover.y + 14 }} aria-hidden>
          <strong>{h.name}</strong> <span>{h.province}</span>
          <em className={state[hover.key] ?? "calm"}>
            {state[hover.key] === "ok" ? "At risk, has an intervention" : state[hover.key] === "bad" ? "At risk, no intervention yet" : "Not at risk"}
          </em>
          {shade && (
            <b className="eap-map-tip-v">
              {shade.tip ? shade.tip(hover.key) ?? "No data" : `${shade.label}: ${shade.fmt(shade.values.get(hover.key) ?? 0)}`}
            </b>
          )}
          <span>{nInt(counts.get(hover.key) ?? 0)}</span>
        </div>
      )}
      {shade ? (
        <ul className="eap-key">
          <li className="eap-key-title">{shade.label}:</li>
          <li><i style={{ background: NONE, border: "1px solid #d5dbd7" }} /> {shade.noneLabel ?? "None"}</li>
          {(shade.classNames ?? classLabels(shade)).map((l, i) => (
            <li key={l}><i style={{ background: shade.colors?.[i] ?? shadeOf(shade, shade.breaks[i]) }} /> {l}</li>
          ))}
          {!shade.noGaps && <li><i className="eap-key-gap" /> At risk, no intervention yet</li>}
        </ul>
      ) : (
        <ul className="eap-key">
          <li><i style={{ background: GOOD }} /> At risk, has an intervention</li>
          <li><i style={{ background: BAD }} /> At risk, no intervention yet</li>
          <li><i style={{ background: CALM }} /> Not at risk</li>
        </ul>
      )}
    </div>
  );
}

/** Side panel of the SSL map: provinces from the least to the most self-sufficient, with the projected loss when the
 * file has it. */
function SslPanel({ crop, data, picked, onPick }: {
  crop: string;
  data: NonNullable<SslData["crops"]["rice"]>;
  picked: string;
  onPick: (province: string) => void;
}) {
  const rows = Object.values(data.provinces).sort((a, b) => (a.ssl ?? Infinity) - (b.ssl ?? Infinity));
  const max = Math.max(150, ...rows.map((r) => r.ssl ?? 0));
  const color = (v: number) => SSL_COLORS[Math.max(0, SSL_BREAKS.findIndex((b) => v <= b))];
  const short = rows.filter((r) => r.ssl != null && r.ssl < 100).length;
  return (
    <>
      <h3>{crop} self-sufficiency</h3>
      <p className="eap-sub">
        {short ? `${short} of ${rows.length} provinces produce less ${crop.toLowerCase()} than they consume.` : "Every province produces what it consumes."}
      </p>
      <ul className="eap-ssl">
        {rows.map((r) => (
          <li key={r.label} className={picked && picked !== r.label ? "dim" : ""}>
            <button onClick={() => onPick(r.label)} aria-pressed={picked === r.label}>
              <span className="eap-ssl-name">{r.label}</span>
              <b className="eap-ssl-v">{r.ssl == null ? "no data" : pctText(r.ssl)}</b>
              <span className="eap-ssl-track" title="The line marks 100%">
                {r.ssl != null && <span style={{ width: `${(Math.max(0, r.ssl) / max) * 100}%`, background: color(r.ssl) }} />}
                <i style={{ left: `${(100 / max) * 100}%` }} aria-hidden />
              </span>
              <small className="eap-ssl-sub">
                {r.ssl == null ? "" : r.ssl >= 100 ? <em className="ok">self-sufficient</em> : <em>deficit</em>}
                {r.final_ssl != null && r.ssl != null && (
                  <> · after the projected loss {pctText(r.final_ssl)}{r.ssl >= 100 && r.final_ssl < 100 ? " (falls below 100%)" : ""}</>
                )}
                {r.standing_ha != null && r.standing_ha > 0 && ` · ${fmtNumber(r.standing_ha, 0)} ha standing`}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <p className="eap-note">SSL {data.ssl_year || ""} from the action-plan workbook
        {data.standing_as_of ? `; standing crop as of ${data.standing_as_of}` : ""}. The line in each bar marks 100%.</p>
    </>
  );
}

// ------------------------------------------------------------ table & CSV ---

type SortKey = "title" | "province" | "component" | "places" | "status" | "units" | "budget" | "office" | "start_date";
const STATUS_ORDER = Object.fromEntries(ACTIVITY_STATUSES.map((s, i) => [s.id, i]));

function csvOf(rows: Activity[], geo: Gazetteer, planProv: (a: Activity) => string): string {
  const name = new Map(geo.gazetteer.map((g) => [g.area_key, `${g.name} (${g.province})`]));
  const head = ["Province", "Component", "Office / LGU", "Intervention", "Qty", "Unit", "Places", "Fund source", "Timeline",
    "Start date", "End date", "Budget (PHP)", "Status", "Beneficiary type", "Beneficiaries", "Remarks", "Source ref."];
  const q = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((a) => [planProv(a), a.category, a.office, a.title, a.units, a.unit_name,
    a.area_keys.map((k) => name.get(k) ?? k).join("; "), a.fund_source, a.timeline, a.start_date, a.end_date, a.budget,
    statusLabel(a.status), BENEFICIARY_TYPES.find((b) => b.id === a.beneficiary_type)?.label, a.beneficiaries, a.remarks,
    a.source_ref].map(q).join(","));
  return "﻿" + [head.join(","), ...lines].join("\n");
}

function ActivitiesTable({ rows, geo, planProv, showStatus }: {
  rows: Activity[];
  geo: Gazetteer;
  planProv: (a: Activity) => string;
  showStatus: boolean;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "budget", dir: -1 });
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [rows, sort]);
  const sorted = useMemo(() => {
    const val = (a: Activity): string | number => {
      switch (sort.key) {
        case "province": return planProv(a);
        case "component": return compOf(a.category).full;
        case "places": return placesSummary(a.area_keys, geo.gazetteer, 1);
        case "status": return STATUS_ORDER[a.status];
        case "units": return a.units ?? -1;
        case "budget": return a.budget ?? -1;
        case "office": return a.office ?? "";
        case "start_date": return a.start_date ?? "9999";
        default: return a.title;
      }
    };
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir
        || a.title.localeCompare(b.title);
    });
  }, [rows, sort, geo, planProv]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const shown = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const th = (key: SortKey, label: string, num = false) => (
    <th className={num ? "num" : ""} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : num ? -1 : 1 }))}>
        {label}<span className="eap-sort" aria-hidden>{sort.key === key ? (sort.dir === 1 ? "↑" : "↓") : ""}</span>
      </button>
    </th>
  );
  if (!rows.length) return <p className="eap-empty">No intervention matches the filters.</p>;
  return (
    <>
      <div className="eap-table-wrap">
        <table className="eap-table">
          <thead>
            <tr>
              {th("title", "Intervention")}
              {th("province", "Province")}
              {th("component", "Component")}
              {th("units", "Qty", true)}
              {th("budget", "Budget", true)}
              {th("places", "Places")}
              {th("start_date", "Timeline")}
              {showStatus && th("status", "Status")}
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td className="eap-td-title">
                  <strong>{a.title}</strong>
                  <small>{[a.office, a.fund_source && `Fund: ${a.fund_source}`].filter(Boolean).join(" · ")}</small>
                </td>
                <td className="nowrap">{planProv(a)}</td>
                <td><CompTag category={a.category} /></td>
                <td className="num">{qtyText(a) || "–"}</td>
                <td className="num">{a.budget != null ? `₱${fmtNumber(a.budget, 0)}` : <span className="eap-muted">no cost</span>}</td>
                <td>{placesSummary(a.area_keys, geo.gazetteer, 2)}{a.area_keys.length > 1 && <small>{a.area_keys.length} municipalities</small>}</td>
                <td>{a.timeline || dateRange(a) || "–"}</td>
                {showStatus && <td><StatusChip status={a.status} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="eap-pager">
        <span>{sorted.length > PAGE_SIZE ? `${page * PAGE_SIZE + 1}–${Math.min(sorted.length, (page + 1) * PAGE_SIZE)} of ` : ""}{nInt(sorted.length)}</span>
        {pages > 1 && (
          <span className="eap-pager-btns">
            <button disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
            <span>Page {page + 1} of {pages}</span>
            <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
          </span>
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ page ---

type View = "risk" | "gaps" | "covered" | "all";
type Tab = "places" | "activities";

function SectionHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="eap-section-head">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </header>
  );
}

export default function ActivitiesDashboard({ geo: geoRaw }: { geo: Gazetteer }) {
  const geo = useMemo(() => planGeo(geoRaw), [geoRaw]);
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  const [acts, setActs] = useState<Activity[] | null>(null);
  const type: ProductType = "envi"; // the El Niño Action Plan follows the El Niño Vulnerability Index only
  const [productId, setProductId] = useState<string | null>(null);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [layerId, setLayerId] = useState<string | null>(null);
  const [classes, setClasses] = useState<string[] | null>(null);
  // filters: they apply to the whole page
  const [prov, setProv] = useState("");
  const [statuses, setStatuses] = useState<ActivityStatus[]>([]);
  const [category, setCategory] = useState(""); // a component id (I … IV, other)
  const [office, setOffice] = useState(""); // "province::office"
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>("risk");
  const [tab, setTab] = useState<Tab>("activities");
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [measure, setMeasure] = useState<Measure>("coverage");
  const [item, setItem] = useState(""); // units: one item (activity title), or all
  const [ssl, setSsl] = useState<SslData | null>(null); // rice / corn self-sufficiency per province
  const [sslCrop, setSslCrop] = useState<SslCropId>("rice");
  const [openProvs, setOpenProvs] = useState<string[]>([]); // provinces opened in the place list
  const [help, setHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tip, setTip] = useState<TipData | null>(null);
  const listRef = useRef<HTMLElement>(null);

  useEffect(() => {
    fetch("/api/public/catalog")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Catalog: HTTP ${r.status}`))))
      .then((d) => setCatalog(d.products))
      .catch((e) => setError(String(e.message ?? e)));
    fetch("/api/public/activities")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Interventions: HTTP ${r.status}`))))
      .then((d) => {
        setActs(d.activities);
        setSsl(d.ssl ?? null);
      })
      .catch((e) => setError(String(e.message ?? e)));
  }, []);

  const issues = useMemo(() => sortIssues((catalog ?? []).filter((p) => p.type === type)), [catalog, type]);
  const entry = issues.find((p) => p.id === productId) ?? issues[0];

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    setPayload(null);
    fetch(`/api/public/products/${encodeURIComponent(entry.id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Map: HTTP ${r.status}`))))
      .then((p: Payload) => {
        if (cancelled) return;
        const pl = withoutTotals({ ...p, id: entry.id });
        setPayload(pl);
        setLayerId(pl.layers[0]?.id ?? null);   // the whole-season ENVI
        setClasses(null);
      })
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [entry?.id]);

  const layers: Layer[] = useMemo(() => {
    if (!payload) return [];
    if (layerId === ALL) return periodLayers(payload);
    const l = payload.layers.find((x) => x.id === layerId) ?? payload.layers[0];
    return l ? [l] : [];
  }, [payload, layerId]);
  const legend = layers[0]?.legend;
  const chosen = classes ?? (layers[0] ? defaultVulnerableClasses(layers[0]) : []);
  const chosenKey = chosen.join("|");
  const byArea = useMemo(() => worstClasses(layers), [layers]);
  const byKey = useMemo(() => new Map(geo.gazetteer.map((g) => [g.area_key, g])), [geo]);
  const className = (c: string) => legend?.classes.find((x) => x.label === c)?.desc ?? c;
  const inProv = (k: string) => !prov || byKey.get(k)?.province === prov;

  // the plan's province of an intervention (older rows without one: the province of most of its places)
  const planProv = useMemo(() => {
    const cache = new Map<string, string>();
    return (a: Activity) => {
      if (a.province) return a.province;
      let p = cache.get(a.id);
      if (!p) {
        const n = new Map<string, number>();
        for (const k of a.area_keys) {
          const x = byKey.get(k)?.province ?? "";
          n.set(x, (n.get(x) ?? 0) + 1);
        }
        p = [...n.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
        cache.set(a.id, p);
      }
      return p;
    };
  }, [byKey]);
  const officeKey = (a: Activity) => `${planProv(a)}::${a.office || "Not given"}`;

  const allActs = useMemo(() => acts ?? [], [acts]);
  const provinces = useMemo(
    () => [...new Set([...geo.gazetteer.map((g) => g.province), ...allActs.map(planProv)].filter(Boolean))].sort(provinceOrder),
    [geo, allActs, planProv],
  );
  const multiStatus = useMemo(() => new Set(allActs.map((a) => a.status)).size > 1, [allActs]);
  // after the status / component / office filters – every province (so they compare); `scoped` is in the province
  const relevant = useMemo(
    () => allActs.filter((a) => (!statuses.length || statuses.includes(a.status)) && (!category || compOf(a.category).id === category)
      && (!office || officeKey(a) === office)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allActs, statuses, category, office, planProv],
  );
  const scoped = useMemo(() => (prov ? relevant.filter((a) => planProv(a) === prov) : relevant), [relevant, prov, planProv]);
  const compsAll = useMemo(() => COMPONENTS.filter((c) => allActs.some((a) => compOf(a.category).id === c.id)), [allActs]);
  const officesAll = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const a of allActs) {
      const p = planProv(a);
      if (!m.has(p)) m.set(p, new Set());
      m.get(p)!.add(a.office || "Not given");
    }
    return [...m.entries()].sort((a, b) => provinceOrder(a[0], b[0])).map(([p, s]) => [p, [...s].sort()] as const);
  }, [allActs, planProv]);

  const classCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const [k, v] of Object.entries(byArea)) if (inProv(k)) c[v.class] = (c[v.class] ?? 0) + 1;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byArea, prov, byKey]);
  // every at-risk municipality in CAR (the map and the province chart), and those of the chosen province
  const allRisk = useMemo(
    () => Object.entries(byArea).filter(([, v]) => chosen.includes(v.class)).map(([k]) => k),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byArea, chosenKey],
  );
  const vulnerable = useMemo(
    () =>
      allRisk
        .filter(inProv)
        .sort((a, b) => byArea[b].rank - byArea[a].rank || (byKey.get(a)?.name ?? "").localeCompare(byKey.get(b)?.name ?? "")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allRisk, prov, byKey, byArea],
  );
  const cov = useMemo(() => coverage(vulnerable, relevant), [vulnerable, relevant]);
  const actsByArea = useMemo(() => {
    const m = new Map<string, Activity[]>();
    for (const a of relevant) for (const k of a.area_keys) m.set(k, [...(m.get(k) ?? []), a]);
    return m;
  }, [relevant]);
  // totals per municipality for the map (an intervention in several places is shared evenly between them)
  const items = useMemo(() => [...new Set(relevant.filter((a) => a.units != null).map((a) => a.title))].sort(), [relevant]);
  const sslNow = measure === "ssl" ? ssl?.crops[sslCrop] ?? null : null;
  const cropLabel = SSL_CROPS.find((c) => c.id === sslCrop)?.label ?? "Rice";
  const shade: Shade | null = useMemo(() => {
    if (measure === "coverage") return null;
    if (measure === "ssl") {
      // every municipality takes its province's value: the figures are provincial
      const values = new Map<string, number>();
      for (const g of geo.gazetteer) {
        const v = sslNow?.provinces[provinceOf(g.area_key)]?.ssl;
        if (v != null) values.set(g.area_key, v);
      }
      return {
        label: `${cropLabel} self-sufficiency level, SSL ${sslNow?.ssl_year ?? ""} (%)`.replace(" ,", ","), values,
        breaks: SSL_BREAKS, colors: SSL_COLORS, classNames: SSL_CLASS_LABELS,
        fmt: (n: number) => `${fmtNumber(n, 1)}%`, whole: false, noneLabel: "No data", noGaps: true,
        tip: (k: string) => {
          const r = sslNow?.provinces[provinceOf(k)];
          if (r?.ssl == null) return null;
          return `${cropLabel} SSL ${pctText(r.ssl)}${r.final_ssl != null ? ` · after the projected loss ${pctText(r.final_ssl)}` : ""}`;
        },
      };
    }
    const get = (a: Activity) => (measure === "units" ? a.units : measure === "beneficiaries" ? a.beneficiaries : a.budget);
    const values = new Map<string, number>();
    for (const a of relevant) {
      const v = get(a);
      if (v == null || (measure === "units" && item && a.title !== item)) continue;
      for (const k of a.area_keys) values.set(k, (values.get(k) ?? 0) + v / a.area_keys.length);
    }
    const whole = measure !== "budget";
    const fmt = measure === "budget" ? (n: number) => money(n) : (n: number) => fmtNumber(Math.round(n * 10) / 10, n % 1 ? 1 : 0);
    const label = measure === "units" ? (item ? `${item} (units)` : "Units delivered") : measure === "beneficiaries" ? "Beneficiaries" : "Budget";
    return { label, values, breaks: makeBreaks([...values.values()], whole), fmt, whole };
  }, [measure, item, relevant, sslNow, cropLabel, geo]);
  const countByArea = useMemo(() => new Map([...actsByArea.entries()].map(([k, v]) => [k, v.length])), [actsByArea]);
  const mapState = useMemo(() => {
    const out: MapState = {};
    const gaps = new Set(coverage(allRisk, relevant).gaps);
    for (const k of allRisk) out[k] = gaps.has(k) ? "bad" : "ok";
    return out;
  }, [allRisk, relevant]);
  const riskRows = useMemo(
    () => provinces.map((p) => {
      const keys = allRisk.filter((k) => byKey.get(k)?.province === p)
        .sort((a, b) => (byKey.get(a)?.name ?? "").localeCompare(byKey.get(b)?.name ?? ""));
      return { province: p, keys, gaps: new Set(keys.filter((k) => mapState[k] === "bad")) };
    }),
    [provinces, allRisk, byKey, mapState],
  );

  // ----- money: per province (every province, to compare), per component and per office (in the province)
  const perProvinceMoney: ProvinceMoney[] = useMemo(() => {
    const out = new Map(provinces.map((p) => [p, { province: p, total: 0, byComp: {}, countByComp: {}, count: 0, noCost: 0 } as ProvinceMoney]));
    for (const a of relevant) {
      const r = out.get(planProv(a));
      if (!r) continue;
      const c = compOf(a.category).id;
      r.count += 1;
      r.countByComp[c] = (r.countByComp[c] ?? 0) + 1;
      if (a.budget == null) r.noCost += 1;
      r.total += a.budget ?? 0;
      r.byComp[c] = (r.byComp[c] ?? 0) + (a.budget ?? 0);
    }
    return [...out.values()].filter((r) => r.count > 0 || !category);
  }, [relevant, provinces, planProv, category]);
  const topOffices = useMemo(() => {
    const m = new Map<string, { key: string; office: string; province: string; budget: number; count: number }>();
    for (const a of scoped) {
      const k = officeKey(a);
      const r = m.get(k) ?? { key: k, office: a.office || "Not given", province: planProv(a), budget: 0, count: 0 };
      r.budget += a.budget ?? 0;
      r.count += 1;
      m.set(k, r);
    }
    return [...m.values()].filter((r) => r.budget > 0).sort((a, b) => b.budget - a.budget).slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, planProv]);
  const budgetTotal = scoped.reduce((s, a) => s + (a.budget ?? 0), 0);
  const noCost = scoped.filter((a) => a.budget == null).length;
  const dated = scoped.filter((a) => a.start_date).length;
  const lguCount = new Set(scoped.map(officeKey)).size;
  // places at risk that are only reached by interventions for their whole province
  const wideOnly = useMemo(() => {
    const size = new Map<string, number>();
    for (const t of geo.gazetteer) size.set(t.province, (size.get(t.province) ?? 0) + 1);
    const gaps = new Set(cov.gaps);
    return vulnerable.filter((k) => {
      const n = size.get(byKey.get(k)?.province ?? "") ?? 0;
      return !gaps.has(k) && n > 1 && (actsByArea.get(k) ?? []).every((a) => a.area_keys.length >= n);
    }).length;
  }, [geo, vulnerable, cov.gaps, byKey, actsByArea]);

  const s = q.trim().toLowerCase();
  const rows = useMemo(() => {
    const gaps = new Set(cov.gaps);
    const keys =
      view === "all"
        ? geo.gazetteer.map((g) => g.area_key).filter(inProv).sort(
            (a, b) => (byArea[b]?.rank ?? -1) - (byArea[a]?.rank ?? -1) || (byKey.get(a)?.name ?? "").localeCompare(byKey.get(b)?.name ?? ""),
          )
        : vulnerable.filter((k) => (view === "gaps" ? gaps.has(k) : view === "covered" ? !gaps.has(k) : true));
    const risk = new Set(vulnerable);
    return keys
      .filter((k) => !s || byKey.get(k)?.name.toLowerCase().includes(s) || (actsByArea.get(k) ?? []).some((a) => a.title.toLowerCase().includes(s)))
      .map((k) => ({ key: k, atRisk: risk.has(k), gap: gaps.has(k) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, vulnerable, cov.gaps, geo, byArea, byKey, prov, s, actsByArea]);
  // the interventions table: after the filters, in the province, matching the search
  const tableRows = useMemo(
    () => scoped.filter((a) => !s || a.title.toLowerCase().includes(s) || (a.office ?? "").toLowerCase().includes(s)
      || (a.fund_source ?? "").toLowerCase().includes(s) || a.area_keys.some((k) => byKey.get(k)?.name.toLowerCase().includes(s))),
    [scoped, s, byKey],
  );

  const toggleStatus = (st: ActivityStatus) => setStatuses((xs) => (xs.includes(st) ? xs.filter((x) => x !== st) : [...xs, st]));
  const pickProv = (p: string) => { setProv(p); setSelected(null); };
  const filtered = !!(prov || statuses.length || category || office || s);
  const reset = () => {
    setProv(""); setStatuses([]); setCategory(""); setOffice(""); setQ(""); setSelected(null);
  };
  const openInList = (k: string) => {
    if (prov && byKey.get(k)?.province !== prov) setProv("");
    setView(mapState[k] ? "risk" : "all");
    setTab("places");
    setQ("");
    setOpen(k);
    const p = byKey.get(k)?.province;
    if (p) setOpenProvs((xs) => (xs.includes(p) ? xs : [...xs, p]));
    setTimeout(() => document.getElementById(`area-${k}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  };

  const loading = !error && (catalog === null || acts === null || (entry && !payload));
  const where = prov ? ` in ${prov}` : "";
  const mapsHref = `/?type=envi${entry ? `&p=${encodeURIComponent(entry.id)}` : ""}`;
  const towns = prov ? geo.gazetteer.filter((g) => g.province === prov).length : geo.gazetteer.length;
  const sel = selected ? byKey.get(selected) : null;
  const selActs = selected ? actsByArea.get(selected) ?? [] : [];
  const selClass = selected ? byArea[selected] : null;

  return (
    <TipContext.Provider value={setTip}>
    <div className="eap">
      <header className="topbar">
        <div className="logos">
          <img src="/logos/da-car.webp" alt="Department of Agriculture – Cordillera Administrative Region" width={44} height={44} />
          <img src="/logos/bagong-pilipinas.webp" alt="Bagong Pilipinas" width={47} height={44} />
          <img src="/logos/amia.webp" alt="AMIA – Adaptation and Mitigation Initiative in Agriculture" width={44} height={44} />
        </div>
        <div className="titles">
          <h1>El Niño Action Plan</h1>
          <p>Cordillera Administrative Region</p>
        </div>
        <TopNav active="activities" mapsHref={mapsHref} />
        <button className="guide-btn" onClick={() => setHelp((h) => !h)} aria-expanded={help} aria-label="How to read this page">
          Help
        </button>
      </header>

      <main className="eap-main">
        {help && (
          <section className="eap-help">
            <h2>How to read this page</h2>
            <p>
              <strong>Budget</strong> comes from the El Niño Plan of Action of the Cordillera, put together from what the provinces and
              municipalities submitted. Interventions without a cost are counted, but add nothing to the totals.
            </p>
            <p>
              <strong>At risk</strong> means high or very high on the latest El Niño Vulnerability Index map. You can change which
              classes count, above the map.
            </p>
            <p>
              Choose a province, component or office in the bar, or click its name in any table, to narrow the whole page to it.
            </p>
            <button className="btn secondary" onClick={() => setHelp(false)}>Close</button>
          </section>
        )}
        {error && <p className="error" role="alert">{error}</p>}

        {/* ---------------------------------------------------- the plan in short --- */}
        <section className="eap-lead">
          <div>
            {!acts ? (
              <h2>{loading ? "Loading the action plan…" : "The action plan could not be loaded."}</h2>
            ) : !allActs.length ? (
              <h2>No interventions have been uploaded yet.</h2>
            ) : (
              <>
                <h2>{money(budgetTotal)} planned for El Niño in {prov || "the Cordillera"}</h2>
                <p>
                  The plan lists {nInt(scoped.length)} from {plural(lguCount, "office or LGU", "offices and LGUs")}
                  {prov ? "" : " in the six provinces and Baguio City"}.
                  {noCost > 0 && <> {fmtNumber(noCost, 0)} of them have no cost yet and are not in the total.</>}
                </p>
              </>
            )}
          </div>
          {acts && payload && (
            <dl className="eap-facts">
              <div><dt>Municipalities at high El Niño risk</dt><dd>{cov.vulnerable} <small>of {towns}</small></dd></div>
              <div><dt>With an intervention</dt><dd>{cov.covered}</dd></div>
              {wideOnly > 0 && <div className="sub"><dt>only through province-wide ones</dt><dd>{wideOnly}</dd></div>}
              <div className={cov.gaps.length ? "gap" : ""}><dt>Still without one</dt><dd>{cov.gaps.length}</dd></div>
            </dl>
          )}
        </section>

        {acts && (
          <>
            <div className="eap-filters" role="search">
              <select value={prov} onChange={(e) => pickProv(e.target.value)} aria-label="Province" className={prov ? "on" : ""}>
                <option value="">All provinces</option>
                {provinces.map((p) => <option key={p}>{p}</option>)}
              </select>
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Component" className={category ? "on" : ""}>
                <option value="">All components</option>
                {compsAll.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <select value={office} onChange={(e) => setOffice(e.target.value)} aria-label="Office or LGU" className={office ? "on" : ""}>
                <option value="">All offices and LGUs</option>
                {officesAll.filter(([p]) => !prov || p === prov).map(([p, list]) => (
                  <optgroup key={p} label={p}>
                    {list.map((o) => <option key={o} value={`${p}::${o}`}>{o}</option>)}
                  </optgroup>
                ))}
              </select>
              {filtered && <button className="eap-text" onClick={reset}>Clear filters</button>}
            </div>

            {/* ------------------------------------------------------ budget --- */}
            <section className="eap-section">
              <SectionHead title="Budget by province" />
              {perProvinceMoney.some((r) => r.total > 0) ? (
                <BudgetTable rows={perProvinceMoney} picked={prov} onPick={(p) => pickProv(prov === p ? "" : p)}
                  comp={category} onComp={(id) => setCategory(category === id ? "" : id)} />
              ) : (
                <p className="eap-empty">No budget recorded for the interventions{where} yet.</p>
              )}
              <div className="eap-two">
                <div>
                  <h3>Largest budgets{where}</h3>
                  <TopOffices rows={topOffices} active={office} onPick={setOffice} />
                </div>
                <div>
                  <h3>When interventions start{where}</h3>
                  <MonthChart acts={scoped} />
                  {dated < scoped.length && (
                    <p className="eap-note">
                      {fmtNumber(dated, 0)} of {fmtNumber(scoped.length, 0)} give a month or year. The others say “Immediate”, “Medium
                      term” or nothing.
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* ---------------------------------------------------- coverage --- */}
            {payload && (
              <section className="eap-section">
                <SectionHead title={measure === "ssl" ? `${cropLabel} self-sufficiency` : "Municipalities at risk"}>
                  {measure === "ssl" ? "How much of what it eats each province grows itself." : (
                    <>El Niño Vulnerability Index, {payload.period.label}, as of {fmtDate(payload.issued)}.</>
                  )}
                </SectionHead>

                <div className="eap-map-tools">
                  <label>
                    Colour by
                    <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
                      {MEASURES.filter((m) => (m.id !== "ssl" || ssl) && (m.id !== "beneficiaries" || relevant.some((a) => a.beneficiaries)))
                        .map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </label>
                  {measure === "ssl" && ssl && (
                    <label>
                      Crop
                      <select value={sslCrop} onChange={(e) => setSslCrop(e.target.value as SslCropId)}>
                        {SSL_CROPS.map((c) => <option key={c.id} value={c.id}>{c.label}{hasSsl(ssl.crops[c.id]) ? "" : " (no data)"}</option>)}
                      </select>
                    </label>
                  )}
                  {measure === "units" && (
                    <label>
                      Item
                      <select value={item} onChange={(e) => setItem(e.target.value)}>
                        <option value="">All items (added together)</option>
                        {items.map((t) => <option key={t}>{t}</option>)}
                      </select>
                    </label>
                  )}
                  {issues.length > 1 && (
                    <label>
                      Issue
                      <select value={entry?.id} onChange={(e) => setProductId(e.target.value)}>
                        {issues.map((p) => <option key={p.id} value={p.id}>{p.period.label}</option>)}
                      </select>
                    </label>
                  )}
                  {payload.layers.length > 1 && (
                    <label>
                      Period
                      <select value={layerId ?? ""} onChange={(e) => { setLayerId(e.target.value); setClasses(null); }}>
                        {payload.layers.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                        {periodLayers(payload).length > 1 && <option value={ALL}>Worst month of the outlook</option>}
                      </select>
                    </label>
                  )}
                  {legend && measure !== "ssl" && (
                    <fieldset className="eap-classes">
                      <legend>Count as at risk</legend>
                      {legend.classes.map((c) => {
                        const on = chosen.includes(c.label);
                        return (
                          <label key={c.label}>
                            <input type="checkbox" checked={on}
                              onChange={() => setClasses(on ? chosen.filter((x) => x !== c.label) : [...chosen, c.label])} />
                            {c.desc ?? c.label} <small>{classCounts[c.label] ?? 0}</small>
                          </label>
                        );
                      })}
                    </fieldset>
                  )}
                </div>
                {measure === "ssl" && ssl && !hasSsl(sslNow) && (
                  <p className="eap-note warn">The uploaded file has no {cropLabel.toLowerCase()} figures yet.</p>
                )}
                {measure === "units" && !item && items.length > 1 && (
                  <p className="eap-note">Different items are added together. Choose one item to compare places.</p>
                )}
                {measure === "budget" && (
                  <p className="eap-note">The cost of an intervention in several municipalities is shared evenly between them.</p>
                )}

                <div className="eap-map-split">
                  <CoverageMap state={mapState} names={byKey} onPick={setSelected} selected={selected} province={prov} counts={countByArea}
                    shade={shade} />
                  <aside className="eap-panel" aria-live="polite">
                    {sel ? (
                      <>
                        <div className="eap-panel-head">
                          <h3>{sel.name}{sel.province !== sel.name && <small>{sel.province}</small>}</h3>
                          <button className="eap-text" onClick={() => setSelected(null)}>Back</button>
                        </div>
                        <p className="eap-panel-tags">
                          {selClass && <ClassDot label={`${className(selClass.class)} vulnerability`} color={selClass.color} />}
                          {shade && !shade.tip && <span>{shade.label}: {shade.fmt(shade.values.get(selected!) ?? 0)}</span>}
                          {shade?.tip && <span>{shade.tip(selected!) ?? `${cropLabel} SSL: no data`}</span>}
                        </p>
                        {selActs.length ? (
                          <>
                            <p className="eap-panel-sum">
                              {nInt(selActs.length)}, {money(selActs.reduce((x, a) => x + costShare(a), 0))}
                              <small>The cost of an intervention in several municipalities is split evenly between them.</small>
                            </p>
                            <ul className="eap-list">{selActs.map((a) => <ActivityItem key={a.id} a={a} here={selected!} geo={geo} showStatus={multiStatus} />)}</ul>
                          </>
                        ) : (
                          <p className="eap-empty">No intervention recorded here{filtered ? " with these filters" : " yet"}.</p>
                        )}
                        <button className="eap-text" onClick={() => openInList(selected!)}>Show in the full list</button>
                      </>
                    ) : measure === "ssl" && sslNow ? (
                      <SslPanel crop={cropLabel} data={sslNow} picked={prov} onPick={(p) => pickProv(prov === p ? "" : p)} />
                    ) : (
                      <>
                        <RiskTable rows={riskRows} names={byKey} onPick={setSelected} picked={prov}
                          onProvince={(p) => pickProv(prov === p ? "" : p)} />
                        <p className="eap-note">
                          {cov.gaps.length > 0 && "Names in red have no intervention yet. "}
                          A province-wide intervention counts for every municipality in the province.
                        </p>
                        {multiStatus && (
                          <>
                            <h3>Status in the places at risk</h3>
                            <BarList items={ACTIVITY_STATUSES.map((x) => ({ id: x.id, label: x.label, value: cov.counts[x.id], color: x.color }))}
                              active={statuses} onPick={(id) => toggleStatus(id as ActivityStatus)} />
                          </>
                        )}
                      </>
                    )}
                  </aside>
                </div>
              </section>
            )}

            {/* ----------------------------------------------- interventions --- */}
            <section className="eap-section" ref={listRef}>
              <SectionHead title="All interventions" />
              <header className="eap-list-head">
                <div className="eap-tabs" role="tablist" aria-label="List">
                  <button role="tab" aria-selected={tab === "activities"} className={tab === "activities" ? "on" : ""} onClick={() => setTab("activities")}>
                    Table
                  </button>
                  <button role="tab" aria-selected={tab === "places"} className={tab === "places" ? "on" : ""} onClick={() => setTab("places")}
                    disabled={!payload}>
                    By municipality
                  </button>
                </div>
                <input type="search" placeholder="Search by name, place, office or fund" value={q}
                  onChange={(e) => setQ(e.target.value)} aria-label="Search the interventions" />
                {tab === "places" && payload && (
                  <select value={view} onChange={(e) => setView(e.target.value as View)} aria-label="Show">
                    <option value="risk">At risk ({cov.vulnerable})</option>
                    <option value="gaps">At risk, no intervention ({cov.gaps.length})</option>
                    <option value="covered">At risk, with an intervention ({cov.covered})</option>
                    <option value="all">All municipalities</option>
                  </select>
                )}
                {tab === "activities" && tableRows.length > 0 && (
                  <button className="btn secondary" onClick={() => {
                    const url = URL.createObjectURL(new Blob([csvOf(tableRows, geo, planProv)], { type: "text/csv;charset=utf-8" }));
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `el-nino-action-plan-interventions${prov ? `-${prov.toLowerCase().replace(/\s+/g, "-")}` : ""}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}>
                    Download CSV
                  </button>
                )}
              </header>

              {tab === "places" && payload ? (
                rows.length === 0 ? (
                  <p className="eap-empty">{view === "gaps" && !s ? "Every municipality at risk has an intervention." : "No municipality matches."}</p>
                ) : (
                  <>
                  <p className="eap-note">The cost of an intervention in several municipalities is split evenly between them.</p>
                  <ul className="eap-provlist">
                    {provinces.map((p) => {
                      const group = rows.filter((r) => byKey.get(r.key)?.province === p);
                      if (!group.length) return null;
                      // opened by a click – or always while searching or showing one province
                      const expanded = !!s || prov === p || openProvs.includes(p);
                      const gaps = group.filter((r) => r.gap).length;
                      const actCount = new Set(group.flatMap((r) => (actsByArea.get(r.key) ?? []).map((a) => a.id))).size;
                      return (
                        <li key={p}>
                          <button className="eap-prov-head" aria-expanded={expanded}
                            onClick={() => setOpenProvs((xs) => (xs.includes(p) ? xs.filter((x) => x !== p) : [...xs, p]))}>
                            <strong>{p}</strong>
                            <span>{plural(group.length, "municipality", "municipalities")}</span>
                            <span>{nInt(actCount)}</span>
                            <span className={gaps ? "bad-t" : ""}>{gaps ? `${gaps} without one` : ""}</span>
                          </button>
                          {expanded && (
                            <ul className="eap-areas">
                              {group.map(({ key, atRisk, gap }) => {
                                const c = byArea[key];
                                const list = actsByArea.get(key) ?? [];
                                const counts = emptyCounts();
                                for (const a of list) counts[a.status] += 1;
                                const cost = list.reduce((x, a) => x + costShare(a), 0);
                                return (
                                  <li key={key} id={`area-${key}`}>
                                    <details open={open === key} onToggle={(e) => {
                                      const isOpen = (e.target as HTMLDetailsElement).open;
                                      if (isOpen) setOpen(key);
                                      else if (open === key) setOpen(null);
                                    }}>
                                      <summary>
                                        <strong>{byKey.get(key)?.name ?? key}</strong>
                                        {c ? <ClassDot label={className(c.class)} color={c.color} /> : <span className="eap-muted">No data</span>}
                                        <span className={gap ? "bad-t" : ""}>
                                          {list.length === 0
                                            ? (atRisk ? "No intervention yet" : "None")
                                            : multiStatus
                                              ? ACTIVITY_STATUSES.filter((st) => counts[st.id]).map((st) => `${counts[st.id]} ${st.label.toLowerCase()}`).join(", ")
                                              : nInt(list.length)}
                                        </span>
                                        <span className="num">{cost > 0 ? money(cost) : ""}</span>
                                      </summary>
                                      {open === key && (list.length > 0 ? (
                                        <ul className="eap-list">{list.map((a) => <ActivityItem key={a.id} a={a} here={key} geo={geo} showStatus={multiStatus} />)}</ul>
                                      ) : (
                                        <p className="eap-empty">No intervention recorded here yet.</p>
                                      ))}
                                    </details>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  </>
                )
              ) : (
                <ActivitiesTable rows={tableRows} geo={geo} planProv={planProv} showStatus={multiStatus} />
              )}
            </section>
          </>
        )}
        <footer className="eap-foot">
          Department of Agriculture, Regional Field Office – Cordillera Administrative Region. AMIA Program.
        </footer>
      </main>
      <Tooltip tip={tip} />
    </div>
    </TipContext.Provider>
  );
}
