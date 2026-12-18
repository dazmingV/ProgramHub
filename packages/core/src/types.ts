/** 程序配置的 6 个结构化维度。 */
export type DimensionKind =
  | "plc_model"
  | "machine_series"
  | "tube_count"
  | "customer"
  | "feature"
  | "module";

export const DIMENSION_KINDS: readonly DimensionKind[] = [
  "plc_model",
  "machine_series",
  "tube_count",
  "customer",
  "feature",
  "module",
] as const;

/** 识别到的本地程序形态：含 .hcp 的工程目录，或压缩包 .zip。 */
export type ProgramKind = "hcp_dir" | "zip_file";

/** 相对 SVN 根目录的本地可用状态。 */
export type AvailabilityStatus = "available" | "missing";

/** 标签核对状态：扫描自动初筛或人工已核对。 */
export type VerifyStatus = "auto" | "verified";

/** 本地取用动作类型。 */
export type ExportAction = "reveal" | "export_zip" | "record_only";

/** 通用客户项的固定稳定 ID。 */
export const COMMON_CUSTOMER_ID = "customer_common";

export interface DictionaryTerm {
  readonly id: string;
  readonly kind: DimensionKind;
  readonly canonicalName: string;
  readonly aliases: readonly string[];
  readonly sortOrder: number;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProgramConfig {
  readonly plcModelId: string | null;
  readonly machineSeriesId: string | null;
  readonly tubeCountId: string | null;
  readonly customerId: string | null;
  readonly featureIds: readonly string[];
  readonly moduleIds: readonly string[];
}

export interface ProgramRecord {
  readonly id: string;
  /** 统一使用 POSIX `/` 分隔与 Unicode NFC 的相对 SVN 根目录路径。 */
  readonly relativePath: string;
  readonly displayName: string;
  readonly kind: ProgramKind;
  readonly availability: AvailabilityStatus;
  readonly verifyStatus: VerifyStatus;
  readonly config: ProgramConfig;
  readonly notes: string;
  readonly fileCount: number;
  readonly sizeBytes: number;
  readonly sourceUpdatedAt: string;
  readonly lastScannedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExportRecord {
  readonly id: string;
  readonly programId: string | null;
  readonly relativePathSnapshot: string;
  readonly displayNameSnapshot: string;
  readonly configSnapshot: ProgramConfig;
  readonly action: ExportAction;
  readonly exportPath: string | null;
  readonly cleanMode: boolean;
  readonly serialNumber: string | null;
  readonly notes: string;
  readonly createdAt: string;
}

export type ProgramSortOrder = "updated_desc" | "name_asc" | "verified_first";

export type CustomerScope = "all" | "common_only" | "common_and_selected" | "selected_only";

export interface FlexibleFilterQuery {
  readonly keyword?: string;
  readonly plcModelId?: string;
  readonly machineSeriesId?: string;
  readonly tubeCountId?: string;
  readonly customerId?: string;
  readonly customerScope?: CustomerScope;
  readonly featureIds?: readonly string[];
  readonly moduleIds?: readonly string[];
  readonly verifyStatus?: VerifyStatus;
  readonly includeMissing?: boolean;
  readonly sort?: ProgramSortOrder;
  /** 用于关键词检索的词项名称查找表（termId -> canonicalName）。 */
  readonly termNames?: Readonly<Record<string, string>>;
}

export interface StrictMatchQuery {
  readonly plcModelId: string | undefined;
  readonly machineSeriesId: string | undefined;
  readonly tubeCountId: string | undefined;
  /** undefined 表示尚未确认；空数组 [] 表示明确确认无功能配置。 */
  readonly featureIds: readonly string[] | undefined;
  /** undefined 表示尚未确认；空数组 [] 表示明确确认无模块配置。 */
  readonly moduleIds: readonly string[] | undefined;
  /** 可选客户展示筛选：不传仅展示通用，传入后展示通用＋该客户定制。 */
  readonly selectedCustomerId?: string | null;
  readonly commonCustomerId?: string;
  readonly includeAutoVerified?: boolean;
  readonly sort?: ProgramSortOrder;
}

export type StrictMissingField =
  | "plc_model"
  | "machine_series"
  | "tube_count"
  | "feature"
  | "module";

export interface StrictMatchResult {
  readonly complete: boolean;
  readonly missingFields: readonly StrictMissingField[];
  readonly items: readonly ProgramRecord[];
}

export interface CustomerFolderRule {
  /** 文件夹名（目录段）的匹配文本，NFC、大小写不敏感。 */
  readonly pattern: string;
  /** 命中的客户词项 ID。 */
  readonly customerId: string;
  readonly enabled: boolean;
}

export interface LocalHubSettings {
  readonly svnRootPath: string;
  readonly exportRootPath: string;
  readonly ignoredDirs: readonly string[];
  readonly defaultCleanExport: boolean;
  readonly cleanExcludePatterns: readonly string[];
  readonly customerFolderRules: readonly CustomerFolderRule[];
}

export interface SnapshotV1 {
  readonly version: 1;
  readonly exportedAt: string;
  readonly settings: Partial<LocalHubSettings>;
  readonly dictionaryTerms: readonly DictionaryTerm[];
  readonly programs: readonly ProgramRecord[];
  readonly exportRecords: readonly ExportRecord[];
}
