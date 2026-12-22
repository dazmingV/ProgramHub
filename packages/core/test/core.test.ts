import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COMMON_CUSTOMER_ID,
  compareCodePoint,
  filterPrograms,
  normalizeRelativePath,
  normalizeSerialNumber,
  programSearchText,
  type ProgramRecord,
} from "../src/index.js";

const makeProgram = (overrides: Partial<ProgramRecord> = {}): ProgramRecord => ({
  id: "prog_1",
  relativePath: "Easy521/ASH/(Easy521)_ASH-3T-4T",
  displayName: "(Easy521)_ASH-3T-4T",
  kind: "hcp_dir",
  availability: "available",
  verifyStatus: "verified",
  config: {
    plcModelId: "plc_easy521",
    machineSeriesId: "series_ash",
    tubeCountId: "tube_3_4t",
    customerId: COMMON_CUSTOMER_ID,
    featureIds: ["feat_swing", "feat_zero"],
    moduleIds: ["mod_inovance_servo", "mod_valve"],
  },
  notes: "",
  fileCount: 120,
  sizeBytes: 2_500_000,
  sourceUpdatedAt: "2026-10-01T08:00:00.000Z",
  lastScannedAt: "2026-12-17T08:00:00.000Z",
  createdAt: "2026-12-17T08:00:00.000Z",
  updatedAt: "2026-12-17T08:00:00.000Z",
  ...overrides,
});

describe("normalizeRelativePath", () => {
  it("normalizes Windows separators and Unicode NFD consistently", () => {
    const nfd = "Easy521\\南通俐马\\Cafe\u0301\\a.zip";
    assert.equal(normalizeRelativePath(nfd), "Easy521/南通俐马/Café/a.zip");
    assert.equal(normalizeRelativePath("./Easy521//ASH/"), "Easy521/ASH");
  });

  it("rejects empty, parent traversal and NUL bytes", () => {
    assert.throws(() => normalizeRelativePath(""));
    assert.throws(() => normalizeRelativePath("../secret.zip"));
    assert.throws(() => normalizeRelativePath("a/b/../../c"));
    assert.throws(() => normalizeRelativePath("a\u0000b"));
  });
});

describe("normalizeSerialNumber", () => {
  it("returns null for empty input and trims valid SN", () => {
    assert.equal(normalizeSerialNumber(undefined), null);
    assert.equal(normalizeSerialNumber("   "), null);
    assert.equal(normalizeSerialNumber("  SN-2026-001 "), "SN-2026-001");
  });

  it("rejects control characters and over-length SN", () => {
    assert.throws(() => normalizeSerialNumber("SN\n001"));
    assert.throws(() => normalizeSerialNumber("A".repeat(129)));
  });
});

describe("compareCodePoint", () => {
  it("sorts deterministically independent of OS locale", () => {
    const items = ["南通", "Easy521", "a.zip"];
    const sorted = [...items].sort(compareCodePoint);
    assert.deepEqual(sorted, ["Easy521", "a.zip", "南通"]);
  });
});

describe("filterPrograms", () => {
  it("unions selected customers and intersects them with the other filters", () => {
    const common = makeProgram();
    const customer = (id: string, customerId: string | null) => makeProgram({
      id, config: { ...common.config, customerId }, notes: id,
    });
    const a = customer("A", "a");
    const b = customer("B", "b");
    const pool = [a, b, common, customer("C", "c"), customer("unknown", null)];
    const query = { customerIds: ["b", "a", "b"] };
    assert.deepEqual(filterPrograms(pool, query), [a, b]);
    assert.deepEqual(filterPrograms(pool, { ...query, keyword: "B", featureIds: ["feat_zero"] }), [b]);
    assert.deepEqual(filterPrograms(pool, { ...query, moduleIds: ["other"] }), []);
    assert.deepEqual(filterPrograms(pool, { ...query, customerScope: "common_and_selected" }), [a, b, common]);
    assert.deepEqual(filterPrograms(pool, { ...query, customerScope: "common_only" }), [common]);
    assert.deepEqual(filterPrograms(pool, { ...query, customerScope: "all" }), pool);
    assert.deepEqual(filterPrograms(pool, { customerIds: [] }), pool);
    assert.deepEqual(filterPrograms(pool, { customerIds: ["absent"] }), []);
    assert.deepEqual(filterPrograms(pool, { customerScope: "selected_only" }), []);
  });

  it("uses locale-independent lowercase for both indexed text and search tokens", (t) => {
    const lower = String.prototype.toLocaleLowerCase;
    t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string) {
      return lower.call(this, "tr");
    });
    const program = makeProgram({ notes: "INVERTER Cafe\u0301" });
    const text = programSearchText(program, undefined);
    assert.ok(text.includes("inverter café"));
    const index = new Map([[program.id, text]]);
    assert.deepEqual(filterPrograms([program], { keyword: "INVERTER CAFÉ" }, index), [program]);
    assert.deepEqual(filterPrograms([program], { keyword: "inverter café" }), [program]);
  });

  it("supports partial dimensions, keyword search over term names, and missing toggle", () => {
    const p1 = makeProgram({ id: "p1", verifyStatus: "verified" });
    const p2 = makeProgram({
      id: "p2",
      relativePath: "H5U/H5U_ASH_2T",
      displayName: "H5U_ASH_2T",
      verifyStatus: "auto",
      config: {
        plcModelId: "plc_h5u",
        machineSeriesId: "series_ash",
        tubeCountId: "tube_2t",
        customerId: "cust_runjin",
        featureIds: ["feat_swing"],
        moduleIds: [],
      },
    });
    const p3 = makeProgram({ id: "p3", availability: "missing" });

    const byKeyword = filterPrograms([p1, p2, p3], {
      keyword: "润锦 摆布",
      termNames: { cust_runjin: "台山润锦", feat_swing: "伺服摆布" },
    });
    assert.deepEqual(byKeyword.map((item) => item.id), ["p2"]);

    const withMissing = filterPrograms([p1, p3], { includeMissing: true });
    assert.equal(withMissing.length, 2);
  });
});
