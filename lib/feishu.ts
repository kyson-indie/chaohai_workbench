/**
 * 飞书开放平台 OAuth（网页登录）封装。
 * 文档：https://open.feishu.cn/document/common-capabilities/sso/api/get-authorization-code
 * 使用新 OAuth 授权端点 passport.feishu.cn + authen/v2 换 token，authen/v1 取用户信息。
 */

const OPEN_BASE = "https://open.feishu.cn";
const AUTHORIZE_URL = "https://passport.feishu.cn/suite/passport/oauth/authorize";

export interface FeishuConfigError extends Error {
  code: "not_configured";
}

export function getFeishuEnv(): { appId: string; appSecret: string; redirectUri: string } {
  const appId = process.env.FEISHU_APP_ID ?? "";
  const appSecret = process.env.FEISHU_APP_SECRET ?? "";
  const baseUrl = (
    process.env.WORKBENCH_BASE_URL ?? "https://workbench.chaohai.ren"
  ).replace(/\/+$/, "");
  if (!appId || !appSecret) {
    const err = new Error("飞书应用凭证未配置（FEISHU_APP_ID / FEISHU_APP_SECRET）") as FeishuConfigError;
    err.code = "not_configured";
    throw err;
  }
  return { appId, appSecret, redirectUri: `${baseUrl}/api/auth/callback/feishu` };
}

/** 生成跳转飞书授权页的地址
 * scope 显式携带（OAuth scope 参数会把 token 权限缩减为仅列出的项，不传则默认全部已开通权限）：
 * - offline_access：下发 refresh_token（飞书官方要求：仅后台开通权限不够，授权链接必须显式声明）
 * - bitable:app：多维表格读写（运营板块以用户身份读写《潮海-客户盘点》）
 * 多个 scope 用空格分隔；URLSearchParams 会自动编码空格。
 */
export function buildAuthorizeUrl(state: string): string {
  const { appId, redirectUri } = getFeishuEnv();
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    scope: "offline_access bitable:app",
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export interface FeishuUserInfo {
  openId: string;
  unionId: string;
  name: string;
  avatarUrl: string | null;
  tenantKey: string;
}

/** 用户身份访问凭证（用于以登录用户身份读写多维表格） */
export interface FeishuUserToken {
  accessToken: string;
  /** 可能为 null：未申请 offline_access 时 v2 token 接口不返回刷新凭证 */
  refreshToken: string | null;
  /** Unix 毫秒时间戳：access_token 过期时间 */
  expiresAt: number;
}

/** 用授权码换 user_access_token，并取用户信息（含昵称、头像、租户） */
export async function exchangeCodeForUser(code: string): Promise<FeishuUserInfo & FeishuUserToken> {
  const { appId, appSecret, redirectUri } = getFeishuEnv();
  const tokenResp = await fetch(`${OPEN_BASE}/open-apis/authen/v2/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: appId,
      client_secret: appSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
    cache: "no-store",
  });
  const tokenJson = (await tokenResp.json()) as {
    code?: number;
    msg?: string;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
    if (!tokenResp.ok || !tokenJson.access_token) {
    throw new Error(
      `换取登录凭证失败：${tokenJson.error_description ?? tokenJson.msg ?? tokenJson.error ?? `HTTP ${tokenResp.status}`}`
    );
  }
  const accessToken: FeishuUserToken = {
    accessToken: tokenJson.access_token,
    // 未申请 offline_access 时 v2 token 接口不返回 refresh_token；此时仅短期有效，过期后需重新登录
    refreshToken: tokenJson.refresh_token ?? null,
    expiresAt: Date.now() + (tokenJson.expires_in ?? 7000) * 1000,
  };

  const infoResp = await fetch(`${OPEN_BASE}/open-apis/authen/v1/user_info`, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    cache: "no-store",
  });
  const infoJson = (await infoResp.json()) as {
    code?: number;
    msg?: string;
    data?: {
      open_id?: string;
      union_id?: string;
      name?: string;
      avatar_url?: string;
      tenant_key?: string;
    };
  };
  const d = infoJson.data ?? {};
  if (infoJson.code !== 0 || !d.union_id) {
    throw new Error(`获取用户信息失败：${infoJson.msg ?? `HTTP ${infoResp.status}`}`);
  }
  return {
    openId: d.open_id ?? "",
    unionId: d.union_id,
    name: d.name || "飞书用户",
    avatarUrl: d.avatar_url ?? null,
    tenantKey: d.tenant_key ?? "",
  ...accessToken,
};
}

/** 用 refresh_token 换新的 user_access_token（旧的随即失效） */
export async function refreshUserToken(refreshToken: string): Promise<FeishuUserToken> {
const { appId, appSecret } = getFeishuEnv();
const resp = await fetch(`${OPEN_BASE}/open-apis/authen/v2/oauth/token`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_id: appId,
    client_secret: appSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  }),
  cache: "no-store",
});
const json = (await resp.json()) as {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};
if (!resp.ok || !json.access_token || !json.refresh_token) {
  throw new Error(
    `刷新登录凭证失败：${json.error_description ?? json.error ?? `HTTP ${resp.status}`}`
  );
}
return {
  accessToken: json.access_token,
  refreshToken: json.refresh_token,
  expiresAt: Date.now() + (json.expires_in ?? 7000) * 1000,
};
}

/** 取应用（租户）身份的 tenant_access_token（事件订阅等应用身份调用使用；短期有效，随取随用） */
export async function getTenantAccessToken(): Promise<string> {
  const { appId, appSecret } = getFeishuEnv();
  const tokenResp = await fetch(`${OPEN_BASE}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    cache: "no-store",
    // 10 秒超时：该函数被缓存层调度 tick 等待，无超时会让飞书接口挂起时阻塞轮询兜底
    signal: AbortSignal.timeout(10_000),
  });
  const tokenJson = (await tokenResp.json()) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
  };
  if (!tokenJson.tenant_access_token) {
    throw new Error(`获取应用凭证失败：${tokenJson.msg ?? `HTTP ${tokenResp.status}`}`);
  }
  return tokenJson.tenant_access_token;
}

/** 取应用所属企业（租户）的 tenant_key，用于“仅本企业成员可登录”校验 */
export async function getAppTenantKey(): Promise<string> {
  const tenantAccessToken = await getTenantAccessToken();
  const tenantResp = await fetch(`${OPEN_BASE}/open-apis/tenant/v2/tenant/query`, {
    headers: { Authorization: `Bearer ${tenantAccessToken}` },
    cache: "no-store",
  });
  const tenantJson = (await tenantResp.json()) as {
    code?: number;
    msg?: string;
    data?: { tenant?: { tenant_key?: string } };
  };
  const key = tenantJson.data?.tenant?.tenant_key;
  if (tenantJson.code !== 0 || !key) {
    throw new Error(`获取企业信息失败：${tenantJson.msg ?? `HTTP ${tenantResp.status}`}`);
  }
  return key;
}
