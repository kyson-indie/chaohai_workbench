import { NextResponse } from "next/server";
import { processFeishuEvent } from "@/lib/feishu-events";

export const dynamic = "force-dynamic";

/**
 * POST /api/feishu/events — 飞书云文档事件回调入口（无会话鉴权，飞书服务器直连）。
 * 安全由 lib/feishu-events.ts 内的 Verification Token 校验、app_id 与 file_token 白名单、
 * Encrypt Key 解密共同保证；本路由只做「取原始 body → 交给处理模块 → 回包」的薄转发。
 * 处理规则（challenge 握手 / 解密 / 去重 / 分发到缓存层刷新）见 lib/feishu-events.ts。
 */
export async function POST(request: Request) {
  const raw = await request.text();
  const { status, body } = await processFeishuEvent(raw);
  return NextResponse.json(body, { status });
}
