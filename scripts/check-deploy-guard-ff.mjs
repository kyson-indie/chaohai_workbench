#!/usr/bin/env node
// 冒烟测试：deploy-guard.sh「远端领先且本地可安全 fast-forward 时先拉齐再自愈」分支（缺陷 7205200835）。
// 思路：在临时目录搭一个迷你「服务器仓库（app）+ GitHub 远端（bare 仓库）」，
// 桩掉 curl（/api/version 返回本地 HEAD，模拟「线上跑的就是本地 HEAD」）、
// 桩掉 deploy/auto-update.sh（写 .build-info 并打日志），然后跑真实的 deploy-guard.sh。
// 场景：
//   1. 远端领先、本地可 ff（外部经 GitHub PR 合入的提交）→ 本地 HEAD 自动快进、无告警；
//   2. 远端与本地分叉 → 本地分支绝不被自动合并，只走常规自愈 + 告警；
//   3. 远端与线上一致 → 零输出、零副作用。
// 用法：node scripts/check-deploy-guard-ff.mjs
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const guardReal = join(repoRoot, 'deploy', 'deploy-guard.sh');

// 所有测试提交统一用「30 分钟前」的提交时间，保证守护脚本的 AGE_MIN ≥ DELAY_MIN（2 分钟）
const commitDate = new Date(Date.now() - 30 * 60 * 1000).toISOString();

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.error) throw new Error(`无法执行 ${cmd}: ${r.error.message}`);
  return r;
};
const git = (cwd, args) => run('git', ['-C', cwd, ...args]);
const gitOut = (cwd, args) => git(cwd, args).stdout.trim();

// ---------- 搭建一个场景沙箱：app（服务器本地仓库）+ gh（GitHub 远端 bare 仓库） ----------
function buildSandbox(tag) {
  const root = mkdtempSync(join(tmpdir(), `guard-ff-${tag}-`));
  const app = join(root, 'app');
  const gh = join(root, 'github.git');

  run('git', ['init', '-q', '-b', 'main', app]);
  run('git', ['init', '-q', '--bare', '-b', 'main', gh]);
  for (const repo of [app]) {
    git(repo, ['config', 'user.name', 'smoke-test']);
    git(repo, ['config', 'user.email', 'smoke-test@example.com']);
  }
  git(app, ['remote', 'add', 'origin', gh]);

  // 真实守护脚本 + 桩版 auto-update（构建/重启用写 .build-info 模拟）
  mkdirSync(join(app, 'deploy'));
  const stubUpdate = join(app, 'deploy', 'auto-update.sh');
  writeFileSync(
    stubUpdate,
    [
      '#!/usr/bin/env bash',
      'cd "$(dirname "$0")/.."',
      'printf \'{"commit":"%s","builtAt":"stub"}\\n\' "$(git rev-parse HEAD)" > .build-info',
      'echo "[stub-auto-update] 已构建并上线 $(git rev-parse --short HEAD)"',
    ].join('\n') + '\n',
  );
  chmodSync(stubUpdate, 0o755);
  run('cp', [guardReal, join(app, 'deploy', 'deploy-guard.sh')]);

  // 告警 webhook 指向不可达地址（curl 已被桩替换，不会真的发出）
  writeFileSync(join(app, 'deploy', '.alert-webhook'), 'http://127.0.0.1:1/no-send\n');

  // 桩 curl：/api/version 返回与真实 /api/version 同构的 JSON（commit 为本地 HEAD）；
  // 返回格式必须与 sed 提取模式匹配，否则会被滤成空串误触发告警分支
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const stubCurl = join(bin, 'curl');
  writeFileSync(
    stubCurl,
    [
      '#!/bin/sh',
      'case "$*" in',
      '  *"/api/version"*) printf \'{"commit":"%s","builtAt":"stub"}\\n\' "$(git -C "$FAKE_APP_DIR" rev-parse HEAD)" ;;',
      'esac',
      'exit 0',
    ].join('\n') + '\n',
  );
  chmodSync(stubCurl, 0o755);

  // 初始提交 A（服务器基线）
  writeFileSync(join(app, 'hello.txt'), 'base\n');
  git(app, ['add', '-A']);
  const envDate = {
    GIT_AUTHOR_DATE: commitDate,
    GIT_COMMITTER_DATE: commitDate,
  };
  run('git', ['-C', app, 'commit', '-q', '-m', 'base A'], { env: { ...process.env, ...envDate } });
  const A = gitOut(app, ['rev-parse', 'HEAD']);
  // .build-info 保持未提交状态（与服务器实际一致：线上版本文件不入库），内容指向当前 HEAD
  writeFileSync(join(app, '.build-info'), `{"commit":"${A}","builtAt":"stub"}\n`);
  git(app, ['push', '-q', 'origin', 'main']);

  return { root, app, gh, bin, envDate };
}

// 在远端（GitHub 侧）制造一个领先提交 B：外部经 PR 合入 main
function commitOnRemote(sandbox, tag) {
  const ext = join(sandbox.root, `ext-${tag}`);
  run('git', ['clone', '-q', sandbox.gh, ext]);
  git(ext, ['config', 'user.name', 'external']);
  git(ext, ['config', 'user.email', 'external@example.com']);
  writeFileSync(join(ext, 'external-fix.txt'), `${tag}\n`);
  git(ext, ['add', '-A']);
  run('git', ['-C', ext, 'commit', '-q', '-m', `external ${tag}`], {
    env: { ...process.env, GIT_AUTHOR_DATE: commitDate, GIT_COMMITTER_DATE: commitDate },
  });
  git(ext, ['push', '-q', 'origin', 'main']);
  rmSync(ext, { recursive: true, force: true });
  return gitOut(sandbox.gh, ['rev-parse', 'main']);
}

function runGuard(sandbox) {
  return run('bash', [join(sandbox.app, 'deploy', 'deploy-guard.sh')], {
    cwd: sandbox.app,
    env: {
      ...process.env,
      PATH: `${sandbox.bin}:${process.env.PATH || ''}`,
      FAKE_APP_DIR: sandbox.app,
    },
  });
}

// ---------- 断言 ----------
const failures = [];
const assert = (cond, label) => {
  if (cond) {
    console.log(`  ✅ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ❌ ${label}`);
  }
};

console.log('场景 1：远端领先且本地可 fast-forward → 自动拉齐并构建，不告警');
{
  const sb = buildSandbox('ff');
  const B = commitOnRemote(sb, 'fix-B');
  const r = runGuard(sb);
  const head = gitOut(sb.app, ['rev-parse', 'HEAD']);
  assert(r.status === 0, '守护脚本正常退出 (exit 0)');
  assert(head === B, `本地 HEAD 已快进到远端 ${B.slice(0, 7)}`);
  assert(r.stdout.includes('已安全快进到'), '日志出现「已安全快进」记录');
  assert(readFileSync(join(sb.app, '.build-info'), 'utf8').includes(B), '拉齐后触发了构建（.build-info 更新为远端提交）');
  assert(!existsSync(join(sb.app, '.deploy-guard-state')), '未产生告警状态文件（自愈成功不告警）');
  rmSync(sb.root, { recursive: true, force: true });
}

console.log('场景 2：远端与本地分叉 → 不自动合并本地分支，仅常规自愈 + 告警');
{
  const sb = buildSandbox('diverge');
  const B = commitOnRemote(sb, 'fix-B');
  // 服务器本地也有一笔独立提交 C（本地是唯一事实源，不可被远端覆盖/自动合并）
  writeFileSync(join(sb.app, 'local-commit.txt'), 'local\n');
  git(sb.app, ['add', '-A']);
  run('git', ['-C', sb.app, 'commit', '-q', '-m', 'local C'], {
    env: { ...process.env, GIT_AUTHOR_DATE: commitDate, GIT_COMMITTER_DATE: commitDate },
  });
  const C = gitOut(sb.app, ['rev-parse', 'HEAD']);

  const r = runGuard(sb);
  const head = gitOut(sb.app, ['rev-parse', 'HEAD']);
  assert(r.status === 0, '守护脚本正常退出 (exit 0)');
  assert(head === C, `本地 HEAD 保持本地提交 ${C.slice(0, 7)}，未被自动合并`);
  assert(!r.stdout.includes('已安全快进到'), '分叉场景没有执行 fast-forward');
  assert(r.stdout.includes('部署异常') && r.stdout.includes('自愈失败'), '分叉场景发出告警（人工介入）');
  assert(existsSync(join(sb.app, '.deploy-guard-state')), '告警已按天去重记录到状态文件');
  rmSync(sb.root, { recursive: true, force: true });
}

console.log('场景 3：远端与线上一致 → 零输出、零副作用');
{
  const sb = buildSandbox('ok');
  const before = gitOut(sb.app, ['rev-parse', 'HEAD']);
  const r = runGuard(sb);
  assert(r.status === 0, '守护脚本正常退出 (exit 0)');
  assert(r.stdout === '' && (r.stderr || '') === '', '完全无输出（幂等）');
  assert(gitOut(sb.app, ['rev-parse', 'HEAD']) === before, '本地 HEAD 未被改动');
  assert(!existsSync(join(sb.app, '.deploy-guard-state')), '无告警状态文件');
  rmSync(sb.root, { recursive: true, force: true });
}

console.log('');
if (failures.length === 0) {
  console.log('全部通过：deploy-guard.sh 快进拉齐自愈分支行为符合预期。');
  process.exit(0);
} else {
  console.log(`失败 ${failures.length} 项：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
