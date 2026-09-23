import { createHash, randomBytes } from "node:crypto";

import type {
  DictionaryTermRecord,
  PublishManifestV1,
} from "@program-hub/contracts";

import { PublisherError } from "./errors.js";

export interface PublishBatchState {
  id: string;
  status: "draft" | "uploading" | "committed" | "failed";
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CreateBatchResult extends PublishBatchState {
  uploadRequired: Array<{ path: string; sha256: string; sizeBytes: number }>;
}

export interface CommitBatchResult extends PublishBatchState {
  changeSummary: { add: number; replace: number; rename: number; remove: number; error: number };
}

export interface LastManifestResult {
  batch: PublishBatchState & { svnRevision: string; manifestHash: string; committedAt: string | null };
  manifest: PublishManifestV1;
}

interface ErrorBody {
  error?: { code?: string; message?: string };
}

type FetchImpl = typeof fetch;

export class PublishApiClient {
  private csrfToken: string | null = null;

  constructor(
    private readonly baseUrl: URL,
    private readonly publisherId: string,
    private readonly token: string,
    private readonly fetchImpl: FetchImpl = fetch,
  ) {}

  /** 拼接 baseUrl 的路径前缀（如本地 dev 的 /app/<appId>）与 API 路径。 */
  private resolveUrl(path: string): URL {
    const prefix = this.baseUrl.pathname.replace(/\/+$/u, "");
    return new URL(`${prefix}${path}`, this.baseUrl);
  }

  /**
   * 平台对 /api/* 强制 CSRF 双提交校验（cookie 与请求头一致，不校验令牌来源）。
   * 优先从任意非 /api 页面响应取得服务端下发的 suda-csrf-token cookie；页面响应
   * 不带 cookie 时（如经前端 dev server 进入），按双提交契约自生成一对匹配值。
   * 发布接口另有发布令牌守卫，CSRF 对该非浏览器客户端不构成额外防护。
   */
  private async resolveCsrfHeaders(): Promise<Record<string, string>> {
    if (this.csrfToken === null) {
      try {
        const response = await this.fetchImpl(this.resolveUrl("/"), { method: "GET" });
        for (const cookie of response.headers.getSetCookie()) {
          const pair = cookie.split(";")[0] ?? "";
          const separator = pair.indexOf("=");
          if (separator <= 0) continue;
          if (pair.slice(0, separator).trim().toLowerCase() === "suda-csrf-token") {
            this.csrfToken = decodeURIComponent(pair.slice(separator + 1).trim());
            break;
          }
        }
      } catch {
        // 服务不可达时留空，让后续 API 请求产生真实错误。
      }
      this.csrfToken ??= createHash("sha256").update(randomBytes(16)).digest("hex").slice(0, 32);
    }
    return { cookie: `suda-csrf-token=${this.csrfToken}`, "x-suda-csrf-token": this.csrfToken };
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.resolveUrl(path), {
        ...init,
        headers: {
          "x-program-hub-publisher": this.publisherId,
          "x-program-hub-publish-token": this.token,
          ...(await this.resolveCsrfHeaders()),
          ...(init.body !== undefined && !(init.body instanceof Blob)
            ? { "content-type": "application/json" }
            : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      throw new PublisherError(
        "network_error",
        `无法连接程序中心服务：${error instanceof Error ? error.message : "未知错误"}`,
      );
    }
    if (response.status === 404) throw new PublisherError("not_found", "服务端没有找到对应资源。");
    if (!response.ok) {
      let body: ErrorBody;
      try {
        body = (await response.json()) as ErrorBody;
      } catch {
        body = {};
      }
      throw new PublisherError(
        body.error?.code ?? "api_error",
        body.error?.message ?? `服务端返回错误状态 ${response.status}`,
      );
    }
    const text = await response.text();
    // 空响应体按 null 处理（如无历史清单时服务端返回 200 空体）。
    if (text.trim().length === 0) return null as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new PublisherError("api_error", `服务端返回了非 JSON 响应：${text.slice(0, 120)}`);
    }
  }

  getLastManifest(repositoryId: string): Promise<LastManifestResult | null> {
    return this.request<LastManifestResult | null>(
      `/api/publisher/manifest/last?repositoryId=${encodeURIComponent(repositoryId)}`,
    );
  }

  getDictionary(): Promise<DictionaryTermRecord[]> {
    return this.request<DictionaryTermRecord[]>("/api/publisher/dictionary");
  }

  createBatch(
    manifest: PublishManifestV1,
    confirmedRenames: ReadonlyArray<{ from: string; to: string }>,
  ): Promise<CreateBatchResult> {
    return this.request<CreateBatchResult>("/api/publisher/batches", {
      method: "POST",
      body: JSON.stringify({ manifest, confirmedRenames }),
    });
  }

  async uploadFile(batchId: string, sha256: string, body: ArrayBuffer): Promise<void> {
    const response = await this.fetchImpl(
      this.resolveUrl(
        `/api/publisher/batches/${encodeURIComponent(batchId)}/files/${sha256}`,
      ),
      {
        method: "PUT",
        headers: {
          "x-program-hub-publisher": this.publisherId,
          "x-program-hub-publish-token": this.token,
          ...(await this.resolveCsrfHeaders()),
          "content-type": "application/octet-stream",
        },
        body: new Blob([body]),
      },
    );
    if (!response.ok) {
      let body: ErrorBody;
      try {
        body = (await response.json()) as ErrorBody;
      } catch {
        body = {};
      }
      throw new PublisherError(
        body.error?.code ?? "upload_failed",
        body.error?.message ?? `文件上传失败（HTTP ${response.status}）`,
      );
    }
  }

  commitBatch(batchId: string): Promise<CommitBatchResult> {
    return this.request<CommitBatchResult>(`/api/publisher/batches/${encodeURIComponent(batchId)}/commit`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  getBatch(batchId: string): Promise<CreateBatchResult> {
    return this.request<CreateBatchResult>(`/api/publisher/batches/${encodeURIComponent(batchId)}`);
  }
}
