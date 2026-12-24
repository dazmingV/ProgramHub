import { useEffect, useRef, useState } from "react";
import { request, type Health, useAction } from "./api";
import { Feedback, Modal } from "./ui";

type VersionEntry = { id: string; version: string; activatedAt: string };
type Status = { configured: boolean; development?: boolean; notes?: string; latest?: { version: string; notes: string };
  history: { current: string; versions: VersionEntry[] } };

export function Updates({ health, open, setOpen, blocked }: {
  health: Health; open: boolean; setOpen: (value: boolean) => void; blocked: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [file, setFile] = useState<File>();
  const [restart, setRestart] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  const latest = status?.latest;
  const history = status?.history;
  const development = health.development === true;
  useEffect(() => {
    let active = true;
    setError("");
    setStatus(undefined);
    request<Status>("updates").then((result) => {
      if (!active) return;
      setStatus(result);
      if (result.latest && !revision && !health.rollback) setOpen(true);
    }, () => {
      if (active) setError("更新目录不可用或清单校验失败。可以继续使用当前版本，或选择本地 ZIP。");
    });
    return () => { active = false; };
  }, [revision, setOpen, health.rollback]);

  if (!open) return null;
  const clearFile = () => {
    setFile(undefined);
    if (input.current) input.current.value = "";
    action.clear();
  };
  const close = () => { clearFile(); setOpen(false); };
  const waitForRestart = async (version: string) => {
    setRestart(version);
    for (let i = 0; i < 90; i++) {
      await new Promise((done) => setTimeout(done, 1000));
      try {
        const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(2000) });
        if (!res.ok) continue;
        const next: Health = await res.json();
        if (next.version === version || next.rollback) {
          location.reload();
          return;
        }
      } catch { /* 切换进程期间服务会短暂离线。 */ }
    }
    throw new Error("等待重启超时。请确认服务已启动后刷新页面。");
  };
  const apply = () => action.run(async () => {
    const response = await fetch("/api/updates/apply", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Confirm-Update": "yes",
        ...(!file && latest && { "X-Package-Version": latest.version }) },
      body: file ?? null,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "升级失败。");
    await waitForRestart(result.version);
  });
  const rollback = (entry: VersionEntry) => {
    if (!window.confirm(`确定回退到 v${entry.version}？服务将自动重启，当前数据会保留。`)) return;
    void action.run(async () => {
      const response = await fetch("/api/updates/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Confirm-Update": "yes" },
        body: JSON.stringify({ id: entry.id, confirm: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "回退失败。");
      await waitForRestart(result.version);
    });
  };

  return <Modal title="版本与更新" close={close} busy={action.pending}>
    <div className="modal-body stack">
      <h2>程序中心 v{health.version} <small>{development ? "源码开发模式 · Git 管理" : "Windows x64"}</small></h2>
      {restart ? <p role="status">正在切换到 v{restart}，请等待服务重启。</p> : <>
        {development ? <>
          <p className="notice">当前版本由 scripts/windows-release.json 管理。源码请通过 Git 提交、切换分支或回退提交；ZIP 更新和一键回退请在绿色版中使用，避免覆盖未提交的代码。</p>
          {status?.notes && <section className="release-notes" aria-label="本版更新内容"><strong>本版更新内容</strong>
            <p>{status.notes}</p><small>完整迭代记录见项目根目录 CHANGELOG.md</small></section>}
        </> : <>
        <div className="between">
          <strong>{latest ? "发现新版本 v" + latest.version : !status && !error ? "正在检查更新…" :
            status?.configured ? "已是最新版本" : "离线更新"}</strong>
          <button className="link" disabled={action.pending || (!status && !error)}
            onClick={() => { clearFile(); setRevision(revision + 1); }}>重新检查</button>
        </div>
        {latest && <p className="notice">{latest.notes}</p>}
        {status && !status.configured && <small>如需自动检查，请在启动脚本旁的「更新目录.txt」填写共享目录。</small>}
        {error && <p className="muted">{error}</p>}
        <label>本地升级包（完整 ZIP）
          <input ref={input} type="file" accept=".zip" disabled={action.pending}
            onChange={(e) => { setFile(e.target.files?.[0]); action.clear(); }} />
        </label>
        {file && latest && <div className="between">已选择本地包
          <button className="link" disabled={action.pending} onClick={clearFile}>改用共享目录</button></div>}
        {blocked ? <p className="danger">请先保存目录设置并等待扫描结束。</p> :
          <small>确认后会检查升级包、备份数据库并重启服务。请仅使用可信来源的升级包，并先保存其他页面的修改。</small>}
        </>}
        {history && history.versions.length > 0 && <section className="version-history" aria-label="版本记录">
          <div className="between"><strong>{development ? "当前源码版本" : "版本记录"}</strong><small>{development ? "scripts/windows-release.json" : "version-history.json"}</small></div>
          <div className="version-list">{[...history.versions].reverse().map((entry) => {
            const current = entry.id === history.current;
            return <div className="version-row" key={entry.id || "base"}>
              <div><strong>v{entry.version}</strong>{current && <span className="version-current">当前版本</span>}
                <small>{new Date(entry.activatedAt).toLocaleString("zh-CN", { hour12: false })}</small></div>
              {!current && !development && <button disabled={blocked || action.pending} onClick={() => rollback(entry)}>回退到此版本</button>}
            </div>;
          })}</div>
          <small>{development ? "提交到 GitHub 后，可在提交历史中查看和回退源码版本。" : "回退会复用保留的旧版本并自动重启，不会覆盖当前数据库。"}</small>
        </section>}
      </>}
      <Feedback {...action} />
    </div>
    <div className="modal-foot">
      <button disabled={action.pending} onClick={close}>{latest ? "稍后提醒" : "关闭"}</button>
      {!restart && !development && <button className="primary" disabled={blocked || action.pending || (!latest && !file)} onClick={apply}>
        {action.pending ? "正在校验…" : "确认更新并重启"}</button>}
    </div>
  </Modal>;
}
