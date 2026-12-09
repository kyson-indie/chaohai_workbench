"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useResumeRefresh } from "@/lib/use-resume-refresh";

interface TrackingItem {
  domain: string;
  domainLabel: string;
  recordId: string;
  plan: string | null;
  dueDate: string | null;
  ownerName: string | null;
  status: string | null;
  result: string | null;
  customerName: string | null;
  itemRecordId?: string | null;
/** 记录最新修改时间（飞书自动字段，ISO；编辑保存后即时变化） */
    lastModifiedAt?: string | null;
  }

interface DetailResp {
  customer: {
    recordId: string;
    customerName: string;
    customerShort: string | null;
    csmName: string | null;
    consultantName: string | null;
    arrRange: string | null;
    overallStatus: string | null;
    lastFollowDays: string | null;
    archiveDocUrl: string | null;
    updatedAt: string | null;
  };
  domains: Record<string, TrackingItem[]>;
  extraFields: { label: string; value: string | null }[];
  /** 三域事项分组（按服务单 record_id 关联；写入即时可见） */
  items?: Record<string, DomainItemGroup[]>;
}

interface DomainItemGroup {
  recordId: string;
  type: string | null;
  description: string | null;
  status: string | null;
  dueDate: string | null;
  level: string | null;
  trackings: TrackingItem[];
}

/** 事项域 key → 页签标签（与后端 TRACKING_CONFIG 一致） */
const DOMAIN_TABS = [
  { key: "target", label: "服务目标" },
  { key: "risk", label: "风险" },
  { key: "opportunity", label: "机会" },
  { key: "presales", label: "售前跟进" },
] as const;

/** 事项（目标/风险/机会）类型选项与字段名——与后端 ITEM_CONFIG 一致（实测 2026-12-08） */
const ITEM_META: Record<string, { label: string; typeLabel: string; typeOptions: string[] | null; levels?: string[] }> = {
  target: {
    label: "服务目标",
    typeLabel: "服务目标类型",
    typeOptions: ["实施上线", "提升数据", "拓展场景", "跟进续约", "停止跟进", "退订"],
  },
  risk: {
    label: "风险",
    typeLabel: "风险类型",
    typeOptions: null, // 多选标签，不限定
    levels: ["P0-最高", "P1-高", "P2-中", "P3-低"],
  },
  opportunity: {
    label: "机会",
    typeLabel: "机会类型",
    typeOptions: ["增购机会", "升版机会", "套件机会", "感谢信", "案例机会", "AI实践", "实施机会", "咨询机会"],
    levels: ["P0", "P1", "P2", "P3"],
  },
};

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return iso.slice(0, 10);
}

/** ISO → 'YYYY-MM-DD HH:mm'（本地时区），用于展示记录最新修改时间 */
function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const inputCls =
  "h-9 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-900 outline-none transition focus:border-[#3370ff] dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200";
const areaCls =
  "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none transition focus:border-[#3370ff] dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200";

/** 客户详情页：主档 + 四域页签 + 新建跟进 + 完成/暂挂/取消跟进 */
export default function CustomerDetailPage() {
  const params = useParams<{ id: string }>();
  const recordId = params.id;

  const [data, setData] = useState<DetailResp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<string>("target");
  const [reloadFlag, setReloadFlag] = useState(0);

  // 新建跟进弹窗
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ plan: "", dueDate: "", note: "" });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // 新建事项弹窗（目标/风险/机会域）
  const [showItem, setShowItem] = useState(false);
  const [itemForm, setItemForm] = useState({
    type: "",
    description: "",
    dueDate: "",
    level: "",
    plan: "",
    planDueDate: "",
    planNote: "",
  });
  const [itemCreating, setItemCreating] = useState(false);
  const [itemError, setItemError] = useState<string | null>(null);

  // 完成/暂挂弹窗
  const [settleTarget, setSettleTarget] = useState<TrackingItem | null>(null);
  const [settleForm, setSettleForm] = useState<{ result: string; statusNote: string }>({ result: "", statusNote: "" });
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);

  // 当前展开的事项（record_id）：点事项卡片展开详情与跟进操作，再点收起
  const [openItem, setOpenItem] = useState<string | null>(null);
  // 新建跟进的关联事项：由事项详情内的「跟进」按钮传入；null 表示售前域兜底逻辑
  const [trackTarget, setTrackTarget] = useState<DomainItemGroup | null>(null);

  // 编辑跟进弹窗：编辑已有跟进的计划/日期/说明/成果（不改状态），保存后更新修改时间
  const [editTarget, setEditTarget] = useState<TrackingItem | null>(null);
  const [editForm, setEditForm] = useState({ plan: "", dueDate: "", note: "", result: "" });
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/operations/customers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recordId }),
    })
      .then(async (res) => {
        // 容错：网关超时吐 HTML 错误页时 res.json() 会抛解析异常，转成可读提示
        const text = await res.text();
        let json: DetailResp & { error?: string };
        try {
          json = JSON.parse(text) as DetailResp & { error?: string };
        } catch {
          throw new Error(
            res.status === 504 || !res.ok
              ? "请求超时或网关错误，请稍候刷新重试"
              : "响应格式异常，请刷新重试"
          );
        }
        if (!res.ok) throw new Error(json.error ?? "读取失败");
        setData(json);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "读取失败"));
  }, [recordId, reloadFlag]);

  // 页面 resume（切回标签页/手机切回应用/浏览器后退恢复）触发一次重新读取，保证实时
  useResumeRefresh(() => setReloadFlag((f) => f + 1));

  const tabItems = useMemo(() => data?.domains[tab] ?? [], [data, tab]);

  /** 页签计数口径与页面实际展示一致：
   * 目标/风险/机会域 = 事项数 + 未挂事项的兜底跟进数；售前域 = 跟进条数。
   * 2026-12-08 修复：此前只数 domains，而后端重构后 domains 仅存兜底跟进，
   * 事项都在 items 分组里，导致页签数字恒为 0 */
  const tabCount = (key: string): number => {
    if (!data) return 0;
    const fallback = (data.domains[key] ?? []).length;
    if (!ITEM_META[key]) return fallback; // 售前域：无事项表，跟进即内容
    return (data.items?.[key] ?? []).length + fallback;
  };

  if (error) {
    return (
      <div className="mx-auto max-w-4xl px-8 py-6">
        <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">{error}</div>
        <Link href="/home/operations/customers" className="mt-3 inline-block text-sm text-[#3370ff] hover:underline dark:text-[#5c8bff]">
          ← 返回客户列表
        </Link>
      </div>
    );
  }
  if (!data) {
    return <div className="mx-auto max-w-4xl px-8 py-6 text-sm text-gray-400 dark:text-gray-500">加载中…</div>;
  }

  const c = data.customer;

  async function submitNew() {
    if (!newForm.plan.trim()) return setCreateError("计划内容不能为空");
    if (!newForm.dueDate) return setCreateError("预计完成日期不能为空");
    setCreating(true);
    setCreateError(null);
    try {
      // 关联事项：目标/风险/机会域必须选具体事项（由事项详情「跟进」按钮传入 trackTarget）；
      // 售前域无事项表，直接写该域跟进表
      const itemRecordId: string | null = trackTarget?.recordId ?? null;
      if (ITEM_META[tab] && !itemRecordId) {
        setShowNew(false);
        setCreateError(`请先在列表中点开一个${ITEM_META[tab].label}，再在其详情里添加跟进`);
        return;
        }
      const res = await fetch("/api/operations/tracking", {
      method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
        domain: tab,
          itemRecordId,
          plan: newForm.plan,
          dueDate: newForm.dueDate,
          note: newForm.note || undefined,
          }),
        });
      const json = (await res.json()) as { recordId?: string; error?: string };
      if (!res.ok || !json.recordId) throw new Error(json.error ?? "保存失败");
      setShowNew(false);
      setNewForm({ plan: "", dueDate: "", note: "" });
      setTrackTarget(null);
      setReloadFlag((f) => f + 1);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setCreating(false);
    }
  }

  // ---------- 新建事项（目标/风险/机会）：写回多维表格事项表 ----------
  function openItemModal(prefillPlan = false) {
    if (!ITEM_META[tab]) return; // 售前域无事项表，不提供
    setItemForm({
      type: "",
      description: "",
      dueDate: "",
      level: "",
      plan: prefillPlan ? newForm.plan : "",
      planDueDate: prefillPlan ? newForm.dueDate : "",
      planNote: prefillPlan ? newForm.note : "",
    });
    setItemError(null);
    setShowItem(true);
  }

  async function submitItem() {
    const meta = ITEM_META[tab];
    if (!meta) return;
    if (!itemForm.type.trim()) return setItemError(`${meta.typeLabel}不能为空`);
    if (!itemForm.description.trim()) return setItemError("说明不能为空");
    if (!itemForm.dueDate) return setItemError("预计完成日期不能为空");
    setItemCreating(true);
    setItemError(null);
    try {
      const firstTracking =
        itemForm.plan.trim() && itemForm.planDueDate
          ? { plan: itemForm.plan, dueDate: itemForm.planDueDate, note: itemForm.planNote || undefined }
          : undefined;
      const res = await fetch("/api/operations/item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: tab,
          customerRecordId: recordId,
          type: itemForm.type,
          description: itemForm.description,
          dueDate: itemForm.dueDate,
          level: itemForm.level || undefined,
          firstTracking,
        }),
      });
      const json = (await res.json()) as { itemRecordId?: string; error?: string };
      if (!res.ok || !json.itemRecordId) throw new Error(json.error ?? "保存失败");
      setShowItem(false);
      setReloadFlag((f) => f + 1);
    } catch (e) {
      setItemError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setItemCreating(false);
    }
  }

  // ---------- 编辑已有跟进：计划内容/预计完成/成果（不改状态、不清说明） ----------
    function openEditModal(t: TrackingItem) {
      setEditTarget(t);
      setEditForm({
        plan: t.plan ?? "",
        dueDate: t.dueDate ? t.dueDate.slice(0, 10) : "",
        note: "",
        result: t.result ?? "",
      });
      setEditError(null);
    }

    async function submitEdit() {
      if (!editTarget) return;
      if (!editForm.plan.trim()) return setEditError("计划内容不能为空");
      if (!editForm.dueDate) return setEditError("预计完成日期不能为空");
      setEditing(true);
      setEditError(null);
      try {
        // note 不传（undefined）：表格原「计划说明」保持不动；成果留空同理不清空原值
        const res = await fetch("/api/operations/tracking/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: editTarget.domain,
            recordId: editTarget.recordId,
            plan: editForm.plan,
            dueDate: editForm.dueDate,
            result: editForm.result.trim() || undefined,
          }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) throw new Error(json.error ?? "保存失败");
        setEditTarget(null);
        setReloadFlag((f) => f + 1);
      } catch (e) {
        setEditError(e instanceof Error ? e.message : "保存失败");
      } finally {
        setEditing(false);
      }
    }

    async function submitSettle(status: "完成" | "暂挂" | "取消") {
      if (!settleTarget) return;
      if (status === "完成" && !settleForm.result.trim()) return setSettleError("完成跟进需要填写成果");
    if (status !== "完成" && !settleForm.statusNote.trim()) return setSettleError("暂挂/取消需要填写状态说明");
    setSettling(true);
    setSettleError(null);
    try {
      const res = await fetch("/api/operations/tracking/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: settleTarget.domain,
          recordId: settleTarget.recordId,
          status,
          result: status === "完成" ? settleForm.result : undefined,
          statusNote: status !== "完成" ? settleForm.statusNote : undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error ?? "更新失败");
      setSettleTarget(null);
      setSettleForm({ result: "", statusNote: "" });
      setReloadFlag((f) => f + 1);
    } catch (e) {
      setSettleError(e instanceof Error ? e.message : "更新失败");
    } finally {
      setSettling(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-3 py-6 md:px-8">
      <Link href="/home/operations/customers" className="text-sm text-[#3370ff] hover:underline dark:text-[#5c8bff]">
        ← 返回客户列表
      </Link>

      <div>
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-200">{c.customerName}</h1>
        <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
          CSM {c.csmName ?? "—"} · 实施 {c.consultantName ?? "—"} · ARR {c.arrRange ?? "—"} · 整体状态{" "}
          {c.overallStatus ?? "—"}
          {c.archiveDocUrl ? (
            <>
              {" · "}
            <a href={c.archiveDocUrl} target="_blank" rel="noreferrer" className="text-[#3370ff] hover:underline dark:text-[#5c8bff]">
              一客一档
            </a>
          </>
          ) : null}
        </p>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <h2 className="text-base font-semibold text-gray-900 dark:text-gray-200">客户主档</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {data.extraFields.map(({ label, value }) => (
            <div key={label} className="flex gap-2">
              <dt className="w-24 shrink-0 text-gray-500 dark:text-gray-400">{label}</dt>
              <dd className="text-gray-800 dark:text-gray-200">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {DOMAIN_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`h-8 rounded-full px-4 text-sm transition ${
                  tab === t.key ? "bg-[#3370ff] text-white" : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                }`}
              >
                {t.label}（{tabCount(t.key)}）
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            {/* 目标/风险/机会域可新建事项（写回多维表格事项表）；售前域事项在售前首页，暂不提供。
            跟进入口不放在列表外侧：跟进必须挂在具体事项上（在事项详情里添加）；售前域跟进无事项可挂，保留独立入口 */}
          {ITEM_META[tab] && (
            <button
          onClick={() => openItemModal()}
        className="h-8 rounded-lg border border-[#3370ff] px-4 text-sm font-medium text-[#3370ff] transition hover:bg-blue-50 dark:text-[#5c8bff] dark:hover:bg-[#3370ff]/10"
>
        新建{ITEM_META[tab].label}
          </button>
                )}
                  {!ITEM_META[tab] && (
                  <button
                onClick={() => {
                  setTrackTarget(null);
                setShowNew(true);
              }}
            className="h-8 rounded-lg bg-[#3370ff] px-4 text-sm font-medium text-white transition hover:bg-[#2b5fe3]"
>
            新建跟进
              </button>
                )}
                  </div>
                  </div>

                      <ul className="mt-4 divide-y divide-gray-50 dark:divide-gray-800">
                    {/* 目标/风险/机会域：按事项分组展示，点击事项展开详情（说明、等级、状态、跟进列表与操作）。
                  事项关联按 record_id 即时可见（2026-12-08 根治「创建了但工作台不显示」——原按 lookup 文本过滤，公式异步延迟导致漏新记录） */}
                {ITEM_META[tab] &&
              (data.items?.[tab] ?? []).map((g) => {
          const expanded = openItem === g.recordId;
            return (
              <li key={g.recordId} className="py-3">
                {/* 事项卡片（点击展开/收起详情与跟进操作） */}
                <button
                  type="button"
                  onClick={() => setOpenItem(expanded ? null : g.recordId)}
                aria-expanded={expanded}
              className="w-full text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-200">
                    {g.type ?? "（无类型）"}
                      {g.level ? <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">{g.level}</span> : null}
                      </p>
                        <span className="flex shrink-0 items-center gap-2">
                        {g.status ? (
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500 dark:bg-gray-700 dark:text-gray-300">{g.status}</span>
                ) : null}
                  <span className="text-xs text-gray-400">{expanded ? "收起 ▲" : "展开 ▼"}</span>
                </span>
              </div>
                {g.description ? <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{g.description}</p> : null}
                  <p className="mt-0.5 text-xs text-gray-400 dark:text-gray-500">
                    预计完成 {fmtDate(g.dueDate)} · 跟进 {g.trackings.length} 条
                    </p>
                  </button>

                {/* 事项详情（展开时显示）：跟进列表 + 完成操作 + 添加跟进入口 */}
                  {expanded && (
                <div className="mt-2 rounded-lg bg-gray-50 p-3 dark:bg-gray-800">
              {g.trackings.length > 0 && (
            <ul className="space-y-2">
          {g.trackings.map((t) => (
        <li key={t.recordId} className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-gray-800">
          <p className="text-gray-700 dark:text-gray-300">
          {t.plan ?? "（无计划内容）"} · {fmtDate(t.dueDate)} · 负责人 {t.ownerName ?? "—"}
            </p>
              {t.result ? <p className="mt-0.5 text-gray-500 dark:text-gray-400">成果：{t.result}</p> : null}
              {t.lastModifiedAt ? (
                <p className="mt-0.5 text-gray-400 dark:text-gray-500">最新修改 {fmtDateTime(t.lastModifiedAt)}</p>
                  ) : null}
                <div className="mt-1 flex items-center justify-end gap-3">
              <button
            onClick={() => openEditModal(t)}
          className="shrink-0 text-gray-500 underline-offset-2 hover:text-[#3370ff] hover:underline dark:text-gray-400 dark:hover:text-[#5c8bff]"
          >
            编辑
              </button>
                {t.status ? (
                  <span className="shrink-0 text-gray-500">{t.status}</span>
                  ) : (
                    <button
                    onClick={() => {
                  setSettleTarget(t);
                setSettleForm({ result: "", statusNote: "" });
                      }}
                        className="shrink-0 text-[#3370ff] hover:underline dark:text-[#5c8bff]"
                          >
                        完成
                            </button>
                              )}
                              </div>
                            </li>
                          ))}
                </ul>
                  )}
                    {g.trackings.length === 0 && (
                      <p className="text-xs text-gray-400 dark:text-gray-500">该事项还没有跟进记录</p>
                        )}
                        <div className="mt-2 flex justify-end">
                          <button
                          onClick={() => {
                    setTrackTarget(g);
                  setNewForm({ plan: "", dueDate: "", note: "" });
                                                  setCreateError(null);
                                                  setShowNew(true);
                                                }}
                                                className="rounded-lg border border-[#3370ff] px-3 py-1 text-xs font-medium text-[#3370ff] transition hover:bg-blue-50 dark:text-[#5c8bff] dark:hover:bg-[#3370ff]/10"
                                              >
                                                跟进此{ITEM_META[tab].label}
                                              </button>
                                            </div>
                                          </div>
                                        )}
                                      </li>
                                      );
                                    })}
                            {/* 事项列表为空或非事项域（售前）时展示独立跟进列表 */}
                            {(tabItems.length === 0 && (!ITEM_META[tab] || (data.items?.[tab] ?? []).length === 0)) && (
                              <li className="py-6 text-center text-sm text-gray-400 dark:text-gray-500">
                                该域暂无记录
                                {ITEM_META[tab] && (
                                  <button onClick={() => openItemModal()} className="ml-2 text-[#3370ff] hover:underline dark:text-[#5c8bff]">
                                    先新建一个{ITEM_META[tab].label} →
                                  </button>
                                )}
                              </li>
                            )}
                            {/* 未挂到具体事项的跟进（历史数据/关联缺失）也要可见：
                              此前仅在事项为空时渲染，事项存在时这些记录被整体隐藏（2026-12-08 修复） */}
                                {ITEM_META[tab] &&
                                  tabItems.length > 0 &&
                                    (data.items?.[tab] ?? []).length > 0 && (
                                    <li className="pt-3 text-xs font-medium text-gray-400 dark:text-gray-500">
                                      以下跟进未关联具体事项（历史记录）
                                      </li>
                                    )}
                                  {tabItems.map((t) => (
                                  <li key={t.recordId} className="flex items-center justify-between gap-4 py-3">
                                    <div className="min-w-0">
                                      <p className="truncate text-sm text-gray-800 dark:text-gray-200">{t.plan ?? "（无计划内容）"}</p>
                                        <p className="mt-0.5 text-xs text-gray-400 dark:text-gray-500">
                                          {fmtDate(t.dueDate)} · 负责人 {t.ownerName ?? "—"}
                                          {t.result ? ` · 成果：${t.result.slice(0, 40)}` : ""}
                                            {t.lastModifiedAt ? ` · 修改 ${fmtDateTime(t.lastModifiedAt)}` : ""}
                                            </p>
                                      </div>
                                    <div className="flex shrink-0 items-center gap-3">
                    <button
                  onClick={() => openEditModal(t)}
                className="text-gray-500 underline-offset-2 hover:text-[#3370ff] hover:underline dark:text-gray-400 dark:hover:text-[#5c8bff]"
                  >
                    编辑
                      </button>
                      {t.status ? (
                    <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
                  t.status === "完成"
                    ? "bg-green-50 text-green-600 dark:bg-green-950/60 dark:text-green-400"
                  : t.status === "暂挂"
                ? "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400"
              : "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300"
            }`}
                      >
                        {t.status}
                      </span>
                    ) : (
                      <button
                        onClick={() => {
                          setSettleTarget(t);
                          setSettleForm({ result: "", statusNote: "" });
                        }}
                        className="shrink-0 rounded-lg border border-[#3370ff] px-3 py-1 text-xs font-medium text-[#3370ff] transition hover:bg-blue-50 dark:text-[#5c8bff] dark:hover:bg-[#3370ff]/10"
                      >
                        完成
                      </button>
                    )}
                  </div>
                </li>
              ))}
        </ul>
      </section>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={() => setShowNew(false)}>
          <div
            className="max-h-[85vh] w-[calc(100vw-2rem)] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:w-96 sm:rounded-xl sm:p-6 dark:bg-gray-800"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-200">新建{DOMAIN_TABS.find((t) => t.key === tab)?.label}跟进</h3>
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
              {trackTarget
            ? `保存后直接写入多维表格《潮海-客户盘点》，关联事项：${trackTarget.type ?? "（无类型）"}；负责人默认我`
                : "保存后直接写入多维表格《潮海-客户盘点》；负责人默认我"}
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">计划内容 *</label>
                <textarea
                  value={newForm.plan}
                  onChange={(e) => setNewForm((f) => ({ ...f, plan: e.target.value }))}
                  rows={3}
                  className={`mt-1 ${areaCls}`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">预计完成日期 *</label>
                <input
                  type="date"
                  value={newForm.dueDate}
                  onChange={(e) => setNewForm((f) => ({ ...f, dueDate: e.target.value }))}
                  className={`mt-1 ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">计划说明（选填）</label>
                <input
                  value={newForm.note}
                  onChange={(e) => setNewForm((f) => ({ ...f, note: e.target.value }))}
                  className={`mt-1 ${inputCls}`}
                />
              </div>
            </div>

            {createError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">{createError}</p>}

            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setShowNew(false)} className="h-9 rounded-lg border border-gray-200 px-4 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300 dark:text-gray-300">
                取消
              </button>
              <button
                onClick={submitNew}
                disabled={creating}
                className="h-9 rounded-lg bg-[#3370ff] px-5 text-sm font-medium text-white disabled:opacity-50"
              >
                {creating ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showItem && ITEM_META[tab] && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={() => setShowItem(false)}>
          <div
            className="max-h-[85vh] w-[calc(100vw-2rem)] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:w-[28rem] sm:rounded-xl sm:p-6 dark:bg-gray-800"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-200">新建{ITEM_META[tab].label}</h3>
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
              保存后直接写入多维表格《潮海-客户盘点》，服务单自动关联当前客户；可同时创建第一条跟进
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">{ITEM_META[tab].typeLabel} *</label>
                {ITEM_META[tab].typeOptions ? (
                  <select
                    value={itemForm.type}
                    onChange={(e) => setItemForm((f) => ({ ...f, type: e.target.value }))}
                    className={`mt-1 ${inputCls}`}
                  >
                    <option value="">请选择…</option>
                    {ITEM_META[tab].typeOptions!.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  // 风险类型为多选标签，无固定选项清单：自由输入
                  <input
                    value={itemForm.type}
                    onChange={(e) => setItemForm((f) => ({ ...f, type: e.target.value }))}
                    placeholder="如：续约风险"
                    className={`mt-1 ${inputCls}`}
                  />
                )}
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">
                  {tab === "risk" ? "根因 *" : tab === "target" ? "目标说明 *" : "机会说明 *"}
                </label>
                <textarea
                  value={itemForm.description}
                  onChange={(e) => setItemForm((f) => ({ ...f, description: e.target.value }))}
                  rows={3}
                  className={`mt-1 ${areaCls}`}
                />
              </div>
              {ITEM_META[tab].levels && (
                <div>
                  <label className="block text-sm text-gray-600 dark:text-gray-300">{tab === "risk" ? "风险等级" : "机会等级"}</label>
                  <select
                    value={itemForm.level}
                    onChange={(e) => setItemForm((f) => ({ ...f, level: e.target.value }))}
                    className={`mt-1 ${inputCls}`}
                  >
                    <option value="">不指定</option>
                    {ITEM_META[tab].levels!.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">预计完成日期 *</label>
                <input
                  type="date"
                  value={itemForm.dueDate}
                  onChange={(e) => setItemForm((f) => ({ ...f, dueDate: e.target.value }))}
                  className={`mt-1 ${inputCls}`}
                />
              </div>
              <div className="rounded-lg bg-gray-50 p-3 dark:bg-gray-800">
                <p className="text-xs font-medium text-gray-500">首条跟进（选填，可跳过后再建）</p>
                <div className="mt-2 space-y-2">
                  <textarea
                    value={itemForm.plan}
                    onChange={(e) => setItemForm((f) => ({ ...f, plan: e.target.value }))}
                    rows={2}
                    placeholder="跟进计划内容"
                    className={areaCls}
                  />
                  <input
                    type="date"
                    value={itemForm.planDueDate}
                    onChange={(e) => setItemForm((f) => ({ ...f, planDueDate: e.target.value }))}
                    className={inputCls}
                  />
                  <input
                    value={itemForm.planNote}
                    onChange={(e) => setItemForm((f) => ({ ...f, planNote: e.target.value }))}
                    placeholder="计划说明（选填）"
                    className={inputCls}
                  />
                </div>
              </div>
            </div>

            {itemError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">{itemError}</p>}

            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setShowItem(false)} className="h-9 rounded-lg border border-gray-200 px-4 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300 dark:text-gray-300">
                取消
              </button>
              <button
                onClick={submitItem}
                disabled={itemCreating}
                className="h-9 rounded-lg bg-[#3370ff] px-5 text-sm font-medium text-white disabled:opacity-50"
              >
                {itemCreating ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center"
          onClick={() => setEditTarget(null)}
        >
          <div className="max-h-[85vh] w-[calc(100vw-2rem)] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:w-96 sm:rounded-xl sm:p-6 dark:bg-gray-800" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-200">编辑跟进</h3>
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
              保存后写入多维表格《潮海-客户盘点》，记录的「最新修改时间」随之更新
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">计划内容 *</label>
                <textarea
                  value={editForm.plan}
                  onChange={(e) => setEditForm((f) => ({ ...f, plan: e.target.value }))}
                  rows={3}
                  className={`mt-1 ${areaCls}`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">预计完成日期 *</label>
                <input
                  type="date"
                  value={editForm.dueDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, dueDate: e.target.value }))}
                  className={`mt-1 ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">成果（选填，留空则不改）</label>
                <textarea
                  value={editForm.result}
                  onChange={(e) => setEditForm((f) => ({ ...f, result: e.target.value }))}
                  rows={2}
                  className={`mt-1 ${areaCls}`}
                />
              </div>
            </div>

            {editError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">{editError}</p>}

            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setEditTarget(null)} className="h-9 rounded-lg border border-gray-200 px-4 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300">
                取消
              </button>
              <button
                onClick={submitEdit}
                disabled={editing}
                className="h-9 rounded-lg bg-[#3370ff] px-5 text-sm font-medium text-white disabled:opacity-50"
              >
                {editing ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {settleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center"
          onClick={() => setSettleTarget(null)}
        >
          <div className="max-h-[85vh] w-[calc(100vw-2rem)] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:w-96 sm:rounded-xl sm:p-6 dark:bg-gray-800" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-200">处理跟进</h3>
            <p className="mt-1 truncate text-xs text-gray-400 dark:text-gray-500">「{settleTarget.plan ?? ""}」</p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">成果（完成时必填，可贴链接）</label>
                <textarea
                  value={settleForm.result}
                  onChange={(e) => setSettleForm((f) => ({ ...f, result: e.target.value }))}
                  rows={3}
                  className={`mt-1 ${areaCls}`}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 dark:text-gray-300">状态说明（暂挂/取消必填）</label>
                <input
                  value={settleForm.statusNote}
                  onChange={(e) => setSettleForm((f) => ({ ...f, statusNote: e.target.value }))}
                  className={`mt-1 ${inputCls}`}
                />
              </div>
            </div>

            {settleError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/50 dark:text-red-400">{settleError}</p>}

            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={() => submitSettle("暂挂")}
                disabled={settling}
                className="h-9 rounded-lg border border-gray-200 px-4 text-sm text-amber-600 dark:text-amber-400 disabled:opacity-50"
              >
                暂挂
              </button>
              <button
                onClick={() => submitSettle("取消")}
                disabled={settling}
                className="h-9 rounded-lg border border-gray-200 px-4 text-sm text-gray-500 disabled:opacity-50 dark:border-gray-700 dark:text-gray-400"
              >
                取消
              </button>
              <button
                onClick={() => submitSettle("完成")}
                disabled={settling}
                className="h-9 rounded-lg bg-[#3370ff] px-5 text-sm font-medium text-white disabled:opacity-50"
              >
                {settling ? "提交中…" : "确认完成"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
