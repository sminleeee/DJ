import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DJ Set Finder",
  description: "BPM·비트·느낌이 비슷한 곡을 찾아주는 디제잉 셋 도우미",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
