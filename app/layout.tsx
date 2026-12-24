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
  // 暗夜模式已按需求 7242111734 整体移除：不再根据 localStorage / 系统偏好切换主题，
  // 界面固定为常规浅色样式（节日主题此前已移除，工作项 7207304054）。
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
