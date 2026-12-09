"use client";

import { useEffect, useState } from "react";

/**
 * 明暗模式切换按钮：右上角月亮/太阳图标。
 * 选择写入 localStorage("theme")，根布局的内联脚本会在下次加载时恢复，避免闪烁。
 * 未手动选择过时跟随系统偏好（prefers-color-scheme）。
 */
export default function ThemeToggle() {
  // 初始值与 SSR 渲染保持一致（null），挂载后读真实状态，避免水合不一致
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {
      // localStorage 不可用（如隐私模式）时仅本次会话生效，不阻断
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      title={dark ? "切换到明亮模式" : "切换到暗夜模式"}
      aria-label={dark === null ? "切换明暗模式" : dark ? "切换到明亮模式" : "切换到暗夜模式"}
      className="flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
    >
      {dark === null ? null : dark ? (
        // 太阳：当前是暗夜，点击切回明亮
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19" />
        </svg>
      ) : (
        // 月亮：当前是明亮，点击切到暗夜
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
        </svg>
      )}
    </button>
  );
}
