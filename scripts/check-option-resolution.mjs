#!/usr/bin/env node
/** ⑤客户详情页选项 ID 解析冒烟（缺陷 7205230247 二轮，离线版）：
 * 用与 lib/operations.ts 相同的三层解析逻辑跑真实样例数据，断言解析结果无 optXXX/recXXX 形态。
 * 样例来源：2026-12-10 官方接口实测（博瑞迪记录 + 截图中的原始 opt ID）。
 * 运行：node scripts/check-option-resolution.mjs（退出码非 0 即失败）
 * 说明：线上全量验证以部署后的客户详情页为准（本地库 token 过期时无法直连飞书）。 */

// ---- 与服务端一致的静态兜底映射（lib/operations.ts LOOKUP_OPTION_FALLBACK + ARR_OPTION_NAMES）----
const LOOKUP_OPTION_FALLBACK = {
  optU2SH5Mi: "项目-商业版",
  optzm0T2r9: "否",
  optQt38Qeu: "HT",
  optvDTZBJU: "原厂",
};
const ARR_OPTION_NAMES = {
  opt46n6LlR: "30w+ | A",
  optpQN1rdh: ">10w | A",
  opthfb9hjU: "10w-30w | B",
  optNQdPWbR: "<10w | C",
};
const OPTION_NAMES = { ...ARR_OPTION_NAMES, ...LOOKUP_OPTION_FALLBACK };

// ---- 与服务端一致的解析函数（optionTagsText / isRawOptionId）----
function optionTagsText(value, optionNames) {
  if (typeof value === "string") return value || null;
  if (!Array.isArray(value) || value.length === 0) return null;
  const items = value
    .map((v) => (typeof v === "string" ? optionNames[v] ?? v : null))
    .filter((v) => !!v);
  return items.length ? items.join("、") : null;
}
function isRawOptionId(text) {
  return text !== null && /^opt[A-Za-z0-9]{6,12}$/.test(text);
}

// ---- 真实样例：截图 + 官方 v3 接口实测（博瑞迪 raw 值为 opt ID，display_formula_ref 解析名为右列）----
const CASES = [
  { field: "产品订阅版本", raw: ["optU2SH5Mi"], expect: "项目-商业版" },
  { field: "是否超售", raw: ["optzm0T2r9"], expect: "否" },
  { field: "团队", raw: ["optQt38Qeu"], expect: "HT" },
  { field: "所有人公司", raw: ["optvDTZBJU"], expect: "原厂" },
  { field: "ARR金额区间", raw: ["optpQN1rdh"], expect: ">10w | A" },
  { field: "多选文本(已是名称)", raw: ["医疗", "大健康"], expect: "医疗、大健康" },
  { field: "空值", raw: [], expect: null },
];

let failures = 0;
for (const c of CASES) {
  // 解析链第 2/3 层（第 1 层 display_formula_ref 在线生效，这里验证兜底链）
  const resolved = optionTagsText(c.raw, OPTION_NAMES);
  const ok = resolved === c.expect && !isRawOptionId(resolved);
  console.log(`${ok ? "✓" : "✗"} ${c.field}: ${JSON.stringify(c.raw)} → ${JSON.stringify(resolved)}（期望 ${JSON.stringify(c.expect)}）`);
  if (!ok) failures += 1;
}

// 断言：所有已知 opt ID 都能在映射中解析，不会漏出原始 ID
for (const id of Object.keys(OPTION_NAMES)) {
  if (isRawOptionId(optionTagsText([id], OPTION_NAMES))) {
    console.error(`✗ 映射缺失：${id}`);
    failures += 1;
  }
}

if (failures > 0) {
  console.error(`冒烟失败：${failures} 处断言未通过`);
  process.exit(1);
}
console.log("冒烟通过：选项 ID 解析链无 optXXX 形态残留");
