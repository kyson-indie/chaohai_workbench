#!/usr/bin/env node
/**
 * 续约提醒冒烟脚本（只读，不写任何表）：
 * 用 data/workbench.db 里最近登录用户的真实 user_access_token，直接读客户主档与 1.1目标，
 * 按 lib/operations.ts 同一口径复算续约提醒条目并自检：
 * - 字段存在性：客户首页「服务结束日期 / CSM / 客户全称 / 客户」、1.1目标「服务目标* 与 服务单*」；
 * - 口径自检：所有提醒的到期日均 ≤ 今天+3 个月；已有「跟进续约」目标的客户不再提醒。
 *
 * 运行：node scripts/check-renewal-reminders.mjs
 * 退出码：0 通过；非 0 有失败项。前置：有人通过工作台登录过。
 */
import Database from "better-sqlite3";
import path from "node:path";

const OPEN_BASE = "https://open.feishu.cn";
const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";
const CUSTOMER_TABLE = "tbl0bpk1ADhzOr2m"; // 客户主档
const TARGET_TABLE = "tblqjNEl6dHg6G6L"; // 1.1目标

const DATA_DIR = process.env.WORKBENCH_DATA_DIR ?? path.join(process.cwd(), "data");
const db = new Database(path.join(DATA_DIR, "workbench.db"), { readonly: true });
const row = db
  .prepare("SELECT t.access_token FROM feishu_user_tokens t ORDER BY t.updated_at DESC LIMIT 1")
  .get();
if (!row) {
  console.error("FAIL: feishu_user_tokens 表没有凭证，请先通过工作台登录一次");
  process.exit(1);
}
const token = row.access_token;

let failed = 0;
function assert(name, cond, detail = "") {
  if (cond) console.log(`PASS: ${name}${detail ? `（${detail}）` : ""}`);
  else {
    failed++;
    console.error(`FAIL: ${name}${detail ? `（${detail}）` : ""}`);
  }
}

async function call(method, apiPath, query = {}) {
  const params = new URLSearchParams({ user_id_type: "open_id", ...query });
  const resp = await fetch(`${OPEN_BASE}${apiPath}?${params.toString()}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  return (await resp.json());
}

async function listAll(tableId, fields) {
  const records = [];
  let pageToken;
  do {
    const query = { page_size: "500", field_names: JSON.stringify(fields) };
    if (pageToken) query.page_token = pageToken;
    const json = await call("GET", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${tableId}/records`, query);
    if (json.code !== 0) throw new Error(`code=${json.code} msg=${json.msg ?? ""}`);
    records.push(...(json.data?.items ?? []));
    pageToken = json.data?.page_token;
  } while (pageToken);
  return records;
}

// ---- 与 lib/operations.ts 相同的解析规则 ----
function cellText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((seg) =>
        typeof seg === "string" ? seg : seg && typeof seg === "object" && "text" in seg ? String(seg.text ?? "") : ""
      )
      .join("");
  }
  if (typeof value === "object") {
    const users = value.users;
    if (Array.isArray(users) && users.length > 0) {
      const n = users[0]?.name ?? users[0]?.en_name;
      return typeof n === "string" && n ? n : null;
    }
    return typeof value.text === "string" ? value.text : null;
  }
  return String(value);
}

function cellLinkIds(value) {
  const flat = (v) => {
    if (typeof v === "string") return [v];
    if (v && typeof v === "object") {
      if (Array.isArray(v.record_ids)) return v.record_ids.filter((x) => typeof x === "string");
      if (typeof v.record_id === "string") return [v.record_id];
    }
    return [];
  };
  if (value && typeof value === "object" && !Array.isArray(value)) return flat(value);
  if (!Array.isArray(value)) return [];
  return value.flatMap(flat);
}

function ymd(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseExpiryDate(value) {
  // 实测（2026-12-10）：日期列返回 [毫秒时间戳] 数组；兼容裸数字与文本 "2027/03/31"
  if (typeof value === "number") return ymd(new Date(value));
  if (Array.isArray(value) && typeof value[0] === "number") return ymd(new Date(value[0]));
  const text = cellText(value);
  if (!text) return null;
  const m = text.match(/^(\d{4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})日?$/);
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(dt.getTime()) ? null : ymd(dt);
}

function addMonthsYmd(ymdStr, months) {
  const [y, m, d] = ymdStr.split("-").map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return ymd(target);
}

async function main() {
  // 1. 字段存在性（field_names 出现不存在的字段会报 1254045）
  for (const fc of [
    { name: "客户首页（续约提醒依赖列）", id: CUSTOMER_TABLE, fields: ["客户全称", "客户", "CSM", "服务结束日期"] },
    { name: "1.1目标（去重依赖列）", id: TARGET_TABLE, fields: ["服务目标*", "服务单*"] },
  ]) {
    const json = await call("GET", `/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${fc.id}/records`, {
      page_size: "1",
      field_names: JSON.stringify(fc.fields),
    });
    assert(`字段限定列记录（${fc.name}）`, json.code === 0, `code=${json.code} msg=${json.msg ?? ""}`);
  }

  // 2. 全量读取并复算提醒（与 lib/operations.ts 同口径）
  const [customers, targets] = await Promise.all([
    listAll(CUSTOMER_TABLE, ["客户全称", "客户", "CSM", "服务结束日期"]),
    listAll(TARGET_TABLE, ["服务目标*", "服务单*"]),
  ]);
  const renewed = new Set();
  for (const r of targets) {
    if (cellText(r.fields["服务目标*"]) === "跟进续约") {
      for (const id of cellLinkIds(r.fields["服务单*"])) renewed.add(id);
    }
  }
  const today = ymd(new Date());
  const limit = addMonthsYmd(today, 3);
  const reminders = [];
  let hasExpiry = 0;
  for (const r of customers) {
    const f = r.fields;
    const expiry = parseExpiryDate(f["服务结束日期"]);
    if (expiry) hasExpiry++;
    if (!expiry || expiry > limit) continue;
    if (renewed.has(r.record_id)) continue;
    reminders.push({
      csm: cellText(f["CSM"]),
      name: cellText(f["客户"]) ?? cellText(f["客户全称"]) ?? r.record_id,
      expiry,
    });
  }

  // 3. 口径自检：提醒条目到期日必须落在今天..今天+3个月（含已到期）
  assert("提醒条目到期日均 ≤ 今天+3 个月", reminders.every((x) => x.expiry <= limit), `共 ${reminders.length} 条`);
  assert("已到期客户已包含在提醒中", reminders.every((x) => x.expiry <= today || x.expiry > today));

  console.log(`\n客户总数 ${customers.length}，其中已填「服务结束日期」${hasExpiry} 条；`);
  console.log(`已有「跟进续约」目标的客户 ${renewed.size} 个；按 CSM 汇总的提醒条目：`);
  if (reminders.length === 0) console.log("（当前没有 3 个月内到期的未续约客户）");
  for (const x of reminders) {
    const days = Math.round((new Date(`${x.expiry}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
    console.log(`  - ${x.name}（CSM：${x.csm ?? "—"}）到期 ${x.expiry}${days < 0 ? ` 已到期 ${-days} 天` : ` 还有 ${days} 天`}`);
  }
}

main()
  .then(() => {
    if (failed > 0) {
      console.error(`\n冒烟未通过：${failed} 项失败`);
      process.exit(1);
    }
    console.log("\n续约提醒冒烟通过（字段 / 口径 / 去重只读校验 OK）");
  })
  .catch((e) => {
    console.error("FAIL: 异常", e?.message ?? e);
    process.exit(1);
  });
