import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DictionaryTerm, LocalHubSettings } from "@program-hub/core";
import { request, useAction, useQuery, type Health, type Scan } from "./api";
import { Feedback, Icon, Toast } from "./ui";
import { ProgramsPage } from "./ProgramsPage";
import { SettingsPage } from "./SettingsPage";
import { RecordsPage } from "./RecordsPage";

type Message = { id: number; text: string; time: string };
const clock = () => new Date().toLocaleTimeString("sv-SE").slice(0, 5);

const pages = {
  programs: ["grid", "程序库"], settings: ["settings", "词典与设置"], records: ["history", "SN 取用记录"],
} as const;
type Page = keyof typeof pages;

export function App() {
  const [page, setPage] = useState<Page>("programs");
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const settings = useQuery<LocalHubSettings>("settings", revision);
  const terms = useQuery<DictionaryTerm[]>("dictionaries", revision);
  const termMap = useMemo(() => new Map(terms.data?.map((t) => [t.id, t])), [terms.data]);
  const health = useQuery<Health>("health", revision);
  const stats = health.data?.stats;
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [lastScan, setLastScan] = useState<Scan | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [unread, setUnread] = useState(0);
  const [openMessages, setOpenMessages] = useState(false);
  const [toast, setToast] = useState<Message | null>(null);
  const nextMessageId = useRef(1);
  const messagesRef = useRef<HTMLDivElement>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  function notify(text: string) {
    const item = { id: nextMessageId.current++, text, time: clock() };
    setMessages((list) => [item, ...list]);
    setToast(item);
    if (!openMessages) setUnread((n) => n + 1);
  }
  useEffect(() => {
    if (!openMessages) return;
    const onPointer = (e: PointerEvent) => {
      if (!messagesRef.current?.contains(e.target as Node)) setOpenMessages(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenMessages(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMessages]);
  const action = useAction();
  const navigate = (next: Page) => { action.clear(); setPage(next); window.scrollTo(0, 0); };
  const configure = () => navigate("settings");
  const scan = (full = false) => action.run(async () => {
    if (!settings.data?.svnRootPath) { configure(); throw new Error("请先填写并保存 SVN 根目录。"); }
    const result = await request<Scan>("scan", "POST", { full });
    setLastScan(result);
    refresh();
    notify("扫描完成，可用 " + result.totalAvailable + " 个，新增 " + result.added + " 个，缺失 " + result.missing + " 个。");
  });
  const error = settings.error || terms.error || health.error;
  const hub = settings.data && terms.data && {
    settings: settings.data, terms: terms.data, termMap, revision, refresh, scan,
    scanning: action.pending, lastScan, configure, setSettingsDirty, resetScan: () => setLastScan(null),
  };
  if (stopped) return <main className="wrap empty" role="status">
    <Icon name="power" size={36} />
    <h1>本地服务已关闭</h1>
    <p>可以关闭此页面了。下次使用时，双击程序中心启动脚本即可。</p>
  </main>;
  return <>
    <header className="top"><div className="wrap top-inner">
      <div className="brand"><span><Icon name="layers" size={24} /></span>程序中心</div>
      <nav aria-label="主导航">{(Object.keys(pages) as Page[]).map((key) =>
        <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => navigate(key)}>
          <Icon name={pages[key][0]} />{pages[key][1]}</button>)}</nav>
      <div className="messages-wrap" ref={messagesRef}>
        <button className="messages" aria-label={"消息" + (unread ? "，" + unread + " 条未读" : "")}
          aria-expanded={openMessages} onClick={() => { setOpenMessages((open) => !open); setUnread(0); }}>
          <Icon name="bell" />消息
          {unread > 0 && <span className="message-badge">{unread}</span>}
        </button>
        {openMessages && <div className="messages-panel" role="region" aria-label="消息列表">
          <div className="between messages-head"><strong>消息</strong>
            {messages.length > 0 && <button className="link" onClick={() => setMessages([])}>清空</button>}</div>
          {messages.length === 0 ? <p className="muted messages-empty">暂无消息</p>
            : messages.map((m) => <div className="message-item" key={m.id}>
              <span>{m.text}</span><small className="muted">{m.time}</small></div>)}
        </div>}
      </div>
      <div className="counts">{stats?.availablePrograms === undefined ? "程序总数" : "可用程序"}
        <strong>{stats?.availablePrograms ?? stats?.programs ?? "--"}</strong></div>
      <button className="primary" disabled={!hub || action.pending || settingsDirty} onClick={() => scan()}>
        <Icon name="scan" />{action.pending ? "扫描中…" : "立即扫描"}</button>
    </div></header>
    <main className={"wrap page-" + page}>
      <Feedback {...action} />
      {error ? <div className="card pad"><p role="alert">{error}</p><button onClick={refresh}>重试连接</button></div>
        : !hub ? <p role="status">正在连接本地服务…</p>
        : page === "settings" ? <SettingsPage hub={hub} dirty={settingsDirty} onStopped={() => setStopped(true)} />
        : page === "records" ? <RecordsPage hub={hub} /> : <ProgramsPage hub={hub} />}
    </main>
    {toast && <Toast key={toast.id} text={toast.text} onDone={dismissToast} />}
  </>;
}
