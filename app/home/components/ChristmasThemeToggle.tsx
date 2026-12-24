"use client";

import { useEffect, useState } from "react";

/**
 * 圣诞主题切换按钮（需求 7242865969）：
 * 放在顶栏通知铃铛旁 / 移动端抽屉内，点击在「默认配色」与「圣诞红绿+黄铜配色」之间切换。
 * 主题通过给 <html> 加 theme-christmas 类生效，具体配色见 globals.css；
 * 选择写入 localStorage("christmas-theme")，根布局的内联脚本会在下次加载时提前恢复，避免闪烁。
 * 图标只用星光，不出现圣诞树/麋鹿/圣诞老人等装饰图案。
 */
const STORAGE_KEY = "christmas-theme";
const THEME_CLASS = "theme-christmas";

export default function ChristmasThemeToggle() {
  // 初始值与 SSR 渲染保持一致（null），挂载后读真实状态，避免水合不一致
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    setOn(document.documentElement.classList.contains(THEME_CLASS));
  }, []);

  const toggle = () => {
    const next = !on;
    setOn(next);
    document.documentElement.classList.toggle(THEME_CLASS, next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // localStorage 不可用（如隐私模式）时仅本次会话生效，不阻断
    }
  };

  const label = on === null
    ? "切换圣诞主题配色"
    : on
      ? "当前为圣诞配色，点击恢复默认配色"
      : "切换到圣诞主题配色";

  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={label}
      aria-pressed={on === true}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
    >
      {on ? (
        // 圣诞配色开启：实心星光（黄铜色点缀感，不画圣诞树等图案）
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
        </svg>
      ) : (
        // 默认配色：空心星光，提示可切换到圣诞主题
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
        </svg>
      )}
    </button>
  );
}
