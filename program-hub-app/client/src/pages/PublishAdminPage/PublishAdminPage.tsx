import { useCallback, useEffect, useState } from 'react';

import { getPublishBatchDetail, getPublishBatches } from '@/api';
import type { PublishBatchDetailView, PublishBatchSummaryView } from '@shared/api.interface';

const STATUS_LABEL: Record<PublishBatchSummaryView['status'], string> = {
  draft: '待上传',
  uploading: '上传中',
  committed: '已提交',
  failed: '失败',
};

const ACTION_LABEL: Record<string, string> = {
  add: '新增',
  replace: '修改',
  rename: '重命名',
  remove: '删除',
};

const formatSummary = (summary: PublishBatchSummaryView['changeSummary']): string =>
  `新增 ${summary.add} · 修改 ${summary.replace} · 重命名 ${summary.rename} · 删除 ${summary.remove}` +
  (summary.error > 0 ? ` · 异常 ${summary.error}` : '');

export default function PublishAdminPage() {
  const [items, setItems] = useState<PublishBatchSummaryView[]>([]);
  const [error, setError] = useState<string>();
  const [detail, setDetail] = useState<PublishBatchDetailView | null>(null);
  const [detailError, setDetailError] = useState<string>();

  const load = useCallback(() => {
    getPublishBatches()
      .then((result) => setItems(result.items))
      .catch((cause: Error) => setError(cause.message));
  }, []);
  useEffect(load, [load]);

  const openDetail = (batchId: string) => {
    setDetailError(undefined);
    getPublishBatchDetail(batchId).then(setDetail).catch((cause: Error) => setDetailError(cause.message));
  };

  const lastCommitted = items.find((item) => item.status === 'committed');

  return (
    <main className="page-container">
      <div className="page-heading">
        <div>
          <p className="eyebrow">管理后台</p>
          <h1>发布管理</h1>
          <p>展示本地发布工具的批次结果；发布操作在办公电脑上通过发布工具人工执行。</p>
        </div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {lastCommitted && (
        <section className="publish-panel">
          <h2>最近一次成功发布</h2>
          <p>
            r{lastCommitted.svnRevision} · 清单 {lastCommitted.manifestHash.slice(0, 12)}… ·{' '}
            {lastCommitted.committedAt ? new Date(lastCommitted.committedAt).toLocaleString('zh-CN') : '--'} ·{' '}
            {formatSummary(lastCommitted.changeSummary)}
          </p>
          <p className="subtle">发布主体：{lastCommitted.publisherId}</p>
        </section>
      )}
      <div className="table-shell">
        <table className="data-table">
          <thead>
            <tr>
              <th>创建时间</th>
              <th>状态</th>
              <th>SVN 修订</th>
              <th>变更摘要</th>
              <th>错误</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{new Date(item.createdAt).toLocaleString('zh-CN')}</td>
                <td>
                  <span className={`status-badge status-${item.status}`}>{STATUS_LABEL[item.status]}</span>
                </td>
                <td>r{item.svnRevision}</td>
                <td>{formatSummary(item.changeSummary)}</td>
                <td>{item.errorMessage ?? '--'}</td>
                <td>
                  <button type="button" className="link-button" onClick={() => openDetail(item.id)}>
                    明细
                  </button>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="empty-state">尚无发布批次。</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {detailError && <div className="error-banner">{detailError}</div>}
      {detail && (
        <section className="publish-panel">
          <h2>
            批次明细：{detail.id.slice(0, 8)}…（{STATUS_LABEL[detail.status]}）
          </h2>
          <p className="subtle">
            仓库 {detail.repositoryId}/{detail.repositoryRelativePath || '.'} · r{detail.svnRevision} · 清单{' '}
            {detail.manifestHash.slice(0, 12)}…
          </p>
          <div className="table-shell">
            <table className="data-table">
              <thead>
                <tr>
                  <th>动作</th>
                  <th>路径</th>
                  <th>大小</th>
                  <th>解析状态</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((item, index) => (
                  <tr key={`${item.path}-${index}`}>
                    <td>{ACTION_LABEL[item.action] ?? item.action}</td>
                    <td>
                      {item.fromPath ? `${item.fromPath} → ` : ''}
                      {item.path}
                    </td>
                    <td>{item.sizeBytes !== null ? `${(item.sizeBytes / 1_000_000).toFixed(2)} MB` : '--'}</td>
                    <td>{item.parseStatus}</td>
                    <td>{item.errorCode ?? (item.renameConfirmed ? '已确认重命名，程序 ID 保留' : '--')}</td>
                  </tr>
                ))}
                {detail.items.length === 0 && (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state">本批次没有变更项目。</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <button type="button" className="link-button" onClick={() => setDetail(null)}>
            关闭明细
          </button>
        </section>
      )}
      {detail === null && detailError === undefined && items.length === 0 && error === undefined && (
        <p className="subtle">加载中…</p>
      )}
    </main>
  );
}
