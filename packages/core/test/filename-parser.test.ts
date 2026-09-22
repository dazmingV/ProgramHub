import assert from "node:assert/strict";
import test from "node:test";

import type { DictionaryTermRecord } from "@program-hub/contracts";

import { parseProgramFileName } from "../src/index.js";
import { dictionary } from "./fixtures.js";

const parse = (fileName: string, historicalBaseline = false, terms = dictionary) =>
  parseProgramFileName({ fileName, historicalBaseline, dictionary: terms });

test("parses structured names, aliases, collection order and case-insensitive ZIP extension", () => {
  const result = parse("东奥__E521__ASH-3T-4T__机械零位+摆布伺服__雷赛伺服__V1.2.3.ZIP");
  assert.equal(result.status, "structured");
  if (result.status !== "structured") return;
  assert.equal(result.metadata.customerId, "customer-a");
  assert.equal(result.metadata.modelId, "model-easy521");
  assert.deepEqual(result.metadata.featureIds, ["feature-zero", "feature-servo"]);
  assert.deepEqual(result.metadata.featureNames, ["机械零位", "伺服摆布"]);
  assert.equal(result.metadata.version, "V1.2.3");
});

test("parses explicit empty feature and module sets", () => {
  const result = parse("通用__Easy521__ASH-3T-4T__-__-__V1.0.0.zip");
  assert.equal(result.status, "structured");
  if (result.status !== "structured") return;
  assert.deepEqual(result.metadata.featureIds, []);
  assert.deepEqual(result.metadata.moduleIds, []);
});

test("rejects empty collections, duplicate IDs through aliases, unknown terms and invalid versions", () => {
  const samples = [
    ["通用__Easy521__ASH-3T-4T____雷赛伺服__V1.0.0.zip", "empty_collection"],
    ["通用__Easy521__ASH-3T-4T__伺服摆布+摆布伺服__雷赛伺服__V1.0.0.zip", "duplicate_collection_term"],
    ["通用__Easy521__ASH-3T-4T__未知功能__雷赛伺服__V1.0.0.zip", "unknown_dictionary_term"],
    ["通用__Easy521__ASH-3T-4T__伺服摆布__雷赛伺服__最终版.zip", "invalid_version"],
  ] as const;
  for (const [fileName, code] of samples) {
    const result = parse(fileName);
    assert.equal(result.status, "naming_error");
    assert.ok(result.errors.some((error) => error.code === code), `${fileName} should include ${code}`);
  }
});

test("classifies the same old unstructured ZIP as legacy only inside the immutable baseline", () => {
  const fileName = "(Easy521)_ASH-3T-4T.zip";
  assert.equal(parse(fileName, true).status, "legacy_unstructured");
  assert.equal(parse(fileName, false).status, "naming_error");
});

test("does not downgrade unsafe paths or non-ZIP files to legacy", () => {
  const samples = ["../program.zip", "folder/program.zip", "program?.zip", "program.exe"];
  for (const fileName of samples) assert.equal(parse(fileName, true).status, "naming_error");
});

test("normalizes Unicode NFC before exact dictionary lookup", () => {
  const customer = "Caf\u00e9";
  const decomposed = "Cafe\u0301";
  const terms: DictionaryTermRecord[] = [
    ...dictionary,
    {
      id: "customer-cafe",
      kind: "customer",
      canonicalName: customer,
      aliases: [],
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ];
  const result = parse(`${decomposed}__Easy521__ASH-3T-4T__-__-__V1.0.0.zip`, false, terms);
  assert.equal(result.status, "structured");
  if (result.status !== "structured") return;
  assert.equal(result.metadata.customerName, customer);
  assert.ok(result.fileName.startsWith(customer));
});

test("reports ambiguous dictionary text and never guesses a term", () => {
  const terms: DictionaryTermRecord[] = [
    ...dictionary,
    {
      id: "feature-conflict",
      kind: "feature",
      canonicalName: "其他功能",
      aliases: ["伺服摆布"],
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ];
  const result = parse("通用__Easy521__ASH-3T-4T__伺服摆布__-__V1.0.0.zip", false, terms);
  assert.equal(result.status, "naming_error");
  assert.ok(result.errors.some((error) => error.code === "ambiguous_dictionary_term"));
});

test("enforces field and filename boundaries without truncation", () => {
  const reserved = parse("CON__Easy521__ASH-3T-4T__-__-__V1.0.0.zip");
  assert.equal(reserved.status, "naming_error");
  assert.ok(reserved.errors.some((error) => error.code === "windows_reserved_name"));

  const overlong = parse(`${"a".repeat(181)}.zip`);
  assert.equal(overlong.status, "naming_error");
  assert.ok(overlong.errors.some((error) => error.code === "file_name_too_long"));
});
