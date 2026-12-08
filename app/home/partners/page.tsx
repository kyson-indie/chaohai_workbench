import { PARTNERS } from "./data";

/** 【伙伴】静态列表页：20 条模拟伙伴公司，无排序/筛选控件。 */
export default function PartnersPage() {
  return (
    <div className="mx-auto max-w-6xl px-3 py-6 md:px-8">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">伙伴</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">共 {PARTNERS.length} 家协作伙伴</p>
      </div>

      <div className="-mx-2 overflow-x-auto rounded-xl border border-gray-200 bg-white px-2 dark:border-gray-800 dark:bg-gray-900">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-800 dark:bg-gray-800/60 dark:text-gray-400">
              <th className="px-4 py-3 font-medium">公司名称</th>
              <th className="px-4 py-3 font-medium">所在城市</th>
              <th className="px-4 py-3 font-medium">协作服务客户数量</th>
              <th className="px-4 py-3 font-medium">正在推进销售客户数量</th>
              <th className="px-4 py-3 font-medium">合作时长</th>
            </tr>
          </thead>
          <tbody>
            {PARTNERS.map((partner) => (
              <tr key={partner.companyName} className="whitespace-nowrap border-b border-gray-50 transition hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/60">
                <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-100">{partner.companyName}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{partner.city}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{partner.clients}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{partner.selling}</td>
                <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{partner.duration}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
