import { NextResponse } from "next/server";
import { myTodoList, startCacheWarmup } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** GET /api/operations/todo — 我的待办（当前登录人，四域合并） */
export async function GET() {
  // 进程级单例：首个请求到达时启动后台预热（每 60s 刷新五张表缓存），
  // 之后用户进入页面时缓存必然是热的——首屏不再等飞书 API 冷查。
  startCacheWarmup();
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const data = await myTodoList(user.id);
    return NextResponse.json(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "读取待办失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
