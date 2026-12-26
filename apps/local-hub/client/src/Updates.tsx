import { useEffect, useRef, useState } from "react";
import { request, type Health, useAction } from "./api";
import { Feedback, Icon } from "./ui";

type VersionEntry = { id: string; version: string; activatedAt: string };
type Status = {
  configured: boolean;
  development?: boolean;
  notes?: string;
  latest?: { version: string; notes: string };
  history: { current: string; versions: VersionEntry[] };
};

function renderInlineCode(text: string) {
  return text.split(/(`[^`]+`)/gu).map((part, index) =>
    part.startsWith("`") && part.endsWith("`") && part.length > 2
      ? <code key={index}>{part.slice(1, -1)}</code>
      : part);
}

function ReleaseNotesText({ text }: { text: string }) {
  const blocks: Array<{ type: "p"; text: string } | { type: "ul"; items: string[] }> = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^-\s+(.*)$/u.exec(line);
    if (match?.[1]) {
      const last = blocks[blocks.length - 1];
      if (last?.type === "ul") last.items.push(match[1]);
      else blocks.push({ type: "ul", items: [match[1]] });
    } else {
      blocks.push({ type: "p", text: line });
    }
  }
  return <div className="release-notes-body">{blocks.map((block, index) =>
    block.type === "ul"
      ? <ul key={index}>{block.items.map((item, i) => <li key={i}>{renderInlineCode(item)}</li>)}</ul>
      : <p key={index}>{renderInlineCode(block.text)}</p>)}</div>;
}

export function Updates({ health, blocked }: { health: Health; blocked: boolean }) {
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [file, setFile] = useState<File>();
  const [restart, setRestart] = useState("");
  const [candidate, setCandidate] = useState<{ version: string; notes: string }>();
  const [packageMode, setPackageMode] = useState<"update" | "rollback">("update");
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
      if (active) setStatus(result);
    }, () => {
      if (active) setError("版本信息读取失败。可以继续使用当前版本，或稍后重新检查。");
    });
    return () => { active = false; };
  }, [revision]);

  const clearFile = () => {
    setFile(undefined);
    setCandidate(undefined);
    setPackageMode("update");
    if (input.current) input.current.value = "";
    action.clear();
  };
  const chooseFile = (mode: "update" | "rollback") => {
    setPackageMode(mode);
    setCandidate(undefined);
    action.clear();
    if (input.current) {
      input.current.value = "";
      input.current.click();
    }
  };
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
  const verify = () => action.run(async () => {
    if (!file) throw new Error("请先选择完整 ZIP 更新包。");
    const response = await fetch("/api/updates/verify", {
      method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Confirm-Update": "yes",
        ...(packageMode === "rollback" && { "X-Package-Rollback": "yes" }) }, body: file,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "更新包校验失败。");
    setCandidate({ version: result.version, notes: result.notes });
    return `${packageMode === "rollback" ? "回退包" : "更新包"} v${result.version} 校验通过，源码目录未被修改。`;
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

  return <section className="updates-page">
    <div className="page-head between">
      <div><h1>版本更新</h1><p className="muted">{development ? "查看本版改动，并选择 ZIP 校验更新或回退。" : "查看当前版本的改动与优化，以及可用的历史版本。"}</p></div>
      <span className="release-version">v{health.version}</span>
    </div>
    {restart && <div className="notice" role="status">正在切换到 v{restart}，请等待服务重启，完成后页面会自动刷新。</div>}
    {error && <div className="error" role="alert">{error}</div>}
    <div className="updates-grid">
      <section className="card pad stack release-current">
        <div className="between"><h2><Icon name="sync" size={20} />当前版本</h2>
          <span className="release-mode">{development ? "源码开发模式" : "Windows x64 绿色版"}</span></div>
        <div className="release-heading"><strong>程序中心 v{health.version}</strong>
          <small>{development ? "本地源码运行" : "本地绿色发行版"}</small></div>
        {development && <p className="notice">可直接选择并校验更新或回退 ZIP，查看版本号和更新说明；校验不会覆盖源码或重启服务。</p>}
        <div className="release-notes">
          <h3>本版改动与优化</h3>
          {status?.notes ? <ReleaseNotesText text={status.notes} /> : !error ? <p className="muted">正在读取更新内容…</p> : null}
          <small>{development ? "详细记录：项目根目录 CHANGELOG.md" : "该版本说明同时保存在 app/release.json"}</small>
        </div>
      </section>

      <section className="card pad stack update-actions">
        <div className="between"><h2><Icon name="down" size={20} />{development ? "压缩包校验（源码模式）" : "选择压缩包更新"}</h2>
          {!development && <button className="link" disabled={action.pending || !!restart || (!status && !error)}
            onClick={() => { clearFile(); setRevision(revision + 1); }}>重新检查</button>}</div>
        {!development && restart ? <p role="status">版本切换中，请稍候…</p> : <>
          {!development && <>
            <strong>{latest ? "发现新版本 v" + latest.version : !status && !error ? "正在检查更新…" :
              status?.configured ? "已是最新版本" : "离线更新"}</strong>
            {latest && <ReleaseNotesText text={latest.notes} />}
            {status && !status.configured && <small>如需自动检查，请在启动脚本旁的「更新目录.txt」填写共享目录。</small>}
          </>}
          <span className="label">{development ? "待校验的发行版压缩包（完整 ZIP）" : "新版压缩包（完整 ZIP）"}</span>
          <input ref={input} className="visually-hidden" type="file" accept=".zip" disabled={action.pending}
            onChange={(e) => { setFile(e.target.files?.[0]); setCandidate(undefined); action.clear(); }} />
          <div className="inline zip-picker">
            <button type="button" disabled={action.pending || !!restart} onClick={() => chooseFile("update")}>
              <Icon name="folder" size={16} />{development
                ? (file && packageMode === "update" ? "重选更新包" : "选择更新包校验")
                : (file && packageMode === "update" ? "重新选择压缩包" : "选择压缩包更新")}</button>
            {development && <button type="button" disabled={action.pending} onClick={() => chooseFile("rollback")}>
              <Icon name="history" size={16} />{file && packageMode === "rollback" ? "重选回退包" : "选择回退包校验"}</button>}
            {file ? <span className="zip-file">{packageMode === "rollback" ? "回退包：" : ""}{file.name}</span> :
              <small>更新选择新版 ZIP；回退选择上一版 ZIP</small>}
          </div>
          {candidate && <div className="release-notes update-candidate"><h3>{packageMode === "rollback" ? "回退包" : "更新包"} v{candidate.version} 校验通过</h3>
            <ReleaseNotesText text={candidate.notes || "本版未填写更新说明。"} /></div>}
          {!development && file && latest && <div className="between">已选择本地包
            <button className="link" disabled={action.pending} onClick={clearFile}>改用共享目录</button></div>}
          {development ? <small>{packageMode === "rollback" ?
            "回退校验要求 ZIP 版本低于当前版本；这里只验证回退包，不切换源码版本。" :
            "更新校验要求 ZIP 版本高于当前版本；这里只验证更新包，不覆盖源码。"}</small> :
            blocked ? <p className="danger">请先保存目录设置并等待扫描结束。</p> :
              <small>确认后会检查升级包、备份数据库并重启服务。请仅使用可信来源的升级包，并先保存其他页面的修改。</small>}
          <div><button className="primary" disabled={action.pending || (!development && (blocked || (!latest && !file))) || (development && !file)}
            onClick={development ? verify : apply}>
            {action.pending ? "正在校验…" : development ? packageMode === "rollback" ? "校验回退包" : "校验更新包" : "确认更新并重启"}</button></div>
          <Feedback {...action} />
        </>}
      </section>

      {!development && <section className="card pad stack version-history-card">
        <div className="between"><h2><Icon name="history" size={20} />历史版本</h2>
          <small>version-history.json</small></div>
        {history && history.versions.length > 0 ? <div className="version-list">{[...history.versions].reverse().map((entry) => {
          const current = entry.id === history.current;
          return <div className="version-row" key={entry.id || "base"}>
            <div><strong>v{entry.version}</strong>{current && <span className="version-current">当前版本</span>}
              <small>启用时间：{new Date(entry.activatedAt).toLocaleString("zh-CN", { hour12: false })}</small></div>
            {!current && <button disabled={blocked || action.pending || !!restart}
              onClick={() => rollback(entry)}>回退到此版本</button>}
          </div>;
        })}</div> : !error ? <p className="muted">正在读取版本记录…</p> : null}
        <small>回退会复用保留的旧版本并自动重启，不会覆盖当前数据库。旧版本目录被删除后不能再回退。</small>
      </section>}
    </div>
  </section>;
}
