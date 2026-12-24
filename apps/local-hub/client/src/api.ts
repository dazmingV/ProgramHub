import { useEffect, useRef, useState } from "react";
import type { DictionaryTerm, ExportRecord, LocalHubSettings } from "@program-hub/core";

export interface Scan {
  reused: number; added: number; updated: number; missing: number; totalAvailable: number;
  skippedIgnoredDirs: number; skippedSymlinks: number; durationMs: number;
}
type Size = { fileCount: number; sizeBytes: number };
export interface ExportResult {
  record: ExportRecord; exportPath: string; archiveBytes: number; before: Size; after: Size;
}
export type Health = { version: string; portable?: boolean; development?: boolean; signed?: boolean; rollback?: boolean; stats: Stats & { availablePrograms?: number } };
export type Stats = { dictionaryTerms: number; programs: number; programTags: number; exportRecords: number };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  window.dispatchEvent(new Event("hub:request"));
  const res = await fetch("/api/" + path, {
    method, ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
  });
  const result = await res.json();
  if (!res.ok) throw new ApiError(res.status, result.error || "本地服务请求失败。");
  return result;
}

export function query(params: Record<string, string | boolean | readonly string[]>) {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== "") result.append(key, String(v));
    }
  }
  return result.toString();
}

const message = (error: unknown) => error instanceof Error && !(error instanceof TypeError)
  ? error.message : "无法连接本地服务，请检查启动窗口。";

// 查询键变化立刻隐藏上一组结果；同一查询刷新时可保留页面框架。
export function useQuery<T>(path: string, revision = 0, body?: unknown, delay = 0, debounceKey?: string) {
  const previous = useRef(debounceKey);
  const sequence = useRef(0);
  const key = JSON.stringify([path, body]);
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  useEffect(() => {
    const ticket = ++sequence.current;
    const [route, payload] = JSON.parse(key);
    setState((old) => old.key === key && !old.error ? old : { key });
    const wait = debounceKey === undefined || previous.current !== debounceKey ? delay : 0;
    previous.current = debounceKey;
    const load = () => {
      request<T>(route, payload === null ? "GET" : "POST", payload ?? undefined).then(
        (data) => { if (ticket === sequence.current) setState({ key, data }); },
        (error) => { if (ticket === sequence.current) setState({ key, error: message(error) }); },
      );
    };
    const timer = wait ? window.setTimeout(load, wait) : undefined;
    if (!wait) queueMicrotask(() => { if (ticket === sequence.current) load(); });
    return () => { clearTimeout(timer); sequence.current++; };
  }, [key, revision, delay, debounceKey]);
  return state.key === key ? state : { key };
}

export function useAction() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!error) return;
    const dismiss = () => setError("");
    window.addEventListener("hub:request", dismiss);
    return () => window.removeEventListener("hub:request", dismiss);
  }, [error]);
  function clear() { setError(""); setNotice(""); }
  async function run(task: () => Promise<string | void>) {
    if (lock.current) return;
    lock.current = true;
    clear();
    setPending(true);
    try { setNotice((await task()) || ""); }
    catch (error) { setError(message(error)); }
    finally { lock.current = false; setPending(false); }
  }
  return { pending, error, notice, run, clear };
}

export interface Hub {
  settings: LocalHubSettings;
  terms: readonly DictionaryTerm[];
  termMap: ReadonlyMap<string, DictionaryTerm>;
  revision: number;
  refresh: () => void;
  scan: (full?: boolean) => void;
  resetScan: () => void;
  setSettingsDirty: (dirty: boolean) => void;
  scanning: boolean;
  lastScan: Scan | null;
  configure: () => void;
}

export const recordLocation = (id: string) => request("records/" + encodeURIComponent(id) + "/reveal", "POST");
export const programPath = (id: string) => "programs/" + encodeURIComponent(id);
