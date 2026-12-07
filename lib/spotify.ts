import type { Hit } from "./deezer.ts";

// Spotify 검색 (선택 사항). SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET 이 있을 때만 쓴다.
// 사용자 로그인이 필요 없는 Client Credentials 방식으로 곡 검색만 한다.
const ID = process.env.SPOTIFY_CLIENT_ID;
const SECRET = process.env.SPOTIFY_CLIENT_SECRET;

export const spotifyEnabled = !!(ID && SECRET);

let token: { value: string; expires: number } | null = null;

async function getToken(): Promise<string> {
  if (token && Date.now() < token.expires) return token.value;
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${ID}:${SECRET}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Spotify 인증 실패 (HTTP ${res.status})`);
  const data = await res.json();
  token = { value: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  return token.value;
}

/** 검색어에 맞는 Spotify 곡을 관련도 순으로 돌려준다. */
export async function spotifySearch(q: string): Promise<Hit[]> {
  const res = await fetch(
    `https://api.spotify.com/v1/search?type=track&limit=10&q=${encodeURIComponent(q)}`,
    { headers: { Authorization: `Bearer ${await getToken()}` }, signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) {
    console.warn(`Spotify 검색 실패 (HTTP ${res.status})`);
    throw new Error(`Spotify 검색 실패 (HTTP ${res.status})`);
  }
  const data = await res.json();
  return (data?.tracks?.items ?? [])
    .filter((t: any) => t?.id)
    .map((t: any) => ({
      spotifyId: String(t.id),
      isrc: String(t.external_ids?.isrc ?? ""),
      title: String(t.name ?? ""),
      artist: (t.artists ?? []).map((a: any) => a.name).join(", "),
      url: t.external_urls?.spotify ?? null,
      popularity: typeof t.popularity === "number" ? t.popularity : null,
      // 이미지는 큰 것부터 온다(640·300·64px). 목록에는 300px이면 충분하다
      img: (t.album?.images?.[1] ?? t.album?.images?.[0])?.url ?? null,
    }));
}

/**
 * Spotify 트랙 ID들의 앨범 커버(300px) 주소를 한 번의 요청으로 가져온다 (최대 50개).
 * 실패하면 예외를 던진다. 부르는 쪽에서 Deezer 커버로 대신한다.
 */
export async function spotifyCovers(ids: string[]): Promise<Map<string, string>> {
  const covers = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const res = await fetch(`https://api.spotify.com/v1/tracks?ids=${ids.slice(i, i + 50).join(",")}`, {
      headers: { Authorization: `Bearer ${await getToken()}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      console.warn(`Spotify 커버 조회 실패 (HTTP ${res.status})`);
      throw new Error(`Spotify 커버 조회 실패 (HTTP ${res.status})`);
    }
    const data = await res.json();
    for (const t of data?.tracks ?? []) {
      const img = (t?.album?.images?.[1] ?? t?.album?.images?.[0])?.url;
      if (t?.id && img) covers.set(String(t.id), img);
    }
  }
  return covers;
}
