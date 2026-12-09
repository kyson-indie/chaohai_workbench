import crypto from "node:crypto";
import {
  getBaseAppToken,
  getCacheDb,
  isCachedTable,
  refreshAllTablesSoon,
  refreshTableSoon,
} from "./cache-layer";
import { getTenantAccessToken } from "./feishu";

/**
 * 飞书云文档事件回调处理 + 文件订阅（技术方案 DES-1 / DES-3）：
 * - 处理飞书服务器直连推送（/api/feishu/events）：按需解密 → challenge 握手 →
 *   身份校验（Verification Token + app_id）→ event_id 去重 → 按 event_type 分发到缓存层刷新；
 * - 订阅《潮海-客户盘点》的云文档事件（一次性订阅该文件全部相关事件，官方限制不可按事件类型筛选），
 *   结果记入 data/cache.db 的 base_event_sub 表，失败静默并随既有轮询节奏重试。
 * 事件链路只做「安全接收 → 校验去重 → 映射到表」，刷新本身复用缓存层既有的防抖 + 指纹比对，
 * 因此重复或多余事件天然幂等；任何异常都静默返回 200，一致性由轮询兜底（REQ-002 / REQ-004）。
 */

const OPEN_BASE = "https://open.feishu.cn";

/** 记录变更事件 → 按 table_id 单表刷新；edit / 字段变更事件 → 全表刷新；其余事件忽略 */
const EVENT_TYPE_RECORD_CHANGED = "drive.file.bitable_record_changed_v1";
const EVENT_TYPE_ALL_TABLES = new Set(["drive.file.edit_v1", "drive.file.bitable_field_changed_v1"]);

// ---------- 事件体形状（只取分发真正依赖的字段，兼容新旧两种事件体形态） ----------

interface FeishuEventHeader {
  event_id?: string;
  event_type?: string;
  token?: string;
  app_id?: string;
}

interface FeishuEventPayload {
  /** url_validation 握手体（type + challenge + token 在顶层） */
  type?: string;
  challenge?: string;
  token?: string;
  /** 加密事件体外层：{ encrypt: "<base64 密文>" } */
  encrypt?: string;
  /** v2.0 事件体 */
  schema?: string;
  header?: FeishuEventHeader;
  event?: {
    file_token?: string;
    table_id?: string;
  };
}

// ---------- event_id 去重（进程内存，单进程部署；重启丢失由指纹比对的幂等性吸收） ----------

const DEDUP_MAX = 1000;

interface EventDedupState {
  seen: Set<string>;
  order: string[]; // 先进先出淘汰，防止 Set 无限增长
}

const globalForDedup = globalThis as unknown as { __workbenchEventDedup?: EventDedupState };

/** 返回 false 表示重复事件（已处理过） */
function markEventSeen(eventId: string): boolean {
  const state: EventDedupState = globalForDedup.__workbenchEventDedup ?? { seen: new Set(), order: [] };
  globalForDedup.__workbenchEventDedup = state;
  if (state.seen.has(eventId)) return false;
  state.seen.add(eventId);
  state.order.push(eventId);
  if (state.order.length > DEDUP_MAX) {
    const evicted = state.order.splice(0, state.order.length - DEDUP_MAX);
    for (const id of evicted) state.seen.delete(id);
  }
  return true;
}

// ---------- 常数时间比较（Verification Token 等秘密字段，防时序侧信道） ----------

/** 长度不同直接不等（不泄露长度差之外的时序信息），等长时用 crypto.timingSafeEqual */
function secretEquals(actual: string | undefined, expected: string): boolean {
  const a = Buffer.from(actual ?? "", "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------- 解密（飞书官方事件加密算法：AES-256-CBC，key 为 Encrypt Key 的 SHA256） ----------

function decryptEventPayload(encrypt: string, encryptKey: string): string {
  const key = crypto.createHash("sha256").update(encryptKey).digest();
  const cipher = Buffer.from(encrypt, "base64");
  const iv = cipher.subarray(0, 16);
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  // Node 的 autoPadding 即 PKCS7 去填充
  const plain = Buffer.concat([decipher.update(cipher.subarray(16)), decipher.final()]);
  return plain.toString("utf-8");
}

// ---------- 回调主流程 ----------

/**
 * 处理一条来自飞书事件回调的原始请求体（route 层只负责取 body 与回包）。
 * 返回值即 HTTP 响应（状态码 + JSON 体）；除 JSON 解析失败返回 400 外一律 200，
 * 让飞书不重试（校验失败/未知事件重试无意义），异常也静默为 200（REQ-002 异常边界）。
 */
export async function processFeishuEvent(raw: string): Promise<{ status: number; body: unknown }> {
  try {
    // 1. JSON 解析
    let payload: FeishuEventPayload;
    try {
      payload = JSON.parse(raw) as FeishuEventPayload;
    } catch {
      return { status: 400, body: { error: "请求体不是合法 JSON" } };
    }

    // 2. 按需解密（body 含 encrypt 字段时）
    if (typeof payload.encrypt === "string" && payload.encrypt) {
      const encryptKey = process.env.FEISHU_EVENT_ENCRYPT_KEY ?? "";
      if (!encryptKey) {
        console.warn("[feishu-events] 收到加密事件但未配置 FEISHU_EVENT_ENCRYPT_KEY，忽略");
        return { status: 200, body: { ok: true } };
      }
      try {
        payload = JSON.parse(decryptEventPayload(payload.encrypt, encryptKey)) as FeishuEventPayload;
      } catch {
        console.warn("[feishu-events] 事件解密失败（Encrypt Key 不匹配或密文损坏），忽略");
        return { status: 200, body: { ok: true } };
      }
    }

    // 3. challenge 握手：官方校验请求的 type 固定为 url_verification（2026-12-09 实测后台
    //    报「Challenge code 没有返回」即此前误写成 url_validation）；兼容保留旧拼法。
    //    Token 已配置且不匹配则 403；匹配或未配置时原样回显 challenge
    if (payload.type === "url_verification" || payload.type === "url_validation") {
      const expected = process.env.FEISHU_EVENT_VERIFICATION_TOKEN ?? "";
      if (expected && !secretEquals(payload.token, expected)) {
        return { status: 403, body: { error: "Verification Token 不匹配" } };
      }
      return { status: 200, body: { challenge: payload.challenge ?? "" } };
    }

    // 4. 业务事件身份校验：header.app_id 与 header.token 必须分别等于应用 ID 与 Verification Token；
    //    Token 未配置时拒绝处理任何业务事件（防伪造推送），仅记日志。
    const expectedToken = process.env.FEISHU_EVENT_VERIFICATION_TOKEN ?? "";
    const expectedAppId = process.env.FEISHU_APP_ID ?? "";
    const header = payload.header ?? {};
    if (!expectedToken) {
      console.warn("[feishu-events] 未配置 FEISHU_EVENT_VERIFICATION_TOKEN，拒绝处理业务事件");
      return { status: 200, body: { ok: true } };
    }
    if (!secretEquals(header.app_id, expectedAppId) || !secretEquals(header.token, expectedToken)) {
      console.warn(
        `[feishu-events] 事件身份校验不通过（app_id/token 不匹配），忽略：event_type=${header.event_type ?? "?"}`
      );
      return { status: 200, body: { ok: true } };
    }

    // 5. event_id 去重（重复推送直接 200）
    const eventId = header.event_id ?? "";
    if (eventId && !markEventSeen(eventId)) {
      return { status: 200, body: { ok: true } };
    }

    // 6. 分发（fire-and-forget，均立即 200）
    const eventType = header.event_type ?? "";
    const targetAppToken = getBaseAppToken();
    const fileToken = payload.event?.file_token ?? "";
    if (eventType === EVENT_TYPE_RECORD_CHANGED) {
      const tableId = payload.event?.table_id ?? "";
      if (fileToken !== targetAppToken) {
        // 非目标多维表格的事件，忽略（由该文件各自的消费者处理）
      } else if (tableId && isCachedTable(tableId)) {
        refreshTableSoon(tableId); // 3 秒防抖 + 整表指纹比对，天然幂等
      } else {
        console.log(`[feishu-events] 记录变更事件 table_id=${tableId || "?"} 不在快照 8 表内，忽略（轮询兜底）`);
      }
    } else if (EVENT_TYPE_ALL_TABLES.has(eventType)) {
      if (fileToken === targetAppToken) {
        refreshAllTablesSoon(); // edit / 字段变更影响面为全表，走全表防抖刷新
      }
    }
    // 其余事件类型一律忽略

    return { status: 200, body: { ok: true } };
  } catch (e) {
    // 兜底：任何异常都不影响服务与其他请求
    console.error("[feishu-events] 事件处理异常（已忽略）：", e instanceof Error ? e.message : e);
    return { status: 200, body: { ok: true } };
  }
}

// ---------- 文件订阅与状态记录（REQ-003） ----------

/** 把订阅结果写入 base_event_sub（单行表，id 恒为 1） */
function recordSubStatus(status: "success" | "failed", detail: string | null): void {
  getCacheDb()
    .prepare(
      `INSERT INTO base_event_sub (id, status, detail, subscribed_at)
       VALUES (1, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         detail = excluded.detail,
         subscribed_at = excluded.subscribed_at`
    )
    .run(status, detail);
}

/**
 * 确保《潮海-客户盘点》的事件订阅生效（由缓存层调度器每个 tick 调用）：
 * - 上次已 success 直接返回（订阅成功后飞书会持续推送，无需重复调用）；
 * - 否则（无记录 / 上次失败）调订阅接口并把结果记入 base_event_sub。
 * 整体静默：失败只写表与日志，不抛出、不告警、不阻塞调度（轮询兜底仍在）。
 */
export async function ensureEventSubscription(): Promise<void> {
  try {
    const row = getCacheDb()
      .prepare("SELECT status FROM base_event_sub WHERE id = 1")
      .get() as { status?: string } | undefined;
    if (row?.status === "success") return;

    const token = await getTenantAccessToken();
    const resp = await fetch(
      `${OPEN_BASE}/open-apis/drive/v1/files/${getBaseAppToken()}/subscribe?file_type=bitable`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({}),
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      }
    );
    const json = (await resp.json().catch(() => null)) as { code?: number; msg?: string } | null;
    if (resp.ok && json?.code === 0) {
      recordSubStatus("success", null);
      console.log("[feishu-events] 多维表格事件订阅成功");
    } else {
      recordSubStatus("failed", `HTTP ${resp.status}：${json?.msg ?? "未知错误"}`);
      console.warn(`[feishu-events] 事件订阅失败（HTTP ${resp.status}）：${json?.msg ?? "未知错误"}`);
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    try {
      recordSubStatus("failed", detail);
    } catch {
      // 连表都写不进（磁盘异常等）时只剩日志，不影响主流程
    }
    console.warn(`[feishu-events] 事件订阅异常（下轮调度重试）：${detail}`);
  }
}
