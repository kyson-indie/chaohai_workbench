#!/usr/bin/env node
// 冒烟测试：工作台圣诞主题（需求 7242865969）——红绿 + 黄铜配色，简约改主题，无圣诞图案。
// 思路：不启动浏览器，静态核对六件事——
//   1. 圣诞主题切换组件存在，且在桌面顶栏、移动端抽屉的铃铛旁渲染；
//   2. 根布局有防闪烁脚本，按 localStorage("christmas-theme") 恢复 theme-christmas 类；
//   3. globals.css 包含 theme-christmas 覆盖规则，主色为深松绿 + 节日红 + 黄铜金；
//   4. 覆盖规则包含页面实际使用的品牌主色（#3370ff 系列）与灰色系；
//   5. 不出现圣诞树/麋鹿/圣诞老人等装饰图案（源码中无对应绘制/文案）；
//   6. 暗夜模式未回归（仍无 dark: 主题类与 ThemeToggle）。
// 用法：node scripts/check-festive-theme.mjs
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

// ---------- 1. 切换组件与入口 ----------
const togglePath = 'app/home/components/ChristmasThemeToggle.tsx';
assert(existsSync(join(repoRoot, togglePath)), '圣诞主题切换组件 ChristmasThemeToggle.tsx 存在');
const toggleSource = existsSync(join(repoRoot, togglePath)) ? read(togglePath) : '';
assert(
  toggleSource.includes('theme-christmas') && toggleSource.includes('christmas-theme'),
  '切换组件使用 theme-christmas 类与 christmas-theme 本地存储键',
);
const homeLayout = read('app/home/layout.tsx');
assert(
  homeLayout.includes('ChristmasThemeToggle') && /<ChristmasThemeToggle \/>/.test(homeLayout),
  '桌面端顶栏渲染 ChristmasThemeToggle',
);
assert(/<ReminderBell \/>/.test(homeLayout), '顶栏提醒铃铛仍正常渲染');
const mobileNav = read('app/home/components/MobileNav.tsx');
assert(
  /<ChristmasThemeToggle \/>/.test(mobileNav),
  '移动端抽屉渲染 ChristmasThemeToggle',
);
assert(/<ReminderBell \/>/.test(mobileNav), '移动端提醒铃铛仍正常渲染');

// ---------- 2. 根布局防闪烁脚本 ----------
const rootLayout = read('app/layout.tsx');
assert(
  rootLayout.includes('theme-christmas') && rootLayout.includes('christmas-theme'),
  '根布局防闪烁脚本按 christmas-theme 恢复 theme-christmas 类',
);

// ---------- 3. CSS 覆盖规则与配色 ----------
const css = read('app/globals.css');
assert(css.includes('html.theme-christmas'), 'globals.css 包含 html.theme-christmas 覆盖规则');
// 红绿 + 黄铜：深松绿主色、节日红、黄铜金边框
assert(css.includes('#006241'), '主色使用深松绿（#006241）');
assert(css.includes('#c8102e'), '节庆强调使用节日红（#c8102e）');
assert(css.includes('#d8c39a'), '边框使用黄铜金（#d8c39a）');
// 品牌主色与灰色系覆盖（页面实际在用的类）
assert(
  css.includes('bg-\\[\\#3370ff\\]') && css.includes('text-\\[\\#3370ff\\]'),
  '覆盖页面实际使用的品牌主色 #3370ff 类',
);
assert(
  css.includes('html.theme-christmas .bg-white') && css.includes('html.theme-christmas .text-gray-600'),
  '覆盖常规白色表面与灰色文字类',
);

// ---------- 4. 无圣诞树/麋鹿/圣诞老人等装饰图案 ----------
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
// 去掉注释后再检查图案关键词（注释里会说明“不出现圣诞树等图案”）
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const forbidden = /圣诞树|麋鹿|驯鹿|圣诞老人|christmas-tree|reindeer|santa/i;
const hit = files.filter((f) => forbidden.test(stripComments(readFileSync(f, 'utf8'))));
assert(
  hit.length === 0,
  `源码中无圣诞树/麋鹿/圣诞老人等装饰图案${hit.length ? `，命中：${hit.map((f) => f.slice(repoRoot.length + 1)).join(', ')}` : ''}`,
);

// ---------- 5. 暗夜模式未回归 ----------
const darkToken = /[ \t]dark:[A-Za-z0-9_[\]\-#/%().]+/;
const darkHit = files.filter((f) => {
  const text = readFileSync(f, 'utf8');
  // 只匹配独立的 ThemeToggle（暗夜模式），ChristmasThemeToggle 是本次圣诞主题组件
  return darkToken.test(text) || /\bThemeToggle\b/.test(text);
});
assert(
  darkHit.length === 0,
  `无 dark: 主题类 / 暗夜 ThemeToggle 回归${darkHit.length ? `，命中：${darkHit.map((f) => f.slice(repoRoot.length + 1)).join(', ')}` : ''}`,
);

console.log('');
if (failures.length === 0) {
  console.log('全部通过：圣诞主题（红绿+黄铜）已接入，且未引入装饰图案与暗夜模式。');
  process.exit(0);
} else {
  console.log(`失败 ${failures.length} 项：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
