// Deezer 공개 API (키 불필요): 곡 검색과 앨범 장르 조회에 사용.
// IP당 5초에 50회 제한이 있어 동시 요청 수를 제한하고, 한도 초과 시 잠깐 쉬었다 재시도한다.
import { MONTH, persisted } from "./persist.ts";

const BASE = "https://api.deezer.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 5) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

// 같은 주소는 한 번만 요청한다 (예: 같은 곡을 장르 조회와 아티스트 조회가 함께 쓰는 경우).
// 곡·앨범·아티스트 정보는 거의 바뀌지 않으므로 필요한 부분만 추려 한 달간 저장해 둔다.
const inflight = new Map<string, Promise<any>>();
function get(path: string): Promise<any> {
  let p = inflight.get(path);
  if (!p) {
    const stable = !path.startsWith("/search?limit=30");
    p = (stable ? persisted(`deezer:v1:${path}`, MONTH, async () => slim(path, await fetchJson(path))) : fetchJson(path)).catch(
      (e) => {
        inflight.delete(path);
        throw e;
      },
    );
    inflight.set(path, p);
  }
  return p;
}

/** 저장할 때는 이 앱이 쓰는 필드만 남긴다 (미리듣기 주소는 만료되므로 저장하지 않는다). */
function slim(path: string, d: any): any {
  if (!d) return d;
  if (path.startsWith("/track/")) {
    return {
      id: d.id,
      title: d.title,
      link: d.link,
      isrc: d.isrc,
      artist: d.artist && { id: d.artist.id, name: d.artist.name },
      album: d.album && { id: d.album.id, cover_medium: d.album.cover_medium },
      contributors: (d.contributors ?? []).map((c: any) => ({ name: c.name })),
    };
  }
  if (path.startsWith("/album/")) return { genres: { data: (d.genres?.data ?? []).map((g: any) => ({ name: g.name })) } };
  if (path.startsWith("/artist/")) return { data: (d.data ?? []).map((a: any) => ({ name: a.name })) };
  if (path.startsWith("/search")) return { data: (d.data ?? []).map((t: any) => ({ isrc: t.isrc, artist: { name: t.artist?.name } })) };
  return d;
}

async function fetchJson(path: string): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const data = await slot(async () => {
      const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Deezer 요청 실패 (HTTP ${res.status})`);
      return res.json();
    });
    if (data?.error?.code === 4) {
      await sleep(1200); // 요청 한도 초과
      continue;
    }
    if (data?.error) return null;
    return data;
  }
  // 한도 초과가 계속되면 "없는 곡"으로 저장되지 않도록 실패로 알린다
  throw new Error("Deezer 요청 한도 초과");
}

export interface Hit {
  isrc: string;
  title: string;
  artist: string;
  url: string | null;
  popularity: number | null;
  /** 앨범 커버 이미지 주소 */
  img?: string | null;
  /** Spotify 검색 결과일 때의 Spotify 트랙 ID */
  spotifyId?: string;
}

/** 검색어에 맞는 곡을 관련도 순으로 돌려준다 (ISRC 중복 제거). */
export async function searchTracks(q: string): Promise<Hit[]> {
  const data = await get(`/search?limit=30&q=${encodeURIComponent(q)}`);
  const seen = new Set<string>();
  const hits: Hit[] = [];
  for (const t of data?.data ?? []) {
    if (!t.isrc || seen.has(t.isrc)) continue;
    seen.add(t.isrc);
    hits.push({
      isrc: String(t.isrc),
      title: String(t.title ?? ""),
      artist: String(t.artist?.name ?? ""),
      url: t.link ?? null,
      popularity: null,
      img: t.album?.cover_medium ?? null,
    });
  }
  return hits;
}

/** ISRC로 곡의 제목·아티스트·30초 미리듣기 주소를 찾는다. Deezer에 없으면 null. */
export async function trackByIsrc(
  isrc: string,
): Promise<{ title: string; artist: string; url: string | null; preview: string | null; img: string | null } | null> {
  // 미리듣기 주소는 시간이 지나면 만료되므로 저장된 값을 쓰지 않고 새로 받는다
  const t = await fetchJson(`/track/isrc:${encodeURIComponent(isrc)}`);
  if (!t?.id) return null;
  const names = (t.contributors ?? []).map((a: any) => String(a.name)).filter(Boolean);
  return {
    title: String(t.title ?? ""),
    artist: names.length ? names.join(", ") : String(t.artist?.name ?? ""),
    url: t.link ?? null,
    preview: t.preview || null,
    img: t.album?.cover_medium ?? null,
  };
}

/** ISRC로 찾은 곡의 아티스트와 비슷한 아티스트 이름들 (시드 아티스트 포함, 앞쪽이 더 비슷함). */
export async function similarArtists(isrc: string, limit: number): Promise<string[]> {
  const track = await get(`/track/isrc:${encodeURIComponent(isrc)}`);
  const artist = track?.artist;
  if (!artist?.id) return [];
  const rel = await get(`/artist/${artist.id}/related?limit=${limit}`);
  return [artist.name, ...(rel?.data ?? []).map((a: any) => String(a.name))];
}

const albumGenres = new Map<number, Promise<string[]>>();
const isrcGenres = new Map<string, Promise<string[]>>();

/** ISRC로 곡이 실린 앨범의 장르를 찾는다. 못 찾으면 빈 배열. */
export function genresByIsrc(isrc: string): Promise<string[]> {
  let p = isrcGenres.get(isrc);
  if (!p) {
    p = (async () => {
      const track = await get(`/track/isrc:${encodeURIComponent(isrc)}`);
      const albumId = track?.album?.id;
      if (!albumId) return [];
      let g = albumGenres.get(albumId);
      if (!g) {
        g = get(`/album/${albumId}`).then((a) =>
          (a?.genres?.data ?? []).map((x: any) => String(x.name)),
        );
        albumGenres.set(albumId, g);
      }
      return g;
    })().catch(() => []);
    isrcGenres.set(isrc, p);
  }
  return p;
}

/** ISRC로 앨범 커버(250px) 주소를 찾는다. 못 찾으면 null. */
export async function coverByIsrc(isrc: string): Promise<string | null> {
  const track = await get(`/track/isrc:${encodeURIComponent(isrc)}`).catch(() => null);
  return track?.album?.cover_medium ?? null;
}

/** 가수와 제목으로 곡을 찾아 ISRC를 돌려준다. 못 찾으면 null. */
export async function findIsrc(artist: string, title: string): Promise<string | null> {
  const clean = (s: string) => s.replace(/"/g, "");
  const strict = `artist:"${clean(artist)}" track:"${clean(title)}"`;
  const exact = await get(`/search?limit=1&q=${encodeURIComponent(strict)}`).catch(() => null);
  if (exact?.data?.[0]?.isrc) return exact.data[0].isrc;
  // 조건 검색이 빈 결과를 줄 때가 있어, 일반 검색에서 가수 이름이 같은 첫 곡을 고른다
  const loose = await get(`/search?limit=5&q=${encodeURIComponent(`${artist} ${title}`)}`).catch(() => null);
  const hit = (loose?.data ?? []).find(
    (t: any) => String(t.artist?.name ?? "").toLowerCase() === artist.toLowerCase(),
  );
  return hit?.isrc ?? null;
}
