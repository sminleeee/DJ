import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DJ Set Finder",
  description: "BPM·비트·느낌이 비슷한 곡을 찾아주는 디제잉 셋 도우미",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        {children}
        {/* Vercel Web Analytics: 최근 한 달 방문자·유입 경로 (Vercel 대시보드에서 확인) */}
        <Analytics />
      </body>
    </html>
  );
}
