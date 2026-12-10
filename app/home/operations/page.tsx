"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useResumeRefresh } from "@/lib/use-resume-refresh";
import CustomerListSection from "./customer-list-section";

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

/** 续约提醒条目（合同 3 个月内到期；展示态，处理时才写入多维表格） */
interface RenewalReminder {
  customerRecordId: string;
  customerName: string;
  customerShort: string | null;
  csmName: string | null;
  expiryDate: string;
  daysLeft: number;
}

interface TodoResp {
  items: TrackingItem[];
  renewals: RenewalReminder[];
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

/** 待办行的内联操作面板：填写跟进（保存计划）/ 完成需填成果；暂挂、取消需填状态说明 */
function TodoActionPanel({
  item,
  onDone,
}: {
  item: TrackingItem;
  onDone: (msg: string) => void;
}) {
  const [plan, setPlan] = useState(item.plan ?? "");
  const [dueDate, setDueDate] = useState(item.dueDate?.slice(0, 10) ?? "");
  const [result, setResult] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function post(url: string, body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error ?? "操作失败");
      onDone(okMsg);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "h-8 w-full rounded-lg border border-gray-200 px-2 text-sm outline-none transition focus:border-[#3370ff] dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200";
  const labelCls = "mb-1 block text-xs text-gray-500 dark:text-gray-400";
  const btnCls =
    "h-8 rounded-lg bg-[#3370ff] px-3 text-sm text-white transition hover:bg-[#2b5fe3] disabled:opacity-50";

  return (
    <div className="w-full max-w-2xl space-y-3 rounded-lg bg-gray-50 px-4 py-3 dark:bg-gray-900/60">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>计划内容（跟进内容）</label>
          <input value={plan} onChange={(e) => setPlan(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>预计完成日期</label>
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>成果（完成时必填）</label>
          <input
            value={result}
            onChange={(e) => setResult(e.target.value)}
            placeholder="做了什么、结果如何"
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>状态说明（暂挂/取消时必填）</label>
          <input
            value={statusNote}
            onChange={(e) => setStatusNote(e.target.value)}
            placeholder="为什么暂挂或取消"
            className={inputCls}
          />
        </div>
      </div>
      {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy}
          onClick={() => post("/api/operations/tracking/update", { domain: item.domain, recordId: item.recordId, plan, dueDate }, "跟进已保存")}
          className={btnCls}
        >
          保存跟进
        </button>
        <button
          disabled={busy}
          onClick={() => post("/api/operations/tracking/settle", { domain: item.domain, recordId: item.recordId, status: "完成", result }, "已完成，辛苦啦 🎉")}
          className={btnCls}
        >
          标记完成
        </button>
        <button
          disabled={busy}
          onClick={() => post("/api/operations/tracking/settle", { domain: item.domain, recordId: item.recordId, status: "暂挂", statusNote }, "已暂挂")}
          className="h-8 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 transition hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          暂挂
        </button>
        <button
          disabled={busy}
          onClick={() => post("/api/operations/tracking/settle", { domain: item.domain, recordId: item.recordId, status: "取消", statusNote }, "已取消")}
          className="h-8 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 transition hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          取消
        </button>
      </div>
    </div>
  );
}

/** 续约提醒的填写面板（需求规则 3）：提交即在多维表格 1.1目标 创建
 * 「跟进续约」服务目标（可同时带首条跟进）；写入成功后提醒条目消失，
 * 待办列表由表格中的真实数据承接（规则 4 的同一条链路） */
function RenewalActionPanel({
  item,
  onDone,
}: {
  item: RenewalReminder;
  onDone: (msg: string) => void;
}) {
  const [description, setDescription] = useState(`客户合同 ${item.expiryDate} 到期，推进续约`);
  const [dueDate, setDueDate] = useState(item.expiryDate);
  const [plan, setPlan] = useState("");
  const [planDue, setPlanDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const inputCls =
    "h-8 w-full rounded-lg border border-gray-200 px-2 text-sm outline-none transition focus:border-[#3370ff] dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200";
  const labelCls = "mb-1 block text-xs text-gray-500 dark:text-gray-400";
  const btnCls =
    "h-8 rounded-lg bg-[#3370ff] px-3 text-sm text-white transition hover:bg-[#2b5fe3] disabled:opacity-50";

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      if (!description.trim()) throw new Error("目标说明不能为空");
      if (!dueDate) throw new Error("目标预计完成日期不能为空");
      const body: Record<string, unknown> = {
        domain: "target",
        type: "跟进续约",
        customerRecordId: item.customerRecordId,
        description,
        dueDate,
      };
      if (plan.trim()) {
        if (!planDue) throw new Error("填写了首条跟进计划时，需同时选择跟进日期");
        body.firstTracking = { plan, dueDate: planDue };
      }
      const res = await fetch("/api/operations/item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? "保存失败");
      onDone("续约目标已写入多维表格，本提醒已消除");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-2xl space-y-3 rounded-lg bg-amber-50/60 px-4 py-3 dark:bg-amber-950/20">
      <p className="text-xs text-amber-600 dark:text-amber-400">
        提交后写入《潮海-客户盘点》1.1目标（类型：跟进续约，关联当前客户）；未提交前该提醒仅在待办列表展示，不写表格
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>目标说明</label>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>目标预计完成</label>
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>首条跟进计划（选填，填写后同时创建跟进）</label>
          <input
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            placeholder="如：联系客户确认续约意向"
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>跟进日期（填了计划时必填）</label>
          <input type="date" value={planDue} onChange={(e) => setPlanDue(e.target.value)} className={inputCls} />
        </div>
      </div>
      {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={submit} className={btnCls}>
          写入续约目标
        </button>
      </div>
    </div>
  );
}

/** 距到期天数的展示文案 */
function renewalDaysText(daysLeft: number): string {
  if (daysLeft < 0) return `（已到期 ${-daysLeft} 天）`;
  if (daysLeft === 0) return "（今天到期）";
  return `（还有 ${daysLeft} 天）`;
}

/** 运营首页：我的待办（上）+ 全部客户列表（下），待办可直接在列表内填写跟进 / 完成 */
export default function OperationsTodoPage() {
  const [data, setData] = useState<TodoResp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "overdue" | "today" | "unscheduled" | "renewal">("all");
  // 当前展开内联操作面板的待办（domain-recordId）
  const [openKey, setOpenKey] = useState<string | null>(null);
  // 待办操作成功提示 & 客户列表联动刷新计数
  const [toast, setToast] = useState<string | null>(null);
  const [customerRefreshKey, setCustomerRefreshKey] = useState(0);

  /** 读取数据（打开与每次 resume 都调用；走缓存层快照，毫秒级返回） */
  const load = useCallback(() => {
    fetch(`/api/operations/todo?rev=0`)
      .then(async (res) => {
        // 容错：网关超时会吐 HTML 错误页，res.json() 解析会抛「The string did not match…」
        const text = await res.text();
        let json: TodoResp & { revision?: number; error?: string };
        try {
          json = JSON.parse(text) as TodoResp & { revision?: number; error?: string };
        } catch {
          throw new Error(
            res.status === 504 || !res.ok
              ? "请求超时或网关错误（页面 60 秒内没等到数据），请稍候刷新重试"
              : "响应格式异常，请刷新重试"
          );
        }
        if (!res.ok) throw new Error(json.error ?? "读取失败");
        setData(json);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "读取失败"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  // 页面 resume（切回标签页/手机切回应用/浏览器后退恢复）触发一次重新读取，保证实时
  useResumeRefresh(load);

  /** 待办操作成功后：收起面板、提示、并刷新待办与客户两个列表 */
  const handleActionDone = useCallback(
    (msg: string) => {
      setOpenKey(null);
      setToast(msg);
      load();
      setCustomerRefreshKey((k) => k + 1);
      // 写入多维表格后快照有 3 秒防抖刷新，稍后再读一次，让新目标/跟进/提醒消失及时呈现
      setTimeout(load, 5000);
      setTimeout(() => setToast(null), 3000);
    },
    [load]
  );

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
  // 续约提醒条目：默认跟在「全部」里置顶展示，也可单独筛出
  const showRenewals = filter === "all" || filter === "renewal";

  return (
    <div className="mx-auto max-w-6xl px-8 py-6">
      {/* 我的待办（上方） */}
      <section>
        <div className="mb-5 flex flex-wrap items-center gap-x-3">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-200">我的待办</h1>
          {toast && (
            <span className="rounded-full bg-green-50 px-3 py-1 text-xs text-green-600 dark:bg-green-950/60 dark:text-green-400">
              {toast}
            </span>
          )}
        </div>
        <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
          来自《潮海-客户盘点》四张跟进表：负责人是我且未完成的计划，按预计完成排序；合同 3 个月内到期的客户以「续约提醒」条目置顶，点击「处理」可在本页直接填写跟进或标记完成
        </p>

        <div className="mb-4 flex flex-wrap gap-2">
          {(
            [
              ["all", `全部 ${data.items.length + data.renewals.length}`],
              ["renewal", `续约提醒 ${data.renewals.length}`],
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
                <th className="px-4 py-3 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && !(showRenewals && data.renewals.length > 0) && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-400 dark:text-gray-500">
                    当前筛选条件下没有待办 🎉
                  </td>
                </tr>
              )}
              {showRenewals &&
                  data.renewals.map((r) => {
                    const key = `renewal-${r.customerRecordId}`;
                    return (
                      <Fragment key={key}>
                        <tr className="whitespace-nowrap border-b border-gray-50 bg-amber-50/40 transition hover:bg-amber-50/60 dark:border-gray-700 dark:bg-amber-950/20 dark:hover:bg-amber-950/30">
                          <td className="px-4 py-3 text-gray-800 dark:text-gray-200">{r.customerShort ?? r.customerName}</td>
                          <td className="px-4 py-3">
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">续约提醒</span>
                          </td>
                          <td className="max-w-md truncate px-4 py-3 text-gray-700 dark:text-gray-300">
                            合同 {r.expiryDate} 到期{renewalDaysText(r.daysLeft)}，请跟进续约
                          </td>
                          <td className="px-4 py-3">
                            {r.daysLeft < 0 ? (
                              <span className="font-medium text-red-600 dark:text-red-400">{r.expiryDate}（已到期）</span>
                            ) : (
                              <span
                                className={
                                  r.daysLeft <= 30
                                    ? "font-medium text-amber-600 dark:text-amber-400"
                                    : "text-gray-700 dark:text-gray-300"
                                }
                              >
                                {r.expiryDate}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() => setOpenKey(openKey === key ? null : key)}
                              className="h-7 rounded-lg bg-[#3370ff] px-3 text-xs text-white transition hover:bg-[#2b5fe3]"
                            >
                              {openKey === key ? "收起" : "处理"}
                            </button>
                          </td>
                        </tr>
                        {openKey === key && (
                          <tr className="border-b border-gray-50 dark:border-gray-700">
                            <td colSpan={5} className="px-4 py-3">
                              <RenewalActionPanel item={r} onDone={handleActionDone} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                {items.map((t) => {
                const key = `${t.domain}-${t.recordId}`;
                return (
                  <Fragment key={key}>
                    <tr className="whitespace-nowrap border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-700 dark:hover:bg-gray-800/60">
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
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setOpenKey(openKey === key ? null : key)}
                          className="h-7 rounded-lg bg-[#3370ff] px-3 text-xs text-white transition hover:bg-[#2b5fe3]"
                        >
                          {openKey === key ? "收起" : "处理"}
                        </button>
                      </td>
                    </tr>
                    {openKey === key && (
                      <tr className="border-b border-gray-50 dark:border-gray-700">
                        <td colSpan={5} className="px-4 py-3">
                          <TodoActionPanel item={t} onDone={handleActionDone} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
          新建跟进、更完整的编辑请在客户详情页操作：
          <Link href="/home/operations/customers" className="text-[#3370ff] hover:underline dark:text-[#5c8bff]">
            进入客户列表 →
          </Link>
        </p>
      </section>

      <div className="my-8 border-t border-gray-100 dark:border-gray-800" />

      {/* 全部客户（下方） */}
      <CustomerListSection refreshKey={customerRefreshKey} />
    </div>
  );
}
