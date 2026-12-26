import { useRef } from "react";
import type { ExportRecord } from "@program-hub/core";
import { query, recordLocation, useAction, useQuery, type Hub } from "./api";
import { Feedback, Icon, Pagination, Summary, time } from "./ui";

const actions = { export_zip: "打包导出", reveal: "定位程序", record_only: "仅记录取用" };
const initial = { serialNumber: "", keyword: "", action: "", from: "", to: "" };

export interface RecordsState {
  fields: typeof initial;
  pageSize: number;
  page: number;
}

export const initialRecordsState: RecordsState = {
  fields: initial,
  pageSize: 20,
  page: 1,
};

export function RecordsPage({ hub, state, onChange }: {
  hub: Hub;
  state: RecordsState;
  onChange: (updater: (prev: RecordsState) => RecordsState) => void;
}) {
  const { fields, pageSize, page } = state;
  const action = useAction();
  const listRef = useRef<HTMLElement>(null);
  function change(key: keyof typeof fields, value: string) {
    action.clear();
    onChange((prev) => ({ ...prev, page: 1, fields: { ...prev.fields, [key]: value } }));
  }
  const params = query({ ...fields,
    from: fields.from && new Date(fields.from + "T00:00:00").toISOString(),
    to: fields.to && new Date(fields.to + "T23:59:59.999").toISOString(),
  });
  const { data, error } = useQuery<ExportRecord[]>("records?" + params, hub.revision, undefined, 160);
  const pages = Math.ceil((data?.length ?? 0) / pageSize);
  const current = Math.min(page, pages || 1);
  const start = (current - 1) * pageSize;
  function goTo(next: number) {
    onChange((prev) => ({ ...prev, page: next }));
    listRef.current?.scrollIntoView({ block: "start" });
  }
  return <>
    <div className="page-head"><h1>SN 取用记录</h1></div>
    <section className="card pad record-filters">
      <label>设备 SN<input type="search" placeholder="输入设备 SN" value={fields.serialNumber}
        onChange={(e) => change("serialNumber", e.target.value)} /></label>
      <label>关键词<input type="search" placeholder="程序名、路径或备注" value={fields.keyword}
        onChange={(e) => change("keyword", e.target.value)} /></label>
      <label>取用动作<select value={fields.action} onChange={(e) => change("action", e.target.value)}>
        <option value="">全部动作</option>{Object.entries(actions).map(([key, label]) =>
          <option key={key} value={key}>{label}</option>)}</select></label>
      <label>开始日期<input type="date" value={fields.from} max={fields.to} onChange={(e) => change("from", e.target.value)} /></label>
      <label>结束日期<input type="date" value={fields.to} min={fields.from} onChange={(e) => change("to", e.target.value)} /></label>
      <button onClick={() => { action.clear(); onChange((prev) => ({ ...prev, page: 1, fields: initial })); }}>
        <Icon name="reset" size={15} />重置筛选</button>
    </section>
    <section className="card results-records" ref={listRef}>
      <div className="toolbar"><h2>取用历史{data && <span className="numeral">{data.length}</span>}</h2>
        <select aria-label="每页条数" value={pageSize}
          onChange={(e) => onChange((prev) => ({ ...prev, pageSize: Number(e.target.value), page: 1 }))}>
          {[10, 20, 50].map((size) => <option key={size} value={size}>{size} 条 / 页</option>)}
        </select>
        <small>按时间倒序</small></div>
      <Feedback {...action} />
      {error ? <Feedback error={error} /> : !data ? <p className="empty">正在查询…</p> : !data.length ?
        <div className="empty"><Icon name="history" size={38} /><h2>暂无匹配记录</h2><p>可调整搜索条件，或前往程序库记录取用。</p></div>
        : data.slice(start, start + pageSize).map((r) => <article className="record" key={r.id}>
          <div className="row-top"><strong>设备 SN · {r.serialNumber ?? "--"}</strong>
            <span className="tag">{actions[r.action]}</span>
            {r.exportPath && <span className="kind">{r.cleanMode ? "干净" : "原样"}</span>}
            <small className="meta">{time(r.createdAt)}</small></div>
          <strong>{r.displayNameSnapshot}</strong>
          <p className="path">{r.relativePathSnapshot}</p>
          <Summary config={r.configSnapshot} termMap={hub.termMap} />
          <div>备注 · {r.notes || "--"}</div>
          {r.exportPath && <div className="between output"><span className="path">{r.exportPath}</span>
            <button disabled={action.pending} onClick={() => action.run(async () => {
              await recordLocation(r.id); return "已定位导出文件。";
            })}><Icon name="folder" />定位导出文件</button></div>}
        </article>)}
      {data && pages > 1 && <Pagination label="取用记录分页" page={current} pages={pages} start={start + 1}
        end={Math.min(start + pageSize, data.length)} total={data.length} goTo={goTo} />}
    </section>
  </>;
}
