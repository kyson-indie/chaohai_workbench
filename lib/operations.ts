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

/** 从跟进表一行解析出统一条目（字段名按 TRACKING_CONFIG 各域差异映射） */
function parseTracking(domain: DomainKey, rec: BaseRecord): TrackingItem {
  const cfg = TRACKING_CONFIG[domain];
  const f = rec.fields;
  return {
    domain,
    domainLabel: cfg.label,
    recordId: rec.record_id,
    plan: cellText(f[cfg.planField]),
    dueDate: cellDate(f[cfg.dueField]),
    ownerName: cellText(f["负责人-计算"]),
    status: cellText(f["状态"]),
    result: cellText(f[cfg.resultField]),
    itemRecordId: cellLinkIds(f[cfg.itemField])[0] ?? null,
    customerName: cellText(f[cfg.customerField]),
    csmName: cellText(f["CSM"]),
  };
}

/** 拉某域跟进表全部条目 */
async function loadDomainTrackings(token: string, domain: DomainKey): Promise<TrackingItem[]> {
  const records = await listAllRecords(token, APP_TOKEN, TRACKING_CONFIG[domain].tableId);
  return records.map((r) => parseTracking(domain, r));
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
    await Promise.all(domains.map((d) => loadDomainTrackings(token, d)))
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

/** 客户列表：读客户主档表 */
export async function customerList(userId: number): Promise<CustomerCard[]> {
  const token = await getUserAccessToken(userId);
  const records = await listAllRecords(token, APP_TOKEN, "tbl0bpk1ADhzOr2m");
  return records
    .map((r) => {
      const f = r.fields;
      const card: CustomerCard = {
        recordId: r.record_id,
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

/** 客户详情：主档字段 + 四域条目（该客户关联的） */
export async function customerDetail(userId: number, customerRecordId: string): Promise<{
  customer: CustomerCard;
  domains: Record<DomainKey, TrackingItem[]>;
  extraFields: { label: string; value: string | null }[];
} | null> {
  const token = await getUserAccessToken(userId);
  const records = await listAllRecords(token, APP_TOKEN, "tbl0bpk1ADhzOr2m");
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

  // 四域条目：先拉全部跟进表条目，再按「事项归属客户」过滤。
  // 判定方式：跟进条目的 customerName（lookup）等于该客户的简称；或其关联事项
  // （服务单→客户 / 风险→服务单→客户）链路太长，直接用 customerName 匹配已够准。
  const domains: Record<DomainKey, TrackingItem[]> = {
    target: [],
    risk: [],
    opportunity: [],
    presales: [],
  };
  const shortName = customer.customerShort ?? customer.customerName;
  const domainList: DomainKey[] = ["target", "risk", "opportunity", "presales"];
  const all = (await Promise.all(domainList.map((d) => loadDomainTrackings(token, d)))).flat();
  for (const t of all) {
    if (t.customerName && (t.customerName === shortName || t.customerName === customer.customerName)) {
      domains[t.domain].push(t);
  }
  }
  return { customer, domains, extraFields };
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
    [cfg.itemField]: [{ record_id: params.itemRecordId }],
  };
  if (params.ownerOpenId) fields["负责人"] = [{ id: params.ownerOpenId }];
  if (params.note) fields["计划说明"] = params.note;

  return createRecord(token, APP_TOKEN, cfg.tableId, fields);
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
  const fields: Record<string, unknown> = {
    状态: params.status,
  };
  if (params.result) fields[cfg.resultField] = params.result;
  if (params.statusNote) fields["状态说明"] = params.statusNote;

  await updateRecord(token, APP_TOKEN, cfg.tableId, params.recordId, fields);
}
