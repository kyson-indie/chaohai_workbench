import { NextResponse } from "next/server";
import { cacheGlobalRevision, startCacheScheduler, triggerOpenConsistencyCheck } from "@/lib/cache-layer";
import { myTodoList } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** GET /api/operations/todo — 我的待办（当前登录人，四域合并，从缓存层快照读）。
 * ?rev=N：前端 resume 重读时带上上次拿到的缓存层 revision，数据未变化返回轻量 { unchanged: true }。 */
export async function GET(request: Request) {
  // 进程级单例：首个请求到达时启动缓存层调度（启动即全量构建 + 差异化轮询）
  startCacheScheduler();
  // 打开工作台即触发后台一致性校验（60 秒节流，fire-and-forget 不阻塞本次响应）
  triggerOpenConsistencyCheck();
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const data = await myTodoList(user.id);
    const revision = cacheGlobalRevision();
    const clientRev = Number(new URL(request.url).searchParams.get("rev") ?? "0");
    if (clientRev > 0 && clientRev === revision) {
      return NextResponse.json({ unchanged: true, revision });
    }
    return NextResponse.json({ ...data, revision });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "读取待办失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
