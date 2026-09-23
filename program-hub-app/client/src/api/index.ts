import { logger } from '@lark-apaas/client-toolkit/logger';
import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';
import type { AxiosRequestConfig } from 'axios';
import type {
  AddMembersRequest,
  CreateRoleRequest,
  DictionaryTermView,
  DownloadRecordView,
  ForceRoleDTO,
  MatchProgramsRequest,
  MatchProgramsResponse,
  PublishBatchDetailView,
  PublishBatchListView,
  RemoveMembersRequest,
  RequestDownloadRequest,
  RequestDownloadResponse,
  SaveDictionaryTermRequest,
  SearchMembersRequest,
  SearchProgramsResponse,
  SearchResponse,
  UpdateRoleRequest,
} from '@shared/api.interface';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

async function request<T>(config: AxiosRequestConfig): Promise<T> {
  try {
    const response = await axiosForBackend.request(config);
    if (response.status === 403) throw new ApiError('无操作权限，请联系管理员分配角色', 403);
    if (response.status < 200 || response.status >= 300) {
      const body = response.data as ApiErrorBody;
      throw new ApiError(body.error?.message ?? '请求失败', response.status, body.error?.code);
    }
    return response.data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const candidate = error as {
      response?: { status?: number; data?: ApiErrorBody };
      message?: string;
    };
    const status = candidate.response?.status;
    const message =
      status === 403
        ? '无操作权限，请联系管理员分配角色'
        : candidate.response?.data?.error?.message ?? candidate.message ?? '请求失败';
    logger.error('ProgramHub API 请求失败', error);
    throw new ApiError(message, status, candidate.response?.data?.error?.code);
  }
}

export const getDictionaries = () => request<DictionaryTermView[]>({ url: '/api/dictionaries', method: 'GET' });
export const matchPrograms = (data: MatchProgramsRequest) =>
  request<MatchProgramsResponse>({ url: '/api/programs/match', method: 'POST', data });
export const searchPrograms = (query: string, sort: string) =>
  request<SearchProgramsResponse>({ url: '/api/programs', method: 'GET', params: { q: query, sort } });
export const getProgram = (programId: string) =>
  request<SearchProgramsResponse['items'][number]>({ url: `/api/programs/${encodeURIComponent(programId)}`, method: 'GET' });
export const requestDownload = (programId: string, data: RequestDownloadRequest) =>
  request<RequestDownloadResponse>({
    url: `/api/programs/${encodeURIComponent(programId)}/downloads`,
    method: 'POST',
    data,
  });
export const getMyDownloads = () => request<DownloadRecordView[]>({ url: '/api/downloads/mine', method: 'GET' });
export const getAllDownloads = () => request<DownloadRecordView[]>({ url: '/api/admin/downloads', method: 'GET' });

export const getPublishBatches = (repositoryId?: string) =>
  request<PublishBatchListView>({
    url: '/api/admin/publish/batches',
    method: 'GET',
    params: repositoryId ? { repositoryId } : {},
  });
export const getPublishBatchDetail = (batchId: string) =>
  request<PublishBatchDetailView>({
    url: `/api/admin/publish/batches/${encodeURIComponent(batchId)}`,
    method: 'GET',
  });

export const getAdminDictionaries = () =>
  request<DictionaryTermView[]>({ url: '/api/admin/dictionaries', method: 'GET' });
export const saveDictionaryTerm = (data: SaveDictionaryTermRequest) =>
  request<DictionaryTermView>({
    url: `/api/admin/dictionaries/${encodeURIComponent(data.id)}`,
    method: 'PUT',
    data,
  });

export const getRoles = () => request<ForceRoleDTO[]>({ url: '/api/role_manager/roles', method: 'GET' });
export const createRole = (data: CreateRoleRequest) =>
  request<void>({ url: '/api/role_manager/roles', method: 'POST', data });
export const updateRole = (bizID: string, data: UpdateRoleRequest) =>
  request<void>({ url: `/api/role_manager/roles/${encodeURIComponent(bizID)}`, method: 'PUT', data });
export const deleteRole = (bizID: string) =>
  request<void>({ url: `/api/role_manager/roles/${encodeURIComponent(bizID)}`, method: 'DELETE' });
export const clearRoleMembers = (bizID: string) =>
  request<void>({ url: `/api/role_manager/roles/${encodeURIComponent(bizID)}/members`, method: 'DELETE' });
export const addRoleMembers = (bizID: string, data: AddMembersRequest) =>
  request<void>({ url: `/api/role_manager/roles/${encodeURIComponent(bizID)}/members`, method: 'POST', data });
export const removeRoleMembers = (bizID: string, data: RemoveMembersRequest) =>
  request<void>({
    url: `/api/role_manager/roles/${encodeURIComponent(bizID)}/members/batch_remove`,
    method: 'POST',
    data,
  });
export const searchMembers = (data: SearchMembersRequest) =>
  request<SearchResponse>({ url: '/api/role_manager/search', method: 'POST', data });
