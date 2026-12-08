import type { ComponentType } from "react";

/**
 * 左侧菜单的集中配置（编译期静态数据）。
 * 扩展方式：数组加一项 + 新建 app/home/<key>/page.tsx，无需改其他代码。
 */
export type MenuItem = {
  /** 路由段，同时用于选中态匹配 */
  key: string;
  /** 中文菜单名 */
  label: string;
  /** 内联 SVG 图标组件（沿用登录页做法，不引第三方图标库） */
  icon: ComponentType<{ className?: string }>;
};

/** 成员角色：多人图标 */
const RolesIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5" />
    <circle cx="16.5" cy="9" r="2.4" />
    <path d="M15.5 14.6c2.6.3 4.5 2.1 5 4.4" />
  </svg>
);

/** 线索：指南针/雷达图标 */
const LeadsIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="4.5" />
    <path d="M12 3.5v3.5M12 17v3.5M3.5 12H7M17 12h3.5" />
    <path d="M12 12l3-3" />
  </svg>
);

/** 伙伴：握手图标 */
const PartnersIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M2.5 12.5l4-4 3 3-2.5 2.5c-.8.8-.8 2 0 2.8.8.8 2 .8 2.8 0l1.7-1.7 3 3c.8.8 2 .8 2.8 0" transform="translate(0,-1)" />
    <path d="M8.5 11.5l2.5-2.5 2 2" transform="translate(0,-1)" />
    <path d="M14.5 6.5l3-3 4 4-2.5 2.5" />
  </svg>
);

const PresalesIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M3 17l4-10 4 10M4.8 13.5h4.4" />
    <path d="M13 7l4.5 4.5L22 7" transform="translate(0,1)" />
  </svg>
);

const HandoverIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M16 3l5 5-5 5" />
    <path d="M4 20V12a4 4 0 0 1 4-4h13" />
  </svg>
);

const OperationsIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <circle cx="12" cy="5" r="2.2" />
    <circle cx="5" cy="19" r="2.2" />
    <circle cx="19" cy="19" r="2.2" />
    <path d="M12 7.2v4.3M12 11.5L6.8 17M12 11.5l5.2 5.5" />
  </svg>
);

export const MENU_ITEMS: MenuItem[] = [
  { key: "roles", label: "成员角色", icon: RolesIcon },
  { key: "leads", label: "线索", icon: LeadsIcon },
  { key: "partners", label: "伙伴", icon: PartnersIcon },
  { key: "presales", label: "售前", icon: PresalesIcon },
  { key: "handover", label: "交接", icon: HandoverIcon },
  { key: "operations", label: "运营", icon: OperationsIcon },
];
