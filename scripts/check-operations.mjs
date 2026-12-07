#!/usr/bin/env node
/**
 * 运营板块端到端冒烟脚本（防回归）：
 * 用 data/workbench.db 里最近登录用户的真实 user_access_token，
 * 直接调飞书 Base API 验证「列记录 → 新增 → 更新 → 删除」全链路。
 *
 * 运行：node scripts/check-operations.mjs
 * 退出码：0 全部通过；非 0 有断言失败（输出会指明哪一步）。
 * 前置：需要有人已通过工作台登录过（feishu_user_tokens 表有带 bitable:app scope 的凭证）。
 */
import Database from "better-sqlite3";
import path from "node:path";

const OPEN_BASE = "https://open.feishu.cn";
const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";
// 客户主档 + 四张跟进表（运营板块一期依赖的全部表）
const TABLES = [
  { name: "客户首页", id: "tbl0bpk1ADhzOr2m" },
  { name: "1.2服务-计划", id: "tblME5feXppl3xss" },
  { name: "2.2风险-跟进", id: "tblYS45f3U3JYYt1" },
  { name: "3.2机会-跟进", id: "tblIWBQZ3O1rYDLg" },
  { name: "4.1售前-跟进", id: "tblH1rgXtzXEq9e0" },
];
// 写链路测试用风险跟进表（字段带 * 的代表格式）
const RW_TABLE = TABLES[2];
// 带字段限定的列记录校验（与 lib/operations.ts 的 DOMAIN_FIELDS/CUSTOMER_FIELDS 一致）：
// field_names 里出现某表不存在的字段会报 1254045 FieldNameNotFound（曾因给售前表带 CSM 触发），
// 必须每表逐一校验，防止字段限定回归。
const FIELDCHECKS = [
  { name: "客户首页（列表 9 列）", id: "tbl0bpk1ADhzOr2m", fields: ["客户全称", "客户", "CSM", "实施", "ARR金额区间", "整体状态", "最新跟进", "一客一档", "更新日期"] },
  { name: "客户首页（详情 20 列）", id: "tbl0bpk1ADhzOr2m", fields: ["客户全称", "客户", "CSM", "实施", "ARR金额区间", "整体状态", "最新跟进", "一客一档", "更新日期", "所属行业", "场景标签", "服务开始日期", "服务结束日期", "订单用户数", "启用账号数", "WAU%", "上线状态", "推广状态", "高层感知灯", "关注人"] },
  { name: "1.2服务-计划字段（状态列叫进度状态）", id: "tblME5feXppl3xss", fields: ["计划*", "预计完成*", "成果*", "客户简称", "服务目标*", "负责人-计算", "进度状态", "CSM"] },
  { name: "2.2风险-跟进字段", id: "tblYS45f3U3JYYt1", fields: ["计划*", "预计完成*", "成果*", "客户", "风险", "负责人-计算", "状态", "CSM"] },
  { name: "3.2机会-跟进字段", id: "tblIWBQZ3O1rYDLg", fields: ["计划*", "预计完成*", "成果*", "客户", "机会", "负责人-计算", "状态", "CSM"] },
  { name: "4.1售前-跟进字段（无 CSM）", id: "tblH1rgXtzXEq9e0", fields: ["计划", "预计完成", "成果", "客户简称", "售前信息", "负责人-计算", "状态"] },
];

const DATA_DIR = process.env.WORKBENCH_DATA_DIR ?? path.join(process.cwd(), "data");
const db = new Database(path.join(DATA_DIR, "workbench.db"), { readonly: true });

const row = db
  .prepare(
    "SELECT t.access_token FROM feishu_user_tokens t ORDER BY t.updated_at DESC LIMIT 1"
  )
  .get();
if (!row) {
  console.error("FAIL: feishu_user_tokens 表没有凭证，请先通过工作台登录一次");
  process.exit(1);
}
const token = row.access_token;

let failed = 0;
function assert(name, cond, detail = "") {
  if (cond) {
    console.log(`PASS: ${name}${detail ? `（${detail}）` : ""}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? `（${detail}）` : ""}`);
  }
}

/** 与 lib/base.ts 相同的调用约定：query 统一由本函数拼接 */
async function call(method, apiPath, query = {}, body) {
  const params = new URLSearchParams({ user_id_type: "open_id", ...query });
  const resp = await fetch(`${OPEN_BASE}${apiPath}?${params.toString()}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await resp.json());
}

async function main() {
  // 1. 列记录：五张表全部验证（运营页首屏依赖；曾报 9499 参数污染 / 1254607 数据未就绪）
  for (const t of TABLES) {
    const json = await call("GET", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${t.id}/records`, {
      page_size: "500",
    });
    assert(`列记录（${t.name}）`, json.code === 0, `code=${json.code} msg=${json.msg ?? ""}`);
  }

  // 1.5 带字段限定的列记录：逐表校验 field_names 全部真实存在
  // （field_names 出现某表不存在的字段 → 1254045 FieldNameNotFound）
  for (const fc of FIELDCHECKS) {
    const json = await call("GET", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${fc.id}/records`, {
      page_size: "500",
      field_names: JSON.stringify(fc.fields),
    });
    assert(`字段限定列记录（${fc.name}）`, json.code === 0, `code=${json.code} msg=${json.msg ?? ""}`);
  }

  // 2. 新增一条测试记录（写权限验证，风险跟进表）
  const createJson = await call("POST", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${RW_TABLE.id}/records`, {}, {
    fields: {
      "计划*": "CodeM 冒烟脚本测试记录（验证后自动删除）",
      "预计完成*": Date.now() + 86400000,
      "计划说明": "check-operations.mjs 自动冒烟",
    },
  });
  assert("新增记录", createJson.code === 0, `code=${createJson.code}`);
  const recordId = createJson.data?.record?.record_id;
  if (createJson.code !== 0 || !recordId) return;

  // 3. 更新该记录（完成跟进依赖的写路径）
  const updateJson = await call("PUT", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${RW_TABLE.id}/records/${recordId}`, {}, {
    fields: { 状态: "完成", "成果*": "冒烟脚本验证写入" },
  });
  assert("更新记录", updateJson.code === 0, `code=${updateJson.code}`);

  // 4. 删除测试记录（清理）
  const delJson = await call("DELETE", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${RW_TABLE.id}/records/${recordId}`);
  assert("删除测试记录（清理）", delJson.code === 0, `code=${delJson.code}`);
}

main().then(() => {
  if (failed > 0) {
    console.error(`\n冒烟未通过：${failed} 项失败`);
    process.exit(1);
  }
  console.log("\n冒烟全部通过（读/写/更/删全链路 OK）");
}).catch((e) => {
  console.error("FAIL: 异常", e?.message ?? e);
  process.exit(1);
});
