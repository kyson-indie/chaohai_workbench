import { NextResponse } from "next/server";
import { settleTracking, TRACKING_CONFIG, type DomainKey } from "@/lib/operations";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/operations/tracking/settle — 完成/暂挂/取消一条跟进。
 * body: { domain, recordId, status, result?, statusNote? }
 * 暂挂/取消按表格字段约定必须填状态说明。
 */
export async function POST(request: Request) {
  const user = getSessionUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  let body: {
    domain?: string;
    recordId?: string;
    status?: string;
    result?: string;
    statusNote?: string;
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
  const status = body.status as "完成" | "暂挂" | "取消" | undefined;
  if (status !== "完成" && status !== "暂挂" && status !== "取消") {
    return NextResponse.json({ error: "状态只能是 完成/暂挂/取消" }, { status: 400 });
  }
  if (status === "完成" && !body.result?.trim()) {
    return NextResponse.json({ error: "完成跟进需要填写成果" }, { status: 400 });
  }
  if ((status === "暂挂" || status === "取消") && !body.statusNote?.trim()) {
    return NextResponse.json({ error: "暂挂/取消需要填写状态说明" }, { status: 400 });
  }

  try {
    await settleTracking({
      userId: user.id,
      domain: body.domain as DomainKey,
      recordId: body.recordId,
      status,
      result: body.result?.trim() || undefined,
      statusNote: body.statusNote?.trim() || undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "更新跟进失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
