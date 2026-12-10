"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useResumeRefresh } from "@/lib/use-resume-refresh";

interface CustomerCard {
  recordId: string;
  customerName: string;
  customerShort: string | null;
  csmName: string | null;
  consultantName: string | null;
  arrRange: string | null;
  overallStatus: string | null;
  lastFollowDays: string | null;
  updatedAt: string | null;
}

/** 整体状态 → 徽标颜色（红绿灯） */
function statusBadge(status: string | null): string {
  if (!status) return "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300";
  if (status.includes("红")) return "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400";
  if (status.includes("黄")) return "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400";
  if (status.includes("绿")) return "bg-green-50 text-green-600 dark:bg-green-950/60 dark:text-green-400";
  return "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300";
}

/**
 * 全部客户列表（读《潮海-客户盘点 · 客户首页》主档）。
 * 供「客户列表」独立路由和运营主页（待办下方）复用。
 * refreshKey 变化时立即重读一次（供待办操作完成后联动刷新）。
 */
export default function CustomerListSection({ refreshKey = 0 }: { refreshKey?: number }) {
  const [customers, setCustomers] = useState<CustomerCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // 三档筛选（需求 7205584241）：mine=我作为 CSM（默认档）/ expanded=任何角色字段含我 / admin=白名单全量
  const [tier, setTier] = useState<"mine" | "expanded" | "admin">("mine");
  // 上次拿到的缓存层 revision 号：resume 重读时带上，数据未变化服务端返回轻量响应
  const revRef = useRef(0);

  /** 读取数据（打开与每次 resume 都调用；走缓存层快照，毫秒级返回） */
  const load = useCallback(() => {
    fetch(`/api/operations/customers?rev=${revRef.current}&tier=${tier}`)
      .then(async (res) => {
        // 容错：网关超时吐 HTML 错误页时 res.json() 会抛解析异常，转成可读提示
        const text = await res.text();
        let json: { customers?: CustomerCard[]; revision?: number; unchanged?: boolean; error?: string };
        try {
          json = JSON.parse(text) as {
            customers?: CustomerCard[];
            revision?: number;
            unchanged?: boolean;
            error?: string;
          };
        } catch {
          throw new Error(
            res.status === 504 || !res.ok
              ? "请求超时或网关错误，请稍候刷新重试"
              : "响应格式异常，请刷新重试"
          );
        }
        if (!res.ok) throw new Error(json.error ?? "读取失败");
        if (json.unchanged) return; // 数据没变，保留当前页面
        if (!json.customers) throw new Error("读取失败");
        revRef.current = json.revision ?? revRef.current;
        setCustomers(json.customers);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "读取失败"));
  }, [tier]);

  useEffect(() => {
    load();
  }, [load]);
  // 切换档位时强制全量重读：rev 归零绕过「数据未变化」轻量响应，保证拿到新档位列表
  const changeTier = useCallback((next: "mine" | "expanded" | "admin") => {
    revRef.current = 0;
  setTier(next);
  }, []);
  // refreshKey 变化（如待办里完成了跟进）时立即重读
useEffect(() => {
  if (refreshKey > 0) load();
    }, [refreshKey, load]);
    // 页面 resume（切回标签页/手机切回应用/浏览器后退恢复）触发一次重新读取，保证实时
    useResumeRefresh(load);

if (error) {
    return (
      <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">
        客户列表读取失败：{error}
      </div>
    );
  }
  if (!customers) {
    return <div className="text-sm text-gray-400 dark:text-gray-500">客户列表加载中…</div>;
  }

  const list = customers.filter((c) => {
    if (query && !`${c.customerName}${c.customerShort ?? ""}`.includes(query)) return false;
    return true;
    });

  return (
    <section>
      <div className="mb-5">
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-200">全部客户</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          来自《潮海-客户盘点 · 客户首页》，点击客户进入详情与跟进操作
        </p>
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索客户名称…"
          className="h-9 w-full rounded-lg border border-gray-200 px-3 text-sm outline-none transition focus:border-[#3370ff] sm:w-64 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
        />
        {/* 三档筛选（需求 7205584241）：默认档只看我作为 CSM 的客户；展开档含任何角色字段有我的客户；管理档为有权限的全部客户 */}
          <select
          value={tier}
          onChange={(e) => changeTier(e.target.value as "mine" | "expanded" | "admin")}
        className="h-9 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          aria-label="客户范围档位"
          >
            <option value="mine">我负责的客户（默认）</option>
              <option value="expanded">与我相关的客户</option>
            <option value="admin">全部有权限的客户</option>
          </select>
      </div>

      <div className="-mx-2 overflow-x-auto rounded-xl border border-gray-200 bg-white px-2 dark:border-gray-700 dark:bg-gray-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-400">
              <th className="px-4 py-3 font-medium">客户全称</th>
              <th className="px-4 py-3 font-medium">CSM</th>
              <th className="px-4 py-3 font-medium">实施</th>
              <th className="px-4 py-3 font-medium">ARR 区间</th>
              <th className="px-4 py-3 font-medium">整体状态</th>
              <th className="px-4 py-3 font-medium">最新跟进(天)</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-400 dark:text-gray-500">
                  没有匹配的客户（也可能当前账号对表格无权限，或需重新登录授权）
                </td>
              </tr>
            )}
            {list.map((c) => (
              <tr key={c.recordId} className="whitespace-nowrap border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-700 dark:hover:bg-gray-800/60">
                <td className="px-4 py-3">
                  <Link href={`/home/operations/customers/${c.recordId}`} className="font-medium text-[#3370ff] hover:underline dark:text-[#5c8bff]">
                    {c.customerName}
                  </Link>
                </td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{c.csmName ?? "—"}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{c.consultantName ?? "—"}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{c.arrRange ?? "—"}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${statusBadge(c.overallStatus)}`}>
                    {c.overallStatus ?? "—"}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{c.lastFollowDays ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
