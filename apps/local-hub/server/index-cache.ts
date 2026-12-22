import {
  customerFilter, filterPrograms, programSearchText,
  type DictionaryTerm, type FlexibleFilterQuery, type ProgramRecord,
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
  private readonly fields: Record<typeof singles[number] | "verifyStatus", Buckets> = {
    plcModelId: new Map(), machineSeriesId: new Map(), tubeCountId: new Map(),
    customerId: new Map(), verifyStatus: new Map(),
  };

  constructor(private readonly programs: readonly ProgramRecord[], terms: DictionaryTerm[]) {
    this.terms = new Map(terms.map((term) => [term.id, term]));
    const names = Object.fromEntries(terms.map((term) => [term.id, term.canonicalName]));
    for (const p of programs) {
      this.searchText.set(p.id, programSearchText(p, names));
      for (const field of singles) add(this.fields[field], p.config[field], p);
      add(this.fields.verifyStatus, p.verifyStatus, p);
    }
  }

  filter(query: FlexibleFilterQuery) {
    let candidates = this.programs;
    for (const field of ["plcModelId", "machineSeriesId", "tubeCountId", "verifyStatus"] as const) {
      const id = query[field];
      if (id === undefined) continue;
      const rows = this.fields[field].get(id) ?? [];
      if (rows.length < candidates.length) candidates = rows;
    }
    const customers = customerFilter(query);
    if (customers) {
      const selected = [...customers].flatMap((id) => this.fields.customerId.get(id) ?? []);
      if (selected.length < candidates.length) candidates = selected;
    }
    return filterPrograms(candidates, query, this.searchText);
  }
}
