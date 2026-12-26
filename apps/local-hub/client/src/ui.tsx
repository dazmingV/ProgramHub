import { useEffect, useId, useRef, type ReactNode } from "react";
import type { DictionaryTerm, DimensionKind, ProgramConfig } from "@program-hub/core";

const paths = {
  power: "M12 2v10M6.5 5.5a9 9 0 1 0 11 0",
  layers: "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  settings: "M3 6h4m4 0h10M3 18h10m4 0h4M7 4v4h4V4zM13 16v4h4v-4zM3 12h11m4 0h3M14 10v4h4v-4z",
  history: "M3 4v6h6M3.4 10A9 9 0 1 1 5 18M12 7v5l3 2",
  scan: "M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M2 12h20",
  search: "M20.5 20.5 16 16M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  reset: "M4 3v6h6M4 9a8.5 8.5 0 1 1 1 8",
  filter: "M3 5h18l-7 8v6l-4 2v-8z",
  folder: "M2 7V5q0-1 2-1h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2zM2 10h20",
  zip: "M3 4h18v5H3zM5 9v11h14V9M10 13h4",
  arrow: "m9 6 6 6-6 6", down: "m6 9 6 6 6-6", plus: "M5 12h14M12 5v14",
  close: "M5 5l14 14M5 19 19 5", check: "m4 12 5 5L20 6",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  sync: "M4 10V5h5M20 14v5h-5M4 6a10 10 0 0 1 16 3M20 18a10 10 0 0 1-16-3",
  book: "M5 20V5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0 0 4h12M9 8h6",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
};
export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export const labels: Record<DimensionKind, string> = {
  plc_model: "PLC 型号", machine_series: "设备系列", tube_count: "管数",
  customer: "客户", feature: "功能", module: "模块",
};
export const kinds = {
  plcModelId: "plc_model", machineSeriesId: "machine_series", tubeCountId: "tube_count",
  customerId: "customer", customerIds: "customer", featureIds: "feature", moduleIds: "module",
} as const;
export const singles = ["plcModelId", "machineSeriesId", "tubeCountId", "customerId"] as const;
export const multiples = ["featureIds", "moduleIds"] as const;
export const time = (iso: string) => new Date(iso).toLocaleString("sv-SE").slice(0, 16);
export const bytes = (n: number) => {
  const unit = n < 1024 ? 0 : n < 1048576 ? 1 : n < 1073741824 ? 2 : 3;
  return Number((n / 1024 ** unit).toFixed(2)) + " " + ["B", "KB", "MB", "GB"][unit];
};
export const toggle = (values: readonly string[], id: string) =>
  values.includes(id) ? values.filter((v) => v !== id) : [...values, id];

export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDone, 5000);
    return () => clearTimeout(timer);
  }, [text, onDone]);
  return <div className="toast" role="status">
    <span>{text}</span>
    <button type="button" className="quiet toast-close" aria-label="关闭提示" onClick={onDone}>
      <Icon name="close" size={14} />
    </button>
  </div>;
}

export function Pagination({ page, pages, start, end, total, goTo, label = "分页" }: {
  page: number; pages: number; start: number; end: number; total: number; goTo: (page: number) => void; label?: string;
}) {
  // 小范围直接列出页码，长列表始终保留首页、末页和当前位置。
  const numbers = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1)
    : page <= 4 ? [1, 2, 3, 4, 5, null, pages]
    : page >= pages - 3 ? [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages]
    : [1, null, page - 1, page, page + 1, null, pages];
  return <div className="pagination" role="navigation" aria-label={label}>
    <small aria-live="polite">{start}–{end} 条，共 {total} 条</small>
    <div className="page-buttons">
      <button aria-label="上一页" disabled={page === 1} onClick={() => goTo(page - 1)}><Icon name="arrow" /></button>
      {numbers.map((n, i) => n === null ? <span key={"gap" + i} aria-hidden="true">…</span>
        : <button key={n} aria-label={"第 " + n + " 页"} aria-current={page === n ? "page" : undefined}
          onClick={() => goTo(n)}>{n}</button>)}
      <button aria-label="下一页" disabled={page === pages} onClick={() => goTo(page + 1)}><Icon name="arrow" /></button>
    </div>
    <form className="page-jump" onSubmit={(e) => {
      e.preventDefault();
      const input = e.currentTarget.elements.namedItem("page") as HTMLInputElement;
      goTo(input.valueAsNumber);
      input.blur();
    }}>
      <span>共 {pages} 页</span>
      <input key={page} name="page" type="number" min={1} max={pages} required defaultValue={page}
        aria-label="跳转页码" onFocus={(e) => e.target.select()} />
      <button type="submit" aria-label="跳转到指定页">跳转</button>
    </form>
  </div>;
}

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <div className="error" role="alert">{error}</div>;
  return notice ? <div className="notice" role="status">{notice}</div> : null;
}

export function Modal({ title, close, children, drawer = false, busy = false }: {
  title: string; close: () => void; children: ReactNode; drawer?: boolean; busy?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className={drawer ? "drawer" : ""} ref={ref} aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <div className="modal-head between"><h2 id={id}>{title}</h2>
      <button className="quiet" aria-label="关闭" disabled={busy} onClick={close}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}

export function Summary({ config, termMap }: { config: ProgramConfig; termMap: ReadonlyMap<string, DictionaryTerm> }) {
  const lookup = (id: string) => termMap.get(id)?.canonicalName ?? id;
  return <span className="summary">
    {singles.map((field) => <span className={config[field] ? "tag" : "tag unknown"} key={field}
      title={labels[kinds[field]]}>{field === "customerId" && "客户 · "}
      {config[field] ? lookup(config[field]) : field === "customerId" ? "未标注" : labels[kinds[field]] + "未标注"}</span>)}
    {multiples.map((field) => <span className="tag extra" key={field}>
      {labels[kinds[field]]} · {config[field].map(lookup).join("、") || "--"}</span>)}
  </span>;
}

export function TermSelect({ field, terms, value, onChange, placeholder }: {
  field: typeof singles[number]; terms: readonly DictionaryTerm[]; value: string | null;
  onChange: (value: string) => void; placeholder: string;
}) {
  return <label>{labels[kinds[field]]}
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {terms.filter((t) => t.kind === kinds[field] && (t.enabled || t.id === value)).map((t) =>
        <option key={t.id} value={t.id}>{t.canonicalName}{t.enabled ? "" : "（已停用）"}</option>)}
    </select>
  </label>;
}

export function Tags({ terms, field, values, onChange }: {
  terms: readonly DictionaryTerm[]; field: "customerIds" | typeof multiples[number];
  values: readonly string[]; onChange: (values: string[]) => void;
}) {
  const choices = terms.filter((t) => t.kind === kinds[field] && (t.enabled || values.includes(t.id)));
  return <div className="choices">{choices.length ? choices.map((t) =>
    <label key={t.id} className="choice"><input type="checkbox" checked={values.includes(t.id)}
      onChange={() => onChange(toggle(values, t.id))} />{t.canonicalName}{!t.enabled && "（已停用）"}</label>)
    : <span className="muted">暂无可选词项</span>}</div>;
}
