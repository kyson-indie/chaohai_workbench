"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MENU_ITEMS } from "../menu";
import UserInfo from "./UserInfo";
// 暗夜模式按钮暂时隐藏（2026-12-09）：实现代码保留，恢复时取消注释即可
// import ThemeToggle from "./ThemeToggle";
import ReminderBell from "./ReminderBell";
import type { UserRow } from "@/lib/db";

/**
 * 移动端导航（<md 生效）：顶栏汉堡按钮 + 左侧抽屉菜单。
 * - 汉堡按钮放顶栏左侧（桌面端隐藏），点开抽屉覆盖在内容上方
 * - 抽屉内含菜单项、主题切换/提醒快捷区、用户信息与退出登录（复用 UserInfo）
 * - 点菜单项跳转后自动收起；点遮罩/关闭按钮收起；路由变化（浏览器返回）也自动收起
 * - Escape 键收起，无障碍友好
 * 桌面端（md+）仍使用常驻左侧 SideMenu，本组件整体不渲染（md:hidden）。
 */
export default function MobileNav({ user }: { user: UserRow }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // 路由变化（含浏览器前进/后退）时收起抽屉
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Escape 收起
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="打开导航菜单"
        aria-expanded={open}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700 md:hidden"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          {/* 遮罩：点击收起 */}
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} aria-hidden />
          <aside
            className="absolute inset-y-0 left-0 flex w-64 max-w-[80vw] flex-col border-r border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
            role="dialog"
            aria-modal="true"
            aria-label="导航菜单"
          >
            <div className="flex items-center justify-between px-4 py-5">
              <p className="text-base font-bold tracking-tight text-gray-900 dark:text-gray-200">潮海顾问工作台</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭菜单"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 dark:hover:bg-gray-700"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3" aria-label="主导航（移动端）">
              {MENU_ITEMS.map(({ key, label, icon: Icon }) => {
                const selected = pathname === `/home/${key}` || pathname.startsWith(`/home/${key}/`);
                return (
                  <Link
                    key={key}
                    href={`/home/${key}`}
                    aria-current={selected ? "page" : undefined}
                    className={`flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                      selected
                        ? "bg-[#3370ff]/10 text-[#3370ff] dark:bg-[#3370ff]/20 dark:text-[#5c8bff]"
                        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>

            {/* 抽屉内主题切换/提醒快捷区（复用顶栏组件） */}
            <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-4 pt-3 dark:border-gray-700">
              {/* 暂时隐藏暗夜模式按钮，恢复时取消注释：<ThemeToggle /> */}
              <ReminderBell />
            </div>
            <div className="mt-auto">
              <UserInfo user={user} />
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
