#!/usr/bin/env node
/**
 * 三个静态栏目（成员角色/线索/伙伴）冒烟脚本（防回归）：
 * 直接读取源码内的静态数据与菜单配置，校验数量、字段取值、排序与正相关，
 * 不依赖数据库与网络，一条命令即可复核 REQ-001~004 的机器可判部分。
 *
 * 运行：node scripts/check-static-columns.mjs
 * 退出码：0 全部通过；非 0 有断言失败（输出会指明哪一步）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

let failed = 0;
function assert(name, cond, detail = "") {
  if (cond) {
    console.log(`PASS: ${name}${detail ? `（${detail}）` : ""}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? `（${detail}）` : ""}`);
  }
}

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

// ---------- 1. 菜单结构（REQ-001） ----------
const menuSrc = read("app/home/menu.tsx");
const keyOrder = [...menuSrc.matchAll(/key: "([a-z]+)", label: "([^"]+)"/g)].map(
  (m) => ({ key: m[1], label: m[2] }),
);
assert("菜单条目共 6 项", keyOrder.length === 6, `实际 ${keyOrder.length}`);
assert(
  "菜单前三项依次为 成员角色/线索/伙伴",
  keyOrder[0]?.key === "roles" &&
    keyOrder[1]?.key === "leads" &&
    keyOrder[2]?.key === "partners",
  keyOrder.slice(0, 3).map((k) => k.key).join(" > "),
);
assert(
  "原有栏目 售前/交接/运营 仍按原顺序保留",
  keyOrder[3]?.key === "presales" &&
    keyOrder[4]?.key === "handover" &&
    keyOrder[5]?.key === "operations",
  keyOrder.slice(3).map((k) => k.key).join(" > "),
);

// ---------- 2. 成员角色（REQ-002） ----------
const rolesSrc = read("app/home/roles/data.ts");
const groups = [...rolesSrc.matchAll(/\{ role: "([^"]+)", members: \[([^\]]*)\] \}/g)].map(
  (m) => ({ role: m[1], members: m[2].split(",").map((s) => s.trim().replace(/"/g, "").replace(/^"|"$/g, "")) }),
);
assert("角色分组恰 6 组", groups.length === 6, `实际 ${groups.length}`);
const expected = [
  { role: "co-CEO", members: ["Victor Hale", "Grace Lin"] },
  { role: "co-COO", members: ["Victor Hale", "Owen Qi"] },
  { role: "PMO", members: ["Emma Chow"] },
  { role: "CFO", members: ["Emma Chow"] },
  { role: "顾问团", members: ["Felix Ge", "Grace Lin", "Owen Qi", "Ryan Taylor", "Ethan Pei", "Ivy Wong", "Simon Shi", "Kevin"] },
  { role: "研发团", members: ["Ryan Taylor", "Ivy Wong", "Ethan Pei"] },
];
for (let i = 0; i < expected.length; i++) {
  const exp = expected[i];
  const got = groups[i];
  assert(
    `角色 ${exp.role} 人员逐项一致`,
    !!got &&
      got.role === exp.role &&
      got.members.length === exp.members.length &&
      got.members.every((m, j) => m === exp.members[j]),
    got ? `${got.role}: ${got.members.join("、")}` : "缺失",
  );
}

// ---------- 3. 线索（REQ-003） ----------
const leadsSrc = read("app/home/leads/data.ts");
const leadBlock = leadsSrc.slice(leadsSrc.indexOf("export const LEADS"));
const leads = [...leadBlock.matchAll(/\{ customerName: "([^"]+)", city: "([^"]+)", industry: "([^"]+)", scale: "([^"]+)", date: "(\d{4}-\d{2}-\d{2})", probability: "(\d+)%", contactLevel: "([^"]+)" \}/g)].map(
  (m) => ({
    customerName: m[1], city: m[2], industry: m[3], scale: m[4],
    date: m[5], probability: m[6], contactLevel: m[7],
  }),
);
assert("线索恰 100 条", leads.length === 100, `实际 ${leads.length}`);
assert("线索 7 字段全非空", leads.every((l) =>
  [l.customerName, l.city, l.industry, l.scale, l.date, l.probability, l.contactLevel].every((v) => v && v.trim() !== "")));
const scales = ["10 人以下", "10-50 人", "50-200 人", "200-1000 人", "1000 人以上"];
assert("企业规模均为五档固定值", leads.every((l) => scales.includes(l.scale)));
const levels = ["对接专员", "部门负责人", "核心决策人"];
assert("建联层级均为三值之一", leads.every((l) => levels.includes(l.contactLevel)));
assert("三种建联层级均有覆盖", levels.every((lv) => leads.some((l) => l.contactLevel === lv)));
const dates = leads.map((l) => l.date);
assert("线索日期无重复", new Set(dates).size === dates.length);
assert("线索按日期倒序", dates.every((d, i) => i === 0 || dates[i - 1] > d));
const probs = leads.map((l) => Number(l.probability));
assert("概率在 0-100 内且格式为 NN%", probs.every((p) => Number.isInteger(p) && p >= 0 && p <= 100));
// 日期跨度不超过 12 个月（以数据自身锚点计算，不依赖运行时钟，避免时间推移导致误报）
const timestamps = dates.map((d) => Date.parse(d));
assert(
  "线索日期跨度不超过 12 个月",
  Math.max(...timestamps) - Math.min(...timestamps) <= 365 * 24 * 3600 * 1000,
);

// ---------- 4. 伙伴（REQ-004） ----------
const partnersSrc = read("app/home/partners/data.ts");
const partnerBlock = partnersSrc.slice(partnersSrc.indexOf("export const PARTNERS"));
const partners = [...partnerBlock.matchAll(/\{ companyName: "([^"]+)", city: "([^"]+)", clients: (\d+), selling: (\d+), duration: "([^"]+)" \}/g)].map(
  (m) => ({ companyName: m[1], city: m[2], clients: Number(m[3]), selling: Number(m[4]), duration: m[5] }),
);
assert("伙伴恰 20 条", partners.length === 20, `实际 ${partners.length}`);
assert("伙伴 clients 在 0-200 整数区间", partners.every((p) => Number.isInteger(p.clients) && p.clients >= 0 && p.clients <= 200));
assert("伙伴 selling 在 0-30 整数区间", partners.every((p) => Number.isInteger(p.selling) && p.selling >= 0 && p.selling <= 30));
assert("伙伴公司名/城市/时长非空", partners.every((p) => p.companyName && p.city && p.duration));
// 正相关稳健检查：clients 前 5 大的 selling 均不低于 clients 后 5 大的 selling 中位数
const sorted = [...partners].sort((a, b) => b.clients - a.clients);
const top5 = sorted.slice(0, 5);
const bottom5 = sorted.slice(-5);
const bottomMedian = [...bottom5.map((p) => p.selling)].sort((a, b) => a - b)[2];
assert(
  "selling 与 clients 正相关（前 5 大伙伴 selling ≥ 后 5 大中位数）",
  top5.every((p) => p.selling >= bottomMedian),
  `top5 selling=${top5.map((p) => p.selling).join(",")} bottom5 中位数=${bottomMedian}`,
);
// 数值同向性：selling ≈ round(clients/6) ± 2
assert(
  "selling ≈ round(clients/6) ± 2",
  partners.every((p) => Math.abs(p.selling - Math.round(p.clients / 6)) <= 2),
);

if (failed > 0) {
  console.error(`\n冒烟未通过：${failed} 项失败`);
  process.exit(1);
}
console.log("\n冒烟全部通过（成员角色/线索/伙伴 静态栏目结构、数据与排序 OK）");
