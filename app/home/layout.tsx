import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import SideMenu from "./components/SideMenu";
import ReminderBell from "./components/ReminderBell";
import ChristmasThemeToggle from "./components/ChristmasThemeToggle";
import MobileNav from "./components/MobileNav";

export const dynamic = "force-dynamic";

 /**
 * 工作主页布局：左侧菜单栏 + 右侧工作区（独立滚动）。
 * 未登录访问 /home 下任意路径统一重定向到登录页（与原欢迎页行为一致）。
 * 工作区顶部为通栏：站内提醒铃铛（交接模块的 C360 维护提醒等）。
* 移动端（<md）左侧菜单隐藏，改为顶栏汉堡按钮 + 抽屉菜单。
  */
  export default async function HomeLayout({ children }: { children: React.ReactNode }) {
const user = await getSessionUser();
  if (!user) redirect("/login");

      return (
      <div className="flex h-[100dvh] overflow-hidden bg-gray-50">
        <SideMenu user={user} />
          <MobileNav user={user} />
        <div className="min-w-0 flex-1 overflow-y-auto">
            <div className="sticky top-0 z-10 flex h-12 items-center justify-end gap-2 border-b border-gray-200 bg-white/90 px-3 backdrop-blur md:px-6">
      {/* 圣诞主题切换按钮（需求 7242865969）：放在顶栏铃铛旁，点击切换红绿+黄铜圣诞配色；暗夜模式已按需求 7242111734 移除 */}
      <ChristmasThemeToggle />
      <ReminderBell />
    </div>
  {children}
</div>
    </div>
  );
}
