import { NextResponse } from "next/server";
import { cacheGlobalRevision, startCacheScheduler, triggerOpenConsistencyCheck } from "@/lib/cache-layer";
import { customerDetail, customerList, type CustomerTier } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** GET /api/operations/customers — 客户列表（客户首页主档，从缓存层快照读）。
 * ?rev=N：前端 resume 重读时带上上次拿到的缓存层 revision，数据未变化返回轻量 { unchanged: true }。 */
export async function GET(request: Request) {
  startCacheScheduler();
  triggerOpenConsistencyCheck();
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    // 三档筛选（需求 7205584241）：mine=我作为 CSM（默认）/ expanded=任何角色字段含我 / admin=白名单全量
    const tierParam = new URL(request.url).searchParams.get("tier") ?? "mine";
    const tier: CustomerTier = tierParam === "expanded" || tierParam === "admin" ? tierParam : "mine";
    const customers = await customerList(user.id, tier);
        const revision = cacheGlobalRevision();
        const clientRev = Number(new URL(request.url).searchParams.get("rev") ?? "0");
        if (clientRev > 0 && clientRev === revision) {
      return NextResponse.json({ unchanged: true, revision });
    }
    return NextResponse.json({ customers, revision });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "读取客户列表失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/** POST /api/operations/customers — 不支持：客户主档在多维表格维护，工作台不新建客户 */
export async function POST() {
  return NextResponse.json({ error: "客户主档请在多维表格《潮海-客户盘点》维护" }, { status: 405 });
}

/** 详情也走本文件（query 传 record_id 便于前端一次性拉取） */
export async function PUT(request: Request) {
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { recordId } = (await request.json()) as { recordId?: string };
  if (!recordId) return NextResponse.json({ error: "缺少客户 recordId" }, { status: 400 });
  try {
    const detail = await customerDetail(user.id, recordId);
    if (!detail) return NextResponse.json({ error: "客户不存在或无权限" }, { status: 404 });
    return NextResponse.json(detail);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "读取客户详情失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
