#!/usr/bin/env node
/**
 * 缓存层冒烟脚本（防回归，配套 lib/cache-layer.ts）：
 * 1. 校验 data/cache.db 快照：8 张表全有快照、records_json 可解析、fetched_at 未超 24 小时；
 * 2. 校验 data/holidays.json：可解析、日期格式合法、2026 年官方安排抽查；
 * 3. --http 模式（服务已启动时）：用 sessions 表里有效会话直接调线上接口，
 *    验证「读取 → revision 未变化返回轻量 unchanged 响应 → 响应耗时 < 3 秒」。
 *
 * 运行：
 *   node scripts/check-cache-layer.mjs            # 快照+配置校验
 *   node scripts/check-cache-layer.mjs --http     # 附加线上接口校验（localhost:3100）
 * 退出码：0 全部通过；非 0 有断言失败（输出会指明哪一步）。
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const withHttp = args.includes("--http");
const failures = [];
function check(name, ok, detail = "") {
  const line = ok ? `PASS ${name}` : `FAIL ${name}${detail ? `：${detail}` : ""}`;
  console.log(line);
  if (!ok) failures.push(line);
}

const DATA_DIR = path.join(process.cwd(), "data");
const CACHE_DB = path.join(DATA_DIR, "cache.db");

// ---------- 1. 快照库校验 ----------
const EXPECTED_TABLES = [
  "tbl0bpk1ADhzOr2m", "tblME5feXppl3xss", "tblYS45f3U3JYYt1", "tblIWBQZ3O1rYDLg",
  "tblH1rgXtzXEq9e0", "tblqjNEl6dHg6G6L", "tblGiCEnaHmOCcPb", "tbl77PmAW0IrYxkr",
];

if (!fs.existsSync(CACHE_DB)) {
  console.error("FAIL 快照库不存在（data/cache.db）——先启动一次服务让缓存层完成全量构建");
  process.exit(1);
}
const cacheDb = new Database(CACHE_DB, { readonly: true });
const rows = cacheDb.prepare("SELECT table_id, revision, fingerprint, fetched_at, records_json FROM base_cache").all();
const snapTables = new Set(rows.map((r) => r.table_id));
for (const t of EXPECTED_TABLES) {
  check(`快照表 ${t} 存在`, snapTables.has(t));
}
const now = Date.now();
for (const r of rows) {
  const fetchedMs = Date.parse(r.fetched_at.replace(" ", "T") + "Z");
  const ageHours = (now - fetchedMs) / 3600_000;
  check(`表 ${r.table_id} 快照未超 24 小时`, ageHours < 24, `距上次拉取 ${ageHours.toFixed(1)} 小时`);
  let parsedOk = false;
  let count = -1;
  try {
    const records = JSON.parse(r.records_json);
    parsedOk = Array.isArray(records) && records.every((x) => typeof x.record_id === "string");
    count = Array.isArray(records) ? records.length : -1;
  } catch {
    parsedOk = false;
  }
  check(`表 ${r.table_id} records_json 可解析（${count} 条）`, parsedOk);
  check(`表 ${r.table_id} 指纹与版本号已写入`, typeof r.fingerprint === "string" && r.fingerprint.length > 0 && r.revision >= 1);
}
const globalRev = cacheDb.prepare("SELECT COALESCE(SUM(revision), 0) AS rev FROM base_cache").get().rev;
check(`全局 revision 号存在（当前 ${globalRev}）`, globalRev >= EXPECTED_TABLES.length);

// ---------- 2. 节假日配置校验 ----------
const holidayPath = path.join(DATA_DIR, "holidays.json");
check("holidays.json 存在", fs.existsSync(holidayPath));
if (fs.existsSync(holidayPath)) {
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(holidayPath, "utf-8"));
  } catch (e) {
    check("holidays.json 可解析", false, String(e));
  }
  if (cfg) {
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    check("holidays 日期格式合法", Array.isArray(cfg.holidays) && cfg.holidays.every((d) => dateRe.test(d)));
    check("workdays 日期格式合法", Array.isArray(cfg.workdays) && cfg.workdays.every((d) => dateRe.test(d)));
    // 2026 年官方安排抽查（国务院办公厅通知）
    check("2026 国庆假期在册", cfg.holidays.includes("2026-10-01") && cfg.holidays.includes("2026-10-07"));
    check("2026 春节假期在册", cfg.holidays.includes("2026-02-15") && cfg.holidays.includes("2026-02-23"));
    check("2026 调休上班日在册", cfg.workdays.includes("2026-01-04") && cfg.workdays.includes("2026-10-10"));
  }
}

// ---------- 2.5 事件订阅状态校验（配套 lib/feishu-events.ts） ----------
// 只断言「有状态记录」而非「必须 success」：订阅失败时轮询兜底仍成立（技术方案 REQ-003 口径）
try {
  const sub = cacheDb
    .prepare("SELECT status, subscribed_at, detail FROM base_event_sub WHERE id = 1")
    .get();
  check(
    "base_event_sub 有状态记录",
    Boolean(sub) && (sub.status === "success" || sub.status === "failed") && Boolean(sub.subscribed_at),
    sub ? `status=${sub.status}，detail=${sub.detail ?? "无"}` : "无记录（需服务已启动且完成首个调度 tick）"
  );
} catch (e) {
  check("base_event_sub 表存在", false, String(e));
}

// ---------- 3. --http：线上接口校验（需服务已启动） ----------
if (withHttp) {
  const workbenchDb = new Database(path.join(DATA_DIR, "workbench.db"), { readonly: true });
  const session = workbenchDb
    .prepare("SELECT token FROM sessions WHERE expires_at > datetime('now') ORDER BY created_at DESC LIMIT 1")
    .get();
  check("存在有效登录会话（sessions 表）", Boolean(session), "没有可用会话，请先在工作台登录一次");
  if (session) {
    const base = "http://localhost:3100";
    const headers = { cookie: `workbench_session=${session.token}` };
    // 第一次读（缓存层命中即毫秒级；若正在冷构建可能等一轮，不计入耗时断言）
    const first = await fetch(`${base}/api/operations/customers`, { headers });
    const firstJson = await first.json().catch(() => null);
    check("客户列表接口返回 200", first.status === 200, `HTTP ${first.status}`);
    check("客户列表含数据与 revision", firstJson && Array.isArray(firstJson.customers) && typeof firstJson.revision === "number",
      firstJson && firstJson.error ? `接口报错：${firstJson.error}` : "");
    // 第二次带 revision：应返回轻量 unchanged 响应且耗时 < 3 秒（缓存层直读）
    const rev = firstJson?.revision;
    if (typeof rev === "number" && rev > 0) {
      const t0 = Date.now();
      const second = await fetch(`${base}/api/operations/customers?rev=${rev}`, { headers });
      const secondJson = await second.json().catch(() => null);
      const ms = Date.now() - t0;
      check("带 revision 重读返回轻量 unchanged 响应", secondJson && secondJson.unchanged === true);
      check(`缓存层直读耗时 < 3 秒（实测 ${ms}ms）`, ms < 3000);
    }
  }

  // 事件回调 challenge 握手：POST 官方校验握手体（type 固定为 url_verification），
  // token 取服务器环境变量 FEISHU_EVENT_VERIFICATION_TOKEN，未配置时路由按设计仍回显 challenge，断言 200 且原样回显
  const challenge = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const eventToken = process.env.FEISHU_EVENT_VERIFICATION_TOKEN ?? "";
  const eventResp = await fetch("http://localhost:3100/api/feishu/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "url_verification",
      challenge,
      ...(eventToken ? { token: eventToken } : {}),
    }),
  });
  const eventJson = await eventResp.json().catch(() => null);
  check("事件回调 challenge 握手返回 200", eventResp.status === 200, `HTTP ${eventResp.status}`);
  check("challenge 原样回显", Boolean(eventJson) && eventJson.challenge === challenge);

  // 事件回调安全分支：伪造密文与错误 Token 均应返回 200 且被忽略（不触发任何刷新）
  const fakeEncrypt = Buffer.from(`smoke-fake-${Date.now()}`).toString("base64");
  const encResp = await fetch("http://localhost:3100/api/feishu/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ encrypt: fakeEncrypt }),
  });
  const encJson = await encResp.json().catch(() => null);
  check(
    "伪造加密事件被 200 忽略",
    encResp.status === 200 && Boolean(encJson) && encJson.ok === true,
    `HTTP ${encResp.status}`
  );

  const forgedResp = await fetch("http://localhost:3100/api/feishu/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schema: "2.0",
      header: {
        event_id: `smoke-forged-${Date.now()}`,
        event_type: "drive.file.edit_v1",
        token: "smoke-wrong-token",
        app_id: "cli_smoke_wrong",
      },
      event: { file_token: "bascnSmokeFakeToken" },
    }),
  });
  const forgedJson = await forgedResp.json().catch(() => null);
  check(
    "错误 Token 的业务事件被 200 忽略",
    forgedResp.status === 200 && Boolean(forgedJson) && forgedJson.ok === true,
    `HTTP ${forgedResp.status}`
  );
}

if (failures.length > 0) {
  console.error(`\n共 ${failures.length} 项失败`);
  process.exit(1);
}
console.log("\n全部通过 ✅");
