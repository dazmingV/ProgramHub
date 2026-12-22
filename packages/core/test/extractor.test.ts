import assert from "node:assert/strict";
import { it } from "node:test";
import {
  DEFAULT_DICTIONARY_SEEDS as seeds,
  extractProgramConfig as extract,
  inferCustomerName,
  suggestCustomerCandidates,
} from "../src/index.js";

it("extracts six dimensions, deduplicates aliases and sorts both tag sets", () => {
  assert.equal(new Set(seeds.map((term) => term.id)).size, 47);
  assert.deepEqual(extract("（easy521）_ASH-1-2T/标准机械零点机械零位伺服摆布汇川阀岛485通信阀", seeds), {
    plcModelId: "plc_easy521", machineSeriesId: "series_ash", tubeCountId: "tube_1_2t",
    customerId: "customer_common", featureIds: ["feat_swing", "feat_zero"],
    moduleIds: ["mod_485", "mod_valve"],
  });
  assert.deepEqual(extract("Easy320/江苏华峰/江苏华峰easy320（UFH_1-2T）＋485阀", seeds).moduleIds, ["mod_485"]);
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

it("infers customer folders or a name before the PLC model without requiring a dictionary entry", () => {
  assert.equal(inferCustomerName("Easy320/江苏华峰/江苏华峰easy320（UFH_1-2T）＋485阀"), "江苏华峰");
  assert.equal(inferCustomerName("Easy320/江苏华峰easy320（UFH_1-2T）＋485阀.zip"), "江苏华峰");
  assert.equal(inferCustomerName("Easy521/ASH/广东甲厂/源文件/a.zip"), "广东甲厂");
  assert.equal(inferCustomerName("Easy521/江苏乙厂（MFH 621 汇川总线阀）/项目"), "江苏乙厂");
  assert.equal(inferCustomerName("Easy521/泰国ABC/项目"), "泰国ABC");
  assert.equal(inferCustomerName("祥盛/H5U_tcp_ASH1~2T（智能摆布+固体加盐"), "祥盛");
  assert.equal(inferCustomerName("马来西亚俐马+雷赛伺服摆布（机械零位）/AFH_1T"), "马来西亚俐马");
  for (const path of ["Easy320/普通工程", "Easy521/ASH/tcp_Easy521", "H5U/气液机/程序.zip",
    "Easy320/伺服摆布/测试Easy320", "Easy320/设备资料/源文件/x.zip", "通用/标准程序", "上海展会机Easy522/工程"]) {
    assert.equal(inferCustomerName(path), null, path);
  }
});

it("suggests embedded customer candidates while skipping technical words and already matched customers", () => {
  assert.deepEqual(suggestCustomerCandidates("Easy320/Easy320_UFH628_8T(越南华特)", seeds), ["越南华特"]);
  assert.deepEqual(suggestCustomerCandidates("H5U/H5U_ASH_2T(伺服摆布+台山润锦+X6)", seeds), ["台山润锦"]);
  assert.deepEqual(suggestCustomerCandidates("H5U/立信SoftWin(粤隆）/H5U_LX_SoftWin(1-2T)", seeds), ["粤隆", "立信"]);
  assert.deepEqual(suggestCustomerCandidates("H5U/Tcp_H5U(UFH1-2T-盈泰带主泵转速表）", seeds), ["盈泰"]);
  assert.deepEqual(suggestCustomerCandidates("Easy521/UFH/天力&易沣SYQ（雷赛伺服摆布）/a", seeds), ["天力", "易沣"]);
  assert.deepEqual(suggestCustomerCandidates("Easy521/ASH/(Easy521)_ASH-1T-2T+雷赛伺服摆布", seeds), []);
  assert.deepEqual(suggestCustomerCandidates("H5U/H5U标准程序/a", seeds), []);
});

it("extracts series and composite tube counts when letters and digits are adjacent without breaking guardrails", () => {
  const cases: Array<[string, string | null, string | null, string | null]> = [
    ["H5U/H5U(标准程序）/气液机/tcp_H5U(Ash1~2T)", "plc_h5u", "series_ash", "tube_1_2t"],
    ["H5U/H5U标准气液机伺服摆布程序/H5U_ASH3-4T(伺服摆布+机械零位）", "plc_h5u", "series_ash", "tube_3_4t"],
    ["Easy320/Easy320_UFH628_8T(越南华特)", "plc_easy320", "series_ufh", "tube_8t"],
    ["Easy521/南昌华远/(Easy521)_MFH621-1T-2T+点控电磁阀", "plc_easy521", "series_mfh", "tube_1_2t"],
    ["Easy521/HY70_Easy521", "plc_easy521", "series_hy", null],
    ["Easy521/HYD_8(Easy521)", "plc_easy521", null, null],
    ["Easy521/HBD130_(300)", "plc_easy521", "series_hbd", null],
  ];
  for (const [path, plc, series, tube] of cases) {
    const cfg = extract(path, seeds);
    assert.equal(cfg.plcModelId, plc, path);
    assert.equal(cfg.machineSeriesId, series, path);
    assert.equal(cfg.tubeCountId, tube, path);
  }
});
