"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useResumeRefresh } from "@/lib/use-resume-refresh";

interface TrackingItem {
  domain: string;
  domainLabel: string;
  recordId: string;
  plan: string | null;
  dueDate: string | null;
  ownerName: string | null;
  status: string | null;
  customerName: string | null;
}

interface TodoResp {
  items: TrackingItem[];
  todayDue: number;
  overdue: number;
  unscheduled: number;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "未排期";
  return iso.slice(0, 10);
}

function isOverdue(iso: string | null): boolean {
  if (!iso) return false;
  return iso.slice(0, 10) < new Date().toISOString().slice(0, 10);
}

/** 运营首页：我的待办（四域合并，负责人=当前登录人且未完成） */
export default function OperationsTodoPage() {
  const [data, setData] = useState<TodoResp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "overdue" | "today" | "unscheduled">("all");
  // 上次拿到的缓存层 revision 号：resume 重读时带上，数据未变化服务端返回轻量响应
  const revRef = useRef(0);

  /** 读取数据（打开与每次 resume 都调用；走缓存层快照，毫秒级返回） */
  const load = useCallback(() => {
    fetch(`/api/operations/todo?rev=${revRef.current}`)
      .then(async (res) => {
        // 容错：网关超时会吐 HTML 错误页，res.json() 解析会抛「The string did not match…」
        const text = await res.text();
        let json: TodoResp & { revision?: number; unchanged?: boolean; error?: string };
        try {
          json = JSON.parse(text) as TodoResp & { revision?: number; unchanged?: boolean; error?: string };
        } catch {
          throw new Error(
            res.status === 504 || !res.ok
              ? "请求超时或网关错误（页面 60 秒内没等到数据），请稍候刷新重试"
              : "响应格式异常，请刷新重试"
          );
        }
        if (!res.ok) throw new Error(json.error ?? "读取失败");
        if (json.unchanged) return; // 数据没变，保留当前页面
        revRef.current = json.revision ?? revRef.current;
        setData(json);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "读取失败"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  // 页面 resume（切回标签页/手机切回应用/浏览器后退恢复）触发一次重新读取，保证实时
  useResumeRefresh(load);

  if (error) {
    return (
      <div className="mx-auto max-w-6xl px-3 py-6 md:px-8">
        <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">
          {error}
          <p className="mt-1 text-xs text-red-400 dark:text-red-500">常见原因：尚未重新登录（需要重新授权以获得表格访问权限）</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return <div className="mx-auto max-w-6xl px-8 py-6 text-sm text-gray-400 dark:text-gray-500">加载中…</div>;
  }

  const today = new Date().toISOString().slice(0, 10);
  const items = data.items.filter((t) => {
    if (filter === "overdue") return t.dueDate && t.dueDate.slice(0, 10) < today;
    if (filter === "today") return t.dueDate?.slice(0, 10) === today;
    if (filter === "unscheduled") return !t.dueDate;
    return true;
  });

  return (
    <div className="mx-auto max-w-6xl px-8 py-6">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-200">我的待办</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          来自《潮海-客户盘点》四张跟进表：负责人是我且未完成的计划，按预计完成排序
        </p>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {(
          [
            ["all", `全部 ${data.items.length}`],
            ["overdue", `已超期 ${data.overdue}`],
            ["today", `今日到期 ${data.todayDue}`],
            ["unscheduled", `无排期 ${data.unscheduled}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`h-8 rounded-full px-4 text-sm transition ${
              filter === key
                ? "bg-[#3370ff] text-white"
                : "bg-white text-gray-600 border border-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700 dark:hover:bg-gray-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="-mx-2 overflow-x-auto rounded-xl border border-gray-200 bg-white px-2 dark:border-gray-700 dark:bg-gray-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-400">
              <th className="px-4 py-3 font-medium">客户</th>
              <th className="px-4 py-3 font-medium">类型</th>
              <th className="px-4 py-3 font-medium">计划内容</th>
              <th className="px-4 py-3 font-medium">预计完成</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-gray-400 dark:text-gray-500">
                  当前筛选条件下没有待办 🎉
                </td>
              </tr>
            )}
            {items.map((t) => (
              <tr key={`${t.domain}-${t.recordId}`} className="whitespace-nowrap border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-700 dark:hover:bg-gray-800/60">
                <td className="px-4 py-3 text-gray-800 dark:text-gray-200">{t.customerName ?? "—"}</td>
                <td className="px-4 py-3">
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">{t.domainLabel}</span>
                </td>
                <td className="max-w-md truncate px-4 py-3 text-gray-700 dark:text-gray-300">{t.plan ?? "—"}</td>
                <td className="px-4 py-3">
                  {isOverdue(t.dueDate) ? (
                    <span className="font-medium text-red-600 dark:text-red-400">{fmtDate(t.dueDate)}（超期）</span>
                  ) : (
                    <span className={t.dueDate ? "text-gray-700 dark:text-gray-300" : "text-amber-600 dark:text-amber-400"}>{fmtDate(t.dueDate)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
        完成跟进、新建跟进请在客户详情页操作：
        <Link href="/home/operations/customers" className="text-[#3370ff] hover:underline dark:text-[#5c8bff]">
          进入客户列表 →
        </Link>
      </p>
    </div>
  );
}
