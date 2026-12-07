// Deezer 공개 API (키 불필요): 곡 검색과 앨범 장르 조회에 사용.
// IP당 5초에 50회 제한이 있어 동시 요청 수를 제한하고, 한도 초과 시 잠깐 쉬었다 재시도한다.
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

// 같은 주소는 한 번만 요청한다 (예: 같은 곡을 장르 조회와 아티스트 조회가 함께 쓰는 경우)
const inflight = new Map<string, Promise<any>>();
function get(path: string): Promise<any> {
  let p = inflight.get(path);
  if (!p) {
    p = fetchJson(path).catch((e) => {
      inflight.delete(path);
      throw e;
    });
    inflight.set(path, p);
  }
  return p;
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
  return null;
}

export async function searchIsrcs(q: string): Promise<string[]> {
  const data = await get(`/search?limit=20&q=${encodeURIComponent(q)}`);
  const isrcs = (data?.data ?? []).map((t: any) => t.isrc).filter(Boolean);
  return [...new Set<string>(isrcs)];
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
