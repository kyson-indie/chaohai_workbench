/** 【伙伴】栏目静态数据：20 条 AI 模拟伙伴公司，字段与取值规则见技术方案 DES-4。
 * selling 与 clients 正相关（selling ≈ round(clients / 6) ± 2，夹在 0-30）。 */
export type PartnerRow = {
  /** 公司名称 */
  companyName: string;
  /** 所在城市 */
  city: string;
  /** 协作服务客户数量（0-200 整数） */
  clients: number;
  /** 正在推进销售客户数量（0-30 整数） */
  selling: number;
  /** 合作时长（3 个月 ~ 5 年） */
  duration: string;
};

export const PARTNERS: PartnerRow[] = [
  { companyName: "北京协创企业服务有限公司", city: "北京", clients: 182, selling: 29, duration: "4 年半" },
  { companyName: "上海联纵信息技术服务有限公司", city: "上海", clients: 165, selling: 26, duration: "4 年" },
  { companyName: "深圳市标前咨询管理有限公司", city: "深圳", clients: 150, selling: 24, duration: "3 年半" },
  { companyName: "广州智合营销策划有限公司", city: "广州", clients: 138, selling: 21, duration: "3 年" },
  { companyName: "杭州云伴数字化服务公司", city: "杭州", clients: 126, selling: 19, duration: "2 年半" },
  { companyName: "北京博思商政企业服务有限公司", city: "北京", clients: 112, selling: 17, duration: "2 年" },
  { companyName: "上海同略信息科技有限公司", city: "上海", clients: 98, selling: 14, duration: "2 年" },
  { companyName: "深圳市众行培训服务有限公司", city: "深圳", clients: 88, selling: 13, duration: "1 年半" },
  { companyName: "广州弈略网络科技有限公司", city: "广州", clients: 76, selling: 11, duration: "1 年半" },
  { companyName: "杭州启点财税服务有限公司", city: "杭州", clients: 65, selling: 9, duration: "1 年" },
  { companyName: "北京助企合规咨询有限公司", city: "北京", clients: 55, selling: 8, duration: "1 年" },
  { companyName: "上海斯麦尔知识产权代理有限公司", city: "上海", clients: 46, selling: 7, duration: "11 个月" },
  { companyName: "深圳市快维软件外包有限公司", city: "深圳", clients: 38, selling: 6, duration: "10 个月" },
  { companyName: "广州速盈人力咨询有限公司", city: "广州", clients: 30, selling: 5, duration: "9 个月" },
  { companyName: "杭州智信财税咨询服务有限公司", city: "杭州", clients: 24, selling: 4, duration: "8 个月" },
  { companyName: "北京法伴企业服务有限公司", city: "北京", clients: 18, selling: 3, duration: "7 个月" },
  { companyName: "上海旌准检测技术有限公司", city: "上海", clients: 13, selling: 2, duration: "6 个月" },
  { companyName: "深圳市蓝海云客服外包有限公司", city: "深圳", clients: 9, selling: 1, duration: "5 个月" },
  { companyName: "广州云梯法务咨询有限公司", city: "广州", clients: 6, selling: 1, duration: "4 个月" },
  { companyName: "杭州绿洲品牌设计有限公司", city: "杭州", clients: 3, selling: 0, duration: "3 个月" },
];
