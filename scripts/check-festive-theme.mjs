#!/usr/bin/env node
// 冒烟测试：铃铛旁节日主题切换按钮（需求 7206855947，默认 → 圣诞 → 春节 → 默认）。
// 思路：不启动浏览器，静态核对四件事——
//   1. 顶栏 layout 已渲染 FestiveThemeToggle 且紧挨 ReminderBell；
//   2. 组件的循环顺序是 default → christmas → spring（回读组件源码）；
//   3. globals.css 对两个主题都定义了配色规则；
//   4. CSS 覆盖清单与 app/**.tsx 实际用到的灰/白/蓝色类（含 dark: 变体）完全对齐，
//      漏一个类就会出现「局部没变配色」的半吊子效果。
// 用法：node scripts/check-festive-theme.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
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

// ---------- 1. 顶栏接入 ----------
const homeLayout = read('app/home/layout.tsx');
assert(homeLayout.includes('FestiveThemeToggle'), '顶栏 layout 已引入 FestiveThemeToggle');
assert(
  /<FestiveThemeToggle \/>\s*<ReminderBell \/>/.test(homeLayout),
  '按钮紧挨通知铃铛渲染（铃铛旁）',
);

// ---------- 2. 循环顺序 ----------
const toggleSrc = read('app/home/components/FestiveThemeToggle.tsx');
const themesMatch = toggleSrc.match(/const THEMES = \[([^\]]+)\] as const/);
assert(
  !!themesMatch && themesMatch[1].replace(/["\s]/g, '') === 'default,christmas,spring',
  '循环顺序为 默认 → 圣诞 → 春节 → 默认',
);
assert(
  toggleSrc.includes('localStorage.setItem(STORAGE_KEY, next)'),
  '选择持久化到 localStorage，刷新后保持',
);

// ---------- 3/4. CSS 覆盖与实际使用对齐 ----------
const css = read('app/globals.css');
for (const theme of ['theme-christmas', 'theme-spring']) {
  assert(
    new RegExp(`html\\.${theme}\\s*\\{`).test(css),
    `globals.css 定义了 ${theme} 主题`,
  );
}

// 收集 app/**.tsx 实际用到的颜色类（只核对本主题负责覆盖的灰/白/蓝家族）
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.tsx$/.test(name)) out.push(p);
  }
  return out;
}
const files = walk(join(repoRoot, 'app'));
const used = new Set();
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/(?:dark:)?(?:bg|text|border|divide)-(?:white|gray|blue)(?:-\d+)?(?:\/\d+)?/g)) {
    used.add(m[0]);
  }
}

// 遮罩类（bg-black*）与彩色按钮上的白字（text-white）保持原样，不在覆盖清单内
const overrideable = [...used].filter((c) => !c.startsWith('bg-black') && c !== 'text-white');
const missing = [];
for (const cls of overrideable) {
  // CSS 里类名的转义写法：冒号与斜杠前加反斜杠，如 dark\:bg-gray-800\/60
  const escaped = cls.replace(/:/g, '\\:').replace(/\//g, '\\/');
  const covered = ['theme-christmas', 'theme-spring'].every(
    (t) => css.includes(`html.${t} .${escaped}`),
  );
  if (!covered) missing.push(cls);
}
assert(missing.length === 0, `CSS 覆盖了全部 ${overrideable.length} 个灰/白/蓝色类（含 dark: 变体${missing.length ? `，缺失：${missing.join(', ')}` : ''}）`);

// 防闪烁：根布局内联脚本需恢复节日主题
const rootLayout = read('app/layout.tsx');
assert(
  rootLayout.includes('"festive-theme"') && rootLayout.includes('"theme-" + festive'),
  '根布局防闪烁脚本会提前恢复节日主题类',
);

console.log('');
if (failures.length === 0) {
  console.log('全部通过：节日主题切换按钮的接入、循环顺序与配色覆盖符合预期。');
  process.exit(0);
} else {
  console.log(`失败 ${failures.length} 项：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
