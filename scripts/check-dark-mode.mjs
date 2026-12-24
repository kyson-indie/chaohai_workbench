#!/usr/bin/env node
// 冒烟测试：暗夜模式已整体移除（需求 7242111734，取消原需求 7242157196 恢复的暗夜模式）。
// 思路：不启动浏览器，静态核对六件事——
//   1. 暗夜切换组件文件已删除；
//   2. 桌面顶栏与移动端抽屉都不再引入/渲染 ThemeToggle；
//   3. globals.css 不再包含 html.dark 暗色变量；
//   4. 根布局不再有恢复 .dark 类的内联脚本；
//   5. Tailwind 不再启用 darkMode 变体；
//   6. app/ 与 lib/ 源码中无 dark: 主题类残留，且顶栏提醒铃铛仍正常渲染。
// 用法：node scripts/check-dark-mode.mjs
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const assert = (cond, label) => {
  if (cond) {
    console.log(`  ✅ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ❌ ${label}`);
  }
};

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

// ---------- 1. 切换组件已删除 ----------
assert(
  !existsSync(join(repoRoot, 'app/home/components/ThemeToggle.tsx')),
  '暗夜模式切换组件 ThemeToggle.tsx 已删除',
);

// ---------- 2. 桌面端/移动端入口不再渲染 ----------
const homeLayout = read('app/home/layout.tsx');
assert(
  !/\bThemeToggle\b/.test(homeLayout),
  '桌面端顶栏 layout 不再引入/渲染 ThemeToggle',
);
assert(
  /<ReminderBell \/>/.test(homeLayout),
  '桌面端提醒铃铛仍正常渲染（顶栏其余部分不受影响）',
);
const mobileNav = read('app/home/components/MobileNav.tsx');
assert(
  !/\bThemeToggle\b/.test(mobileNav),
  '移动端抽屉不再引入/渲染 ThemeToggle',
);
assert(
  /<ReminderBell \/>/.test(mobileNav),
  '移动端提醒铃铛仍正常渲染（抽屉其余部分不受影响）',
);

// ---------- 3. CSS 暗色变量已清空 ----------
const css = read('app/globals.css');
assert(
  !css.includes('html.dark') && !css.includes('--background: #111827'),
  'globals.css 不再包含 html.dark 暗色变量覆盖',
);

// ---------- 4. 根布局不再恢复暗夜类 ----------
const rootLayout = read('app/layout.tsx');
assert(
  !rootLayout.includes('classList.add("dark")') &&
    !rootLayout.includes('localStorage.getItem("theme")') &&
    !rootLayout.includes('prefers-color-scheme'),
  '根布局不再有恢复暗夜模式的初始化脚本',
);

// ---------- 5. Tailwind 不再启用 dark 变体 ----------
const tailwindConfig = read('tailwind.config.ts');
assert(
  !/^\s*darkMode\s*:/m.test(tailwindConfig),
  'tailwind.config.ts 不再配置 darkMode 变体',
);

// ---------- 6. 其余源码无 dark: 类与 ThemeToggle 残留 ----------
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx|ts|css)$/.test(name)) files.push(p);
  }
})(join(repoRoot, 'app'));
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx|ts|css)$/.test(name)) files.push(p);
  }
})(join(repoRoot, 'lib'));
// 匹配 class token 中的 dark: 前缀（排除注释中的“暗夜”文案）
const darkToken = /[ \t]dark:[A-Za-z0-9_[\]\-#/%().]+/;
const stale = files.filter((f) => {
  const text = readFileSync(f, 'utf8');
  // 只匹配独立的 ThemeToggle，避免误伤 ChristmasThemeToggle（圣诞主题切换组件）
  return darkToken.test(text) || /\bThemeToggle\b/.test(text);
});
assert(
  stale.length === 0,
  `app/ 与 lib/ 源码无 dark: 主题类 / ThemeToggle 残留${stale.length ? `，残留：${stale.map((f) => f.slice(repoRoot.length + 1)).join(', ')}` : ''}`,
);

console.log('');
if (failures.length === 0) {
  console.log('全部通过：暗夜模式已彻底移除，界面固定为常规浅色样式。');
  process.exit(0);
} else {
  console.log(`失败 ${failures.length} 项：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
