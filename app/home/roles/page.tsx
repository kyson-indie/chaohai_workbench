import { ROLE_GROUPS } from "./data";

/** 【成员角色】静态分组展示页：纯静态、无点击跳转、无数据拉取。 */
export default function RolesPage() {
  return (
    <div className="mx-auto max-w-6xl px-8 py-6">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">成员角色</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">潮海团队的角色分组与成员名单</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {ROLE_GROUPS.map((group) => (
          <div key={group.role} className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">{group.role}</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {group.members.map((member) => (
                <span
                  key={member}
                  className="rounded-full bg-blue-50 px-3 py-1 text-sm text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                >
                  {member}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
