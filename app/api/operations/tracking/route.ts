import { NextResponse } from "next/server";
import { createTracking, TRACKING_CONFIG, type DomainKey } from "@/lib/operations";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/operations/tracking — 新建跟进计划。
 * body: { domain, itemRecordId, plan, dueDate, note?, ownerMe? }
 * 负责人默认当前登录人（不勾选则空，由表格公式回落 CSM）。
 */
export async function POST(request: Request) {
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  let body: {
    domain?: string;
    itemRecordId?: string;
    plan?: string;
    dueDate?: string;
    note?: string;
    ownerMe?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求解析失败" }, { status: 400 });
  }

  if (!body.domain || !(body.domain in TRACKING_CONFIG)) {
    return NextResponse.json({ error: "业务域参数不正确" }, { status: 400 });
  }
  if (!body.itemRecordId) {
    return NextResponse.json({ error: "缺少关联事项，无法写入表格" }, { status: 400 });
  }
  if (!body.plan?.trim()) {
    return NextResponse.json({ error: "计划内容不能为空" }, { status: 400 });
  }
  if (!body.dueDate) {
    return NextResponse.json({ error: "预计完成日期不能为空" }, { status: 400 });
  }

  // 负责人默认当前登录人：users 表取飞书 open_id（写人员字段用）
  let ownerOpenId: string | null = null;
  if (body.ownerMe !== false) {
    const db = getDb();
    const row = db
      .prepare("SELECT feishu_open_id FROM users WHERE id = ?")
      .get(user.id) as { feishu_open_id?: string | null } | undefined;
    ownerOpenId = row?.feishu_open_id ?? null;
  }

  try {
    const recordId = await createTracking({
      userId: user.id,
      domain: body.domain as DomainKey,
      itemRecordId: body.itemRecordId,
      plan: body.plan.trim(),
      dueDate: body.dueDate,
      ownerOpenId,
      note: body.note?.trim() || undefined,
    });
    return NextResponse.json({ recordId });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "新建跟进失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
