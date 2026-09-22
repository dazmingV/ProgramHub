import type {
  DictionaryTermKind,
  DictionaryTermRecord,
  ParsedProgramMetadata,
} from "@program-hub/contracts";

const VERSION_PATTERN = /^V(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const WINDOWS_FORBIDDEN_PATTERN = /[<>:"/\\|?*]/u;
const WINDOWS_RESERVED_PATTERN = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;

export type ParseErrorField =
  | "file_name"
  | "customer"
  | "model"
  | "tube_count"
  | "features"
  | "modules"
  | "version"
  | "dictionary";

export interface ParseError {
  field: ParseErrorField;
  code: string;
  reason: string;
}

export type FileNameParseResult =
  | {
      status: "structured";
      fileName: string;
      metadata: ParsedProgramMetadata;
      errors: readonly [];
    }
  | {
      status: "legacy_unstructured" | "naming_error";
      fileName: string;
      metadata: null;
      errors: readonly ParseError[];
    };

export interface ParseFileNameInput {
  fileName: string;
  dictionary: readonly DictionaryTermRecord[];
  historicalBaseline: boolean;
}

interface ResolvedTerm {
  id: string;
  name: string;
}

interface DictionaryLookup {
  terms: Map<DictionaryTermKind, Map<string, ResolvedTerm | null>>;
  errors: ParseError[];
}

const normalize = (value: string): string => value.normalize("NFC");

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
  });
}

function buildDictionaryLookup(dictionary: readonly DictionaryTermRecord[]): DictionaryLookup {
  const terms = new Map<DictionaryTermKind, Map<string, ResolvedTerm | null>>();
  const errors: ParseError[] = [];

  for (const term of dictionary) {
    let kindTerms = terms.get(term.kind);
    if (kindTerms === undefined) {
      kindTerms = new Map();
      terms.set(term.kind, kindTerms);
    }

    for (const rawName of [term.canonicalName, ...term.aliases]) {
      const name = normalize(rawName);
      const existing = kindTerms.get(name);
      if (existing !== undefined && existing?.id !== term.id) {
        kindTerms.set(name, null);
        errors.push({
          field: "dictionary",
          code: "ambiguous_dictionary_term",
          reason: `字典文本“${name}”同时指向多个 ${term.kind} 词项。`,
        });
        continue;
      }
      if (existing === undefined) {
        kindTerms.set(name, { id: term.id, name: term.canonicalName });
      }
    }
  }

  return { terms, errors };
}

function unsafeFileNameError(fileName: string): ParseError | null {
  if (fileName.length === 0) {
    return { field: "file_name", code: "empty_file_name", reason: "文件名不能为空。" };
  }
  if (fileName.includes("/") || fileName.includes("\\")) {
    return {
      field: "file_name",
      code: "path_not_allowed",
      reason: "解析入口只接受文件名，不接受路径。",
    };
  }
  if (WINDOWS_FORBIDDEN_PATTERN.test(fileName) || containsControlCharacter(fileName)) {
    return {
      field: "file_name",
      code: "forbidden_file_name_character",
      reason: "文件名包含 Windows 禁用字符或控制字符。",
    };
  }
  if (fileName.endsWith(" ") || fileName.endsWith(".")) {
    return {
      field: "file_name",
      code: "invalid_file_name_suffix",
      reason: "文件名不能以空格或点结尾。",
    };
  }
  return null;
}

function validateBusinessValue(
  value: string,
  field: ParseErrorField,
  maxLength: number,
): ParseError | null {
  if (value.length === 0) {
    return { field, code: "empty_field", reason: "字段不能为空。" };
  }
  if ([...value].length > maxLength) {
    return { field, code: "field_too_long", reason: `字段不能超过 ${maxLength} 个 Unicode 字符。` };
  }
  if (value === "-") {
    return { field, code: "placeholder_not_allowed", reason: "该字段不能使用空集合占位符。" };
  }
  if (
    value.includes("__") ||
    value.includes("+") ||
    WINDOWS_FORBIDDEN_PATTERN.test(value) ||
    containsControlCharacter(value)
  ) {
    return { field, code: "forbidden_field_character", reason: "字段包含协议保留字符。" };
  }
  if (WINDOWS_RESERVED_PATTERN.test(value)) {
    return { field, code: "windows_reserved_name", reason: "字段不能使用 Windows 保留设备名。" };
  }
  return null;
}

function resolveSingleTerm(
  rawValue: string,
  kind: DictionaryTermKind,
  field: ParseErrorField,
  maxLength: number,
  lookup: DictionaryLookup,
): { term: ResolvedTerm | null; errors: ParseError[] } {
  const value = normalize(rawValue.trim());
  const validationError = validateBusinessValue(value, field, maxLength);
  if (validationError !== null) return { term: null, errors: [validationError] };

  const resolved = lookup.terms.get(kind)?.get(value);
  if (resolved === undefined) {
    return {
      term: null,
      errors: [{ field, code: "unknown_dictionary_term", reason: `字典中不存在“${value}”。` }],
    };
  }
  if (resolved === null) {
    return {
      term: null,
      errors: [{ field, code: "ambiguous_dictionary_term", reason: `字典文本“${value}”存在歧义。` }],
    };
  }
  return { term: resolved, errors: [] };
}

function resolveCollection(
  rawValue: string,
  kind: "feature" | "module",
  field: "features" | "modules",
  lookup: DictionaryLookup,
): { ids: string[]; names: string[]; errors: ParseError[] } {
  const value = normalize(rawValue.trim());
  if (value === "-") return { ids: [], names: [], errors: [] };
  if (value.length === 0) {
    return {
      ids: [],
      names: [],
      errors: [{ field, code: "empty_collection", reason: "空集合必须使用技术占位符“-”。" }],
    };
  }

  const ids: string[] = [];
  const names: string[] = [];
  const errors: ParseError[] = [];
  const seenIds = new Set<string>();
  const rawTerms = value.split("+");

  for (const rawTerm of rawTerms) {
    const resolved = resolveSingleTerm(rawTerm, kind, field, 40, lookup);
    errors.push(...resolved.errors);
    if (resolved.term === null) continue;
    if (seenIds.has(resolved.term.id)) {
      errors.push({
        field,
        code: "duplicate_collection_term",
        reason: `集合词项“${rawTerm.trim()}”与已有词项重复。`,
      });
      continue;
    }
    seenIds.add(resolved.term.id);
    ids.push(resolved.term.id);
    names.push(resolved.term.name);
  }

  return { ids, names, errors };
}

function invalidResult(
  fileName: string,
  errors: readonly ParseError[],
  historicalBaseline: boolean,
  safeForLegacy: boolean,
): FileNameParseResult {
  return {
    status: historicalBaseline && safeForLegacy ? "legacy_unstructured" : "naming_error",
    fileName,
    metadata: null,
    errors,
  };
}

export function parseProgramFileName(input: ParseFileNameInput): FileNameParseResult {
  const fileName = normalize(input.fileName);
  const unsafeError = unsafeFileNameError(fileName);
  if (unsafeError !== null) return invalidResult(fileName, [unsafeError], input.historicalBaseline, false);

  if (!/\.zip$/iu.test(fileName)) {
    return invalidResult(
      fileName,
      [{ field: "file_name", code: "unsupported_extension", reason: "第一版只接受 ZIP 文件。" }],
      input.historicalBaseline,
      false,
    );
  }

  const stem = fileName.slice(0, -4);
  if (stem.length > 180) {
    return invalidResult(
      fileName,
      [{ field: "file_name", code: "file_name_too_long", reason: "不含扩展名的文件名不能超过 180 个 UTF-16 代码单元。" }],
      input.historicalBaseline,
      true,
    );
  }

  const fields = stem.split("__");
  if (fields.length !== 6) {
    return invalidResult(
      fileName,
      [{ field: "file_name", code: "invalid_field_count", reason: "规范文件名必须包含 6 个字段。" }],
      input.historicalBaseline,
      true,
    );
  }

  const [customerRaw = "", modelRaw = "", tubeCountRaw = "", featuresRaw = "", modulesRaw = "", versionRaw = ""] = fields;
  const lookup = buildDictionaryLookup(input.dictionary);
  const customer = resolveSingleTerm(customerRaw, "customer", "customer", 60, lookup);
  const model = resolveSingleTerm(modelRaw, "model", "model", 40, lookup);
  const tubeCount = resolveSingleTerm(tubeCountRaw, "tube_count", "tube_count", 40, lookup);
  const features = resolveCollection(featuresRaw, "feature", "features", lookup);
  const modules = resolveCollection(modulesRaw, "module", "modules", lookup);
  const version = normalize(versionRaw.trim());
  const versionErrors: ParseError[] = VERSION_PATTERN.test(version)
    ? []
    : [{ field: "version", code: "invalid_version", reason: "版本必须使用 V主版本.次版本.修订版本。" }];
  const errors = [
    ...lookup.errors,
    ...customer.errors,
    ...model.errors,
    ...tubeCount.errors,
    ...features.errors,
    ...modules.errors,
    ...versionErrors,
  ];

  if (
    errors.length > 0 ||
    customer.term === null ||
    model.term === null ||
    tubeCount.term === null
  ) {
    return invalidResult(fileName, errors, input.historicalBaseline, true);
  }

  return {
    status: "structured",
    fileName,
    metadata: {
      customerId: customer.term.id,
      customerName: customer.term.name,
      modelId: model.term.id,
      modelName: model.term.name,
      tubeCountId: tubeCount.term.id,
      tubeCountName: tubeCount.term.name,
      featureIds: features.ids,
      featureNames: features.names,
      moduleIds: modules.ids,
      moduleNames: modules.names,
      version,
    },
    errors: [],
  };
}
