/** 【成员角色】栏目静态数据：6 个角色分组与人员（与需求表格逐字一致）。 */
export type RoleGroup = {
  /** 角色名 */
  role: string;
  /** 该角色下的人员名单（同一人在多角色下重复出现为配置本身，不做去重） */
  members: string[];
};

export const ROLE_GROUPS: RoleGroup[] = [
  { role: "co-CEO", members: ["Victor Hale", "Grace Lin"] },
  { role: "co-COO", members: ["Victor Hale", "Owen Qi"] },
  { role: "PMO", members: ["Emma Chow"] },
  { role: "CFO", members: ["Emma Chow"] },
  { role: "顾问团", members: ["Felix Ge", "Grace Lin", "Owen Qi", "Ryan Taylor", "Ethan Pei", "Ivy Wong", "Simon Shi", "Kevin"] },
  { role: "研发团", members: ["Ryan Taylor", "Ivy Wong", "Ethan Pei"] },
];
