import { COMMON_CUSTOMER_ID, type DictionaryTerm, type DimensionKind } from "./types.js";

const group = (kind: DimensionKind, rows: [string, string, ...string[]][]): DictionaryTerm[] =>
  rows.map(([id, canonicalName, ...aliases], sortOrder) => ({
    id, kind, canonicalName, aliases, sortOrder, enabled: true,
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
  }));

export const DEFAULT_DICTIONARY_SEEDS: readonly DictionaryTerm[] = [
  ...group("plc_model", [
    ["plc_easy320", "Easy320", "Easy 320", "Easy-320", "Esay320"],
    ["plc_easy521", "Easy521", "Easy 521", "Easy-521"],
    ["plc_easy522", "Easy522", "Easy 522", "Easy-522"],
    ["plc_h5u", "H5U", "H5-U"],
    ["plc_h3u", "H3U", "H3-U"],
  ]),
  ...group("machine_series", [
    ["series_ash", "ASH"], ["series_ufh", "UFH"], ["series_afh", "AFH"],
    ["series_syq", "SYQ"], ["series_mfh", "MFH"], ["series_shm", "SHM"],
    ["series_shd", "SHD"], ["series_shj", "SHJ"], ["series_hbd", "HBD"],
    ["series_hy", "HY"], ["series_yarn", "纱缸", "紗缸"],
  ]),
  ...group("tube_count", [
    ["tube_1_2t", "1-2T", "1T-2T", "1~2T", "1～2T"],
    ["tube_3_4t", "3-4T", "3T-4T", "3~4T", "3～4T"],
    ["tube_3_6t", "3-6T", "3T-6T", "3~6T", "3～6T"],
    ["tube_1t", "1T"], ["tube_2t", "2T"], ["tube_4t", "4T"],
    ["tube_6t", "6T"], ["tube_8t", "8T"], ["tube_100g", "100g", "100克"],
  ]),
  ...group("customer", [[COMMON_CUSTOMER_ID, "通用", "标准", "通用程序"]]),
  ...group("feature", [
    ["feat_swing", "伺服摆布", "摆布伺服", "雷赛伺服直连摆布", "摆布", "智能摆布"],
    ["feat_zero", "机械零位", "机械零点", "零位"],
    ["feat_out", "伺服出布", "出布伺服"], ["feat_lift", "伺服提布", "提布伺服"],
    ["feat_spray", "伺服花洒", "花洒伺服"], ["feat_alkali", "伺服加碱", "加碱伺服"],
    ["feat_trough", "布槽调节", "布槽调整"], ["feat_pressure", "喷嘴压力"],
    ["feat_reverse", "出布反转"], ["feat_sw", "SW启停", "SW启停控制", "SW 启停"],
    ["feat_manual", "手动找布头", "手动寻布头"],
  ]),
  ...group("module", [
    ["mod_inovance_servo", "汇川伺服"], ["mod_leadshine_servo", "雷赛伺服", "雷赛摆布", "雷赛"],
    ["mod_valve", "汇川阀岛"], ["mod_airtac_valve", "亚德客阀岛"],
    ["mod_md800", "汇川MD800变频器", "汇川MD800", "MD800"],
    ["mod_etc", "实点ETC耦合器", "实点 ETC 耦合器", "EC实点IO"],
    ["mod_point", "点控通讯阀", "点控通信阀", "点控电磁阀", "点控通讯"],
    ["mod_485", "485通讯阀", "485通信阀", "485阀", "阀485", "485点控阀"],
    ["mod_speed", "主泵转速表"], ["mod_energy", "电能消耗通讯", "电能消耗通信"],
  ]),
];
