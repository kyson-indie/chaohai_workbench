import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BaseApiError, BaseRecord, getUserAccessToken, listAllFields, listAllRecords } from "./base";
import { getDb } from "./db";

/**
 * 缓存层（L1 持久快照 + 差异化轮询调度），架构方案见飞书文档《数据缓存层架构方案》：
 * - data/cache.db 的 base_cache 表存 8 张表的全量记录快照（table_id 主键），进程重启不丢；
 * - 读路径：L2 进程内存（60 秒）→ L1 快照库 →（快照缺失时兜底直拉飞书并写快照）；
 * - 更新路径：差异化轮询（工作日白天 20 分钟 / 夜间 2 小时 / 法定休息日 12 小时）、
 *   写操作成功后 3 秒防抖刷新该表、打开工作台触发后台一致性校验（60 秒节流）；
 * - 一致性校验口径：按「record_id + last_modified_time」整表指纹比对，仅数据变化时
 *   写入新快照并递增该表 revision（前端用全局 revision 号判断是否需要重新渲染）；
 * - 权限：cache_permissions 表按人配置可见客户范围（mode=all 全量 / list 白名单），
 *   读接口在应用层过滤；无配置的用户默认全量可见（向后兼容）。
 */

const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";

const DATA_DIR = process.env.WORKBENCH_DATA_DIR ?? path.join(process.cwd(), "data");
const CACHE_DB_PATH = path.join(DATA_DIR, "cache.db");

/** 参与快照的 8 张表（客户首页 + 四域跟进 + 三张事项表，与 scripts/check-operations.mjs 一致） */
const CACHE_TABLES = [
  "tbl0bpk1ADhzOr2m", // 客户首页
  "tblME5feXppl3xss", // 1.2服务-计划（跟进）
  "tblYS45f3U3JYYt1", // 2.2风险-跟进
  "tblIWBQZ3O1rYDLg", // 3.2机会-跟进
  "tblH1rgXtzXEq9e0", // 4.1售前-跟进
  "tblqjNEl6dHg6G6L", // 1.1目标事项
  "tblGiCEnaHmOCcPb", // 2.1风险事项
  "tbl77PmAW0IrYxkr", // 3.1机会事项
];

/** table_id 是否属于缓存层快照的 8 张表（事件回调判定刷新归属用；不导出数组本身，避免外部误改） */
export function isCachedTable(tableId: string): boolean {
  return CACHE_TABLES.includes(tableId);
}

/** 目标多维表格 app_token（事件订阅与 file_token 白名单校验用，与缓存层读取的表格保持同源） */
export function getBaseAppToken(): string {
  return APP_TOKEN;
}

// ---------- 缓存库（全局单例，防 dev 模式重复实例化；与 getDb 同款写法） ----------

const globalForCacheDb = globalThis as unknown as { __workbenchCacheDb?: Database.Database };

export function getCacheDb(): Database.Database {
  if (globalForCacheDb.__workbenchCacheDb) return globalForCacheDb.__workbenchCacheDb;
  fs.mkdirSync(path.dirname(CACHE_DB_PATH), { recursive: true });
  const db = new Database(CACHE_DB_PATH);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS base_cache (
      table_id TEXT PRIMARY KEY,
      records_json TEXT NOT NULL,
      revision INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 按人可见范围（本期服务端维护，后续再做配置页面）：
    -- mode='all' 全量可见（默认，无行的用户等同 all）；mode='list' 仅 allowed_json 里的客户 record_id 可见
    CREATE TABLE IF NOT EXISTS cache_permissions (
      user_id INTEGER PRIMARY KEY,
      mode TEXT NOT NULL DEFAULT 'all',
      allowed_json TEXT NOT NULL DEFAULT '[]'
    );

    -- 事件订阅状态（单行表，id 恒为 1）：记录对目标多维表格的云文档事件订阅结果，
    -- 调度器 tick 读取它决定是否重试（status 非 success 时重试）
    CREATE TABLE IF NOT EXISTS base_event_sub (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL,            -- 'success' | 'failed'
      subscribed_at TEXT NOT NULL DEFAULT (datetime('now')),
      detail TEXT                      -- 失败原因或备注
    );

    -- 选项名缓存（缺陷 7205230247 四轮：一次解析持久化，事件/轮询驱动刷新）：
    -- 各表单选/多选字段的 option_id → option_name，页面加载直接读库不再请求飞书
    CREATE TABLE IF NOT EXISTS base_option_names (
      option_id TEXT PRIMARY KEY,
      option_name TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 跨 Base lookup 文本缓存：客户主档 lookup 字段按 display_formula_ref 解析后的
    -- record_id → 字段 → 选项名（每轮刷新全量重建）
    CREATE TABLE IF NOT EXISTS base_lookup_texts (
      record_id TEXT NOT NULL,
      field_name TEXT NOT NULL,
      text_value TEXT,
      PRIMARY KEY (record_id, field_name)
    );
  `);
  globalForCacheDb.__workbenchCacheDb = db;
  return db;
}

// ---------- 法定休息日（周末 + 法定节假日 − 调休上班日） ----------
// 2026 年数据来自国务院办公厅《关于 2026 年部分节假日安排的通知》；
// 每年新安排公布后更新 data/holidays.json 即可，代码不动。
const HOLIDAY_CONFIG_PATH = path.join(DATA_DIR, "holidays.json");

interface HolidayConfig {
  holidays: string[];
  workdays: string[];
}

function loadHolidayConfig(): HolidayConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(HOLIDAY_CONFIG_PATH, "utf-8")) as Partial<HolidayConfig>;
    return { holidays: raw.holidays ?? [], workdays: raw.workdays ?? [] };
  } catch {
    // 配置缺失/损坏时退化为「仅周末」，不影响服务
    return { holidays: [], workdays: [] };
  }
}

function ymd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 法定休息日：法定节假日，或（周末且不在调休上班日清单） */
export function isRestDay(d: Date): boolean {
  const cfg = loadHolidayConfig();
  const day = ymd(d);
  if (cfg.holidays.includes(day)) return true;
  const weekday = d.getDay(); // 0=周日 6=周六
  if (weekday === 0 || weekday === 6) return !cfg.workdays.includes(day);
  return false;
}

/** 差异化轮询间隔：法定休息日 12 小时；工作日 8:00-20:00 每 20 分钟；其余（夜间）每 2 小时 */
export function nextPollDelayMs(d: Date): number {
  if (isRestDay(d)) return 12 * 60 * 60 * 1000;
  const hour = d.getHours();
  if (hour >= 8 && hour < 20) return 20 * 60 * 1000;
  return 2 * 60 * 60 * 1000;
}

// ---------- L2 进程内存缓存（60 秒，挡高频读） ----------

const L2_TTL_MS = 60 * 1000;
const globalForL2 = globalThis as unknown as { __workbenchL2?: Map<string, { at: number; records: BaseRecord[] }> };
const l2: Map<string, { at: number; records: BaseRecord[] }> = globalForL2.__workbenchL2 ?? new Map();
globalForL2.__workbenchL2 = l2;

function setL2(tableId: string, records: BaseRecord[]): void {
  l2.set(tableId, { at: Date.now(), records });
}

// ---------- 快照读写与一致性 ----------

/** 整表指纹：record_id + last_modified_time 逐行哈希（顺序无关），数据无变化则指纹不变 */
function fingerprintOf(records: BaseRecord[]): string {
  const h = crypto.createHash("sha256");
  const lines = records.map((r) => `${r.record_id}:${r.last_modified_time ?? 0}`).sort();
  for (const line of lines) h.update(`${line}\n`);
  return h.digest("hex").slice(0, 16);
}

/** 用「最近登录用户」的 token（自动续期）拉全量并构建快照；权限口径见架构文档三节 */
async function latestUserToken(): Promise<string> {
  const db = getDb();
  const row = db
    .prepare("SELECT user_id FROM feishu_user_tokens ORDER BY updated_at DESC LIMIT 1")
    .get() as { user_id: number } | undefined;
  if (!row) {
    throw new BaseApiError("缓存层需要至少一名用户在工作台登录过（获得表格访问凭证），登录后自动构建");
  }
  return getUserAccessToken(row.user_id);
}

/** 拉某表全量 → 与快照指纹比对：无变化只刷新拉取时间；有变化写入新快照并 revision+1 */
export async function refreshTable(tableId: string, token: string): Promise<void> {
  const records = await listAllRecords(token, APP_TOKEN, tableId);
  const fingerprint = fingerprintOf(records);
  const db = getCacheDb();
  db.prepare(
    `INSERT INTO base_cache (table_id, records_json, revision, fingerprint, fetched_at)
     VALUES (?, ?, 1, ?, datetime('now'))
     ON CONFLICT(table_id) DO UPDATE SET
       records_json = CASE WHEN base_cache.fingerprint = excluded.fingerprint
                          THEN base_cache.records_json ELSE excluded.records_json END,
       revision = CASE WHEN base_cache.fingerprint = excluded.fingerprint
                      THEN base_cache.revision ELSE base_cache.revision + 1 END,
       fingerprint = excluded.fingerprint,
       fetched_at = datetime('now')`
  ).run(tableId, JSON.stringify(records), fingerprint);
  setL2(tableId, records);
}

/** 全局 revision 号 = 各表 revision 之和，任一表数据变化都会变（前端轻量判断用） */
export function cacheGlobalRevision(): number {
  const row = getCacheDb()
    .prepare("SELECT COALESCE(SUM(revision), 0) AS rev FROM base_cache")
    .get() as { rev: number };
  return row.rev;
}

/** 读某表快照：L2 → L1 → 快照缺失时兜底直拉飞书并写快照 */
export async function snapshotRecords(tableId: string): Promise<BaseRecord[]> {
  const l2hit = l2.get(tableId);
  if (l2hit && Date.now() - l2hit.at < L2_TTL_MS) return l2hit.records;

  const row = getCacheDb()
    .prepare("SELECT records_json FROM base_cache WHERE table_id = ?")
    .get(tableId) as { records_json: string } | undefined;
  if (row) {
    const records = JSON.parse(row.records_json) as BaseRecord[];
    setL2(tableId, records);
    return records;
  }

  // 快照缺失（首次部署/缓存损坏）：同步拉一次并落快照，之后走正常缓存路径
  const token = await latestUserToken();
  await refreshTable(tableId, token);
  return snapshotRecords(tableId);
}

// ---------- 写后刷新（3 秒防抖） ----------

const pendingRefresh = new Map<string, NodeJS.Timeout>();

/** 写操作成功后调用：3 秒内同表多次写合并为一次快照刷新（延迟 3 秒也给了公式字段计算时间） */
export function refreshTableSoon(tableId: string): void {
  const old = pendingRefresh.get(tableId);
  if (old) clearTimeout(old);
  pendingRefresh.set(
    tableId,
    setTimeout(() => {
      pendingRefresh.delete(tableId);
      void refreshAllTables([tableId]);
    }, 3_000)
  );
}

// ---------- 全表防抖刷新（事件链路：edit / 字段变更事件走它） ----------

const globalForAllTablesTimer = globalThis as unknown as { __workbenchAllTablesTimer?: NodeJS.Timeout };

/** 事件链路的全表刷新入口：3 秒防抖后一次刷新全部 8 张表，
 * 避免逐表 refreshTableSoon 产生 8 个定时器与 8 次重复 token 解析 */
export function refreshAllTablesSoon(): void {
  const old = globalForAllTablesTimer.__workbenchAllTablesTimer;
  if (old) clearTimeout(old);
  globalForAllTablesTimer.__workbenchAllTablesTimer = setTimeout(() => {
    globalForAllTablesTimer.__workbenchAllTablesTimer = undefined;
    void refreshAllTables();
  }, 3_000);
}

// ---------- 差异化轮询调度 + 打开时一致性校验 ----------

const globalForScheduler = globalThis as unknown as { __workbenchCacheScheduler?: NodeJS.Timeout };
let schedulerRunning = false;
let lastOpenCheckAt = 0;

/** 静默刷新指定表（无表清单时刷新全部 8 张表）；失败保留旧快照，下轮再试 */
async function refreshAllTables(tableIds?: string[]): Promise<void> {
  try {
    const token = await latestUserToken();
    await Promise.all((tableIds ?? CACHE_TABLES).map((t) => refreshTable(t, token)));
  // 选项名/lookup 文本缓存与表快照同链路刷新（后台，不阻塞任何请求）
    await refreshOptionCache(token).catch(() => undefined);
  } catch {
// 静默：无可用 token / 网络失败，保留旧快照，下一轮轮询兜底
    }
  }

  // ---------- 选项名 / 跨 Base lookup 文本缓存（缺陷 7205230247 四轮：一次解析持久化） ----------
  // 页面加载只读库，不再每请求解析；多维表格变化（事件/轮询/写后）经 refreshAllTables 驱动刷新。

  /** 客户主档表 ID（lookup 文本缓存的目标表） */
  const MAIN_TABLE_ID = "tbl0bpk1ADhzOr2m";

  /** 客户主档需要解析的跨 Base lookup 字段（与 lib/operations.ts 详情页展示字段一致） */
  const LOOKUP_TEXT_FIELDS = [
    "产品订阅版本",
    "是否超售",
    "团队",
    "客户所有人",
    "所有人公司",
    "ARR金额区间",
  ] as const;

  /** 值仍是未解析的选项 ID（opt 开头随机串）时判定解析失败 */
  function isRawOptionId(text: string): boolean {
    return /^opt[A-Za-z0-9]{6,12}$/.test(text);
  }

  /** 单元格值 →「、」连接文本（与 operations.ts optionTagsText 同口径的简化版，用于入库前解析） */
  function lookupCellText(value: unknown): string | null {
    if (typeof value === "string") return value || null;
    if (!Array.isArray(value) || value.length === 0) return null;
    const items = value
      .map((v) => (typeof v === "string" ? v : typeof v === "object" && v && "text" in v ? String((v as { text?: unknown }).text ?? "") : ""))
      .filter((v): v is string => !!v);
    return items.length ? items.join("、") : null;
  }

  /**
   * 一次性解析并持久化（后台执行，失败静默保留旧缓存）：
   * 1. 全部快照表的字段配置选项（listAllFields）→ base_option_names（option_id → 选项名）；
   * 2. 客户主档 display_formula_ref 拉取（lookup 按被引用字段格式返回选项名）
   *    → base_lookup_texts（record_id → 字段 → 已解析文本；仍是 opt ID 的置 null）。
   */
  export async function refreshOptionCache(token: string): Promise<void> {
    const db = getCacheDb();
    // 1) 主档 lookup 文本（display_formula_ref，全量重建）——先做：这是页面展示的第一优先数据源
    try {
      const records = await listAllRecords(token, APP_TOKEN, MAIN_TABLE_ID, [...LOOKUP_TEXT_FIELDS], {
        displayFormulaRef: true,
        automaticFields: false,
      });
      const rebuild = db.transaction(() => {
        db.prepare("DELETE FROM base_lookup_texts").run();
        const insert = db.prepare(
          "INSERT OR REPLACE INTO base_lookup_texts (record_id, field_name, text_value) VALUES (?, ?, ?)"
        );
        for (const r of records) {
          for (const name of LOOKUP_TEXT_FIELDS) {
            const text = lookupCellText(r.fields[name]);
            // 仍是 opt ID 说明该参数对这批数据未生效，置 null 由读侧走选项映射/静态兜底
            insert.run(r.record_id, name, text !== null && !isRawOptionId(text) ? text : null);
          }
        }
      });
      rebuild();
      console.log(`[option-cache] lookup 文本已刷新：${records.length} 条记录`);
    } catch (e) {
      console.log("[option-cache] lookup 文本刷新失败（保留旧缓存）", e instanceof Error ? e.message : e);
    }
    // 2) 各表字段选项（逐表尽力而为，单表失败不影响其他表，下一轮轮询重试）
    const upsertOption = db.prepare(
      `INSERT INTO base_option_names (option_id, option_name, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(option_id) DO UPDATE SET
         option_name = excluded.option_name, updated_at = datetime('now')`
    );
    for (const tableId of CACHE_TABLES) {
      try {
        const fields = await listAllFields(token, APP_TOKEN, tableId);
        let n = 0;
        for (const f of fields) {
          for (const opt of f.property?.options ?? []) {
            if (opt.id && opt.name) {
              upsertOption.run(opt.id, opt.name);
              n += 1;
            }
          }
        }
        if (n > 0) console.log(`[option-cache] ${tableId} 选项 ${n} 个已入库`);
      } catch (e) {
        // 单表失败静默（记日志）：其余表照常入库，下一轮轮询重试
        console.log(`[option-cache] ${tableId} 字段拉取失败`, e instanceof Error ? e.message : e);
      }
    }
  }

  /** 同步读取全部已持久化的选项名映射（页面加载直读缓存库，零网络请求） */
  export function cachedOptionNames(): Record<string, string> {
    const rows = getCacheDb()
      .prepare("SELECT option_id, option_name FROM base_option_names")
      .all() as { option_id: string; option_name: string }[];
    const names: Record<string, string> = {};
    for (const r of rows) names[r.option_id] = r.option_name;
    return names;
  }

  /** 同步读取主档 lookup 文本缓存：record_id → 字段 → 已解析文本（null=未解析） */
  export function cachedLookupTexts(): Map<string, Record<string, string | null>> {
    const rows = getCacheDb()
      .prepare("SELECT record_id, field_name, text_value FROM base_lookup_texts")
      .all() as { record_id: string; field_name: string; text_value: string | null }[];
    const map = new Map<string, Record<string, string | null>>();
    for (const r of rows) {
      let row = map.get(r.record_id);
      if (!row) {
        row = {};
        map.set(r.record_id, row);
      }
      row[r.field_name] = r.text_value;
    }
    return map;
  }

/** 启动差异化轮询调度（幂等）：启动即全量构建一次，之后按间隔轮询。
 * 每个 tick 同时确保多维表格事件订阅生效（首个 tick 发起一次，此后仅在上次失败时重试，
 * 重试间隔自动等于轮询间隔）；动态导入避免 cache-layer 与 feishu-events 的静态循环依赖。 */
export function startCacheScheduler(): void {
  if (globalForScheduler.__workbenchCacheScheduler) return;
  const tick = () => {
    void (async () => {
      if (schedulerRunning) return; // 互斥：上一轮未完成不叠加
      schedulerRunning = true;
      try {
        try {
          const { ensureEventSubscription } = await import("./feishu-events");
          await ensureEventSubscription(); // 内部整体静默：失败只记 base_event_sub 与日志
        } catch {
          // 静默：订阅链路任何异常不影响轮询与缓存读取（REQ-003 / REQ-004）
        }
        await refreshAllTables();
      } finally {
        schedulerRunning = false;
      }
    })();
    globalForScheduler.__workbenchCacheScheduler = setTimeout(
      tick,
      nextPollDelayMs(new Date())
    );
  };
  tick();
}

/**
 * 打开工作台触发的一致性校验（fire-and-forget，不阻塞请求）：
 * 后台重新拉全量比对指纹，变化才写快照。60 秒节流防止连续开关页面打爆飞书接口。
 */
export function triggerOpenConsistencyCheck(): void {
  if (Date.now() - lastOpenCheckAt < 60_000) return;
  lastOpenCheckAt = Date.now();
  void refreshAllTables();
}

// ---------- 权限表（本期服务端维护，不做前端） ----------

/**
 * 当前用户可见的客户 record_id 集合；null = 全量可见。
 * 无配置行的用户默认全量（向后兼容）；mode='list' 时仅白名单客户可见。
 */
export function allowedCustomerIds(userId: number): Set<string> | null {
  const row = getCacheDb()
    .prepare("SELECT mode, allowed_json FROM cache_permissions WHERE user_id = ?")
    .get(userId) as { mode: string; allowed_json: string } | undefined;
  if (!row || row.mode === "all") return null;
  try {
    return new Set(JSON.parse(row.allowed_json) as string[]);
  } catch {
    // 配置损坏时不扩大可见范围太多兜底：按无权限处理会误伤，按全量处理与默认一致
    return null;
  }
}
