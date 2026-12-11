import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "潮海顾问工作台",
  description: "潮海顾问工作台 · 使用企业飞书账号登录",
  // 移动端适配：控制 viewport 缩放，否则手机上整个工作区被缩小难以操作
  viewport: "width=device-width, initial-scale=1, maximum-scale=1",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 防闪烁：在渲染任何内容前同步执行，按 localStorage 的用户选择给 <html> 加/去 .dark 类
  // 同时恢复节日主题（圣诞/春节），配色覆盖见 globals.css
const themeInitScript = `
  (function () {
    try {
    var stored = localStorage.getItem("theme");
      if (stored === "dark" || (!stored && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
    document.documentElement.classList.add("dark");
  }
var festive = localStorage.getItem("festive-theme");
if (festive === "christmas" || festive === "spring") {
      document.documentElement.classList.add("theme-" + festive);
    }
  } catch (e) {}
})();
`;
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
