import type { PublishManifestFileV1, PublishManifestV1 } from "@program-hub/contracts";

import type { ClassifiedFile } from "./classify.js";

export interface RenameCandidate {
  from: string;
  to: string;
  sha256: string;
  sizeBytes: number;
}

export interface PublishPlan {
  /** 新增路径（含历史基线文件）。 */
  adds: ClassifiedFile[];
  /** 同名路径内容变化。 */
  replaces: ClassifiedFile[];
  /** 当前清单中缺失的路径（仅来自完整成功清单）。 */
  removes: PublishManifestFileV1[];
  /** 旧路径删除 + 同哈希新路径新增的一对一候选，需人工确认。 */
  renameCandidates: RenameCandidate[];
  /** 同哈希路径存在多个可能来源或去向，禁止自动合并。 */
  ambiguousRenames: RenameCandidate[];
  /** 命名异常文件，不进入结构化匹配，仅记录。 */
  anomalies: ClassifiedFile[];
  unchanged: ClassifiedFile[];
}

const sameContent = (
  left: { sha256: string; sizeBytes: number },
  right: { sha256: string; sizeBytes: number },
): boolean => left.sha256 === right.sha256 && left.sizeBytes === right.sizeBytes;

/**
 * 比较当前扫描分类结果与上一次成功清单。
 * 删除只能由一次完整扫描的清单推导；单个请求或失败扫描不得推导删除。
 */
export const planChanges = (
  previous: PublishManifestV1 | null,
  current: readonly ClassifiedFile[],
): PublishPlan => {
  const previousByPath = new Map<string, PublishManifestFileV1>(
    (previous?.files ?? []).map((file) => [file.path, file]),
  );
  const currentPaths = new Set(current.map((file) => file.scan.path));

  const adds: ClassifiedFile[] = [];
  const replaces: ClassifiedFile[] = [];
  const unchanged: ClassifiedFile[] = [];
  const anomalies: ClassifiedFile[] = [];

  for (const file of current) {
    if (file.parse.status === "naming_error") {
      anomalies.push(file);
      continue;
    }
    const before = previousByPath.get(file.scan.path);
    if (before === undefined) {
      adds.push(file);
    } else if (!sameContent(before, file.scan)) {
      replaces.push(file);
    } else {
      unchanged.push(file);
    }
  }

  const removes = (previous?.files ?? []).filter((file) => !currentPaths.has(file.path));

  // 重命名线索：被删除路径与同哈希新增路径的一对一配对；多于一个可能即歧义。
  const removedByHash = new Map<string, PublishManifestFileV1[]>();
  for (const removed of removes) {
    const list = removedByHash.get(removed.sha256) ?? [];
    list.push(removed);
    removedByHash.set(removed.sha256, list);
  }
  const addedByHash = new Map<string, ClassifiedFile[]>();
  for (const added of adds) {
    const list = addedByHash.get(added.scan.sha256) ?? [];
    list.push(added);
    addedByHash.set(added.scan.sha256, list);
  }

  const renameCandidates: RenameCandidate[] = [];
  const ambiguousRenames: RenameCandidate[] = [];
  for (const [sha256, removedList] of removedByHash) {
    const addedList = addedByHash.get(sha256) ?? [];
    if (addedList.length === 0) continue;
    if (removedList.length === 1 && addedList.length === 1) {
      const removed = removedList[0];
      const added = addedList[0];
      if (removed === undefined || added === undefined) continue;
      renameCandidates.push({
        from: removed.path,
        to: added.scan.path,
        sha256,
        sizeBytes: removed.sizeBytes,
      });
    } else {
      for (const removed of removedList) {
        for (const added of addedList) {
          ambiguousRenames.push({
            from: removed.path,
            to: added.scan.path,
            sha256,
            sizeBytes: removed.sizeBytes,
          });
        }
      }
    }
  }

  // 已配对的唯一重命名候选不再作为新增或删除传播。
  const consumedAdds = new Set(renameCandidates.map((candidate) => candidate.to));
  const consumedRemoves = new Set(renameCandidates.map((candidate) => candidate.from));
  const finalAdds = adds.filter((file) => !consumedAdds.has(file.scan.path));
  const finalRemoves = removes.filter((file) => !consumedRemoves.has(file.path));

  return {
    adds: finalAdds,
    replaces,
    removes: finalRemoves,
    renameCandidates,
    ambiguousRenames,
    anomalies,
    unchanged,
  };
};
