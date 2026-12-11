"use client";

import { useEffect, useState } from "react";

/**
 * 节日主题切换按钮（工作项 7206855947）：
 * 放在顶栏通知铃铛旁，点击循环切换 默认 → 圣诞 → 春节 → 默认。
 * 主题通过给 <html> 加 theme-christmas / theme-spring 类生效，
 * 具体配色见 globals.css；选择写入 localStorage("festive-theme")，
 * 根布局的内联脚本会在下次加载时提前恢复，避免闪烁。
 */
const THEMES = ["default", "christmas", "spring"] as const;
type FestiveTheme = (typeof THEMES)[number];

const THEME_META: Record<FestiveTheme, { label: string; next: string }> = {
  default: { label: "默认", next: "圣诞" },
  christmas: { label: "圣诞", next: "春节" },
  spring: { label: "春节", next: "默认" },
};

const STORAGE_KEY = "festive-theme";

function applyTheme(theme: FestiveTheme) {
  document.documentElement.classList.remove("theme-christmas", "theme-spring");
  if (theme !== "default") document.documentElement.classList.add(`theme-${theme}`);
}

/** 恢复持久化的选择；localStorage 不可用时回退默认 */
function readStoredTheme(): FestiveTheme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return (THEMES as readonly string[]).includes(saved ?? "") ? (saved as FestiveTheme) : "default";
  } catch {
    return "default";
  }
}

export default function FestiveThemeToggle() {
  // 初始值与 SSR 渲染保持一致（null），挂载后读真实状态，避免水合不一致
  const [theme, setTheme] = useState<FestiveTheme | null>(null);

  useEffect(() => {
    const initial = readStoredTheme();
    applyTheme(initial);
    setTheme(initial);
  }, []);

  const cycle = () => {
    const current = theme ?? "default";
    const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
    setTheme(next);
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // localStorage 不可用（如隐私模式）时仅本次会话生效，不阻断
    }
  };

  const meta = THEME_META[theme ?? "default"];

  return (
    <button
      type="button"
      onClick={cycle}
      title={`当前${meta.label}配色，点击切换到${meta.next}配色`}
      aria-label={`切换节日配色，当前${meta.label}，点击切换到${meta.next}`}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100"
    >
      {theme === "christmas" ? (
        // 圣诞：雪花
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 2v20M4 6l16 12M20 6L4 18M12 2l-2.5 2.5M12 2l2.5 2.5M12 22l-2.5-2.5M12 22l2.5-2.5M4 6l3.4.6M4 6l-.6 3.4M20 18l-3.4-.6M20 18l.6-3.4M20 6l-3.4.6M20 6l.6 3.4M4 18l3.4-.6M4 18l-.6-3.4" />
        </svg>
      ) : theme === "spring" ? (
        // 春节：灯笼
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M8 4h8M9 4.6c0 1.2-2 2.7-2 6.4s2 5.2 2 6.4v0M15 4.6c0 1.2 2 2.7 2 6.4s-2 5.2-2 6.4" />
          <path d="M9 17.4h6M10 20c.7.7 3.3.7 4 0M10 11h4M10 8.5h4M10 13.5h4" />
        </svg>
      ) : (
        // 默认：星光
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
        </svg>
      )}
    </button>
  );
}
