import { NextResponse } from "next/server";
import { TRACKING_CONFIG, updateTracking, type DomainKey } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/operations/tracking/update — 编辑跟进记录。
 * body: { domain, recordId, plan, dueDate, note?, result? }
 * 只改计划内容/预计完成/计划说明/成果，不改状态；保存后飞书记录的
 * last_modified_time 自动更新（详情页展示「最新修改时间」）。
 */
export async function POST(request: Request) {
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  let body: {
    domain?: string;
    recordId?: string;
    plan?: string;
    dueDate?: string;
    note?: string;
    result?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求解析失败" }, { status: 400 });
  }

  if (!body.domain || !(body.domain in TRACKING_CONFIG)) {
    return NextResponse.json({ error: "业务域参数不正确" }, { status: 400 });
  }
  if (!body.recordId) {
    return NextResponse.json({ error: "缺少跟进记录" }, { status: 400 });
  }
  if (!body.plan?.trim()) {
    return NextResponse.json({ error: "计划内容不能为空" }, { status: 400 });
  }
  if (!body.dueDate) {
    return NextResponse.json({ error: "预计完成日期不能为空" }, { status: 400 });
  }

  try {
    await updateTracking({
      userId: user.id,
      domain: body.domain as DomainKey,
      recordId: body.recordId,
      plan: body.plan.trim(),
      dueDate: body.dueDate,
      note: body.note?.trim(),
      result: body.result?.trim(),
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "编辑跟进失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
