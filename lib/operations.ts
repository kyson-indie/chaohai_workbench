import { getDb } from "./db";
import { allowedCustomerIds, refreshTableSoon, snapshotRecords } from "./cache-layer";
import {
  BaseRecord,
  cellDate,
  cellDateText,
  cellLinkIds,
  cellNumber,
  cellNumberText,
  cellPersonNames,
  cellText,
  createRecord,
  dateToTimestamp,
  getUserAccessToken,
  listAllFields,
  listAllRecords,
  percentText,
  updateRecord,
} from "./base";

/**
 * 运营板块业务层：直接读写《潮海-客户盘点》多维表格。
 *
 * 表结构（真实核对于 2026-12-07，运营在表格端调整字段时只需改这份映射）：
 * - 📜 客户首页（tbl0bpk1ADhzOr2m）：客户主档
 * - 1.1目标（tblqjNEl6dHg6G6L）/ 1.2服务-计划（tblME5feXppl3xss）：服务目标域
 * - 2.1风险（tblGiCEnaHmOCcPb）/ 2.2风险-跟进（tblYS45f3U3JYYt1）：风险域
 * - 3.1机会（tbl77PmAW0IrYxkr）/ 3.2机会-跟进（tblIWBQZ3O1rYDLg）：机会域
 * - 4.1售前-跟进（tblH1rgXtzXEq9e0，挂在 📜 售前首页 tbl6J1q3vN8ihlQP 下）：售前域
 *
 * 事项表 → 跟进表通过双向关联字段连接（字段名各不相同，映射见 TRACKING_CONFIG）。
 */

const APP_TOKEN = "CBdqbrKKBamt68smWFncxpdjnHg";

/** 四个业务域的表与字段映射（各表字段名不同，全部来自 2026-12-07 真实 field-list 核对） */
export const TRACKING_CONFIG = {
  target: {
    label: "服务目标",
    tableId: "tblME5feXppl3xss", // 1.2服务-计划
    itemField: "服务目标*", // 关联到 1.1目标
    planField: "计划*",
    dueField: "预计完成*",
    resultField: "成果*",
    customerField: "客户简称", // lookup 自 1.1目标
  },
  risk: {
    label: "风险",
    tableId: "tblYS45f3U3JYYt1", // 2.2风险-跟进
    itemField: "风险", // 关联到 2.1风险
    planField: "计划*",
    dueField: "预计完成*",
    resultField: "成果*",
    customerField: "客户", // lookup 自 2.1风险
  },
  opportunity: {
    label: "机会",
    tableId: "tblIWBQZ3O1rYDLg", // 3.2机会-跟进
    itemField: "机会", // 关联到 3.1机会
    planField: "计划*",
    dueField: "预计完成*",
    resultField: "成果*",
    customerField: "客户", // lookup 自 3.1机会
  },
  presales: {
    label: "售前跟进",
    tableId: "tblH1rgXtzXEq9e0", // 4.1售前-跟进（字段不带 *）
    itemField: "售前信息", // 关联到 📜 售前首页
    planField: "计划",
    dueField: "预计完成",
    resultField: "成果",
    customerField: "客户简称", // lookup 自 📜 售前首页
  },
} as const;

export type DomainKey = keyof typeof TRACKING_CONFIG;

/** 待办/跟进条目（四张跟进表统一结构） */
export interface TrackingItem {
  domain: DomainKey;
  domainLabel: string;
  recordId: string;
  /** 计划内容（表格字段「计划*」/ 售前表为「计划」） */
  plan: string | null;
  /** 预计完成日期 ISO 串 */
  dueDate: string | null;
  /** 负责人姓名（「负责人-计算」公式的返回值，空则回落 CSM） */
  ownerName: string | null;
  /** 状态：null=未完成；完成/取消/暂挂 */
  status: string | null;
  /** 最新成果（完成跟进时填写） */
  result: string | null;
  /** 记录最新修改时间（飞书表格自动字段，Unix 毫秒转 ISO；编辑跟进后即时变化） */
  lastModifiedAt: string | null;
  /** 关联事项 record_id */
  itemRecordId: string | null;
  /** 客户名（lookup，从事项带出） */
  customerName: string | null;
  /** 所属 CSM（lookup） */
  csmName: string | null;
}

/** 客户主档（📜 客户首页一行的简化投影） */
export interface CustomerCard {
  recordId: string;
  customerName: string; // 客户全称
  customerShort: string | null; // 客户（简称）
  csmName: string | null;
  consultantName: string | null; // 实施
  arrRange: string | null; // ARR金额区间
  overallStatus: string | null; // 整体状态（红绿灯）
  lastFollowDays: string | null; // 最新跟进（天）
  archiveDocUrl: string | null; // 一客一档
  updatedAt: string | null;
}

/** 从跟进表一行解析出统一条目（字段名按 TRACKING_CONFIG 各域差异映射；状态字段名各表不同：
 * 目标表叫「进度状态」，其余表叫「状态」） */
function parseTracking(domain: DomainKey, rec: BaseRecord): TrackingItem {
  const cfg = TRACKING_CONFIG[domain];
  const f = rec.fields;
  const statusField = domain === "target" ? "进度状态" : "状态";
  return {
    domain,
    domainLabel: cfg.label,
    recordId: rec.record_id,
    plan: cellText(f[cfg.planField]),
    dueDate: cellDate(f[cfg.dueField]),
    ownerName: cellText(f["负责人-计算"]),
    status: cellText(f[statusField]),
    result: cellText(f[cfg.resultField]),
    itemRecordId: cellLinkIds(f[cfg.itemField])[0] ?? null,
    customerName: cellText(f[cfg.customerField]),
    csmName: cellText(f["CSM"]),
  lastModifiedAt: rec.last_modified_time ? new Date(rec.last_modified_time).toISOString() : null,
  };
}

// 各域字段名的精确清单校验保留在 scripts/check-operations.mjs（快照为全字段拉取，读路径无需再限定列）。

async function loadDomainTrackings(domain: DomainKey): Promise<TrackingItem[]> {
  // 缓存层快照为全字段拉取（含记录级 last_modified_time，跟进卡片展示「最新修改时间」用）
  const records = await snapshotRecords(TRACKING_CONFIG[domain].tableId);
  return records.map((r) => parseTracking(domain, r));
}

// 服务端缓存已升级为缓存层（L2 进程内存 60 秒 + L1 持久快照库 + 差异化轮询/写后刷新/打开校验），
// 实现见 lib/cache-layer.ts；本文件读数据统一走 snapshotRecords，写后走 refreshTableSoon。

// 后台预热已由 lib/cache-layer.ts 的差异化轮询调度（startCacheScheduler）取代：
// 白天 20 分钟 / 夜间 2 小时 / 法定休息日 12 小时，启动即全量构建一次。

/** ARR金额区间 lookup 的选项 ID → 显示名映射（实测 2026-12-07）。
* lookup（type 19）的单元格返回选项 ID 数组（如 ["optpQN1rdh"]），需查表转成可读名。
* 2026-12-10 缺陷 7205230247 二轮修复：该硬编码表仅作字段配置拉取失败时的兜底，
* 首选服务端按表格字段配置动态解析（见 tableOptionNames）。 */
const ARR_OPTION_NAMES: Record<string, string> = {
opt46n6LlR: "30w+ | A",
optpQN1rdh: ">10w | A",
opthfb9hjU: "10w-30w | B",
optNQdPWbR: "<10w | C",
};

/** 跨 Base lookup 选项 ID → 名称兜底映射（2026-12-10 实测验证）。
  * 产品订阅版本/是否超售/团队/客户所有人/所有人公司/ARR金额区间 是跨 Base lookup：
  * 选项定义在《潮海-HT联合客户》Base 的源表里，工作台用户身份无该 Base 权限（91403），
* 无法动态拉取；此表按「线上页面 opt ID + 官方 v3 接口解析名」成对核实后固化在服务端。
  * 首选解析顺序见 resolveLookupFields：display_formula_ref 动态解析 → 字段配置映射 → 本表兜底。 */
  const LOOKUP_OPTION_FALLBACK: Record<string, string> = {
optU2SH5Mi: "项目-商业版",
optzm0T2r9: "否",
  optQt38Qeu: "HT",
optvDTZBJU: "原厂",
};

/** 主档表里展示用的跨 Base lookup 字段（解析链见 resolveLookupFields） */
const LOOKUP_TEXT_FIELDS = ["产品订阅版本", "是否超售", "团队", "客户所有人", "所有人公司", "ARR金额区间"] as const;

/** 选项 ID → 显示名（ARR金额区间专用；未知 ID 原样显示以便排查）。
* 兼容两种形状：选项 ID 数组 ["optpQN1rdh"]（lookup 主形状）与直接文本（部分行） */
function arrRangeText(value: unknown, optionNames: Record<string, string>): string | null {
if (typeof value === "string") return value || null;
if (!Array.isArray(value) || value.length === 0) return null;
const names = value
.map((v) => (typeof v === "string" ? optionNames[v] ?? ARR_OPTION_NAMES[v] ?? v : null))
  .filter((v): v is string => v !== null);
  return names.length ? names.join("、") : null;
  }

  // ---------- 服务端选项 ID 解析（缺陷 7205230247 二轮：产品订阅版本/是否超售/团队/所有人公司等显示 optXXX） ----------
  // 主档表的单选/多选及其 lookup 字段返回的是选项 ID 数组（lib/base-shapes.ts 快照 string[]），
    // 展示前必须在服务端解析成选项名，计算逻辑固化在此，不下放前端。
      // 三层解析（先到先用）：
    // 1. display_formula_ref=true 重新拉取：lookup 按「被引用字段」格式返回，单选/多选直接给选项名（最新鲜）；
  // 2. 本 Base 字段配置的选项映射（tableOptionNames，覆盖本表真实单选/多选）；
  // 3. LOOKUP_OPTION_FALLBACK / ARR_OPTION_NAMES 静态兜底（跨 Base 源表无权限动态拉取）。

/** 选项名映射缓存：tableId → { 加载时间, optId → 选项名 }。选项配置极少变化，10 分钟 TTL */
const OPTION_NAME_CACHE = new Map<string, { at: number; names: Record<string, string> }>();
const OPTION_CACHE_TTL_MS = 10 * 60 * 1000;

/** 静态兜底选项映射（跨 Base lookup 实测 + ARR 历史映射合并） */
  const STATIC_OPTION_NAMES: Record<string, string> = { ...ARR_OPTION_NAMES, ...LOOKUP_OPTION_FALLBACK };

  /** 选项富化调用的时间预算：超时或失败一律降级到静态兜底，绝不阻塞/拖垮客户列表与详情返回。
    * （缺陷 7205230247 三轮实测：fields 接口在服务端偶发 1254607 反复重试直至 25s×N 超时，
      *   而列表/详情主数据走缓存层 1ms 即回——富化数据慢时直接用兜底映射展示） */
      const ENRICH_BUDGET_MS = 5_000;

    function withFallback<T>(p: Promise<T>, fallback: () => T): Promise<T> {
  return Promise.race([
p.catch(() => fallback()),
  new Promise<T>((resolve) => setTimeout(() => resolve(fallback()), ENRICH_BUDGET_MS)),
  ]);
  }

/** 拉取一张表全部单选/多选字段的选项 ID → 选项名映射（带 10 分钟缓存，含静态兜底合并）。
 * 拉取失败时返回静态兜底映射而不是抛错——富化数据缺失不阻断页面。 */
async function tableOptionNames(userId: number, tableId: string): Promise<Record<string, string>> {
  const hit = OPTION_NAME_CACHE.get(tableId);
  if (hit && Date.now() - hit.at < OPTION_CACHE_TTL_MS) return hit.names;
  try {
    const token = await getUserAccessToken(userId);
    const fields = await listAllFields(token, APP_TOKEN, tableId);
    const names: Record<string, string> = { ...STATIC_OPTION_NAMES };
    for (const f of fields) {
      for (const opt of f.property?.options ?? []) {
        if (opt.id && opt.name) names[opt.id] = opt.name;
      }
    }
    OPTION_NAME_CACHE.set(tableId, { at: Date.now(), names });
    return names;
  } catch (e) {
    // 失败不缓存、不抛错：返回静态兜底，本次请求照常渲染
    console.log("[perf] tableOptionNames 拉取失败，降级静态兜底", e instanceof Error ? e.message : e);
    return { ...STATIC_OPTION_NAMES };
  }
}

/** 单选/多选（含 lookup 的选项 ID 数组）→ 选项名文本。
 * 兼容：选项 ID 数组 ["optXXX"]（映射成名称）、选项文本数组（原样）、字符串、null。 */
function optionTagsText(value: unknown, optionNames: Record<string, string>): string | null {
  if (typeof value === "string") return value || null;
  if (!Array.isArray(value) || value.length === 0) return cellText(value);
  const items = value
    .map((v) => {
      if (typeof v === "string") return optionNames[v] ?? v; // 选项 ID → 名称；已是文本则原样
      return cellText(v);
    })
    .filter((v): v is string => !!v);
  return items.length ? items.join("、") : null;
}

/** 值是否仍是未解析的选项 ID（opt 开头 8~10 位随机串） */
function isRawOptionId(text: string | null): boolean {
  return text !== null && /^opt[A-Za-z0-9]{6,12}$/.test(text);
}

/** display_formula_ref 拉取结果缓存：record_id → 字段 → 已解析文本（60 秒） */
const LOOKUP_TEXT_CACHE = new Map<string, { at: number; values: Map<string, Record<string, string | null>> }>();
const LOOKUP_TEXT_TTL_MS = 60 * 1000;

/** 用官方 display_formula_ref=true 参数重新拉主档表的 lookup 字段：
 * 查找引用会按被引用字段的格式返回，单选/多选 lookup 直接得到选项名。
 * 解析失败（参数未生效仍是 opt ID）的值返回 null，由调用方走兜底链。 */
async function lookupTextByRecord(
  userId: number
): Promise<Map<string, Record<string, string | null>>> {
  const hit = LOOKUP_TEXT_CACHE.get(APP_TOKEN);
  if (hit && Date.now() - hit.at < LOOKUP_TEXT_TTL_MS) return hit.values;
  const token = await getUserAccessToken(userId);
  const records = await listAllRecords(token, APP_TOKEN, "tbl0bpk1ADhzOr2m", [...LOOKUP_TEXT_FIELDS], {
    displayFormulaRef: true,
    automaticFields: false,
  });
  const values = new Map<string, Record<string, string | null>>();
  for (const r of records) {
    const row: Record<string, string | null> = {};
    for (const name of LOOKUP_TEXT_FIELDS) {
      const text = optionTagsText(r.fields[name], {});
      // 仍形如选项 ID 说明参数未生效/未解析，置 null 交给兜底链
      row[name] = isRawOptionId(text) ? null : text;
    }
    values.set(r.record_id, row);
  }
  LOOKUP_TEXT_CACHE.set(APP_TOKEN, { at: Date.now(), values });
  return values;
}

// ---------- 续约提醒（合同 3 个月内到期；展示态，不写入多维表格） ----------

/** 1.1目标「服务目标*」里的续约选项值（与 ITEM_CONFIG.target.typeOptions 对应） */
const RENEWAL_TARGET_TYPE = "跟进续约";

/** 续约提醒条目：客户合同（服务结束日期）距今不足 3 个月（含已到期）时生成，
 * 仅在「我的待办」列表展示；用户处理后写入多维表格，提醒随之消失 */
export interface RenewalReminder {
  /** 客户首页 record_id（处理时作为服务单关联写 1.1目标） */
  customerRecordId: string;
  customerName: string; // 客户全称
  customerShort: string | null; // 客户（简称）
  csmName: string | null; // 归属提醒的 CSM
  /** 合同（服务）到期日 YYYY-MM-DD */
  expiryDate: string;
  /** 距到期天数：正数=还有 N 天；0=今天到期；负数=已到期 N 天 */
  daysLeft: number;
}

/** Date → 本地时区 YYYY-MM-DD（避免 toISOString 的时区偏移） */
function ymdLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** YYYY-MM-DD 加 N 个月（月末日期溢出时取目标月最后一天，如 12/31 + 2 个月 → 2/28） */
function addMonthsYmd(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return ymdLocal(target);
}

/** 解析「服务结束日期」单元格 → YYYY-MM-DD；空/格式不符返回 null。
 * 实测（2026-12-10 全字段与字段限定读取均一致）：日期列返回 [毫秒时间戳] 数组，
 * 兼容裸数字与文本 "2027/03/31" 两种历史形状。 */
function parseExpiryDate(value: unknown): string | null {
  if (typeof value === "number") return ymdLocal(new Date(value));
  if (Array.isArray(value) && typeof value[0] === "number") return ymdLocal(new Date(value[0]));
  const text = cellText(value);
  if (!text) return null;
  const m = text.match(/^(\d{4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})日?$/);
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(dt.getTime()) ? null : ymdLocal(dt);
}

/**
 * 计算续约提醒条目（需求：客户合同到期日期在 3 个月以内时提醒顾问跟进续约）：
 * - 口径：客户主档「服务结束日期」距今天不足 3 个月（含已到期，已到期更紧迫）；
 * - 归属：客户 CSM（与四域跟进「负责人-计算」回落 CSM 的口径一致）；
 * - 去重（需求规则 4）：客户已存在「跟进续约」服务目标（1.1目标，按「服务单*」关联）
 *   时不生成提醒——待办列表由多维表格中的真实数据承接；
 * - 展示态（需求规则 2）：仅从缓存层快照计算，不写任何表。
 */
export async function renewalReminders(userId: number): Promise<RenewalReminder[]> {
  const me = currentUserName(userId);
  const allowed = allowedCustomerIds(userId);
  const [customers, targets] = await Promise.all([
    snapshotRecords("tbl0bpk1ADhzOr2m"), // 客户主档
    snapshotRecords("tblqjNEl6dHg6G6L"), // 1.1目标（服务目标* / 服务单*）
  ]);

  // 已有续约目标的客户 record_id 集合（1.1目标 的 服务目标*=跟进续约，按服务单*关联客户）
  const renewedCustomerIds = new Set<string>();
  for (const r of targets) {
    if (cellText(r.fields["服务目标*"]) === RENEWAL_TARGET_TYPE) {
      for (const id of cellLinkIds(r.fields["服务单*"])) renewedCustomerIds.add(id);
    }
  }

  const today = ymdLocal(new Date());
  const limit = addMonthsYmd(today, 3);
  const out: RenewalReminder[] = [];
  for (const r of customers) {
    const f = r.fields;
    if (allowed !== null && !allowed.has(r.record_id)) continue; // 按人可见范围
    const csm = cellText(f["CSM"]);
    if (!me || csm !== me) continue; // 提醒只给该客户的 CSM
    const expiry = parseExpiryDate(f["服务结束日期"]);
    if (!expiry || expiry > limit) continue; // 无到期日，或超过 3 个月才到期
    if (renewedCustomerIds.has(r.record_id)) continue; // 已有续约目标 → 不重复提醒
    const daysLeft = Math.round(
      (new Date(`${expiry}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000
    );
    out.push({
      customerRecordId: r.record_id,
      customerName: cellText(f["客户全称"]) ?? "",
      customerShort: cellText(f["客户"]),
      csmName: csm,
      expiryDate: expiry,
      daysLeft,
    });
  }
  // 到期越近排越前（已到期优先）
  out.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  return out;
}

/**
 * 「我的待办」：四域合并、负责人=我、状态为空（未完成）＋ 续约提醒条目。
 * 负责人口径与表格「负责人-计算」公式一致：负责人空则回落 CSM。
 */
export async function myTodoList(userId: number): Promise<{
  items: TrackingItem[];
  /** 续约提醒条目（合同 3 个月内到期；展示态，不写入多维表格） */
  renewals: RenewalReminder[];
  todayDue: number;
  overdue: number;
  unscheduled: number;
}> {
  const me = currentUserName(userId);
  const domains: DomainKey[] = ["target", "risk", "opportunity", "presales"];
  const [all, renewals] = await Promise.all([
    Promise.all(domains.map((d) => loadDomainTrackings(d))).then((list) => list.flat()),
    renewalReminders(userId),
  ]);

  // 归属口径与表格「负责人-计算」公式一致：负责人空则回落 CSM。
  // 「负责人-计算」是飞书异步计算的 lookup 公式，新写入的记录在公式算完之前为空、
  // cellText 返回空串，仅按 ownerName 过滤会把这类行静默漏掉（commit 0c25815 同类缺陷）。
  // CSM 为人员字段、写入即时可读，故公式结果为空时改按 CSM 判断归属。
  const mine = all.filter(
    (t) => (t.ownerName === me || (!t.ownerName && t.csmName === me)) && !t.status
  );
  // 按预计完成升序：无日期（未排期）排最后
  mine.sort((a, b) => {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  const today = new Date().toISOString().slice(0, 10);
  return {
    items: mine,
    renewals,
    todayDue: mine.filter((t) => t.dueDate?.slice(0, 10) === today).length,
    overdue: mine.filter((t) => t.dueDate && t.dueDate.slice(0, 10) < today).length,
    unscheduled: mine.filter((t) => !t.dueDate).length,
  };
}

// 客户主档字段名的精确清单校验保留在 scripts/check-operations.mjs（快照为全字段拉取，无需再限定列）

/** 客户列表：读客户主档表（限定字段，只拉列表所需的列） */
export async function customerList(userId: number): Promise<CustomerCard[]> {
  // 快照为全字段，按需解析展示列；按人可见范围在应用层过滤（cache_permissions 表）
  const allowed = allowedCustomerIds(userId);
  // 分段计时（缺陷 7205230247 三轮排查：客户列表接口超时定位用；常驻日志，便于后续性能观测）
  const t0 = Date.now();
    const timed = <T>(name: string, p: Promise<T>): Promise<T> =>
      p.then(
      (v) => { console.log(`[perf] customerList ${name} ${(Date.now() - t0) / 1000}s`); return v; },
          (e: unknown) => { console.log(`[perf] customerList ${name} FAILED ${(Date.now() - t0) / 1000}s`, e); return Promise.reject(e); }
        );
      const [records, optionNames, lookupText] = await Promise.all([
        timed("snapshotRecords", snapshotRecords("tbl0bpk1ADhzOr2m")),
        // 富化调用 5 秒预算：慢/失败一律降级静态兜底，绝不拖垮列表返回（缺陷 7205230247 三轮）
        timed("tableOptionNames", withFallback(tableOptionNames(userId, "tbl0bpk1ADhzOr2m"), () => ({ ...STATIC_OPTION_NAMES }))),
            timed("lookupTextByRecord", withFallback(
                lookupTextByRecord(userId).catch(() => new Map<string, Record<string, string | null>>()),
                () => new Map<string, Record<string, string | null>>()
              )),
                  ]);
        return records
        .map((r) => {
        const f = r.fields;
        const card: CustomerCard = {
        recordId: r.record_id,
        customerName: cellText(f["客户全称"]) ?? "",
                  customerShort: cellText(f["客户"]),
                  csmName: cellText(f["CSM"]),
                  consultantName: cellText(f["实施"]),
                          // 三层解析：display_formula_ref 动态名 → 字段配置/静态兜底映射
                          arrRange:
                            lookupText.get(r.record_id)?.["ARR金额区间"] ??
                            arrRangeText(f["ARR金额区间"], optionNames),
        overallStatus: cellText(f["整体状态"]),
        lastFollowDays: cellText(f["最新跟进"]),
        archiveDocUrl: cellText(f["一客一档"]),
        updatedAt: cellDate(f["更新日期"]),
      };
      return card;
    })
    .filter((c) => c.customerName && (allowed === null || allowed.has(c.recordId)))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }

/** 取当前登录用户姓名（users 表） */
function currentUserName(userId: number): string {
  const db = getDb();
  const row = db.prepare("SELECT name FROM users WHERE id = ?").get(userId) as
    | { name: string }
    | undefined;
  return row?.name ?? "";
}

/** 客户详情：主档字段 + 四域条目（该客户关联的）+ 三域事项分组（按服务单 record_id 关联） */
export async function customerDetail(userId: number, customerRecordId: string): Promise<{
  customer: CustomerCard;
  domains: Record<DomainKey, TrackingItem[]>;
  extraFields: { label: string; value: string | null }[];
  items: Record<string, DomainItemGroup[]>;
} | null> {
  // 按人可见范围：白名单外的客户直接视为不存在（cache_permissions 表）
  const allowed = allowedCustomerIds(userId);
  if (allowed !== null && !allowed.has(customerRecordId)) return null;
  // 快照为全字段（含详情页全部展示字段）；选项富化调用 5 秒预算降级，绝不拖垮详情返回
  const [records, optionNames, lookupText] = await Promise.all([
    snapshotRecords("tbl0bpk1ADhzOr2m"),
    withFallback(tableOptionNames(userId, "tbl0bpk1ADhzOr2m"), () => ({ ...STATIC_OPTION_NAMES })),
    withFallback(
      lookupTextByRecord(userId).catch(() => new Map<string, Record<string, string | null>>()),
      () => new Map<string, Record<string, string | null>>()
    ),
  ]);
  const rec = records.find((r) => r.record_id === customerRecordId);
  if (!rec) return null;

  const f = rec.fields;
  // 跨 Base lookup 字段三层解析：display_formula_ref 动态名 → 字段配置/静态兜底映射
  const lookupRow = lookupText.get(rec.record_id) ?? {};
  const lookupValue = (name: string, raw: unknown): string | null =>
    lookupRow[name] ?? optionTagsText(raw, optionNames);
  const customer: CustomerCard = {
    recordId: rec.record_id,
    customerName: cellText(f["客户全称"]) ?? "",
    customerShort: cellText(f["客户"]),
    csmName: cellText(f["CSM"]),
    consultantName: cellText(f["实施"]),
    arrRange: lookupValue("ARR金额区间", f["ARR金额区间"]), // 选项 ID 数组 → 可读名（缺陷 7205230247）
    overallStatus: cellText(f["整体状态"]),
    lastFollowDays: cellText(f["最新跟进"]),
    archiveDocUrl: cellText(f["一客一档"]),
    updatedAt: cellDate(f["更新日期"]),
  };

  // 主档补充字段（详情页展示用，字段名与表格一致）。
  // 取值按 lib/base-shapes.ts 实测形状分派：日期/数字 lookup 是 [值] 数组、人员是 [{id,name}]、
    // 多选是选项文本数组——统一交给 cell* 助手解析，杜绝「显示空白/乱码/内部 ID」（缺陷 7205230247）。
    // 计算字段在服务端固化算法（不在前端拼公式）：
    // - 账号启用率 = 启用账号数 / 订单用户数（表格 lookup 原值是裸比值文本）；
    // - 最新跟进（天）= 表格公式数字 → 补「天前」单位。
    const orderedUsers = cellNumber(f["订单用户数"]);
    const activeUsers = cellNumber(f["启用账号数"]);
    const activationRate =
    orderedUsers && orderedUsers > 0 && activeUsers !== null
    ? percentText(activeUsers / orderedUsers)
    : (() => {
    // 订单/启用数据缺失时回落 lookup 原值（裸比值文本，如 "0.97"）
  const raw = Number.parseFloat(cellText(f["账号启用率"]) ?? "");
          return Number.isFinite(raw) && raw > 0 ? percentText(raw) : null;
        })();
  const followDays = cellNumber(f["最新跟进"]);
  const extraFields: { label: string; value: string | null }[] = [
    { label: "所属行业", value: cellText(f["所属行业"]) },
    { label: "场景标签", value: optionTagsText(f["场景标签"], optionNames) },
    { label: "行业标签", value: optionTagsText(f["行业标签"], optionNames) },
    { label: "核心业务", value: cellText(f["核心业务"]) },
    { label: "产品订阅版本", value: lookupValue("产品订阅版本", f["产品订阅版本"]) },
    { label: "服务开始日期", value: cellDateText(f["服务开始日期"]) },
    { label: "服务结束日期", value: cellDateText(f["服务结束日期"]) },
    { label: "订单用户数", value: cellNumberText(f["订单用户数"]) },
    { label: "启用账号数", value: cellNumberText(f["启用账号数"]) },
    { label: "账号启用率", value: activationRate },
    { label: "套件WAU", value: cellNumberText(f["套件WAU"]) },
    { label: "飞书项目WAU", value: cellNumberText(f["飞书项目WAU"]) },
    { label: "WAU%", value: (() => {
      const n = cellNumber(f["WAU%"]);
      return n === null ? cellText(f["WAU%"]) : percentText(n);
    })() },
    { label: "ARR金额", value: cellNumberText(f["ARR"]) },
    { label: "最新跟进", value: followDays === null ? null : `${followDays} 天前` },
    { label: "上线状态", value: cellText(f["上线状态"]) },
    { label: "推广状态", value: cellText(f["推广状态"]) },
    { label: "活跃度", value: cellText(f["活跃度"]) },
    { label: "是否超售", value: lookupValue("是否超售", f["是否超售"]) },
    { label: "高层感知灯", value: cellText(f["高层感知灯"]) },
    { label: "高层感知", value: optionTagsText(f["高层感知"], optionNames) },
    { label: "高层感知备注", value: cellText(f["高层感知备注"]) },
    { label: "关注人", value: cellPersonNames(f["关注人"]) },
    { label: "团队", value: lookupValue("团队", f["团队"]) },
    { label: "客户所有人", value: lookupValue("客户所有人", f["客户所有人"]) },
    { label: "原厂销售", value: cellPersonNames(f["原厂销售"]) },
    { label: "原厂BP", value: cellPersonNames(f["原厂BP"]) },
    { label: "渠道BP", value: cellPersonNames(f["渠道BP"]) },
    { label: "所有人公司", value: lookupValue("所有人公司", f["所有人公司"]) },
    { label: "MTL状态", value: cellText(f["MTL状态"]) },
    { label: "备注", value: cellText(f["备注"]) },
  ];

  // 四域数据（2026-12-08 重构：按 record_id 精确关联，不再依赖 lookup 文本）。
  // 原实现按跟进表的「客户简称 lookup」文本过滤——lookup 公式是飞书异步计算的，
  // 新写入的记录在公式算完之前 customerName 为空，被过滤漏掉（「创建了但工作台不显示」的根因）。
  // 现改为：三张事项表按「服务单 link」的 record_id 直接匹配客户；跟进按「事项 link」的
    // record_id 挂到对应事项下；售前域沿用客户简称匹配（售前首页与客户首页无直接关联）。
    const domains: Record<DomainKey, TrackingItem[]> = {
    target: [],
    risk: [],
  opportunity: [],
  presales: [],
  };
  const domainList: DomainKey[] = ["target", "risk", "opportunity", "presales"];
    const all = (
  await Promise.all(domainList.map((d) => loadDomainTrackings(d)))
  ).flat();
    const shortName = customer.customerShort ?? customer.customerName;

  // 三张事项表直接读全字段快照；各表字段名差异由下方 itemTables 映射处理
    const itemTables: Record<string, { tableId: string; serviceField: string; typeField: string; descField: string; statusField: string; dueField: string; levelField?: string }> = {
      target: { tableId: "tblqjNEl6dHg6G6L", serviceField: "服务单*", typeField: "服务目标*", descField: "目标说明", statusField: "状态", dueField: "预计完成*" },
    risk: { tableId: "tblGiCEnaHmOCcPb", serviceField: "服务单", typeField: "风险类型*", descField: "根因*", statusField: "状态", dueField: "预计完成", levelField: "风险等级" },
    opportunity: { tableId: "tbl77PmAW0IrYxkr", serviceField: "服务单", typeField: "机会类型", descField: "机会说明", statusField: "状态", dueField: "预计完成", levelField: "机会等级" },
  };

  // 域内事项（按服务单 record_id 过滤）+ 该事项下的跟进
  const items: Record<string, DomainItemGroup[]> = {};
  for (const [dom, tbl] of Object.entries(itemTables)) {
    const itemRecords = await snapshotRecords(tbl.tableId);
    const groups: DomainItemGroup[] = [];
    for (const r of itemRecords) {
      const f = r.fields;
      const svcIds = cellLinkIds(f[tbl.serviceField]);
      if (!svcIds.includes(customerRecordId)) continue;
      groups.push({
        recordId: r.record_id,
        type: cellText(f[tbl.typeField]),
        description: cellText(f[tbl.descField]),
        status: cellText(f[tbl.statusField]),
        dueDate: cellDate(f[tbl.dueField]),
        level: tbl.levelField ? cellText(f[tbl.levelField]) : null,
        trackings: [],
      });
    }
    // 把跟进按事项 record_id 挂进去（跟进的 itemRecordId 来自事项 link 字段，写入即时可读）
    const domTrackings = all.filter((t) => t.domain === dom);
    for (const g of groups) {
      g.trackings = domTrackings.filter((t) => t.itemRecordId === g.recordId);
    }
    // 不属于任何事项的跟进（历史数据/关联缺失）仍按客户名匹配兜底显示
    const shortName2 = shortName;
    for (const t of domTrackings) {
      if (!groups.some((g) => g.recordId === t.itemRecordId)) {
        if (t.customerName && (t.customerName === shortName2 || t.customerName === customer.customerName)) {
          domains[dom as DomainKey].push(t);
        }
      }
    }
    items[dom] = groups;
  }
  // 售前域：无事项表，沿用客户名匹配
  for (const t of all.filter((x) => x.domain === "presales")) {
    if (t.customerName && (t.customerName === shortName || t.customerName === customer.customerName)) {
      domains.presales.push(t);
    }
  }
  return { customer, domains, extraFields, items };
}

/** 域内事项（目标/风险/机会）+ 其下挂的跟进（详情页按事项分组展示） */
export interface DomainItemGroup {
  recordId: string;
  /** 事项类型（服务目标* / 风险类型* / 机会类型） */
  type: string | null;
  /** 说明（目标说明/根因/机会说明） */
  description: string | null;
  status: string | null;
  dueDate: string | null;
  /** 等级（风险/机会 P0-P3；目标无） */
  level: string | null;
  /** 该事项下的跟进记录 */
  trackings: TrackingItem[];
}

/** 新建跟进：写对应域的跟进表，自动带事项关联与负责人 */
export async function createTracking(params: {
  userId: number;
  domain: DomainKey;
  /** 关联事项的 record_id（风险/机会/目标/售前首页记录） */
  itemRecordId: string;
  plan: string;
  dueDate: string; // YYYY-MM-DD
  /** 负责人 open_id；空则不写，由表格公式回落 CSM */
  ownerOpenId?: string | null;
  note?: string;
}): Promise<string> {
  const token = await getUserAccessToken(params.userId);
  const cfg = TRACKING_CONFIG[params.domain];
  const fields: Record<string, unknown> = {
    [cfg.planField]: params.plan,
    [cfg.dueField]: dateToTimestamp(params.dueDate),
    // 事项关联（link 字段）必须写字符串数组 ["recXXX"]——对象格式报 1254074（2026-12-08 实测）
    [cfg.itemField]: [params.itemRecordId],
  };
  if (params.ownerOpenId) fields["负责人"] = [{ id: params.ownerOpenId }];
  if (params.note) fields["计划说明"] = params.note;

  const recordId = await createRecord(token, APP_TOKEN, cfg.tableId, fields);
  // 写后 3 秒防抖刷新该表快照（也给 lookup 公式留计算时间），待办/详情立即可见
  refreshTableSoon(cfg.tableId);
  return recordId;
}

/** 编辑跟进：更新计划内容/预计完成/计划说明/成果（不改动状态），保存后表格自动字段
 * last_modified_time 即时变化，详情页展示「最新修改时间」 */
export async function updateTracking(params: {
  userId: number;
  domain: DomainKey;
  recordId: string;
  plan: string;
  dueDate: string;
  note?: string;
  result?: string;
}): Promise<void> {
  const token = await getUserAccessToken(params.userId);
  const cfg = TRACKING_CONFIG[params.domain];
  const fields: Record<string, unknown> = {
    [cfg.planField]: params.plan,
    [cfg.dueField]: dateToTimestamp(params.dueDate),
  };
  // 计划说明/成果为可选字段：显式传空串时清空，undefined 时不动
  if (params.note !== undefined) fields["计划说明"] = params.note;
  if (params.result !== undefined) fields[cfg.resultField] = params.result;

  await updateRecord(token, APP_TOKEN, cfg.tableId, params.recordId, fields);
  // 写后 3 秒防抖刷新该表快照，待办/详情立即看到修改与新的修改时间
  refreshTableSoon(cfg.tableId);
}

/** 完成跟进：写成果并把状态置「完成」；或改为暂挂/取消（状态说明必填） */
export async function settleTracking(params: {
  userId: number;
  domain: DomainKey;
  recordId: string;
  status: "完成" | "暂挂" | "取消";
  result?: string;
  statusNote?: string;
}): Promise<void> {
  const token = await getUserAccessToken(params.userId);
  const cfg = TRACKING_CONFIG[params.domain];
  // 状态字段各表不同：目标表叫「进度状态」，其余表叫「状态」
  const statusField = params.domain === "target" ? "进度状态" : "状态";
  const fields: Record<string, unknown> = {
    [statusField]: params.status,
  };
  if (params.result) fields[cfg.resultField] = params.result;
  if (params.statusNote) fields["状态说明"] = params.statusNote;

  await updateRecord(token, APP_TOKEN, cfg.tableId, params.recordId, fields);
  // 写后 3 秒防抖刷新该表快照，待办/详情立即看到状态变化
  refreshTableSoon(cfg.tableId);
}

// ---------- 事项（目标/风险/机会）创建：写回 1.1目标 / 2.1风险 / 3.1机会 表 ----------
// 三张事项表的可写字段与 select 选项均来自 2026-12-08 真实 field-list 实测；
// 「风险信息/机会信息/目标信息」是公式字段不可写，创建后由表格公式自动生成。

/** 三张事项表的 ID 与域字段映射 */
export const ITEM_CONFIG = {
  target: {
    label: "服务目标",
    tableId: "tblqjNEl6dHg6G6L", // 1.1目标
    /** 类型字段（select）：服务目标* */
    typeField: "服务目标*",
    typeOptions: ["实施上线", "提升数据", "拓展场景", "跟进续约", "停止跟进", "退订"],
    /** 说明字段（text）：目标说明 */
    descField: "目标说明",
    /** 服务单关联字段（link→客户首页）：服务单* */
    serviceField: "服务单*",
    dueField: "预计完成*",
  },
  risk: {
    label: "风险",
    tableId: "tblGiCEnaHmOCcPb", // 2.1风险
    typeField: "风险类型*", // 多选(type 4)，写入为选项字符串
    typeOptions: [], // 风险类型为多选标签，选项清单动态，不限定
    descField: "根因*",
    serviceField: "服务单",
    dueField: "预计完成",
  },
  opportunity: {
    label: "机会",
    tableId: "tbl77PmAW0IrYxkr", // 3.1机会
    typeField: "机会类型",
    typeOptions: ["增购机会", "升版机会", "套件机会", "感谢信", "案例机会", "AI实践", "实施机会", "咨询机会"],
    descField: "机会说明",
    serviceField: "服务单",
    dueField: "预计完成",
  },
} as const;

export type ItemDomainKey = keyof typeof ITEM_CONFIG;

/** 新建事项（目标/风险/机会）：写对应事项表，服务单关联当前客户。
 * 可选同时创建第一条跟进记录（省一步操作）。全部写回多维表格。 */
export async function createItem(params: {
  userId: number;
  domain: ItemDomainKey;
  /** 当前客户（客户首页）的 record_id，作为服务单关联 */
  customerRecordId: string;
  /** 事项类型（目标/机会为单选；风险为多选标签，可传任意文本） */
  type: string;
  /** 说明（目标=目标说明 / 风险=根因* / 机会=机会说明） */
  description: string;
  dueDate: string; // YYYY-MM-DD
  /** 可选：等级（风险 P0-P3 / 机会 P0-P3） */
  level?: string;
  /** 可选：同时创建的首条跟进 */
  firstTracking?: { plan: string; dueDate: string; note?: string };
}): Promise<{ itemRecordId: string; trackingRecordId?: string }> {
  const token = await getUserAccessToken(params.userId);
  const cfg = ITEM_CONFIG[params.domain];

  // 基础字段：类型 + 说明 + 预计完成 + 服务单（关联客户）
  // 服务单（双向关联 link 字段）必须写字符串数组 ["recXXX"]——对象格式 [{record_id}]
  // 会报 1254074 Duplex Link field invalid（2026-12-08 实测）
  const fields: Record<string, unknown> = {
    [cfg.typeField]: params.type,
    [cfg.descField]: params.description,
    [cfg.dueField]: dateToTimestamp(params.dueDate),
    [cfg.serviceField]: [params.customerRecordId],
  };
  // 等级字段：风险表叫「风险等级」，机会表叫「机会等级」（目标表无等级）
  if (params.level) {
    if (params.domain === "risk") fields["风险等级"] = params.level;
    if (params.domain === "opportunity") fields["机会等级"] = params.level;
  }

  const itemRecordId = await createRecord(token, APP_TOKEN, cfg.tableId, fields);
  // 事项表写后刷新快照（客户详情页按服务单 record_id 关联依赖该表数据）
  refreshTableSoon(cfg.tableId);

  // 可选同时创建首条跟进（走已有 createTracking，注意 domain 命名一致）
  let trackingRecordId: string | undefined;
  if (params.firstTracking) {
    trackingRecordId = await createTracking({
      userId: params.userId,
      domain: params.domain,
      itemRecordId,
      plan: params.firstTracking.plan,
      dueDate: params.firstTracking.dueDate,
      note: params.firstTracking.note,
    });
  }
  return { itemRecordId, trackingRecordId };
}

