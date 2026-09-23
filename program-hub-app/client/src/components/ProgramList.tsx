import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ProgramView } from '@shared/api.interface';

const formatBytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

export function ProgramList({ items, emptyText }: { items: ProgramView[]; emptyText: string }) {
  if (items.length === 0) {
    return <div className="empty-state">{emptyText}</div>;
  }
  return (
    <div className="table-shell">
      <table className="data-table">
        <thead>
          <tr>
            <th>程序文件</th>
            <th>客户</th>
            <th>配置</th>
            <th>版本</th>
            <th>更新时间</th>
            <th aria-label="操作" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.id}:${item.fileRevisionId}`}>
              <td>
                <div className="font-medium">{item.fileName}</div>
                <div className="subtle">{formatBytes(item.sizeBytes)}</div>
              </td>
              <td>
                <Badge variant={item.customerName === '通用' ? 'secondary' : 'default'}>
                  {item.customerName ?? '历史程序'}
                </Badge>
              </td>
              <td>
                {item.parseStatus === 'structured' ? (
                  <>
                    <div>{item.modelName} · {item.tubeCountName}</div>
                    <div className="subtle">{[...item.featureNames, ...item.moduleNames].join('、') || '空配置集合'}</div>
                  </>
                ) : (
                  <span className="subtle">仅支持文件名检索</span>
                )}
              </td>
              <td>{item.version ?? '--'}</td>
              <td>{new Date(item.businessUpdatedAt).toLocaleString('zh-CN')}</td>
              <td className="text-right">
                <Button asChild variant="outline" size="sm">
                  <Link to={`/programs/${encodeURIComponent(item.id)}`}>查看详情</Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
