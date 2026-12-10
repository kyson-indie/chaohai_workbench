"use client";

import CustomerListSection from "../customer-list-section";

/** 客户列表独立路由：复用共享组件（运营主页待办下方也用它） */
export default function OperationsCustomersPage() {
  return (
    <div className="mx-auto max-w-6xl px-8 py-6">
      <CustomerListSection />
    </div>
  );
}
