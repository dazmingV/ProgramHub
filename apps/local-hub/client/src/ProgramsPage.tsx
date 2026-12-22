import { memo, useRef, useState } from "react";
import type { ProgramRecord } from "@program-hub/core";
import { query, useQuery, type Hub } from "./api";
import { Icon, kinds, labels, multiples, Summary, Tags, TermSelect, time, bytes } from "./ui";
import { Review } from "./Review";

const initial = {
  plcModelId: "", machineSeriesId: "", tubeCountId: "",
  customerIds: [] as string[], featureIds: [] as string[], moduleIds: [] as string[],
  includeMissing: false, keyword: "", sort: "updated_desc",
};

export function ProgramsPage({ hub }: { hub: Hub }) {
  const [fields, setFields] = useState(initial);
  const [selected, setSelected] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const results = useRef<HTMLElement>(null);
  const listBody = useRef<HTMLDivElement>(null);
  function change(patch: Partial<typeof initial>) {
    setPage(1);
    setFields((old) => ({ ...old, ...patch }));
  }
  const { data: rows, error } = useQuery<ProgramRecord[]>(
    "programs?" + query(fields), hub.revision, undefined, 30, fields.keyword,
  );
  const pages = Math.ceil((rows?.length ?? 0) / pageSize);
  const current = Math.min(page, pages || 1);
  const start = (current - 1) * pageSize;
  function goTo(next: number) {
    setPage(next);
    listBody.current?.scrollTo({ top: 0 });
    const list = results.current;
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
  }
  const reset = () => change(initial);
  return <div className="programs-page">
    <div className="page-head">
      <h1>程序库</h1>
      <label className="search"><Icon name="search" size={19} />
        <input type="search" aria-label="搜索程序" placeholder="搜索名称、路径、标签或备注，空格分隔多词"
          value={fields.keyword} onChange={(e) => change({ keyword: e.target.value })} /></label>
    </div>
    <div className="library">
      <aside className="card pad filters">
        <div className="between"><h2><Icon name="filter" />灵活筛选</h2>
          <button className="link" onClick={reset}><Icon name="reset" size={14} />重置筛选</button></div>
        {(["plcModelId", "machineSeriesId", "tubeCountId"] as const).map((field) =>
          <TermSelect key={field} field={field} terms={hub.terms} value={fields[field]}
            placeholder="全部" onChange={(value) => change({ [field]: value })} />)}
        {(["customerIds", ...multiples] as const).map((key) => {
          const values = fields[key];
          const label = labels[kinds[key]];
          const selectedNames = values.map((id) => hub.termMap.get(id)?.canonicalName ?? id).join("、");
          return <div key={key} className="multi">
            <div className="between"><span>{label}{key === "customerIds" && "（可多选）"}</span>
              {values.length > 0 && <button className="link" aria-label={"清空" + label}
                onClick={() => change({ [key]: [] })}>清空</button>}</div>
            <details>
              <summary aria-label={label + "，" + (selectedNames || "全部")}>
                <span title={selectedNames}>{selectedNames || "全部" + label}</span>
                <Icon name="down" size={15} /></summary>
              <Tags field={key} terms={hub.terms} values={values}
                onChange={(next) => change({ [key]: next })} />
            </details>
          </div>;
        })}
        <label className="check"><input type="checkbox" checked={fields.includeMissing}
          onChange={(e) => change({ includeMissing: e.target.checked })} />包含本地缺失</label>
      </aside>
      <section className="card results" ref={results}>
        <div className="toolbar">
          <h2>程序列表{rows ? <span className="numeral">{rows.length}</span> : null}</h2>
          <select aria-label="每页条数" value={pageSize}
            onChange={(e) => { setPageSize(Number(e.target.value)); goTo(1); }}>
            {[10, 20, 50].map((size) => <option key={size} value={size}>{size} 条 / 页</option>)}
          </select>
          <select aria-label="排序" value={fields.sort} onChange={(e) => change({ sort: e.target.value })}>
            <option value="updated_desc">最近修改</option><option value="name_asc">名称排序</option>
          </select>
        </div>
        <div className="list-body" ref={listBody}>
          {error ? <p className="error" role="alert">{error}</p>
            : !rows ? <div className="empty" role="status">正在查询…</div>
            : rows.length ? rows.slice(start, start + pageSize).map((p) =>
                <ProgramRow key={p.id} p={p} termMap={hub.termMap} select={setSelected} />) :
              <div className="empty"><Icon name="folder" size={40} />
                {!hub.settings.svnRootPath ? <><h2>建立本地程序库</h2><p>先设置 SVN 根目录、导入词典，再执行只读扫描。</p>
                  <button className="primary" onClick={hub.configure}>前往词典与设置</button></>
                  : <><h2>没有找到程序</h2>
                    <p>请调整筛选条件，或扫描本地目录。</p>
                    <button onClick={reset}>重置筛选</button></>}
              </div>}
        </div>
        {rows && pages > 1 && <Pagination page={current} pages={pages} start={start + 1}
          end={Math.min(start + pageSize, rows.length)} total={rows.length} goTo={goTo} />}
      </section>
    </div>
    {selected && <Review key={selected} id={selected} hub={hub} close={() => setSelected("")} />}
  </div>;
}

function Pagination({ page, pages, start, end, total, goTo }: {
  page: number; pages: number; start: number; end: number; total: number; goTo: (page: number) => void;
}) {
  // 小范围直接列出页码，长列表始终保留首页、末页和当前位置。
  const numbers = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1)
    : page <= 4 ? [1, 2, 3, 4, 5, null, pages]
    : page >= pages - 3 ? [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages]
    : [1, null, page - 1, page, page + 1, null, pages];
  return <div className="pagination" role="navigation" aria-label="程序分页">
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

type RowProps = { termMap: Hub["termMap"]; select: (id: string) => void };

const ProgramRow = memo(function ProgramRow({ p, termMap, select }: RowProps & { p: ProgramRecord }) {
  return <button className="program-row" onClick={() => select(p.id)}>
    <span className="tile"><Icon name={p.kind === "hcp_dir" ? "folder" : "zip"} size={22} /></span>
    <span className="row-body">
      <span className="row-top"><span className="kind">{p.kind === "hcp_dir" ? "汇川工程" : "ZIP"}</span>
        {p.availability === "missing" && <span className="danger">缺失</span>}
        <span className="meta">{p.fileCount} 个文件 · {bytes(p.sizeBytes)} · {time(p.sourceUpdatedAt)}</span>
      </span>
      <strong>{p.displayName}</strong>
      <Summary config={p.config} termMap={termMap} />
    </span><Icon name="arrow" /></button>;
});
