import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { getAdminDictionaries, saveDictionaryTerm } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { DictionaryKind, DictionaryTermView, SaveDictionaryTermRequest } from '@shared/api.interface';

const KIND_LABELS: Record<DictionaryKind, string> = {
  customer: '客户', model: '机型', tube_count: '管数', feature: '功能', module: '模块',
};

const EMPTY: SaveDictionaryTermRequest = {
  id: '', kind: 'customer', canonicalName: '', aliases: [], enabled: true, sortOrder: 0,
};

export default function DictionaryManagementPage() {
  const [items, setItems] = useState<DictionaryTermView[]>([]);
  const [editing, setEditing] = useState<SaveDictionaryTermRequest>();
  const [aliasesText, setAliasesText] = useState('');

  const load = () => getAdminDictionaries().then(setItems).catch((cause: Error) => toast.error(cause.message));
  useEffect(() => { void load(); }, []);

  const open = (item: DictionaryTermView | undefined) => {
    const value = item ?? EMPTY;
    setEditing({ ...value, aliases: [...value.aliases] });
    setAliasesText(value.aliases.join('，'));
  };
  const save = async () => {
    if (editing === undefined) return;
    try {
      await saveDictionaryTerm({
        ...editing,
        aliases: aliasesText.split(/[，,]/u).map((value) => value.trim()).filter(Boolean),
      });
      toast.success('字典项已保存');
      setEditing(undefined);
      await load();
    } catch (cause) { toast.error((cause as Error).message); }
  };

  return <main className="page-container">
    <div className="page-heading"><div><p className="eyebrow">管理后台</p><h1>配置字典</h1><p>已被程序引用的词项请停用，不要改写历史程序含义。</p></div><Button onClick={() => open(undefined)}>新增字典项</Button></div>
    <div className="table-shell"><table className="data-table"><thead><tr><th>类型</th><th>标准名称</th><th>稳定 ID</th><th>别名</th><th>状态</th><th /></tr></thead><tbody>
      {items.map((item) => <tr key={item.id}><td>{KIND_LABELS[item.kind]}</td><td className="font-medium">{item.canonicalName}</td><td><code>{item.id}</code></td><td>{item.aliases.join('、') || '--'}</td><td>{item.enabled ? '启用' : '停用'}</td><td className="text-right"><Button variant="ghost" size="sm" onClick={() => open(item)}>编辑</Button></td></tr>)}
    </tbody></table></div>
    {editing && <div className="modal-backdrop" role="presentation"><div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="dictionary-dialog-title">
      <h2 id="dictionary-dialog-title">{items.some((item) => item.id === editing.id) ? '编辑字典项' : '新增字典项'}</h2>
      <div className="form-stack">
        <label className="field"><span>类型</span><select value={editing.kind} disabled={items.some((item) => item.id === editing.id)} onChange={(event) => setEditing({ ...editing, kind: event.target.value as DictionaryKind })}>{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field"><span>稳定 ID</span><Input value={editing.id} disabled={items.some((item) => item.id === editing.id)} onChange={(event) => setEditing({ ...editing, id: event.target.value })} placeholder="例如：model_easy521" /></label>
        <label className="field"><span>标准名称</span><Input value={editing.canonicalName} onChange={(event) => setEditing({ ...editing, canonicalName: event.target.value })} /></label>
        <label className="field"><span>别名（逗号分隔）</span><Input value={aliasesText} onChange={(event) => setAliasesText(event.target.value)} /></label>
        <label className="field"><span>排序</span><Input type="number" value={editing.sortOrder} onChange={(event) => setEditing({ ...editing, sortOrder: Number(event.target.value) })} /></label>
        <label className="switch-row"><Switch checked={editing.enabled} onCheckedChange={(enabled) => setEditing({ ...editing, enabled })} /><span>启用</span></label>
      </div>
      <div className="modal-actions"><Button variant="outline" onClick={() => setEditing(undefined)}>取消</Button><Button onClick={save}>保存</Button></div>
    </div></div>}
  </main>;
}
