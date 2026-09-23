import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface RepositoryState {
  repositoryId: string;
  lastCommittedBatchId: string | null;
  lastManifestHash: string | null;
  lastSvnRevision: string | null;
  committedAt: string | null;
}

interface StateFile {
  repositories: Record<string, RepositoryState>;
}

const defaultStateDir = (): string => {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    return join(base, "ProgramHub");
  }
  const xdg = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(xdg, "program-hub");
};

/** 本地发布状态：只在批次提交成功后写入；丢失时可从服务端重新取得。 */
export class PublisherStateStore {
  private readonly filePath: string;

  constructor(stateDir?: string) {
    this.filePath = join(stateDir ?? defaultStateDir(), "publisher-state.json");
  }

  private async read(): Promise<StateFile> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StateFile>;
      return { repositories: parsed.repositories ?? {} };
    } catch {
      return { repositories: {} };
    }
  }

  private async write(state: StateFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(state, null, 2), "utf8");
    await rename(temporaryPath, this.filePath);
  }

  async get(repositoryId: string): Promise<RepositoryState | null> {
    const state = await this.read();
    return state.repositories[repositoryId] ?? null;
  }

  async saveCommitted(input: {
    repositoryId: string;
    batchId: string;
    manifestHash: string;
    svnRevision: string;
    committedAt: string;
  }): Promise<void> {
    const state = await this.read();
    state.repositories[input.repositoryId] = {
      repositoryId: input.repositoryId,
      lastCommittedBatchId: input.batchId,
      lastManifestHash: input.manifestHash,
      lastSvnRevision: input.svnRevision,
      committedAt: input.committedAt,
    };
    await this.write(state);
  }
}
