import { getDb } from "./db";
import { refreshUserToken } from "./feishu";

/**
 * 多维表格（Base）API 客户端：全部以「当前登录用户」的 user_access_token 调用，
 * 可读写范围与该用户在《潮海-客户盘点》里的协作者权限完全一致（产品硬性要求：
 * 表格里能看到/能操作的，工作台里同样；反之亦然）。
 *
 * 官方接口约定（bitable v1）：
 * - 列记录 GET  /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records
 * - 新增   POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records
 * - 更新   PUT  /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id
 * 分页：page_size 最大 500，page_token 翻页。
 */

const OPEN_BASE = "https://open.feishu.cn";

/** user_access_token 过期前 5 分钟自动刷新 */
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

interface TokenRow {
  user_id: number;
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

export class BaseApiError extends Error {
  /** 飞书 OpenAPI 错误码（如 1254030=响应过大、91403=无权限） */
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

/**
 * 取当前登录用户的 user_access_token；过期前 5 分钟自动用 refresh_token 换新并落库。
 * 没有记录（旧会话在加运营板块之前登录的）或凭证过期且无 refresh_token
 * （应用未申请 offline_access 时不会有刷新凭证）时抛错，提示用户重新登录。
 */
export async function getUserAccessToken(userId: number): Promise<string> {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM feishu_user_tokens WHERE user_id = ?")
    .get(userId) as TokenRow | undefined;
  if (!row) {
    throw new BaseApiError("尚未获得飞书用户授权凭证，请退出登录后重新登录一次");
  }
  if (row.expires_at > Date.now() + REFRESH_BUFFER_MS) return row.access_token;
  if (!row.refresh_token) {
    throw new BaseApiError("飞书登录凭证已过期且无自动续期凭证，请退出登录后重新登录一次");
  }

  let refreshed: Awaited<ReturnType<typeof refreshUserToken>>;
  try {
    refreshed = await refreshUserToken(row.refresh_token);
  } catch (e) {
    // refresh token 是一次性的（被其他进程消耗/已过期/被撤销都会失败），
    // 此时报可读错误引导重新登录，不把飞书原始英文错误透给用户
    throw new BaseApiError(
      `飞书登录凭证已失效（${e instanceof Error ? e.message : "刷新失败"}），请退出登录后重新登录一次`
    );
  }
  db.prepare(
    `UPDATE feishu_user_tokens
     SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = datetime('now')
     WHERE user_id = ?`
  ).run(refreshed.accessToken, refreshed.refreshToken, refreshed.expiresAt, userId);
  return refreshed.accessToken;
}

/** 一条多维表格记录：record_id + 字段名到单元格原始值的映射。
 * automatic_fields=true 时额外返回 created_time / last_modified_time（Unix 毫秒时间戳）等。 */
export interface BaseRecord {
  record_id: string;
  fields: Record<string, unknown>;
  /** 记录最后修改时间（Unix 毫秒；仅 automatic_fields=true 时返回） */
  last_modified_time?: number;
}

interface ListResp {
  items?: BaseRecord[];
  has_more?: boolean;
  page_token?: string;
  total?: number;
}

/** 统一的 OpenAPI 请求封装：非 0 code 一律抛 BaseApiError。
 * query 参数统一在 baseRequest 内拼接（含 user_id_type），调用方传的 path 不带任何 query，
 * 从根源避免「? 与 & 混用」导致的参数污染（曾出现 page_size=500?user_id_type=... 的 9499 错误）。
 * 对瞬时错误（1254607 Data not ready / 1254291 并发冲突）自动退避重试，最多 3 次。
 */
const RETRYABLE_CODES = new Set([1254607, 1254291]);
const RETRY_DELAYS_MS = [500, 1500, 4000];
/** 单次请求 25 秒超时：飞书冷查实测可达 15s+，无超时会挂到网关 60s 吐 HTML 超时页，
 * 前端 json() 解析报 "The string did not match the expected pattern"（2026-12-08 实测）。 */
const REQUEST_TIMEOUT_MS = 25_000;

async function baseRequest<TData>(
  token: string,
  method: "GET" | "POST" | "PUT",
  path: string,
  query: Record<string, string> = {},
  body?: unknown
): Promise<TData> {
  const params = new URLSearchParams({ user_id_type: "open_id", ...query });
  const url = `${OPEN_BASE}${path}?${params.toString()}`;

  for (let attempt = 0; ; attempt++) {
    const resp = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const json = (await resp.json()) as { code?: number; msg?: string; data?: TData };
    if (json.code === 0 && json.data !== undefined) return json.data;

    // 瞬时错误：退避后重试（1254607 数据未就绪、1254291 并发写冲突）。
    // 注意重试总预算：单次 25s 超时 + 3 次重试仍可能超网关 60s——由上层缓存/预热兜底，
    // 宁可快速失败给可读错误，也不要挂满 60 秒。
    if (json.code !== undefined && RETRYABLE_CODES.has(json.code) && attempt < RETRY_DELAYS_MS.length) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
      continue;
    }
    throw new BaseApiError(
      `多维表格接口失败（${json.code ?? resp.status}）：${json.msg ?? "未知错误"}`,
      json.code
    );
  }
}

/** 分页拉全量记录（单表最多几万条，本场景每表 ≤ 500，一页即完）。
 * opts.automaticFields=true 时同时返回记录的创建/修改时间等自动字段
 * （last_modified_time 为 Unix 毫秒；2026-12-08 实测 query 参数 automatic_fields=true 生效，
 * body 传或 field_names 填 last_modified_time 均报错——9499/1254045）。 */
export async function listAllRecords(
  token: string,
  appToken: string,
  tableId: string,
  fieldNames?: string[],
  opts?: { automaticFields?: boolean; displayFormulaRef?: boolean }
): Promise<BaseRecord[]> {
  const records: BaseRecord[] = [];
  let pageToken: string | undefined;
  do {
    const query: Record<string, string> = { page_size: "500" };
    if (pageToken) query.page_token = pageToken;
    if (fieldNames && fieldNames.length > 0) {
      query.field_names = JSON.stringify(fieldNames);
    }
    if (opts?.automaticFields !== false) query.automatic_fields = "true";
    // 官方参数：公式/查找引用按「被引用字段」的格式返回——lookup 单选/多选会直接返回选项名，
    // 而不是选项 ID 数组（缺陷 7205230247 二轮：跨 Base lookup 的选项 ID 在本表字段配置里拿不到）
    if (opts?.displayFormulaRef) query.display_formula_ref = "true";
    const data = await baseRequest<ListResp>(
      token,
      "GET",
      `/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records`,
      query
    );
    records.push(...(data.items ?? []));
    pageToken = data.page_token;
  } while (pageToken);
  return records;
}

/** 字段配置（仅取选项映射所需的最小结构；property.options 为单选/多选的选项列表） */
export interface TableFieldMeta {
  field_name?: string;
  property?: { options?: { id?: string; name?: string }[] };
}

/** 拉取一张表的字段配置（分页 page_size=100）。
 * 用途：单选/多选及它们的 lookup 返回的是选项 ID（如 optU2SH5Mi），
 * 需按字段配置里的 options（id → name）在服务端解析成选项名。 */
export async function listAllFields(
  token: string,
  appToken: string,
  tableId: string
): Promise<TableFieldMeta[]> {
  const fields: TableFieldMeta[] = [];
  let pageToken: string | undefined;
  do {
    const query: Record<string, string> = { page_size: "100" };
    if (pageToken) query.page_token = pageToken;
    const data = await baseRequest<{ items?: TableFieldMeta[]; page_token?: string }>(
      token,
      "GET",
      `/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`,
      query
    );
    fields.push(...(data.items ?? []));
    pageToken = data.page_token;
  } while (pageToken);
  return fields;
}

/** 新增一条记录（fields 为「字段名 → 单元格值」映射，值按官方 CellValue 规范） */
export async function createRecord(
  token: string,
  appToken: string,
  tableId: string,
  fields: Record<string, unknown>
): Promise<string> {
  const data = await baseRequest<{ record?: { record_id?: string } }>(
    token,
    "POST",
    `/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records`,
    {},
    { fields }
  );
  const recordId = data.record?.record_id;
  if (!recordId) throw new BaseApiError("新增记录成功但未返回记录 ID");
  return recordId;
}

/** 更新一条记录（局部更新，只提交传入的字段） */
export async function updateRecord(
  token: string,
  appToken: string,
  tableId: string,
  recordId: string,
  fields: Record<string, unknown>
): Promise<void> {
  await baseRequest(
    token,
    "PUT",
    `/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records/${recordId}`,
    {},
    { fields }
  );
}

// ---------- 单元格取值辅助（读取时把官方结构转为简单值） ----------

/** 文本单元格 → 字符串。
 * 兼容实测到的全部返回形状（2026-12-07 实测记录）：
 * - 纯文本 string；
 * - 富文本分段 [{text,type}]；
 * - **人员类 lookup 的 {users:[{name}]} 对象**（此前未处理，页面渲染成 [object Object]）；
 * - 单选类 lookup 的**选项 ID 数组**（如 ["opt46n6LlR"]，仅一个选项时）。
 */
export function cellText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((seg) => {
        if (typeof seg === "string") return seg;
        if (seg && typeof seg === "object" && "text" in seg) {
          const t = (seg as { text?: unknown }).text;
          return typeof t === "string" ? t : "";
        }
        return "";
      })
      .join("");
  }
  if (typeof value === "object") {
    // 人员字段（lookup/人员列）：{users:[{name}]} 或 {users:[{en_name}]}
    const users = (value as { users?: unknown }).users;
    if (Array.isArray(users) && users.length > 0) {
      const first = users[0] as { name?: unknown; en_name?: unknown } | undefined;
      if (first) {
        const n = first.name ?? first.en_name;
        if (typeof n === "string" && n) return n;
      }
      return null;
    }
    // 兜底：链接对象等（提取 text 字段）
    const t = (value as { text?: unknown }).text;
    if (typeof t === "string") return t;
    return null;
  }
  return String(value);
}

/** 人员单元格 → 第一个人的名字（人员为 [{id, name}] 数组） */
export function cellPersonName(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const first = value[0] as { name?: unknown } | string;
  if (typeof first === "string") return first;
  return cellText(first?.name);
}

// ---------- 通用展示取值（缺陷 7205230247：详情页日期/数字/人员/多选字段显示不全或乱码） ----------
// 依据 lib/base-shapes.ts 实测快照：lookup 日期/数字字段返回 [毫秒时间戳] 或 [数字] 数组、
// 人员字段返回 [{id,name}]、单选 lookup 返回选项 ID 数组、多选返回选项文本数组。

/** Date → 本地时区 YYYY-MM-DD（避免 toISOString 的时区偏移） */
function ymdLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 数字单元格（裸数字或 lookup 的 [数字] 数组）→ 数字；空/非数字返回 null */
export function cellNumber(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (Array.isArray(value)) {
    for (const v of value) if (typeof v === "number") return v;
  }
  return null;
}

/** 数字单元格 → 千分位文本（如 162,000）；空返回 null */
export function cellNumberText(value: unknown): string | null {
  const n = cellNumber(value);
  return n === null ? null : n.toLocaleString("en-US");
}

/** 百分比数字 → 可读文本：0~1 视为比率（0.97 → 97%），大于 1 视为已是百分数（66 → 66%） */
export function percentText(n: number): string {
  if (n > 0 && n <= 1) return `${Math.round(n * 100)}%`;
  return `${n}%`;
}

/** 日期单元格 → 本地时区 YYYY-MM-DD 文本。
 * 兼容三种实测形状：裸毫秒时间戳 / [毫秒时间戳] 数组 / 文本 "2026/04/01"（富文本自动展平） */
export function cellDateText(value: unknown): string | null {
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

/** 人员单元格 → 全部姓名「、」连接。
 * 兼容：[{id,name}] 数组（人员列）、{users:[{name}]}（人员 lookup）、文本（兜底） */
export function cellPersonNames(value: unknown): string | null {
  const collect = (v: unknown): string[] => {
    if (Array.isArray(v)) return v.flatMap(collect);
    if (typeof v === "string") return v ? [v] : [];
    if (v && typeof v === "object") {
      const users = (v as { users?: unknown }).users;
      if (Array.isArray(users)) return users.flatMap(collect);
      const n = (v as { name?: unknown }).name ?? (v as { en_name?: unknown }).en_name;
      if (typeof n === "string" && n) return [n];
      const t = (v as { text?: unknown }).text;
      if (typeof t === "string" && t) return [t];
    }
    return [];
  };
  const names = collect(value);
  return names.length ? names.join("、") : null;
}

/** 单选/多选单元格（选项文本数组，如 ["企服","软件研发"]）→「、」连接 */
export function cellTags(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  if (!Array.isArray(value)) return cellText(value);
  const items = value.map((v) => cellText(v)).filter((v): v is string => !!v);
  return items.length ? items.join("、") : null;
}

/** 关联单元格 → 关联的 record_id 列表。
 * 兼容实测到的全部返回形状（2026-12-08 逐形状实测）：
 * - 数组包对象 [{record_ids:[...], table_id, text}]（博瑞迪机会的服务单即此形状——数组里每个元素是含 record_ids 的对象）
 * - 顶层对象 {record_ids:[...], table_id, text}
 * - 数组 ["recXXX"]
 * - 数组 [{record_id: "recXXX"}] */
function linkItemIds(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (v && typeof v === "object") {
    // 对象元素：取 record_ids 数组
    const ids = (v as { record_ids?: unknown }).record_ids;
    if (Array.isArray(ids)) return ids.filter((x): x is string => typeof x === "string");
    // 兼容 {record_id: "recXXX"} 元素
    const rid = (v as { record_id?: unknown }).record_id;
    if (typeof rid === "string") return [rid];
  }
  return [];
}

export function cellLinkIds(value: unknown): string[] {
  // 顶层对象：直接取 record_ids
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return linkItemIds(value);
  }
  if (!Array.isArray(value)) return [];
  // 数组：元素可能是字符串、{record_ids} 对象或 {record_id} 对象
  return value.flatMap((v) => linkItemIds(v));
}

/** 日期单元格（Unix 毫秒时间戳）→ ISO 字符串（本地时区）；空返回 null */
export function cellDate(value: unknown): string | null {
  if (typeof value !== "number") return null;
  return new Date(value).toISOString();
}

/** 日期字段写入值：'YYYY-MM-DD' → Unix 毫秒（当天零点）；无值返回 null */
export function dateToTimestamp(dateText: string): number | null {
  if (!dateText) return null;
  const d = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.getTime();
}
