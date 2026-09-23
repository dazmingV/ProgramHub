export type {
  ChatSimpleDTO,
  DepartmentDTO,
  FilterParams,
  ForceRoleDTO,
  I18nText,
  MemberMutationData,
  MemberType,
  RoleMemberDTO,
  SearchResponse,
  UserSimpleDTO,
} from '@lark-apaas/fullstack-nestjs-core';

export const PROGRAM_USER_ROLE = 'program_user';
export const PROGRAM_ADMIN_ROLE = 'program_admin';
export const PROGRAM_ACCESS_ROLES = [PROGRAM_USER_ROLE, PROGRAM_ADMIN_ROLE] as const;

export type DictionaryKind = 'customer' | 'model' | 'tube_count' | 'feature' | 'module';
export type ProgramSort = 'updated_desc' | 'file_name_asc';

export interface DictionaryTermView {
  id: string;
  kind: DictionaryKind;
  canonicalName: string;
  aliases: string[];
  enabled: boolean;
  sortOrder: number;
}

export interface ProgramView {
  id: string;
  fileRevisionId: string;
  fileName: string;
  parseStatus: 'structured' | 'legacy_unstructured';
  businessUpdatedAt: string;
  sizeBytes: number;
  customerId: string | null;
  customerName: string | null;
  modelId: string | null;
  modelName: string | null;
  tubeCountId: string | null;
  tubeCountName: string | null;
  featureIds: string[];
  featureNames: string[];
  moduleIds: string[];
  moduleNames: string[];
  version: string | null;
}

export interface MatchProgramsRequest {
  modelId?: string;
  tubeCountId?: string;
  featureIds?: string[];
  moduleIds?: string[];
  selectedCustomerId?: string;
  sort: ProgramSort;
}

export interface MatchProgramsResponse {
  status: 'incomplete' | 'ready';
  missingFields: Array<'model' | 'tube_count' | 'features' | 'modules'>;
  items: ProgramView[];
}

export interface SearchProgramsResponse {
  items: ProgramView[];
}

export interface RequestDownloadRequest {
  requestId: string;
  fileRevisionId: string;
  serialNumber?: string;
}

export interface RequestDownloadResponse {
  record: DownloadRecordView;
  downloadUrl: string;
  expiresInSeconds: number;
}

export interface DownloadRecordView {
  id: string;
  requestId: string;
  miaodaUserId: string;
  programId: string;
  fileRevisionId: string;
  requestedAt: string;
  serialNumber: string | null;
  fileName: string;
  version: string | null;
  customer: string | null;
  model: string | null;
  tubeCount: string | null;
  features: string[];
  modules: string[];
}

export interface SaveDictionaryTermRequest {
  id: string;
  kind: DictionaryKind;
  canonicalName: string;
  aliases: string[];
  enabled: boolean;
  sortOrder: number;
}

export interface CreateRoleRequest {
  role: { name: string; description?: string; bizID: string };
}

export interface UpdateRoleRequest {
  role: { name?: string; description?: string };
}

export interface AddMembersRequest {
  members: import('@lark-apaas/fullstack-nestjs-core').MemberMutationData;
}

export interface RemoveMembersRequest {
  members: import('@lark-apaas/fullstack-nestjs-core').MemberMutationData;
}

export interface SearchMembersRequest {
  query: string;
  filters?: import('@lark-apaas/fullstack-nestjs-core').FilterParams;
  includeExternalUser?: boolean;
  includeExternalGroup?: boolean;
  pageSize?: number;
  page?: number;
}

export type PublishBatchStatusView = 'draft' | 'uploading' | 'committed' | 'failed';
export type PublishActionView = 'add' | 'replace' | 'rename' | 'remove';
export type PublishParseStatusView = 'structured' | 'legacy_unstructured' | 'naming_error';

export interface PublishChangeSummaryView {
  add: number;
  replace: number;
  rename: number;
  remove: number;
  error: number;
}

export interface PublishBatchSummaryView {
  id: string;
  publisherId: string;
  repositoryId: string;
  svnRevision: string;
  manifestHash: string;
  status: PublishBatchStatusView;
  committedAt: string | null;
  createdAt: string;
  changeSummary: PublishChangeSummaryView;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface PublishItemView {
  path: string;
  fromPath: string | null;
  action: PublishActionView;
  sha256: string | null;
  sizeBytes: number | null;
  parseStatus: PublishParseStatusView;
  errorCode: string | null;
  renameConfirmed: boolean;
}

export interface PublishBatchDetailView extends PublishBatchSummaryView {
  repositoryRelativePath: string;
  previousManifestHash: string | null;
  items: PublishItemView[];
}

export interface PublishBatchListView {
  items: PublishBatchSummaryView[];
}
