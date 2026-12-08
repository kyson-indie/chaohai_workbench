import { LEADS } from "./data";

/** 【线索】静态列表页：50 条模拟线索，默认按线索日期倒序，无搜索/筛选/分页。 */
export default function LeadsPage() {
  return (
    <div className="mx-auto max-w-6xl px-8 py-6">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">线索</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">共 {LEADS.length} 条线索，按线索日期从新到旧排列</p>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-800 dark:bg-gray-800/60 dark:text-gray-400">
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
            {LEADS.map((lead, i) => (
              <tr key={`${lead.date}-${i}`} className="border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/60">
                <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-100">{lead.customerName}</td>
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
    </div>
  );
}
