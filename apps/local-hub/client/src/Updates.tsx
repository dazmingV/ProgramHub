import { useEffect, useRef, useState } from "react";
import { request, type Health, useAction } from "./api";
import { Feedback, Modal } from "./ui";

type Status = { configured: boolean; latest?: { version: string; notes: string } };

export function Updates({ health, open, setOpen, blocked }: {
  health: Health; open: boolean; setOpen: (value: boolean) => void; blocked: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [file, setFile] = useState<File>();
  const [hash, setHash] = useState("");
  const [restart, setRestart] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  const latest = status?.latest;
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
    setHash("");
    action.clear();
  };
  const close = () => { clearFile(); setOpen(false); };
  const apply = () => action.run(async () => {
    const response = await fetch("/api/updates/apply", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Confirm-Update": "yes",
        ...(!health.signed && { "X-Package-Hash": hash.trim() }),
        ...(!file && latest && { "X-Package-Version": latest.version }) },
      body: file ?? null,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "升级失败。");
    setRestart(result.version);
    for (let i = 0; i < 90; i++) {
      await new Promise((done) => setTimeout(done, 1000));
      try {
        const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(2000) });
        if (!res.ok) continue;
        const next: Health = await res.json();
        if (next.version === result.version || next.rollback) {
          location.reload();
          return;
        }
      } catch { /* 切换进程期间服务会短暂离线。 */ }
    }
    throw new Error("等待重启超时。请查看启动窗口，确认服务已启动后刷新页面。");
  });

  return <Modal title="版本与更新" close={close} busy={action.pending}>
    <div className="modal-body stack">
      <h2>程序中心 v{health.version} <small>Windows x64</small></h2>
      {restart ? <p role="status">正在切换到 v{restart}，请等待服务重启。</p> : <>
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
            onChange={(e) => { setFile(e.target.files?.[0]); setHash(""); action.clear(); }} />
        </label>
        {file && latest && <div className="between">已选择本地包
          <button className="link" disabled={action.pending} onClick={clearFile}>改用共享目录</button></div>}
        {!health.signed && <label>发布者单独提供的 SHA-256 校验码
          <textarea rows={2} spellCheck={false} value={hash} disabled={action.pending} placeholder="粘贴 64 位校验码" autoComplete="off"
            onChange={(e) => { setHash(e.target.value); action.clear(); }} /></label>}
        {blocked ? <p className="danger">请先保存目录设置并等待扫描结束。</p> :
          <small>确认后会校验升级包、备份数据库并重启服务。请先保存其他页面的修改。</small>}
      </>}
      <Feedback {...action} />
    </div>
    <div className="modal-foot">
      <button disabled={action.pending} onClick={close}>{latest ? "稍后提醒" : "关闭"}</button>
      {!restart && <button className="primary" disabled={blocked || action.pending || (!latest && !file) ||
        (!health.signed && !/^[a-f0-9]{64}$/iu.test(hash.trim()))} onClick={apply}>
        {action.pending ? "正在校验…" : "确认更新并重启"}</button>}
    </div>
  </Modal>;
}
