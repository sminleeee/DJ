import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { MONTH, persisted } from "./persist.ts";

// ListenBrainz "비슷한 곡" (키 불필요). 청취 기록 기반이라,
// 수치로는 안 잡혀도 사람들이 실제로 한 자리에서 함께 듣는 곡을 찾아준다.
// 곡은 MusicBrainz ID로 묻기 때문에 먼저 ISRC로 그 ID를 찾는다.
// 이 서버들은 IPv4 연결이 0.25초(Node 기본 대기 시간)보다 오래 걸릴 때가 있어, 넉넉히 기다린다
setDefaultAutoSelectFamilyAttemptTimeout(2000);

const HEADERS = { "User-Agent": "dj-set-finder/0.1", Accept: "application/json" };
// 5분 안에 이어 들은 기록을 세는 방식. labs API라 이름이 바뀔 수 있다 (바뀌면 빈 결과로 넘어간다)
const ALGORITHM = "session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30";

export interface SimilarTrack {
  title: string;
  artist: string;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  // 없는 곡(404)은 빈 결과로 저장해도 되지만, 그 밖의 실패는 저장되지 않게 예외로 알린다
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${new URL(url).hostname} 요청 실패 (HTTP ${res.status})`);
  return res.json();
}

// "Daniel Caesar feat. H.E.R." → "Daniel Caesar" (곡을 다시 찾을 때는 대표 가수만 쓴다)
const mainArtist = (credit: string) =>
  credit.split(/\s+(?:feat\.?|ft\.?|featuring|with|x|&)\s+/i)[0].trim();
// MusicBrainz는 ’ ‐ 같은 인쇄용 문자를 써서, 검색이 되도록 일반 문자로 바꾼다
const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/[‐‑–]/g, "-");

const cache = new Map<string, Promise<SimilarTrack[]>>();

/** 기준 곡(ISRC)과 함께 듣는 곡을 많이 함께 들은 순으로 돌려준다. 못 찾으면 빈 배열. */
export function listenedTogether(isrc: string, limit: number): Promise<SimilarTrack[]> {
  let p = cache.get(isrc);
  if (!p) {
    p = persisted(`listenbrainz:together:v1:${isrc}`, MONTH, async () => {
      const mb = await getJson(`https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrc)}?fmt=json`);
      const mbid = mb?.recordings?.[0]?.id;
      if (!mbid) return [];
      const similar = await getJson(
        `https://labs.api.listenbrainz.org/similar-recordings/json?recording_mbids=${mbid}&algorithm=${ALGORITHM}`,
      );
      if (!Array.isArray(similar)) return [];
      return similar
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        .map((t) => ({
          title: plain(String(t.recording_name ?? "")),
          artist: mainArtist(plain(String(t.artist_credit_name ?? ""))),
        }))
        .filter((t) => t.title && t.artist);
    }).catch((e) => {
      console.warn(`함께 듣는 곡 조회 실패: ${(e as Error).message}`);
      cache.delete(isrc);
      return [];
    });
    cache.set(isrc, p);
  }
  return p.then((list) => list.slice(0, limit));
}
