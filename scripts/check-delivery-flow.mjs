#!/usr/bin/env node
// 冒烟脚本：验证「需求与交付流程」的线上交付链路（测试需求 7216118409）。
// 思路：不启动浏览器，核对交付闭环的四件事——
//   1. 本地仓库 HEAD 与线上 /api/version 返回的 commit 一致（改动已部署生效）；
//   2. 线上主入口 /login 返回 HTTP 200（服务可用）；
//   3. /api/version 返回的 builtAt 非 unknown（构建版本文件已写入）；
//   4. 本地工作区没有未提交的已跟踪源码改动（交付物完整）。
// 用法：
//   node scripts/check-delivery-flow.mjs
//   node scripts/check-delivery-flow.mjs --base-url http://127.0.0.1:3100
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// 线上地址：优先命令行 --base-url，其次环境变量 WORKBENCH_BASE_URL，默认本机 3100 端口
function resolveBaseUrl() {
  const idx = process.argv.indexOf('--base-url');
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1].replace(/\/+$/, '');
  const fromEnv = process.env.CHECK_BASE_URL || process.env.WORKBENCH_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  return 'http://127.0.0.1:3100';
}

const baseUrl = resolveBaseUrl();
const failures = [];
const assert = (cond, label, detail = '') => {
  if (cond) {
    console.log(`  ✅ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ❌ ${label}${detail ? `：${detail}` : ''}`);
  }
};

// ---------- 1. 本地仓库 HEAD ----------
const headRun = spawnSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
const localHead = (headRun.stdout || '').trim();
assert(headRun.status === 0 && /^[0-9a-f]{40}$/.test(localHead), '本地仓库 HEAD 可读取', (headRun.stderr || '').trim());
console.log(`     本地 HEAD：${localHead || 'unknown'}`);

// ---------- 2. 线上 /api/version ----------
let version = null;
try {
  const res = await fetch(`${baseUrl}/api/version`, { signal: AbortSignal.timeout(8000) });
  if (res.ok) version = await res.json();
  assert(res.ok, '/api/version 接口可访问（HTTP 200）', `HTTP ${res.status}`);
} catch (err) {
  assert(false, '/api/version 接口可访问（HTTP 200）', `请求失败：${err.message}`);
}

if (version) {
  const commit = typeof version.commit === 'string' ? version.commit : 'unknown';
  const builtAt = typeof version.builtAt === 'string' ? version.builtAt : 'unknown';
  console.log(`     线上 commit：${commit}，构建时间：${builtAt}`);
  assert(commit !== 'unknown', '/api/version 返回真实 commit（非 unknown）');
  assert(builtAt !== 'unknown', '/api/version 返回真实构建时间（非 unknown）');
  assert(
    commit === localHead,
    '线上运行的 commit 与本地 HEAD 一致（改动已部署生效）',
    `线上 ${commit}，本地 ${localHead}`,
  );
}

// ---------- 3. 线上服务自检 ----------
try {
  const res = await fetch(`${baseUrl}/login`, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  assert(res.status === 200, '/login 页面返回 HTTP 200（服务可用）', `HTTP ${res.status}`);
} catch (err) {
  assert(false, '/login 页面返回 HTTP 200（服务可用）', `请求失败：${err.message}`);
}

// ---------- 4. 工作区已跟踪源码无未提交改动 ----------
// 说明：data/ 下的 SQLite 运行文件（*.db / *.db-wal / *.db-shm）由服务运行时写入，
// 不属于源码交付物，不计入未提交改动。
const statusRun = spawnSync('git', ['-C', repoRoot, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' });
const dirtyLines = (statusRun.stdout || '')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !/^[MADRCU? ]+\s+data\/.*\.(db|db-wal|db-shm)$/.test(l));
assert(statusRun.status === 0 && dirtyLines.length === 0, '工作区已跟踪源码无未提交改动', dirtyLines.join('；'));

// ---------- 汇总 ----------
if (failures.length === 0) {
  console.log('交付链路检查全部通过。');
  process.exit(0);
} else {
  console.log(`交付链路检查失败 ${failures.length} 项：请查看 .deploy.log 与 .next-server.log 排查。`);
  process.exit(1);
}
