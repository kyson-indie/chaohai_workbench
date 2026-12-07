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
const TABLE_22 = "tblYS45f3U3JYYt1"; // 2.2风险-跟进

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
  // 1. 列记录（运营页首屏依赖；曾在此步报 9499 参数污染）
  const listJson = await call("GET", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_22}/records`, {
    page_size: "500",
  });
  assert("列记录（2.2风险-跟进）", listJson.code === 0, `code=${listJson.code} msg=${listJson.msg ?? ""}`);
  if (listJson.code !== 0) return;

  // 2. 新增一条测试记录（写权限验证）
  const createJson = await call("POST", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_22}/records`, {}, {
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
  const updateJson = await call("PUT", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_22}/records/${recordId}`, {}, {
    fields: { 状态: "完成", "成果*": "冒烟脚本验证写入" },
  });
  assert("更新记录", updateJson.code === 0, `code=${updateJson.code}`);

  // 4. 删除测试记录（清理）
  const delJson = await call("DELETE", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_22}/records/${recordId}`);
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
