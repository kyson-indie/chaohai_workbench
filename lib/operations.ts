import { getDb } from "./db";
import {
  BaseRecord,
  cellDate,
  cellLinkIds,
  cellText,
  createRecord,
  dateToTimestamp,
  getUserAccessToken,
  listAllRecords,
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

/** 拉某域跟进表全部条目（只拉页面所需字段 + 60 秒短缓存，见 cachedListAll） */
/** 各域跟进表的真实字段清单（2026-12-07 与飞书 field-list 逐一核对；字段必须每表精确匹配，
 * 否则 field_names 参数会报 1254045 FieldNameNotFound——曾因给售前表带 CSM、给目标表带「状态」触发：
 * 目标表状态字段实为「进度状态」，售前表无 CSM） */
const DOMAIN_FIELDS: Record<DomainKey, string[]> = {
  target: ["计划*", "预计完成*", "成果*", "客户简称", "服务目标*", "负责人-计算", "进度状态", "CSM"],
  risk: ["计划*", "预计完成*", "成果*", "客户", "风险", "负责人-计算", "状态", "CSM"],
  opportunity: ["计划*", "预计完成*", "成果*", "客户", "机会", "负责人-计算", "状态", "CSM"],
  presales: ["计划", "预计完成", "成果", "客户简称", "售前信息", "负责人-计算", "状态"], // 无 CSM 字段
};

async function loadDomainTrackings(token: string, userId: number, domain: DomainKey): Promise<TrackingItem[]> {
  const cfg = TRACKING_CONFIG[domain];
  // automaticFields：拉记录级 last_modified_time（跟进卡片展示「最新修改时间」用）
  const records = await cachedListAll(token, userId, APP_TOKEN, cfg.tableId, DOMAIN_FIELDS[domain], {
    automaticFields: true,
  });
  return records.map((r) => parseTracking(domain, r));
}

// ---------- 服务端缓存（首屏提速的核心支柱） ----------
// 分层设计（2026-12-07 u17 提速方案）：
// 1. TTL 10 分钟 + stale-while-revalidate：有旧值立即返回（秒开），后台刷新；
// 2. 进程内每 60 秒后台预热（warmupCache）：用最近登录用户的 token 预拉五张表，
//    用户进入页面时缓存必然是热的——首屏也是秒开；
// 3. 写操作后主动失效对应表缓存，落表结果立即可见；
// 4. 权限口径不变：缓存 key 含 userId，预热只服务于该 token 的用户（单机小团队场景）。

const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  at: number;
  records: BaseRecord[];
  /** 后台刷新中标记：旧值已返回给用户，刷新完成前不再重复触发 */
  refreshing?: boolean;
}

// 全局单例（与 getDb 同款防 dev 模式重复实例化）
const globalForCache = globalThis as unknown as { __workbenchOpsCache?: Map<string, CacheEntry> };
const cache: Map<string, CacheEntry> = globalForCache.__workbenchOpsCache ?? new Map();
globalForCache.__workbenchOpsCache = cache;

function cacheKey(userId: number, tableId: string, fields: string[]): string {
  return `${userId}|${tableId}|${fields.slice().sort().join(",")}`;
}

/** 带缓版的 listAllRecords（stale-while-revalidate）：
 * - 命中（哪怕已过 TTL）→ 立即返回旧值（页面秒开），同时后台静默刷新；
 * - 未命中 → 同步拉取。
 * 注意：缓存 key 依赖 userId（数据按用户权限拉取，不能跨用户共享）。 */
async function cachedListAll(
  token: string,
  userId: number,
  appToken: string,
  tableId: string,
  fields: string[],
  opts?: { automaticFields?: boolean }
): Promise<BaseRecord[]> {
  const key = cacheKey(userId, tableId, fields);
  const hit = cache.get(key);

  if (hit) {
    const fresh = Date.now() - hit.at < CACHE_TTL_MS;
    if (fresh) return hit.records;
    // 旧值先行：立即返回，后台刷新（不阻塞用户）
    if (!hit.refreshing) {
      hit.refreshing = true;
      void listAllRecords(token, appToken, tableId, fields, opts)
        .then((records) => {
          cache.set(key, { at: Date.now(), records });
        })
        .catch(() => {
          // 刷新失败保留旧值，下次访问再试
          if (hit) hit.refreshing = false;
        });
    }
    return hit.records;
  }

  const records = await listAllRecords(token, appToken, tableId, fields, opts);
  cache.set(key, { at: Date.now(), records });
  return records;
}

/** 写操作后失效某表缓存（新建/完成跟进后调用，保证落表结果立即可见） */
function invalidateTable(userId: number, tableId: string): void {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(`${userId}|${tableId}|`)) cache.delete(key);
  }
}

// ---------- 后台预热：进程内每 60 秒把五张表缓存拉热 ----------
// 用「最近登录且 token 未过期」的用户身份预热；用户进页面时缓存必然新鲜，
// 彻底消掉「每个 TTL 窗口的第一次访问要直打飞书 API」的冷启动延迟。
// 失败（无可用 token / 网络）静默跳过，下一轮再试，不影响任何请求路径。

const globalForWarmup = globalThis as unknown as { __workbenchOpsWarmup?: NodeJS.Timeout };

/** 启动后台预热定时器（幂等：进程内只挂一次） */
export function startCacheWarmup(): void {
  if (globalForWarmup.__workbenchOpsWarmup) return;

  let warmupRunning = false;
    const warmup = async () => {
      if (warmupRunning) return; // 互斥：上一轮未完成不叠加（防请求风暴）
      warmupRunning = true;
      try {
      const db = getDb();
        // 最近登录用户（不过滤 expires_at：getUserAccessToken 会自动用 refresh_token 续期，
        // 此前过滤「未过期」导致 token 临期时段预热静默停止、缓存冷掉、用户待办又回到 20 秒冷查）
      const row = db
      .prepare(`SELECT user_id FROM feishu_user_tokens ORDER BY updated_at DESC LIMIT 1`)
      .get() as { user_id: number } | undefined;
if (!row) return;
      const userId = row.user_id;
      const token = await getUserAccessToken(userId);

          const domains: DomainKey[] = ["target", "risk", "opportunity", "presales"];
        // 预热范围 = 待办四表 + 客户主档两份 + 三张事项表（详情页新增依赖，2026-12-08 补入）
        await Promise.all([
        ...domains.map((d) =>
        cachedListAll(token, userId, APP_TOKEN, TRACKING_CONFIG[d].tableId, DOMAIN_FIELDS[d])
      ),
    cachedListAll(token, userId, APP_TOKEN, "tbl0bpk1ADhzOr2m", CUSTOMER_FIELDS),
      // 客户列表的 9 列版本一并预热
    cachedListAll(token, userId, APP_TOKEN, "tbl0bpk1ADhzOr2m", CUSTOMER_FIELDS.slice(0, 9)),
      // 三张事项表（customerDetail 按 record_id 关联所需）
      cachedListAll(token, userId, APP_TOKEN, "tblqjNEl6dHg6G6L", ["服务目标*", "目标说明", "预计完成*", "状态", "服务单*"]),
      cachedListAll(token, userId, APP_TOKEN, "tblGiCEnaHmOCcPb", ["风险类型*", "根因*", "预计完成", "状态", "服务单", "风险等级"]),
      cachedListAll(token, userId, APP_TOKEN, "tbl77PmAW0IrYxkr", ["机会类型", "机会说明", "预计完成", "状态", "服务单", "机会等级"]),
    ]);
  } catch {
      // 静默失败：无可用 token/网络问题，下一轮再试
    } finally {
      warmupRunning = false;
    }
  };

  globalForWarmup.__workbenchOpsWarmup = setInterval(() => void warmup(), 60 * 1000);
  // 启动后立即先跑一轮，服务重启后也能尽快热起来
  void warmup();
}

/** ARR金额区间 lookup 的选项 ID → 显示名映射（实测 2026-12-07）。
* lookup（type 19）的单元格返回选项 ID 数组（如 ["optpQN1rdh"]），需查表转成可读名。 */
const ARR_OPTION_NAMES: Record<string, string> = {
opt46n6LlR: "30w+ | A",
optpQN1rdh: ">10w | A",
opthfb9hjU: "10w-30w | B",
optNQdPWbR: "<10w | C",
};

/** 选项 ID 数组 → 可读名（ARR金额区间专用；未知 ID 原样显示以便排查） */
function arrRangeText(value: unknown): string | null {
if (!Array.isArray(value) || value.length === 0) return null;
const names = value
  .map((v) => (typeof v === "string" ? ARR_OPTION_NAMES[v] ?? v : null))
  .filter((v): v is string => v !== null);
return names.length ? names.join("、") : null;
}

/**
 * 「我的待办」：四域合并、负责人=我、状态为空（未完成）。
 * 负责人口径与表格「负责人-计算」公式一致：负责人空则回落 CSM。
 */
export async function myTodoList(userId: number): Promise<{
  items: TrackingItem[];
  todayDue: number;
  overdue: number;
  unscheduled: number;
}> {
  const token = await getUserAccessToken(userId);
  const me = currentUserName(userId);
  const domains: DomainKey[] = ["target", "risk", "opportunity", "presales"];
  const all = (
    await Promise.all(domains.map((d) => loadDomainTrackings(token, userId, d)))
  ).flat();

  const mine = all.filter((t) => t.ownerName === me && !t.status);
  // 按预计完成升序：无日期（未排期）排最后
  mine.sort((a, b) => {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  const today = new Date().toISOString().slice(0, 10);
  return {
    items: mine,
    todayDue: mine.filter((t) => t.dueDate?.slice(0, 10) === today).length,
    overdue: mine.filter((t) => t.dueDate && t.dueDate.slice(0, 10) < today).length,
    unscheduled: mine.filter((t) => !t.dueDate).length,
  };
}

/** 客户主档页面所需字段（列表 + 详情共用一次读取，只拉用到的列） */
const CUSTOMER_FIELDS = [
  "客户全称", "客户", "CSM", "实施", "ARR金额区间", "整体状态", "最新跟进", "一客一档", "更新日期",
  "所属行业", "场景标签", "服务开始日期", "服务结束日期", "订单用户数", "启用账号数", "WAU%",
  "上线状态", "推广状态", "高层感知灯", "关注人",
];

/** 客户列表：读客户主档表（限定字段，只拉列表所需的列） */
export async function customerList(userId: number): Promise<CustomerCard[]> {
  const token = await getUserAccessToken(userId);
  const listFields = CUSTOMER_FIELDS.slice(0, 9); // 列表页只用到前 9 列
  const records = await cachedListAll(token, userId, APP_TOKEN, "tbl0bpk1ADhzOr2m", listFields);
  return records
    .map((r) => {
      const f = r.fields;
      const card: CustomerCard = {
        recordId: r.record_id,
        customerName: cellText(f["客户全称"]) ?? "",
        customerShort: cellText(f["客户"]),
        csmName: cellText(f["CSM"]),
        consultantName: cellText(f["实施"]),
        arrRange: arrRangeText(f["ARR金额区间"]),
        overallStatus: cellText(f["整体状态"]),
        lastFollowDays: cellText(f["最新跟进"]),
        archiveDocUrl: cellText(f["一客一档"]),
        updatedAt: cellDate(f["更新日期"]),
      };
      return card;
    })
    .filter((c) => c.customerName)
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
  const token = await getUserAccessToken(userId);
  // 详情页需要主档全部展示字段（限定字段拉取 + 短缓存）
  const records = await cachedListAll(token, userId, APP_TOKEN, "tbl0bpk1ADhzOr2m", CUSTOMER_FIELDS);
  const rec = records.find((r) => r.record_id === customerRecordId);
  if (!rec) return null;

  const f = rec.fields;
  const customer: CustomerCard = {
    recordId: rec.record_id,
    customerName: cellText(f["客户全称"]) ?? "",
    customerShort: cellText(f["客户"]),
    csmName: cellText(f["CSM"]),
    consultantName: cellText(f["实施"]),
    arrRange: cellText(f["ARR金额区间"]),
    overallStatus: cellText(f["整体状态"]),
    lastFollowDays: cellText(f["最新跟进"]),
    archiveDocUrl: cellText(f["一客一档"]),
    updatedAt: cellDate(f["更新日期"]),
  };

  // 主档补充字段（详情页展示用，字段名与表格一致）
  const extraFields = [
    { label: "所属行业", value: cellText(f["所属行业"]) },
    { label: "场景标签", value: cellText(f["场景标签"]) },
    { label: "服务开始日期", value: cellText(f["服务开始日期"]) },
    { label: "服务结束日期", value: cellText(f["服务结束日期"]) },
    { label: "订单用户数", value: cellText(f["订单用户数"]) },
    { label: "启用账号数", value: cellText(f["启用账号数"]) },
    { label: "WAU%", value: cellText(f["WAU%"]) },
    { label: "上线状态", value: cellText(f["上线状态"]) },
    { label: "推广状态", value: cellText(f["推广状态"]) },
    { label: "高层感知", value: cellText(f["高层感知灯"]) },
    { label: "关注人", value: cellText(f["关注人"]) },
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
  await Promise.all(domainList.map((d) => loadDomainTrackings(token, userId, d)))
  ).flat();
    const shortName = customer.customerShort ?? customer.customerName;

  // 三张事项表的字段清单（按服务单 record_id 关联客户；注意各表状态字段名不同——
  // 1.1目标表状态列叫「状态」，「进度状态」是 1.2跟进表的列名，写错表会报 1254045，2026-12-08 实测）
  const ITEM_READ_FIELDS: Record<string, string[]> = {
target: ["服务目标*", "目标说明", "预计完成*", "状态", "服务单*"],
    risk: ["风险类型*", "根因*", "预计完成", "状态", "服务单", "风险等级"],
  opportunity: ["机会类型", "机会说明", "预计完成", "状态", "服务单", "机会等级"],
  };
    const itemTables: Record<string, { tableId: string; serviceField: string; typeField: string; descField: string; statusField: string; dueField: string; levelField?: string }> = {
      target: { tableId: "tblqjNEl6dHg6G6L", serviceField: "服务单*", typeField: "服务目标*", descField: "目标说明", statusField: "状态", dueField: "预计完成*" },
    risk: { tableId: "tblGiCEnaHmOCcPb", serviceField: "服务单", typeField: "风险类型*", descField: "根因*", statusField: "状态", dueField: "预计完成", levelField: "风险等级" },
    opportunity: { tableId: "tbl77PmAW0IrYxkr", serviceField: "服务单", typeField: "机会类型", descField: "机会说明", statusField: "状态", dueField: "预计完成", levelField: "机会等级" },
  };

  // 域内事项（按服务单 record_id 过滤）+ 该事项下的跟进
  const items: Record<string, DomainItemGroup[]> = {};
  for (const [dom, tbl] of Object.entries(itemTables)) {
    const itemRecords = await cachedListAll(token, userId, APP_TOKEN, tbl.tableId, ITEM_READ_FIELDS[dom]);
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
  // 落表后失效该表缓存，让待办/详情立即看到新记录
  invalidateTable(params.userId, cfg.tableId);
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
  // 落表后失效该表缓存，让待办/详情立即看到修改与新的修改时间
  invalidateTable(params.userId, cfg.tableId);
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
  // 落表后失效该表缓存，让待办/详情立即看到状态变化
  invalidateTable(params.userId, cfg.tableId);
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
  invalidateTable(params.userId, cfg.tableId);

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

