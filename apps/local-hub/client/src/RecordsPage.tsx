import { useState } from "react";
import type { ExportRecord } from "@program-hub/core";
import { query, recordLocation, useAction, useQuery, type Hub } from "./api";
import { Feedback, Icon, Summary, time } from "./ui";

const actions = { export_zip: "打包导出", reveal: "定位程序", record_only: "仅记录取用" };
const initial = { serialNumber: "", keyword: "", action: "", from: "", to: "" };

export function RecordsPage({ hub }: { hub: Hub }) {
  const [fields, setFields] = useState(initial);
  const action = useAction();
  function change(key: keyof typeof fields, value: string) {
    action.clear();
    setFields((prev) => ({ ...prev, [key]: value }));
  }
  const params = query({ ...fields,
    from: fields.from && new Date(fields.from + "T00:00:00").toISOString(),
    to: fields.to && new Date(fields.to + "T23:59:59.999").toISOString(),
  });
  const { data, error } = useQuery<ExportRecord[]>("records?" + params, hub.revision, undefined, 160);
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
      <button onClick={() => { action.clear(); setFields(initial); }}><Icon name="reset" size={15} />重置筛选</button>
    </section>
    <section className="card">
      <div className="toolbar"><h2>取用历史{data && <span className="numeral">{data.length}</span>}</h2>
        <small>按时间倒序</small></div>
      <Feedback {...action} />
      {error ? <Feedback error={error} /> : !data ? <p className="empty">正在查询…</p> : !data.length ?
        <div className="empty"><Icon name="history" size={38} /><h2>暂无匹配记录</h2><p>可调整搜索条件，或前往程序库记录取用。</p></div>
        : data.map((r) => <article className="record" key={r.id}>
          <div className="row-top"><strong>SN {r.serialNumber ?? "--"}</strong>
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
    </section>
  </>;
}
