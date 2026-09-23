import {
  PUBLISH_MANIFEST_VERSION,
  canonicalizeJson,
  computePublishManifestHash,
  type ParseStatus,
  type PublishManifestFileV1,
  type PublishManifestV1,
} from "@program-hub/contracts";

import type { ScannedFile } from "./scanner.js";

export interface ManifestContentFile {
  path: string;
  sizeBytes: number;
  sha256: string;
  sourceTime: string;
  parseStatus: ParseStatus;
}

export interface ManifestContent {
  repositoryRelativePath: string;
  svnRevision: string;
  previousManifestHash: string | null;
  files: readonly ManifestContentFile[];
}

export { canonicalizeJson };

export const computeManifestHash = (content: ManifestContent): string =>
  computePublishManifestHash(content);

export const buildManifest = (input: {
  repositoryId: string;
  repositoryRelativePath: string;
  svnRevision: string;
  previousManifestHash: string | null;
  files: readonly (ScannedFile & { parseStatus: ParseStatus })[];
  generatedAt?: string;
}): PublishManifestV1 => {
  const content: ManifestContent = {
    repositoryRelativePath: input.repositoryRelativePath,
    svnRevision: input.svnRevision,
    previousManifestHash: input.previousManifestHash,
    files: input.files.map((file) => ({
      path: file.path,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      sourceTime: file.sourceTime,
      parseStatus: file.parseStatus,
    })),
  };
  const files: PublishManifestFileV1[] = [...content.files]
    .map((file) => ({ ...file }))
    .sort((left, right) => left.path.localeCompare(right.path));
  return {
    version: PUBLISH_MANIFEST_VERSION,
    repositoryId: input.repositoryId,
    repositoryRelativePath: input.repositoryRelativePath,
    svnRevision: input.svnRevision,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    previousManifestHash: input.previousManifestHash,
    files,
  };
};

export const manifestHashOf = (manifest: PublishManifestV1): string =>
  computeManifestHash({
    repositoryRelativePath: manifest.repositoryRelativePath,
    svnRevision: manifest.svnRevision,
    previousManifestHash: manifest.previousManifestHash,
    files: manifest.files,
  });
