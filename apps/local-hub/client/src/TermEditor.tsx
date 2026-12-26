import { useState } from "react";
import { COMMON_CUSTOMER_ID, DIMENSION_KINDS, type DictionaryTerm, type DimensionKind } from "@program-hub/core";
import { request, useAction } from "./api";
import { Feedback, labels, Modal } from "./ui";

export type Editor = { mode: "create"; kind: DimensionKind } | { mode: "edit"; term: DictionaryTerm };

export function TermEditor({ editor, close, saved }: {
  editor: Editor; close: () => void; saved: (term: DictionaryTerm) => void;
}) {
  const editing = editor.mode === "edit";
  const term = editing ? editor.term : undefined;
  const common = term?.id === COMMON_CUSTOMER_ID;
  const [kind, setKind] = useState(editing ? editor.term.kind : editor.kind);
  const [id, setId] = useState(term?.id ?? "");
  const [canonicalName, setName] = useState(term?.canonicalName ?? "");
  const [aliases, setAliases] = useState(term?.aliases.join("、") ?? "");
  const [order, setOrder] = useState(String(term?.sortOrder ?? 0));
  const [enabled, setEnabled] = useState(term?.enabled ?? true);
  const action = useAction();
  const save = () => action.run(async () => {
    const input = {
      ...(id.trim() ? { id: id.trim() } : {}), kind, canonicalName, enabled,
      sortOrder: Number(order), aliases: aliases.split(/[、,，\n]/u).map((v) => v.trim()).filter(Boolean),
    };
    const result = await request<DictionaryTerm>(editing ? "dictionaries/" + encodeURIComponent(editor.term.id)
      : "dictionaries", editing ? "PUT" : "POST", input);
    saved(result);
  });
  return <Modal title={editing ? "编辑词项" : "新增词项"} close={close} busy={action.pending}>
    <form onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="modal-body stack">
        <div className="pair">
          <label>维度<select value={kind} disabled={editing} onChange={(e) => setKind(e.target.value as DimensionKind)}>
            {DIMENSION_KINDS.map((k) => <option key={k} value={k}>{labels[k]}</option>)}</select></label>
          <label>排序值<input type="number" step={1} required value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        </div>
        <label>词项 ID<input disabled={editing} value={id} placeholder="留空自动生成"
          onChange={(e) => setId(e.target.value)} /></label>
        <label>标准名称<input required disabled={common} value={canonicalName}
          onChange={(e) => setName(e.target.value)} /></label>
        <label>别名<input placeholder="多个别名用顿号分隔" value={aliases} onChange={(e) => setAliases(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={enabled} disabled={common}
          onChange={(e) => setEnabled(e.target.checked)} />启用词项</label>
        <Feedback {...action} />
      </div>
      <div className="modal-foot"><button type="button" disabled={action.pending} onClick={close}>取消</button>
        <button className="primary" disabled={action.pending || !canonicalName.trim()}>{action.pending ? "保存中…" : "保存词项"}</button></div>
    </form>
  </Modal>;
}
