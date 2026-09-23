import { useEffect, useState } from 'react';

import { getMyDownloads } from '@/api';
import type { DownloadRecordView } from '@shared/api.interface';

export default function DownloadsPage() {
  const [items, setItems] = useState<DownloadRecordView[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => { getMyDownloads().then(setItems).catch((cause: Error) => setError(cause.message)); }, []);
  return (
    <main className="page-container">
      <div className="page-heading"><div><p className="eyebrow">我的下载</p><h1>程序下载追溯</h1><p>记录表示账号发起过下载，不代表设备已安装该版本。</p></div></div>
      {error && <div className="error-banner">{error}</div>}
      <div className="table-shell">
        <table className="data-table">
          <thead><tr><th>时间</th><th>程序</th><th>客户／配置</th><th>SN</th></tr></thead>
          <tbody>
            {items.map((item) => <tr key={item.id}>
              <td>{new Date(item.requestedAt).toLocaleString('zh-CN')}</td>
              <td><div className="font-medium">{item.fileName}</div><div className="subtle">{item.version ?? '--'}</div></td>
              <td>{[item.customer, item.model, item.tubeCount].filter(Boolean).join(' · ') || '历史程序'}</td>
              <td>{item.serialNumber ?? '未填写'}</td>
            </tr>)}
            {items.length === 0 && <tr><td colSpan={4}><div className="empty-state">还没有下载记录。</div></td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
