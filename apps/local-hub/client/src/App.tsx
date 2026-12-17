import { useEffect, useState } from "react";

interface HealthResponse {
  status: string;
  version: string;
  nodeVersion: string;
  dbPath: string;
  stats: {
    dictionaryTerms: number;
    programs: number;
    programTags: number;
    exportRecords: number;
  };
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as HealthResponse;
      })
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "连接本地服务失败");
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="shell">
      <header className="hero">
        <span className="badge">本地单机 MVP · 骨架就绪</span>
        <h1>程序中心</h1>
        <p className="subtitle">只读扫描本地 SVN 汇川程序目录，支持 6 维度标签核对、双模式匹配与干净打包导出。</p>
      </header>

      <section className="card">
        <h2>本地运行状态</h2>
        {error !== null && <p className="error">服务检查失败：{error}</p>}
        {error === null && health === null && <p className="muted">正在检查本地 SQLite 服务…</p>}
        {health !== null && (
          <dl className="status-grid">
            <div>
              <dt>服务版本</dt>
              <dd>v{health.version}（Node {health.nodeVersion}）</dd>
            </div>
            <div>
              <dt>本地数据库</dt>
              <dd className="mono">{health.dbPath}</dd>
            </div>
            <div>
              <dt>当前记录</dt>
              <dd>
                词项 {health.stats.dictionaryTerms} · 程序 {health.stats.programs} · 取用记录{" "}
                {health.stats.exportRecords}
              </dd>
            </div>
          </dl>
        )}
      </section>
    </main>
  );
}
