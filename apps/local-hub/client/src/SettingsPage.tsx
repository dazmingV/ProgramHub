import { useEffect, useState } from "react";
import {
  COMMON_CUSTOMER_ID, DIMENSION_KINDS, type CustomerFolderRule, type DictionaryTerm, type DimensionKind,
  type LocalHubSettings, type SnapshotV1,
} from "@program-hub/core";
import { ApiError, request, useAction, type Hub, type Stats } from "./api";
import { Feedback, Icon, labels, time } from "./ui";
import { TermEditor, type Editor } from "./TermEditor";

export function SettingsPage({ hub }: { hub: Hub }) {
  return <>
    <div className="page-head"><h1>词典与设置</h1></div>
    <div className="settings-grid">
      <Directories hub={hub} key={JSON.stringify(hub.settings)} />
      <Dictionary hub={hub} />
      <CustomerRules hub={hub} />
      <Snapshot hub={hub} />
    </div>
  </>;
}

function Directories({ hub }: { hub: Hub }) {
  const [draft, setDraft] = useState(hub.settings);
  const [full, setFull] = useState(false);
  const [ignore, setIgnore] = useState("");
  const [patterns, setPatterns] = useState(draft.cleanExcludePatterns.join("\n"));
  const action = useAction();
  const result = hub.lastScan;
  const change = (patch: Partial<LocalHubSettings>) => setDraft({ ...draft, ...patch });
  const dirs = Array.from(new Set([...draft.ignoredDirs, ignore.trim()].filter(Boolean)));
  const input = { ...draft, ignoredDirs: dirs, cleanExcludePatterns: patterns.split("\n").map((p) => p.trim()).filter(Boolean) };
  const dirty = JSON.stringify(input) !== JSON.stringify(hub.settings);
  const { setSettingsDirty } = hub;
  useEffect(() => {
    setSettingsDirty(dirty);
    return () => setSettingsDirty(false);
  }, [dirty, setSettingsDirty]);
  const add = () => { change({ ignoredDirs: dirs }); setIgnore(""); };
  const save = () => action.run(async () => {
    const next = await request<LocalHubSettings>("settings", "PUT", input);
    setDraft(next);
    setIgnore("");
    hub.resetScan();
    hub.refresh();
    return "设置已保存。";
  });
  return <section className="card pad stack">
    <h2><Icon name="folder" size={20} />目录与扫描</h2>
    <fieldset className="stack" disabled={action.pending || hub.scanning}>
      <label>SVN 根目录<textarea className="directory" rows={2} aria-label="SVN 根目录" value={draft.svnRootPath} placeholder="填写本机 SVN 工作副本的绝对路径"
        onChange={(e) => change({ svnRootPath: e.target.value.replace(/[\r\n]/gu, "") })} /></label>
      <label>导出目录<textarea className="directory" rows={2} aria-label="导出目录" value={draft.exportRootPath} placeholder="选择 SVN 工作副本以外的目录"
        onChange={(e) => change({ exportRootPath: e.target.value.replace(/[\r\n]/gu, "") })} /></label>
      <div><label htmlFor="ignore">忽略目录</label>
        <div className="inline"><input id="ignore" value={ignore} placeholder="输入目录名，按回车添加"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) add(); }}
          onChange={(e) => setIgnore(e.target.value)} />
          <button disabled={!ignore.trim()} onClick={add}>添加</button></div>
        {draft.ignoredDirs.length > 0 && <div className="choices">{draft.ignoredDirs.map((dir) =>
          <button className="token" key={dir} aria-label={"移除 " + dir}
            onClick={() => change({ ignoredDirs: draft.ignoredDirs.filter((v) => v !== dir) })}>{dir}<Icon name="close" size={14} /></button>)}</div>}
      </div>
      <label className="check"><input type="checkbox" checked={draft.defaultCleanExport}
        onChange={(e) => change({ defaultCleanExport: e.target.checked })} />默认干净打包</label>
      <details><summary>干净打包排除规则<Icon name="down" /></summary>
        <label>每行一条排除规则<textarea rows={5} value={patterns} onChange={(e) => setPatterns(e.target.value)} /></label>
      </details>
      <div>
        <label className="check"><input type="checkbox" checked={full}
          onChange={(e) => setFull(e.target.checked)} />全量深扫</label>
        <small>默认快速增量扫描。仅改动工程子目录内的文件时，请勾选全量深扫以刷新统计。</small>
      </div>
      <div className="inline">
        <button className={dirty ? "primary" : ""} disabled={!dirty} onClick={save}>{action.pending ? "保存中…" : "保存设置"}</button>
        <button className={dirty ? "" : "primary"} disabled={dirty || !draft.svnRootPath}
          onClick={() => { action.clear(); hub.scan(full); }}><Icon name="scan" />{hub.scanning ? "扫描中…" : "立即只读扫描"}</button>
        {dirty && <small>先保存设置</small>}
      </div>
    </fieldset>
    <Feedback {...action} />
    {result && <div className="stats" role="status">
      <strong>可用 {result.totalAvailable} 个程序 · {result.durationMs} ms</strong>
      <span>新增 {result.added} · 保留更新 {result.updated} · 复用统计 {result.reused} · 缺失 {result.missing} · 忽略目录 {result.skippedIgnoredDirs} · 跳过链接 {result.skippedSymlinks}</span>
    </div>}
  </section>;
}

function Dictionary({ hub }: { hub: Hub }) {
  const [kind, setKind] = useState<DimensionKind>("plc_model");
  const [editor, setEditor] = useState<Editor>();
  const action = useAction();
  const items = hub.terms.filter((t) => t.kind === kind);
  const seed = () => action.run(async () => {
    const result = await request<{ added: number; skipped: number; supplemented: number }>("dictionaries/seed", "POST");
    hub.refresh();
    return `新增 ${result.added} 个词项，跳过已有 ${result.skipped} 个，为 ${result.supplemented} 个程序补齐标签。`;
  });
  const reextract = () => action.run(async () => {
    const { supplemented } = await request<{ supplemented: number }>("programs/reextract", "POST");
    hub.refresh();
    return supplemented ? `已为 ${supplemented} 个程序补齐标签。` : "初筛完成，没有可补充的标签。";
  });
  const change = (term: DictionaryTerm, remove: boolean) => action.run(async () => {
    if (remove && !window.confirm("删除词项「" + term.canonicalName + "」？")) return;
    try {
      await request("dictionaries/" + encodeURIComponent(term.id), remove ? "DELETE" : "PUT",
        remove ? undefined : { enabled: !term.enabled });
      hub.refresh();
    } catch (error) {
      if (remove && error instanceof ApiError && error.status === 409) {
        throw new Error("该词项已被程序引用，不能删除。请改用「停用」，保留已有配置。", { cause: error });
      }
      throw error;
    }
  });
  return <section className="card pad stack dictionary">
    <div className="between"><h2><Icon name="book" size={20} />配置词典</h2>
      <button className="link" disabled={action.pending} onClick={seed}>一键导入汇川常用词典</button></div>
    <div className="tabs">{DIMENSION_KINDS.map((k) => <button key={k} aria-pressed={k === kind}
      onClick={() => { setKind(k); action.clear(); }}>{labels[k]}</button>)}</div>
    <div className="between"><span className="muted">{items.length} 个词项</span>
      <div className="inline">
        <button disabled={action.pending || hub.scanning} onClick={reextract}><Icon name="sync" />重新初筛</button>
        <button disabled={action.pending} onClick={() => { action.clear(); setEditor({ mode: "create", kind }); }}>
          <Icon name="plus" />新增词项</button>
      </div>
    </div>
    <small>导入词典时自动补标。修改词项后可重新初筛，补充缺失标签，保留已有标签。</small>
    <Feedback {...action} />
    <div className="term-list">
      {items.map((term) => <div key={term.id} className="term-row">
        <div><strong>{term.canonicalName}</strong>{!term.enabled && <small>（已停用）</small>}
          <small className="aliases">{term.aliases.join("、") || "暂无别名"}</small></div>
        <button className="link" disabled={action.pending} onClick={() => {
          action.clear(); setEditor({ mode: "edit", term });
        }}>编辑</button>
        {term.id === COMMON_CUSTOMER_ID ? <small>内置锁定</small> : <>
          <button className="quiet" disabled={action.pending} onClick={() => change(term, false)}>{term.enabled ? "停用" : "启用"}</button>
          <button className="quiet" disabled={action.pending} onClick={() => change(term, true)}>删除</button>
        </>}
      </div>)}
      {!items.length && <p className="muted">暂无词项。首次扫描前请先导入常用词典。</p>}
    </div>
    {editor && <TermEditor editor={editor} close={() => setEditor(undefined)} saved={(term) => {
      setEditor(undefined); setKind(term.kind); hub.refresh();
    }} />}
  </section>;
}

function CustomerRules({ hub }: { hub: Hub }) {
  const [pattern, setPattern] = useState("");
  const [customerId, setCustomerId] = useState("");
  const action = useAction();
  const rules = hub.settings.customerFolderRules ?? [];
  const customers = hub.terms.filter((t) => t.kind === "customer" && t.enabled);
  const save = (next: readonly CustomerFolderRule[], notice: string) => action.run(async () => {
    await request<LocalHubSettings>("settings", "PUT", { ...hub.settings, customerFolderRules: next });
    hub.refresh();
    return notice;
  });
  const add = () => save([...rules, { pattern: pattern.trim(), customerId, enabled: true }], "规则已添加，点「重新初筛」为程序补标。")
    .then(() => { setPattern(""); setCustomerId(""); });
  return <section className="card pad stack">
    <h2><Icon name="book" size={20} />客户识别</h2>
    <small>扫描或重新初筛时，系统会从文件夹和工程名称中自动提取客户并补齐空白标签。仅在文件夹名与客户名不一致时，才需要添加规则。</small>
    <div className="inline">
      <input aria-label="客户文件夹名" value={pattern} placeholder="输入文件夹名称"
        onChange={(e) => setPattern(e.target.value)} />
      <select aria-label="对应客户" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
        <option value="">选择客户</option>
        {customers.map((t) => <option key={t.id} value={t.id}>{t.canonicalName}</option>)}
      </select>
      <button disabled={action.pending || !pattern.trim() || !customerId} onClick={add}>添加规则</button>
    </div>
    <Feedback {...action} />
    <div className="term-list">
      {rules.length ? rules.map((rule, index) => <div key={rule.pattern + index} className="term-row">
        <div><strong>{rule.pattern}</strong><small className="aliases">→ {hub.termMap.get(rule.customerId)?.canonicalName ?? rule.customerId}</small></div>
        <button className="quiet" disabled={action.pending}
          onClick={() => save(rules.filter((_, i) => i !== index), "规则已删除。")}>删除</button>
      </div>) : <p className="muted">未设置规则，使用自动识别。</p>}
    </div>
  </section>;
}

function Snapshot({ hub }: { hub: Hub }) {
  const [file, setFile] = useState<File>();
  const [mode, setMode] = useState("");
  const action = useAction();
  const download = () => action.run(async () => {
    const snapshot = await request<SnapshotV1>("snapshot/export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    const stamp = time(snapshot.exportedAt).replace(/[-:]/gu, "").replace(" ", "-");
    link.download = "program-hub-snapshot-" + stamp + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "已请求下载 " + link.download;
  });
  const upload = () => action.run(async () => {
    if (!file || !mode) return;
    if (mode === "replace" && !window.confirm("覆盖将替换本机全部词典、程序和取用记录。请先导出备份，确定覆盖？")) return;
    let snapshot;
    try { snapshot = JSON.parse(await file.text()); }
    catch { throw new Error("文件读取失败或 JSON 格式不正确。"); }
    const stats = await request<Stats>("snapshot/import", "POST", { snapshot, mode });
    hub.resetScan();
    hub.refresh();
    return "导入完成，词项 " + stats.dictionaryTerms + " 个，程序 " + stats.programs +
      " 个，标签关联 " + stats.programTags + " 条，取用记录 " + stats.exportRecords + " 条。";
  });
  return <section className="card pad stack sync">
    <div className="between"><h2><Icon name="sync" size={20} />双机快照同步</h2>
      <button disabled={action.pending} onClick={download}><Icon name="export" />导出 JSON 快照</button></div>
    <small>快照包含词典、程序配置、扫描规则和取用历史。保留本机目录路径，不包含程序文件。</small>
    <fieldset className="import-row" disabled={action.pending || hub.scanning}>
      <input aria-label="选择 JSON 快照" type="file" accept=".json,application/json"
        onChange={(e) => { action.clear(); setMode(""); setFile(e.target.files?.[0]); }} />
      <select aria-label="导入模式" value={mode} onChange={(e) => setMode(e.target.value)}>
        <option value="">请选择导入模式</option><option value="merge">合并到本机程序库</option>
        <option value="replace">覆盖，替换本机数据</option></select>
      <button disabled={!file || !mode} onClick={upload}>{action.pending ? "处理中…" : "导入 JSON 快照"}</button>
    </fieldset>
    <Feedback {...action} />
  </section>;
}
