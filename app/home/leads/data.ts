/** 【线索】栏目静态数据：50 条 AI 模拟线索，字段与取值规则见技术方案 DES-3。
 * 数据已按线索日期倒序书写（生成时一次固化，之后与代码同版本管理）。 */
export type LeadRow = {
  /** 客户名称 */
  customerName: string;
  /** 所在城市 */
  city: string;
  /** 所属行业 */
  industry: string;
  /** 企业规模（五档固定值之一） */
  scale: string;
  /** 线索日期（YYYY-MM-DD，最近 12 个月内） */
  date: string;
  /** 成单可能性预估（0%-100%） */
  probability: string;
  /** 建联层级：对接专员 / 部门负责人 / 核心决策人 */
  contactLevel: string;
};

export const LEADS: LeadRow[] = [
  { customerName: "数联云智科技（北京）有限公司", city: "北京", industry: "互联网", scale: "10 人以下", date: "2026-12-07", probability: "85%", contactLevel: "核心决策人" },
  { customerName: "上海铂澜信息科技有限公司", city: "上海", industry: "互联网", scale: "10-50 人", date: "2026-12-05", probability: "72%", contactLevel: "核心决策人" },
  { customerName: "深圳市启澜电子商务有限公司", city: "深圳", industry: "消费零售", scale: "50-200 人", date: "2026-12-03", probability: "68%", contactLevel: "核心决策人" },
  { customerName: "广州悦达供应链管理有限公司", city: "广州", industry: "消费零售", scale: "200-1000 人", date: "2026-11-30", probability: "65%", contactLevel: "核心决策人" },
  { customerName: "杭州帆图数据科技有限公司", city: "杭州", industry: "互联网", scale: "1000 人以上", date: "2026-11-28", probability: "62%", contactLevel: "核心决策人" },
  { customerName: "成都拾光餐饮管理有限公司", city: "成都", industry: "消费零售", scale: "10 人以下", date: "2026-11-25", probability: "60%", contactLevel: "核心决策人" },
  { customerName: "武汉楚天精工机械有限公司", city: "武汉", industry: "制造业", scale: "10-50 人", date: "2026-11-22", probability: "88%", contactLevel: "核心决策人" },
  { customerName: "苏州徕卡智能装备有限公司", city: "苏州", industry: "制造业", scale: "50-200 人", date: "2026-11-20", probability: "75%", contactLevel: "核心决策人" },
  { customerName: "西安秦风智能制造有限公司", city: "西安", industry: "制造业", scale: "200-1000 人", date: "2026-11-17", probability: "63%", contactLevel: "部门负责人" },
  { customerName: "长沙麓山食品有限公司", city: "长沙", industry: "消费零售", scale: "1000 人以上", date: "2026-11-14", probability: "61%", contactLevel: "部门负责人" },
  { customerName: "北京华码智控软件有限公司", city: "北京", industry: "企业服务", scale: "10 人以下", date: "2026-11-12", probability: "70%", contactLevel: "部门负责人" },
  { customerName: "上海律动信息技术有限公司", city: "上海", industry: "互联网", scale: "10-50 人", date: "2026-11-09", probability: "66%", contactLevel: "部门负责人" },
  { customerName: "广州市南华医疗器械有限公司", city: "广州", industry: "医疗健康", scale: "50-200 人", date: "2026-11-06", probability: "82%", contactLevel: "部门负责人" },
  { customerName: "深圳市睿康生物科技有限公司", city: "深圳", industry: "医疗健康", scale: "200-1000 人", date: "2026-11-04", probability: "64%", contactLevel: "部门负责人" },
  { customerName: "杭州云栖教育科技有限公司", city: "杭州", industry: "教育培训", scale: "1000 人以上", date: "2026-11-01", probability: "62%", contactLevel: "部门负责人" },
  { customerName: "成都蓉帆汽车零部件有限公司", city: "成都", industry: "制造业", scale: "10 人以下", date: "2026-10-29", probability: "60%", contactLevel: "部门负责人" },
  { customerName: "武汉光谷电气自动化有限公司", city: "武汉", industry: "制造业", scale: "10-50 人", date: "2026-10-26", probability: "76%", contactLevel: "部门负责人" },
  { customerName: "苏州金鸡湖精密仪器有限公司", city: "苏州", industry: "制造业", scale: "50-200 人", date: "2026-10-24", probability: "55%", contactLevel: "部门负责人" },
  { customerName: "南京紫金山工业设计有限公司", city: "南京", industry: "制造业", scale: "200-1000 人", date: "2026-10-21", probability: "48%", contactLevel: "部门负责人" },
  { customerName: "重庆两江智能制造有限公司", city: "重庆", industry: "制造业", scale: "1000 人以上", date: "2026-10-18", probability: "42%", contactLevel: "部门负责人" },
  { customerName: "北京中科启明医药研究有限公司", city: "北京", industry: "医疗健康", scale: "10 人以下", date: "2026-10-15", probability: "58%", contactLevel: "部门负责人" },
  { customerName: "上海申瑞医疗器械有限公司", city: "上海", industry: "医疗健康", scale: "10-50 人", date: "2026-10-12", probability: "45%", contactLevel: "部门负责人" },
  { customerName: "深圳前海云端科技有限公司", city: "深圳", industry: "互联网", scale: "50-200 人", date: "2026-10-09", probability: "52%", contactLevel: "对接专员" },
  { customerName: "广州天河在线教育科技有限公司", city: "广州", industry: "教育培训", scale: "200-1000 人", date: "2026-10-06", probability: "38%", contactLevel: "对接专员" },
  { customerName: "杭州未来科技冷链物流有限公司", city: "杭州", industry: "消费零售", scale: "1000 人以上", date: "2026-10-03", probability: "56%", contactLevel: "对接专员" },
  { customerName: "成都锦程财税咨询有限公司", city: "成都", industry: "企业服务", scale: "10 人以下", date: "2026-09-30", probability: "40%", contactLevel: "对接专员" },
  { customerName: "武汉知行人力资源服务有限公司", city: "武汉", industry: "企业服务", scale: "10-50 人", date: "2026-09-27", probability: "47%", contactLevel: "对接专员" },
  { customerName: "苏州工业园区纳米新材料有限公司", city: "苏州", industry: "制造业", scale: "50-200 人", date: "2026-09-24", probability: "53%", contactLevel: "对接专员" },
  { customerName: "西安高新区软件外包有限公司", city: "西安", industry: "企业服务", scale: "200-1000 人", date: "2026-09-21", probability: "35%", contactLevel: "对接专员" },
  { customerName: "长沙橘子洲文化科技有限公司", city: "长沙", industry: "互联网", scale: "1000 人以上", date: "2026-09-18", probability: "50%", contactLevel: "对接专员" },
  { customerName: "青岛海尔湾海洋装备有限公司", city: "青岛", industry: "制造业", scale: "10 人以下", date: "2026-09-14", probability: "44%", contactLevel: "对接专员" },
  { customerName: "无锡太湖传感器技术有限公司", city: "无锡", industry: "制造业", scale: "10-50 人", date: "2026-09-11", probability: "57%", contactLevel: "对接专员" },
  { customerName: "宁波甬江模具制造有限公司", city: "宁波", industry: "制造业", scale: "50-200 人", date: "2026-09-08", probability: "30%", contactLevel: "对接专员" },
  { customerName: "佛山顺德家电智造有限公司", city: "佛山", industry: "制造业", scale: "200-1000 人", date: "2026-09-05", probability: "39%", contactLevel: "对接专员" },
  { customerName: "东莞松山湖电子科技有限公司", city: "东莞", industry: "制造业", scale: "1000 人以上", date: "2026-09-01", probability: "46%", contactLevel: "对接专员" },
  { customerName: "泉州晋江品牌服饰有限公司", city: "泉州", industry: "消费零售", scale: "10 人以下", date: "2026-08-29", probability: "33%", contactLevel: "核心决策人" },
  { customerName: "厦门鹭岛跨境电子商务有限公司", city: "厦门", industry: "消费零售", scale: "10-50 人", date: "2026-08-25", probability: "41%", contactLevel: "核心决策人" },
  { customerName: "合肥科大智能装备有限公司", city: "合肥", industry: "制造业", scale: "50-200 人", date: "2026-08-21", probability: "49%", contactLevel: "核心决策人" },
  { customerName: "郑州中原食品集团有限公司", city: "郑州", industry: "消费零售", scale: "200-1000 人", date: "2026-08-18", probability: "36%", contactLevel: "核心决策人" },
  { customerName: "济南齐鲁软件科技有限公司", city: "济南", industry: "企业服务", scale: "1000 人以上", date: "2026-08-14", probability: "28%", contactLevel: "部门负责人" },
  { customerName: "天津滨海新区海洋工程有限公司", city: "天津", industry: "制造业", scale: "10 人以下", date: "2026-08-10", probability: "51%", contactLevel: "部门负责人" },
  { customerName: "大连东北亚航运服务有限公司", city: "大连", industry: "企业服务", scale: "10-50 人", date: "2026-08-06", probability: "43%", contactLevel: "部门负责人" },
  { customerName: "沈阳皇姑重型机械有限公司", city: "沈阳", industry: "制造业", scale: "50-200 人", date: "2026-08-01", probability: "59%", contactLevel: "部门负责人" },
  { customerName: "昆明滇池康养文旅有限公司", city: "昆明", industry: "消费零售", scale: "200-1000 人", date: "2026-07-27", probability: "8%", contactLevel: "部门负责人" },
  { customerName: "南宁东盟跨境电商有限公司", city: "南宁", industry: "消费零售", scale: "1000 人以上", date: "2026-07-22", probability: "22%", contactLevel: "部门负责人" },
  { customerName: "贵阳大数据安全科技有限公司", city: "贵阳", industry: "互联网", scale: "10 人以下", date: "2026-07-16", probability: "6%", contactLevel: "部门负责人" },
  { customerName: "兰州黄河水利工程有限公司", city: "兰州", industry: "制造业", scale: "10-50 人", date: "2026-07-10", probability: "15%", contactLevel: "对接专员" },
  { customerName: "乌鲁木齐天山能源科技有限公司", city: "乌鲁木齐", industry: "企业服务", scale: "50-200 人", date: "2026-07-04", probability: "9%", contactLevel: "对接专员" },
  { customerName: "珠海格力湾机器人有限公司", city: "珠海", industry: "制造业", scale: "200-1000 人", date: "2026-06-28", probability: "26%", contactLevel: "对接专员" },
  { customerName: "石家庄燕赵医药流通有限公司", city: "石家庄", industry: "医疗健康", scale: "1000 人以上", date: "2026-06-21", probability: "12%", contactLevel: "对接专员" },
];
