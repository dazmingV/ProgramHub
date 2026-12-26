import { useState } from "react";
import {
  suggestCustomerCandidates,
  type DictionaryTerm,
  type ExportRecord,
  type ProgramConfig,
  type ProgramRecord,
} from "@program-hub/core";
import { programPath, recordLocation, request, useAction, useQuery, type ExportResult, type Hub } from "./api";
import { bytes, Feedback, Icon, kinds, labels, Modal, multiples, singles, Tags, TermSelect, time } from "./ui";
import { TermEditor, type Editor } from "./TermEditor";

type Props = { hub: Hub; close: () => void };

export function Review({ id, hub, close }: Props & { id: string }) {
  const { data, error } = useQuery<ProgramRecord>(programPath(id));
  if (!data) return <Modal drawer title="程序详情" close={close}>
    <div className="modal-body">{error ? <Feedback error={error} /> : "正在读取程序…"}</div></Modal>;
  return <Details initial={data} hub={hub} close={close} />;
}

function Details({ initial, hub, close }: Props & { initial: ProgramRecord }) {
  const [program, setProgram] = useState(initial);
  const [config, setConfig] = useState(program.config);
  const [notes, setNotes] = useState(program.notes);
  const [pendingCustomer, setPendingCustomer] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor>();
  const [mode, setMode] = useState<"export" | "record">();
  const action = useAction();
  const route = programPath(program.id);
  const missing = program.availability === "missing";
  const dirty = pendingCustomer !== null ||
    JSON.stringify(config) !== JSON.stringify(program.config) ||
    notes !== program.notes;
  function change(patch: Partial<ProgramConfig>) {
    action.clear();
    if ("customerId" in patch) setPendingCustomer(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }
  function saved(term: DictionaryTerm) {
    for (const key of singles) if (kinds[key] === term.kind) change({ [key]: term.id });
    for (const key of multiples) if (kinds[key] === term.kind) change({ [key]: [...config[key], term.id] });
    hub.refresh();
    setEditor(undefined);
  }
  const save = () => action.run(async () => {
    let nextConfig = config;
    if (pendingCustomer) {
      const existing = hub.terms.find(
        (term) => term.kind === "customer" && term.canonicalName.toLowerCase() === pendingCustomer.toLowerCase(),
      );
      const term = existing ?? await request<DictionaryTerm>("dictionaries", "POST", {
        kind: "customer", canonicalName: pendingCustomer,
      });
      nextConfig = { ...config, customerId: term.id };
    }
    const result = await request<ProgramRecord>(route, "PUT", {
      config: nextConfig, notes, verifyStatus: "verified",
    });
    setProgram(result);
    setConfig(result.config);
    setNotes(result.notes);
    setPendingCustomer(null);
    hub.refresh();
    return "修改已保存并标记为已核对。";
  });
  const reveal = () => action.run(async () => {
    await request(route + "/reveal", "POST", { record: true });
    return "已在文件管理器中定位并记录取用。";
  });
  const customerCandidates = config.customerId === null && pendingCustomer === null
    ? suggestCustomerCandidates(program.relativePath, hub.terms)
    : [];
  const adoptCustomer = (canonicalName: string) => {
    action.clear();
    const existing = hub.terms.find(
      (term) => term.kind === "customer" && term.canonicalName.toLowerCase() === canonicalName.toLowerCase(),
    );
    if (existing) {
      setPendingCustomer(null);
      setConfig((prev) => ({ ...prev, customerId: existing.id }));
    } else {
      setConfig((prev) => ({ ...prev, customerId: null }));
      setPendingCustomer(canonicalName);
    }
  };
  const dismiss = () => { if (!dirty || window.confirm("放弃尚未保存的修改？")) close(); };

  return <Modal drawer title="程序详情" close={dismiss} busy={action.pending}>
    <div className="modal-body stack">
      <section className="source">
        <div className="between source-head">
          <strong>{program.displayName}</strong>
          <span className={program.verifyStatus === "verified" ? "tag" : "tag unknown"}>
            {program.verifyStatus === "verified" ? "已核对" : "自动初筛"}
          </span>
        </div>
        <p className="path">{program.relativePath}</p>
        <small>{missing && "本地缺失 · "}{time(program.sourceUpdatedAt)} · {program.fileCount} 个文件 · {bytes(program.sizeBytes)}</small>
      </section>
      <div className="between"><h2>配置标签</h2>
        <button className="link" onClick={() => { action.clear(); setEditor({ mode: "create", kind: "customer" }); }}>
          <Icon name="plus" />新增词项</button></div>
      <fieldset disabled={action.pending} className="stack">
        <div className="pair">{singles.map((field) => <TermSelect key={field} field={field} terms={hub.terms}
          value={config[field]} placeholder="未标注" onChange={(value) => change({ [field]: value || null })} />)}</div>
        {pendingCustomer && <div className="suggest-row">
          <small>待新建</small>
          <div className="choices">
            <button type="button" className="token" aria-label={"取消新建客户 " + pendingCustomer}
              onClick={() => { action.clear(); setPendingCustomer(null); }}>
              待保存时新建客户：{pendingCustomer}<Icon name="close" size={13} />
            </button>
          </div>
        </div>}
        {customerCandidates.length > 0 && <div className="suggest-row">
          <small>疑似客户</small>
          <div className="choices">{customerCandidates.map((candidate) =>
            <button type="button" key={candidate} className="token" onClick={() => adoptCustomer(candidate)}>
              <Icon name="plus" size={13} />设为客户：{candidate}</button>)}</div>
        </div>}
        {multiples.map((field) => <div key={field}><div className="label">{labels[kinds[field]]}
          <small>（多选）</small></div>
          <Tags terms={hub.terms} field={field} values={config[field]} onChange={(values) => change({ [field]: values })} />
        </div>)}
        <label>程序备注<textarea rows={2} placeholder="记录现场配置或特殊要求" value={notes}
          onChange={(e) => { action.clear(); setNotes(e.target.value); }} /></label>
      </fieldset>
    </div>
    <Feedback {...action} />
    {dirty && <small className="save-hint">请先保存修改，再定位、记录或导出。</small>}
    <div className="modal-foot">
      <button disabled={!dirty || action.pending} className="primary save-changes" onClick={save}>
        <Icon name="check" />保存修改</button>
      <button disabled={missing || dirty || action.pending} onClick={reveal}><Icon name="folder" />一键定位</button>
      <button disabled={dirty || action.pending} onClick={() => { action.clear(); setMode("record"); }}>仅记录取用</button>
      <button disabled={missing || dirty || action.pending} className="primary"
        onClick={() => { action.clear(); setMode("export"); }}><Icon name="export" />打包导出</button>
    </div>
    {editor && <TermEditor editor={editor} saved={saved} close={() => setEditor(undefined)} />}
    {mode && <Issue program={program} hub={hub} exporting={mode === "export"} close={() => setMode(undefined)} />}
  </Modal>;
}

function Issue({ program, hub, exporting, close }: Props & { program: ProgramRecord; exporting: boolean }) {
  const [sn, setSn] = useState("");
  const [notes, setNotes] = useState("");
  const [clean, setClean] = useState(hub.settings.defaultCleanExport);
  const [result, setResult] = useState<ExportResult>();
  const [record, setRecord] = useState<ExportRecord>();
  const action = useAction();
  const submit = () => action.run(async () => {
    const details = { serialNumber: sn, notes };
    if (exporting) {
      setResult(await request<ExportResult>(programPath(program.id) + "/export", "POST", { ...details, cleanMode: clean }));
    } else {
      setRecord(await request<ExportRecord>("records", "POST", { ...details, programId: program.id }));
    }
  });
  return <Modal title={result ? "导出成功" : record ? "已记录取用" : exporting ? "打包导出" : "仅记录取用"}
    busy={action.pending} close={close}>
    <div className="modal-body stack">
      <strong>{program.displayName}</strong>
      {result ? <>
        <div className="comparison">
          <div>打包前（含系统文件）<strong>{result.before.fileCount} 个文件 · {bytes(result.before.sizeBytes)}</strong></div>
          <Icon name="arrow" />
          <div>{clean && program.kind === "hcp_dir" ? "清理后" : "打包后"}<strong>{result.after.fileCount} 个文件 · {bytes(result.after.sizeBytes)}</strong></div>
        </div>
        <div>导出文件 · {bytes(result.archiveBytes)}<p className="path">{result.exportPath}</p></div>
        <button disabled={action.pending} onClick={() => action.run(async () => {
          await recordLocation(result.record.id);
          return "已定位导出文件。";
        })}><Icon name="folder" />在文件管理器中查看导出文件</button>
      </> : record ? <p>设备 SN {record.serialNumber ?? "--"}，可前往「SN 取用记录」查看。</p> :
        <fieldset className="stack" disabled={action.pending}>
          {exporting && (program.kind === "zip_file" ? <p>将无损复制原 ZIP 文件。</p> :
            <div><label className="check"><input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} />
              干净打包</label><small>按设置剔除 BackUP、Simulator、.tmp、.datBAK 等冗余文件。取消勾选可原样打包。</small></div>)}
          <label>设备 SN<input placeholder="选填" value={sn} onChange={(e) => setSn(e.target.value)} /></label>
          <label>发放备注<textarea rows={3} placeholder="选填" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </fieldset>}
      <Feedback {...action} />
    </div>
    <div className="modal-foot">
      <button disabled={action.pending} onClick={close}>{result || record ? "完成" : "取消"}</button>
      {!result && !record && <button className="primary" disabled={action.pending} onClick={submit}>
        {action.pending ? "提交中…" : exporting ? "确认导出" : "确认记录"}</button>}
    </div>
  </Modal>;
}
