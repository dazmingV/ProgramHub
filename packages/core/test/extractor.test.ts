import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_DICTIONARY_SEEDS as seeds, extractProgramConfig as extract } from "../src/index.js";

it("extracts six dimensions, deduplicates aliases and sorts both tag sets", () => {
  assert.equal(new Set(seeds.map((term) => term.id)).size, 45);
  assert.deepEqual(extract("（easy521）_ASH-1-2T/标准机械零点机械零位伺服摆布汇川阀岛485通信阀", seeds), {
    plcModelId: "plc_easy521", machineSeriesId: "series_ash", tubeCountId: "tube_1_2t",
    customerId: "customer_common", featureIds: ["feat_swing", "feat_zero"],
    moduleIds: ["mod_485", "mod_valve"],
  });
});

it("rejects embedded ASCII and leaves unknown customers unset", () => {
  assert.deepEqual(extract("Easy521A/XASH/12T/定制", seeds), {
    plcModelId: null, machineSeriesId: null, tubeCountId: null, customerId: null,
    featureIds: [], moduleIds: [],
  });
  assert.equal(extract("XASH-(ash)3T-4T", seeds).machineSeriesId, "series_ash");
  assert.equal(extract("3T-4T", [...seeds].reverse()).tubeCountId, "tube_3_4t");
});

it("normalizes NFC, ignores disabled terms and breaks ties deterministically", () => {
  const customer = seeds.find((t) => t.kind === "customer")!;
  const term = { ...customer, id: "c2", canonicalName: "客户", aliases: ["Café"] };
  const terms = [...seeds, term, { ...term, id: "c1" }, { ...term, id: "c0", enabled: false }];
  assert.equal(extract("Cafe\u0301标准", terms).customerId, "c1");
  assert.equal(extract("Cafe\u0301", [{ ...term, enabled: false }]).customerId, null);
  assert.equal(extract("Easy-522/3-6t", seeds).plcModelId, "plc_easy522");
});
