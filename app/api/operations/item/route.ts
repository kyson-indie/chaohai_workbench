import { NextRequest, NextResponse } from "next/server";
import { createItem, ITEM_CONFIG, type ItemDomainKey } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** POST /api/operations/item — 新建事项（目标/风险/机会），写回多维表格事项表 */
export async function POST(req: NextRequest) {
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求解析失败" }, { status: 400 });
  }
  try {
    return await handle(user.id, body);
  } catch (e) {
    // 业务错误（如 BaseApiError 1254074 参数错误）原样透出，不再吞成「请求解析失败」
    const msg = e instanceof Error ? e.message : "保存失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

async function handle(userId: number, body: Record<string, unknown>): Promise<NextResponse> {
  const domain = String(body.domain ?? "");
  const customerRecordId = String(body.customerRecordId ?? "");
  const type = String(body.type ?? "").trim();
  const description = String(body.description ?? "").trim();
  const dueDate = String(body.dueDate ?? "");
  const level = body.level ? String(body.level) : undefined;

  if (!(domain in ITEM_CONFIG)) {
    return NextResponse.json({ error: "无效的域（仅支持目标/风险/机会）" }, { status: 400 });
  }
  if (!customerRecordId) return NextResponse.json({ error: "缺少客户" }, { status: 400 });
  if (!type) return NextResponse.json({ error: "类型不能为空" }, { status: 400 });
  if (!description) return NextResponse.json({ error: "说明不能为空" }, { status: 400 });
  if (!dueDate) return NextResponse.json({ error: "预计完成日期不能为空" }, { status: 400 });

  const ft = body.firstTracking as { plan?: unknown; dueDate?: unknown; note?: unknown } | undefined;
  const firstTracking = ft && String(ft.plan ?? "").trim() && String(ft.dueDate ?? "")
    ? {
        plan: String(ft.plan),
        dueDate: String(ft.dueDate),
        note: ft.note ? String(ft.note) : undefined,
      }
    : undefined;

  const result = await createItem({
    userId,
    domain: domain as ItemDomainKey,
    customerRecordId,
    type,
    description,
    dueDate,
    level,
    firstTracking,
  });
  return NextResponse.json(result);
}
