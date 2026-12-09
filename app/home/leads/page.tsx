"use client";

import { useState } from "react";
import { LEADS } from "./data";

/** 【线索】静态列表页：100 条模拟线索，按线索日期倒序，每页 20 条分页浏览。 */

/** 每页显示条数 */
const PAGE_SIZE = 20;

export default function LeadsPage() {
  const [page, setPage] = useState(1);
  const totalPages = Math.ceil(LEADS.length / PAGE_SIZE);
  const safePage = Math.min(Math.max(page, 1), totalPages);
  const rows = LEADS.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 md:px-8">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-200">线索</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          共 {LEADS.length} 条线索，按线索日期从新到旧排列，每页 {PAGE_SIZE} 条
        </p>
      </div>

      <div className="-mx-2 overflow-x-auto rounded-xl border border-gray-200 bg-white px-2 dark:border-gray-700 dark:bg-gray-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-400">
              <th className="px-4 py-3 font-medium">客户名称</th>
              <th className="px-4 py-3 font-medium">所在城市</th>
              <th className="px-4 py-3 font-medium">所属行业</th>
              <th className="px-4 py-3 font-medium">企业规模</th>
              <th className="px-4 py-3 font-medium">线索日期</th>
              <th className="px-4 py-3 font-medium">成单可能性预估</th>
              <th className="px-4 py-3 font-medium">建联层级</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((lead, i) => (
              <tr key={`${lead.date}-${i}`} className="whitespace-nowrap border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-700 dark:hover:bg-gray-800/60">
                <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-200">{lead.customerName}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.city}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.industry}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.scale}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.date}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.probability}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{lead.contactLevel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 分页控件：上一页 / 页码 / 下一页 */}
      <div className="mt-4 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setPage(safePage - 1)}
          disabled={safePage <= 1}
          className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300"
        >
          上一页
        </button>
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPage(p)}
            className={
              p === safePage
                ? "rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white"
                : "rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            }
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPage(safePage + 1)}
          disabled={safePage >= totalPages}
          className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300"
        >
          下一页
        </button>
      </div>
      <p className="mt-2 text-center text-xs text-gray-400 dark:text-gray-500">
        第 {safePage} / {totalPages} 页（第 {(safePage - 1) * PAGE_SIZE + 1}~{Math.min(safePage * PAGE_SIZE, LEADS.length)} 条）
      </p>
    </div>
  );
}
