"use client";

import { useEffect } from "react";

/**
 * 页面生命周期监听（缓存层架构配套）：每次 resume 触发一次重新从缓存层读取数据：
 * - visibilitychange → visible（浏览器标签页切回、手机切回应用）；
 * - pageshow（含 bfcache 恢复，如浏览器「后退」回到本页）。
 * @param onResume resume 时要执行的读取回调（数据接口毫秒级返回）
 * @param minIntervalMs 节流间隔：防止频繁来回切换时打爆接口
 */
export function useResumeRefresh(onResume: () => void, minIntervalMs = 5000): void {
  useEffect(() => {
    let lastAt = Date.now(); // 挂载即视为刚读过一次，避免首屏双读
    const fire = () => {
      if (Date.now() - lastAt < minIntervalMs) return;
      lastAt = Date.now();
      onResume();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") fire();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", fire);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", fire);
    };
  }, [onResume, minIntervalMs]);
}
