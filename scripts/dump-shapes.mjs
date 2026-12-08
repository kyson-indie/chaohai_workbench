#!/usr/bin/env node
/** ⑤飞书形状快照专项：dump 八张表全部字段一条真实记录的返回形状，
 * 生成 lib/base-shapes.ts 常量文件（字段名 → 返回形状类型）。
 * 运行：node scripts/dump-shapes.mjs（写 lib/base-shapes.ts 并打印汇总） */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const OPEN_BASE = "https://open.feishu.cn";
const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";

const db = new Database(path.join(process.cwd(), "data", "workbench.db"), { readonly: true });
const row = db.prepare("SELECT t.access_token FROM feishu_user_tokens t ORDER BY t.updated_at DESC LIMIT 1").get();
const token = row.access_token;

// 八张表（与 operations.ts 一致）
const TABLES = [
  ["客户首页", "tbl0bpk1ADhzOr2m"],
  ["1.1目标事项", "tblqjNEl6dHg6G6L"],
  ["1.2服务-计划", "tblME5feXppl3xss"],
  ["2.1风险事项", "tblGiCEnaHmOCcPb"],
  ["2.2风险-跟进", "tblYS45f3U3JYYt1"],
  ["3.1机会事项", "tbl77PmAW0IrYxkr"],
  ["3.2机会-跟进", "tblIWBQZ3O1rYDLg"],
  ["4.1售前-跟进", "tblH1rgXtzXEq9e0"],
];

/** 推断一个值的返回形状（不存数据只存形状描述） */
function shapeOf(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return "string";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    return `${shapeOf(v[0])}[]`;
  }
  if (typeof v === "object") {
    const keys = Object.keys(v);
    if (keys.includes("record_ids")) return "{record_ids[]}"; // 数组包对象/对象内含 record_ids
    if (keys.includes("record_id")) return "{record_id}";
    if (keys.includes("users")) return "{users[]}"; // 人员类 lookup
    if (keys.includes("text")) return "{text...}";
    if (keys.includes("link")) return "{link}";
    return `{${keys.slice(0, 3).join(",")}}`;
  }
  return "unknown";
}

const lines = [];
const summary = [];
for (const [name, tableId] of TABLES) {
  const params = new URLSearchParams({ user_id_type: "open_id", page_size: "2" });
  const resp = await fetch(`${OPEN_BASE}/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${tableId}/records?${params}`, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const json = await resp.json();
  if (json.code !== 0) { summary.push(`${name}: API err ${json.code}`); continue; }
  const item = (json.data.items ?? [])[0];
  if (!item) { summary.push(`${name}: 无记录`); continue; }
  lines.push(`  /** ${name}（${tableId}）字段返回形状（2026-12-08 快照） */`);
  const entries = Object.entries(item.fields).map(([k, v]) => `  "${k}": "${shapeOf(v)}"`);
  lines.push(`  ${tableId}: {\n    ${entries.join(",\n    ")}\n  },`);
  summary.push(`${name}: ${Object.entries(item.fields).length} 字段已快照`);
}

const fileContent = `/** 飞书 Base 八张表字段返回形状快照（2026-12-08 实测 dump，scripts/dump-shapes.mjs 生成）。
 * 用途：写解析代码时按此快照核对形状，杜绝「不同表同义字段形状不同」类 bug
 * （历史上踩过：lookup 异步文本、人员 {users}、单选选项 ID 数组、link 三种形状）。
 * 运营在表格端改字段类型后需重新生成：node scripts/dump-shapes.mjs */
export const FIELD_SHAPES: Record<string, Record<string, string>> = {
${lines.join("\n")}
};
`;
fs.writeFileSync(path.join(process.cwd(), "lib", "base-shapes.ts"), fileContent + "\n");
console.log("已生成 lib/base-shapes.ts");
console.log(summary.join("\n"));
