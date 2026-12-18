import {
  COMMON_CUSTOMER_ID, filterPrograms, matchProgramsStrict, programSearchText, uniqueSorted,
  type DictionaryTerm, type FlexibleFilterQuery, type ProgramConfig, type ProgramRecord, type StrictMatchQuery,
} from "@program-hub/core";
import type { LocalHubDatabase } from "./db.js";
import type { Repository } from "./repository.js";

const versions = new WeakMap<LocalHubDatabase, number>();
const indexes = new WeakMap<LocalHubDatabase, ProgramIndex>();
export const indexVersion = (db: LocalHubDatabase) => versions.get(db) ?? 0;

export function invalidateIndex(db: LocalHubDatabase) {
  versions.set(db, indexVersion(db) + 1);
  indexes.delete(db);
}

export function programIndex(db: LocalHubDatabase, repo: Repository) {
  let index = indexes.get(db);
  if (!index) {
    index = new ProgramIndex(repo.listPrograms(), repo.listDictionaryTerms());
    indexes.set(db, index);
  }
  return index;
}

// ID 可包含分隔符，按数组编码以避免不同配置产生相同键。
function strictKey(c: StrictMatchQuery | ProgramConfig) {
  return JSON.stringify([c.plcModelId, c.machineSeriesId, c.tubeCountId, c.featureIds, c.moduleIds]);
}

type Buckets = Map<string, ProgramRecord[]>;
function add(index: Buckets, key: string | null, program: ProgramRecord) {
  if (key === null) return;
  const bucket = index.get(key);
  if (bucket) bucket.push(program);
  else index.set(key, [program]);
}

const singles = ["plcModelId", "machineSeriesId", "tubeCountId", "customerId"] as const;

class ProgramIndex {
  readonly terms: ReadonlyMap<string, DictionaryTerm>;
  private readonly searchText = new Map<string, string>();
  private readonly strict = new Map<string, ProgramRecord[]>();
  private readonly fields: Record<typeof singles[number] | "verifyStatus", Buckets> = {
    plcModelId: new Map(), machineSeriesId: new Map(), tubeCountId: new Map(),
    customerId: new Map(), verifyStatus: new Map(),
  };

  constructor(private readonly programs: readonly ProgramRecord[], terms: DictionaryTerm[]) {
    this.terms = new Map(terms.map((term) => [term.id, term]));
    const names = Object.fromEntries(terms.map((term) => [term.id, term.canonicalName]));
    for (const p of programs) {
      this.searchText.set(p.id, programSearchText(p, names));
      if (p.availability === "available") add(this.strict, strictKey(p.config), p);
      for (const field of singles) add(this.fields[field], p.config[field], p);
      add(this.fields.verifyStatus, p.verifyStatus, p);
    }
  }

  match(query: StrictMatchQuery) {
    if (!query.featureIds || !query.moduleIds) return matchProgramsStrict([], query);
    // 仓储读取的关联已按码点排序，仅规范化来自请求的无序集合。
    const key = strictKey({ ...query, featureIds: uniqueSorted(query.featureIds), moduleIds: uniqueSorted(query.moduleIds) });
    return matchProgramsStrict(this.strict.get(key) ?? [], query);
  }

  filter(query: FlexibleFilterQuery) {
    let candidates = this.programs;
    for (const field of ["plcModelId", "machineSeriesId", "tubeCountId", "verifyStatus"] as const) {
      const id = query[field];
      if (id === undefined) continue;
      const rows = this.fields[field].get(id) ?? [];
      if (rows.length < candidates.length) candidates = rows;
    }
    const scope = query.customerScope ?? (query.customerId ? "common_and_selected" : "all");
    const customers = this.fields.customerId;
    if (scope === "common_only" || (scope !== "all" && query.customerId !== undefined)) {
      const common = scope === "selected_only" ? [] : customers.get(COMMON_CUSTOMER_ID) ?? [];
      const includeSelected = scope === "selected_only" ||
        (scope === "common_and_selected" && query.customerId !== COMMON_CUSTOMER_ID);
      const selected = includeSelected ? customers.get(query.customerId ?? "") ?? [] : [];
      if (common.length + selected.length < candidates.length) candidates = common.concat(selected);
    }
    return filterPrograms(candidates, query, this.searchText);
  }
}
