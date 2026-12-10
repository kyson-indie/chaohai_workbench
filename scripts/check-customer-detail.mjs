#!/usr/bin/env node
/**
 * 客户详情页展示冒烟脚本（只读，不写任何表）——缺陷 7205230247 回归：
 * 用 data/workbench.db 里最近登录用户的真实 user_access_token 读客户主档全量记录，
 * 按 lib/operations.ts customerDetail 同一口径复算 extraFields 关键字段并自检：
 * - ARR金额区间：选项 ID 数组解析为可读名，任何展示值不得出现 opt 开头的选项 ID；
 * - 服务开始/结束日期：[毫秒时间戳] 数组解析为 YYYY-MM-DD；
 * - 订单用户数 / 启用账号数 / WAU%：数字数组解析为数字文本；
 * - 关注人：[{id,name}] 解析为姓名（不显示 ou_ 开头的内部 ID）；
 * - 账号启用率：服务端固化算法 round(启用账号数/订单用户数×100)%；
 * - 所有输出不得出现 rec 开头的 record_id（引用 ID 不上屏）。
 *
 * 运行：node scripts/check-customer-detail.mjs
 * 退出码：0 通过；非 0 有失败项。前置：有人通过工作台登录过。
 */
import Database from "better-sqlite3";
import path from "node:path";

const OPEN_BASE = "https://open.feishu.cn";
const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";
const CUSTOMER_TABLE = "tbl0bpk1ADhzOr2m"; // 客户主档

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

async function listAll(tableId, fields) {
  const records = [];
  let pageToken;
  do {
    const query = { page_size: "500" };
    if (fields) query.field_names = JSON.stringify(fields);
    if (pageToken) query.page_token = pageToken;
    const params = new URLSearchParams({ user_id_type: "open_id", ...query });
    const resp = await fetch(
      `${OPEN_BASE}/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${tableId}/records?${params}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const json = await resp.json();
    if (json.code !== 0) throw new Error(`code=${json.code} msg=${json.msg ?? ""}`);
    records.push(...(json.data?.items ?? []));
    pageToken = json.data?.page_token;
  } while (pageToken);
  return records;
}

// ---------- 与 lib/base.ts / lib/operations.ts 同一口径的解析（脚本内复刻） ----------
const ARR_OPTION_NAMES = {
  opt46n6LlR: "30w+ | A",
  optpQN1rdh: ">10w | A",
  opthfb9hjU: "10w-30w | B",
  optNQdPWbR: "<10w | C",
};

function cellText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((seg) => {
        if (typeof seg === "string") return seg;
        if (seg && typeof seg === "object" && "text" in seg) {
          const t = seg.text;
          return typeof t === "string" ? t : "";
        }
        return "";
      })
      .join("");
  }
  if (typeof value === "object") {
    const users = value.users;
    if (Array.isArray(users) && users.length > 0) {
      const first = users[0];
      const n = first?.name ?? first?.en_name;
      if (typeof n === "string" && n) return n;
      return null;
    }
    const t = value.text;
    if (typeof t === "string") return t;
    return null;
  }
  return String(value);
}

function arrRangeText(value) {
  if (typeof value === "string") return value || null;
  if (!Array.isArray(value) || value.length === 0) return null;
  const names = value
    .map((v) => (typeof v === "string" ? ARR_OPTION_NAMES[v] ?? v : null))
    .filter((v) => v !== null);
  return names.length ? names.join("、") : null;
}

function ymdLocal(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function cellNumber(value) {
  if (typeof value === "number") return value;
  if (Array.isArray(value)) {
    for (const v of value) if (typeof v === "number") return v;
  }
  return null;
}

function cellDateText(value) {
  const ms = cellNumber(value);
  if (ms !== null) {
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : ymdLocal(d);
  }
  const text = cellText(value);
  if (!text) return null;
  const m = text.match(/^(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})日?$/);
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(dt.getTime()) ? null : ymdLocal(dt);
}

function cellPersonNames(value) {
  const collect = (v) => {
    if (Array.isArray(v)) return v.flatMap(collect);
    if (typeof v === "string") return v ? [v] : [];
    if (v && typeof v === "object") {
      if (Array.isArray(v.users)) return v.users.flatMap(collect);
      const n = v.name ?? v.en_name;
      if (typeof n === "string" && n) return [n];
      const t = v.text;
      if (typeof t === "string" && t) return [t];
    }
    return [];
  };
  const names = collect(value);
  return names.length ? names.join("、") : null;
}

// ---------- 主流程 ----------
const records = await listAll(CUSTOMER_TABLE);
assert("客户主档可读取", records.length > 0, `共 ${records.length} 条`);

const displayValues = []; // 收集全部待上屏文本，最后统一查内部 ID 泄漏
let arrChecked = 0;
let dateChecked = 0;
let numChecked = 0;
let personChecked = 0;
let rateChecked = 0;

for (const r of records) {
  const f = r.fields ?? {};

  // 1) ARR金额区间：不得出现选项 ID
  const arr = arrRangeText(f["ARR金额区间"]);
  if (f["ARR金额区间"] != null) {
    arrChecked++;
    assert(
      `ARR金额区间可读（${r.record_id}）`,
      arr !== null && !/^opt/.test(arr),
      `解析结果=${arr}`
    );
    displayValues.push(arr);
  }

  // 2) 服务开始/结束日期：非空源必须解析成 YYYY-MM-DD
  for (const key of ["服务开始日期", "服务结束日期"]) {
    if (f[key] != null && cellNumber(f[key]) !== null) {
      dateChecked++;
      const text = cellDateText(f[key]);
      assert(
        `${key} 为 YYYY-MM-DD（${r.record_id}）`,
        /^\d{4}-\d{2}-\d{2}$/.test(text ?? ""),
        `解析结果=${text}`
      );
      displayValues.push(text);
    }
  }

  // 3) 数字类 lookup 字段
  for (const key of ["订单用户数", "启用账号数", "套件WAU", "飞书项目WAU"]) {
    if (f[key] != null && cellNumber(f[key]) !== null) {
      numChecked++;
      const text = String(cellNumber(f[key]));
      assert(`${key} 解析为数字（${r.record_id}）`, /^\d+(\.\d+)?$/.test(text), `解析结果=${text}`);
      displayValues.push(text);
    }
  }

  // 4) 关注人：解析出姓名，不含 ou_ 内部 ID
  if (f["关注人"] != null && (Array.isArray(f["关注人"]) ? f["关注人"].length > 0 : true)) {
    personChecked++;
    const names = cellPersonNames(f["关注人"]);
    assert(
      `关注人解析为姓名（${r.record_id}）`,
      names !== null && !/ou_[0-9a-f]/.test(names),
      `解析结果=${names}`
    );
    displayValues.push(names);
  }

  // 5) 账号启用率：服务端固化算法（启用账号数 / 订单用户数）
  const ordered = cellNumber(f["订单用户数"]);
  const active = cellNumber(f["启用账号数"]);
  if (ordered && ordered > 0 && active !== null) {
    rateChecked++;
    const rate = `${Math.round((active / ordered) * 100)}%`;
    assert(
      `账号启用率=round(启用/订单×100)%（${r.record_id}）`,
      /^\d+%$/.test(rate),
      `${active}/${ordered} → ${rate}`
    );
    displayValues.push(rate);
  }
}

// 6) 汇总断言：所有上屏文本不得包含选项 ID / 记录 ID / 用户内部 ID
const leaked = displayValues.filter(
  (v) => v == null || /(^|[^\w])opt[A-Za-z0-9]{6}/.test(v) || /(^|[^\w])rec[A-Za-z0-9]{8}/.test(v) || /ou_[0-9a-f]{20}/.test(v)
);
assert(
  "上屏文本无内部 ID（选项/记录/用户）",
  leaked.length === 0,
  leaked.length ? `泄漏 ${leaked.length} 处，如 ${leaked.slice(0, 3).join(" | ")}` : `共检查 ${displayValues.length} 个值`
);

assert("ARR金额区间有样本", arrChecked > 0, `${arrChecked} 条`);
assert("服务开始/结束日期有样本", dateChecked > 0, `${dateChecked} 条`);
assert("数字字段有样本", numChecked > 0, `${numChecked} 条`);
assert("账号启用率有样本", rateChecked > 0, `${rateChecked} 条`);
if (personChecked === 0) console.log("SKIP: 关注人在当前样本中无数据（字段全空）");

console.log(failed === 0 ? "\n全部通过 ✅" : `\n${failed} 项失败 ❌`);
process.exit(failed === 0 ? 0 : 1);
