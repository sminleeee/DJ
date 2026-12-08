import type { Metadata } from "next";
import Link from "next/link";
import { summary, type StatsSummary } from "@/lib/stats";

export const metadata: Metadata = {
  title: "사용 통계 · DJ Set Finder",
  robots: { index: false },
};

// 볼 때마다 최신 값을 읽는다
export const dynamic = "force-dynamic";

const fmt = (n: number) => n.toLocaleString("ko-KR");

export default async function StatsPage() {
  let data: StatsSummary | null = null;
  let failed = false;
  try {
    data = await summary(30);
  } catch {
    failed = true;
  }

  return (
    <main className="stats">
      <h1>사용 통계</h1>
      <p className="sub">
        {data?.since ? `${data.since}부터 누적` : "누적 기록"} · 한국 시간 기준 · <Link href="/">돌아가기</Link>
      </p>

      {!data && (
        <div className="notice">
          {failed
            ? "집계를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
            : "기록 저장소(Upstash Redis)가 아직 연결되지 않았습니다. Vercel 프로젝트의 Storage에서 연결하면 그때부터 쌓입니다."}
        </div>
      )}

      {data && (
        <>
          <div className="stat-cards">
            <div className="stat-card">
              <b>{fmt(data.totals.visitors)}</b>
              <span>누적 방문자</span>
            </div>
            <div className="stat-card">
              <b>{fmt(data.totals.visit)}</b>
              <span>누적 방문</span>
            </div>
            <div className="stat-card">
              <b>{fmt(data.totals.recommend)}</b>
              <span>추천 조회</span>
            </div>
            <div className="stat-card">
              <b>{fmt(data.totals.set_add)}</b>
              <span>Set 추가</span>
            </div>
          </div>

          <h2>최근 30일</h2>
          <DayChart days={data.days} />
          <table className="stat-table">
            <thead>
              <tr>
                <th>날짜</th>
                <th>방문자</th>
                <th>방문</th>
                <th>추천 조회</th>
                <th>Set 추가</th>
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{fmt(d.visitors)}</td>
                  <td>{fmt(d.visit)}</td>
                  <td>{fmt(d.recommend)}</td>
                  <td>{fmt(d.set_add)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="stat-note">
            방문자는 같은 기기·브라우저를 한 명으로 셉니다(추정치, 오차 약 1%). 방문은 브라우저 탭을 새로 열어 들어온 횟수입니다.
          </p>
        </>
      )}
    </main>
  );
}

/** 일별 방문자 막대 (오래된 날짜가 왼쪽) */
function DayChart({ days }: { days: StatsSummary["days"] }) {
  const list = [...days].reverse();
  const max = Math.max(1, ...list.map((d) => d.visitors));
  return (
    <div className="day-chart" role="img" aria-label="최근 30일 일별 방문자 수">
      {list.map((d) => (
        <div key={d.date} className="day-bar" title={`${d.date} · 방문자 ${d.visitors}`}>
          <span style={{ height: `${(d.visitors / max) * 100}%` }} />
        </div>
      ))}
    </div>
  );
}
