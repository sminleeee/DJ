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

/** 검색어에 맞는 Spotify 트랙 ID를 관련도 순으로 돌려준다. */
export async function spotifySearchIds(q: string): Promise<string[]> {
  const res = await fetch(
    `https://api.spotify.com/v1/search?type=track&limit=10&q=${encodeURIComponent(q)}`,
    { headers: { Authorization: `Bearer ${await getToken()}` }, signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) {
    console.warn(`Spotify 검색 실패 (HTTP ${res.status})`);
    throw new Error(`Spotify 검색 실패 (HTTP ${res.status})`);
  }
  const data = await res.json();
  return (data?.tracks?.items ?? []).map((t: any) => String(t.id)).filter(Boolean);
}
