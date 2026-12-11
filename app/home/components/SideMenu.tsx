"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MENU_ITEMS } from "../menu";
import UserInfo from "./UserInfo";
import type { UserRow } from "@/lib/db";

/**
 * 左侧菜单栏（client component）：
 * - 菜单项垂直排列、图标 + 文字、选中高亮（浅色背景 + 主题色文字）
 * - 用户信息区固定在菜单栏底部
 * - 选中态用 usePathname() 前缀匹配 /home/<key>
 * - 收回/展开按钮（工作项 7207357784）：收回时仅保留展开按钮，
 *   菜单栏缩为窄条，右侧内容区自适应铺满；展开后恢复原布局。
 *   收回状态存 localStorage，刷新后保持用户上次的选择。
 */

/** 收回按钮图标：双左箭头 */
const CollapseIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M11.5 6l-6 6 6 6" />
    <path d="M18.5 6l-6 6 6 6" />
  </svg>
);

/** 展开按钮图标：双右箭头 */
const ExpandIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M12.5 6l6 6-6 6" />
    <path d="M5.5 6l6 6-6 6" />
  </svg>
);

/** 收回状态在本机浏览器中的存储键 */
const COLLAPSE_STORAGE_KEY = "side-menu-collapsed";

export default function SideMenu({ user }: { user: UserRow }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  // 挂载后读取上次的选择（不在 useState 初始化时读，避免 SSR 水合不一致）
  useEffect(() => {
    try {
      if (window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1") {
        setCollapsed(true);
      }
    } catch {
      // localStorage 不可用（隐私模式等）时忽略，仅本次会话内生效
    }
  }, []);

  // 状态变化时写回，保持刷新/下次访问不丢
  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      // 同上，写不进就跳过，不影响按钮功能
    }
  }, [collapsed]);

  return (
    <aside
      className={`hidden shrink-0 flex-col border-r border-gray-200 bg-white transition-all duration-200 md:flex dark:border-gray-700 dark:bg-gray-800 ${
        collapsed ? "w-14" : "w-[232px]"
      }`}
    >
      {collapsed ? (
        // 收回状态：仅保留展开按钮，其余内容全部隐藏
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="展开菜单"
          title="展开菜单"
          className="mx-auto mt-5 flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100"
        >
          <ExpandIcon className="h-4 w-4" />
        </button>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 px-4 py-5">
            <p className="truncate text-base font-bold tracking-tight text-gray-900 dark:text-gray-200">
              潮海顾问工作台
            </p>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="收回菜单"
              title="收回菜单"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-200"
            >
              <CollapseIcon className="h-4 w-4" />
            </button>
          </div>

          <nav className="flex flex-1 flex-col gap-1 px-3" aria-label="主导航">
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

          <div className="mt-auto">
            <UserInfo user={user} />
          </div>
        </>
      )}
    </aside>
  );
}
