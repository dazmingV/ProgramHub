import { useEffect, useState } from 'react';

import { getAllDownloads } from '@/api';
import type { DownloadRecordView } from '@shared/api.interface';

export default function AdminDownloadsPage() {
  const [items, setItems] = useState<DownloadRecordView[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => { getAllDownloads().then(setItems).catch((cause: Error) => setError(cause.message)); }, []);
  return <main className="page-container">
    <div className="page-heading"><div><p className="eyebrow">管理后台</p><h1>全局下载记录</h1><p>按请求时间倒序展示，不把下载等同于安装。</p></div></div>
    {error && <div className="error-banner">{error}</div>}
    <div className="table-shell"><table className="data-table"><thead><tr><th>时间</th><th>用户 ID</th><th>程序</th><th>配置</th><th>SN</th></tr></thead><tbody>
      {items.map((item) => <tr key={item.id}><td>{new Date(item.requestedAt).toLocaleString('zh-CN')}</td><td>{item.miaodaUserId}</td><td>{item.fileName}<div className="subtle">{item.version ?? '--'}</div></td><td>{[item.customer, item.model, item.tubeCount].filter(Boolean).join(' · ') || '历史程序'}</td><td>{item.serialNumber ?? '未填写'}</td></tr>)}
      {items.length === 0 && <tr><td colSpan={5}><div className="empty-state">暂无下载记录。</div></td></tr>}
    </tbody></table></div>
  </main>;
}
