#!/usr/bin/env node
// 冒烟测试：节日主题已整体移除（工作项 7207304054，删除原需求 7206855947 的功能）。
// 思路：不启动浏览器，静态核对四件事——
//   1. 节日切换组件文件已删除；
//   2. 顶栏 layout 不再渲染任何节日主题组件；
//   3. globals.css 不再包含 theme-christmas / theme-spring 覆盖规则；
//   4. 根布局防闪烁脚本不再恢复节日主题（避免老用户 localStorage 残留值继续生效）。
// 用法：node scripts/check-festive-theme.mjs
import { readFileSync, existsSync } from 'node:fs';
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
  !existsSync(join(repoRoot, 'app/home/components/FestiveThemeToggle.tsx')),
  '节日主题切换组件文件已删除',
);

// ---------- 2. 顶栏不再渲染节日组件 ----------
const homeLayout = read('app/home/layout.tsx');
assert(
  !homeLayout.includes('FestiveThemeToggle'),
  '顶栏 layout 不再引入 FestiveThemeToggle',
);
assert(
  /<ReminderBell \/>/.test(homeLayout),
  '通知铃铛仍正常渲染（顶栏其余部分不受影响）',
);

// ---------- 3. CSS 覆盖规则已清空 ----------
const css = read('app/globals.css');
for (const theme of ['theme-christmas', 'theme-spring']) {
  assert(!css.includes(theme), `globals.css 不再包含 ${theme} 规则`);
}

// ---------- 4. 根布局不再恢复节日主题 ----------
const rootLayout = read('app/layout.tsx');
assert(
  !rootLayout.includes('festive-theme') && !rootLayout.includes('"theme-" + festive'),
  '根布局防闪烁脚本不再恢复节日主题类',
);
// 暗夜模式也已在后续需求 7242111734 中移除，根布局不再有任何主题初始化脚本
assert(
  !rootLayout.includes('classList.add("dark")'),
  '暗夜模式初始化脚本已按需求 7242111734 移除',
);

// ---------- 5. 其余代码无残留引用 ----------
import { readdirSync, statSync } from 'node:fs';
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
const stale = files.filter((f) => /FestiveTheme|festive-theme/.test(readFileSync(f, 'utf8')));
assert(
  stale.length === 0,
  `app/ 与 lib/ 源码无 FestiveTheme / festive-theme 残留引用${stale.length ? `，残留：${stale.map((f) => f.slice(repoRoot.length + 1)).join(', ')}` : ''}`,
);

console.log('');
if (failures.length === 0) {
  console.log('全部通过：节日主题已彻底移除，界面回归常规样式。');
  process.exit(0);
} else {
  console.log(`失败 ${failures.length} 项：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
