import { baseTitle } from "./match.ts";
import { MONTH, persisted } from "./persist.ts";

/**
 * iTunes Search API: Deezer에 없거나 막힌 곡의 장르·커버·미리듣기를 채우는 예비 출처.
 * ISRC로는 찾을 수 없어 제목과 가수로 찾고, 제목(버전 표기 제외)과 가수가 맞는 곡만 쓴다.
 * 공식 한도가 분당 약 20회라 서버 인스턴스마다 분당 18회로 제한한다.
 */

const API = "https://itunes.apple.com/search";
const PER_MINUTE = 18;
const calls: number[] = [];

class RateLimited extends Error {}

function take() {
  const now = Date.now();
  while (calls.length && now - calls[0] > 60_000) calls.shift();
  if (calls.length >= PER_MINUTE) throw new RateLimited("iTunes 요청 한도");
  calls.push(now);
}

interface ItunesTrack {
  trackName: string;
  artistName: string;
  primaryGenreName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
}

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** 제목(버전·피처링 표기 제외)이 같고, 우리 쪽 가수 중 한 명이라도 iTunes 가수 이름에 들어 있으면 같은 곡 */
export function sameTrack(t: ItunesTrack, artist: string, title: string) {
  if (norm(baseTitle(t.trackName)) !== norm(baseTitle(title))) return false;
  const theirs = norm(t.artistName);
  return artist
    .split(",")
    .map((a) => norm(a))
    .filter(Boolean)
    .some((a) => theirs.includes(a) || a.includes(theirs));
}

async function search(artist: string, title: string): Promise<ItunesTrack | null> {
  take();
  const term = `${artist.split(",")[0]} ${baseTitle(title)}`;
  const res = await fetch(`${API}?media=music&entity=song&limit=10&country=US&term=${encodeURIComponent(term)}`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`iTunes ${res.status}`);
  const data = await res.json();
  return ((data.results ?? []) as ItunesTrack[]).find((t) => sameTrack(t, artist, title)) ?? null;
}

/** iTunes 장르 이름을 Deezer 장르 이름에 맞춘다 (같은 장르면 같은 이름이어야 장르 점수가 제대로 나온다). */
export function deezerGenres(itunesGenre: string): string[] {
  const g = itunesGenre.toLowerCase();
  if (/hip-hop|hip hop|rap/.test(g)) return ["Rap/Hip Hop"];
  if (/r&b|soul/.test(g)) return ["R&B"];
  if (/indian|punjabi|bollywood|tamil|telugu|bhangra/.test(g)) return ["Indian Music", itunesGenre];
  if (/^(electronic|dance)$/.test(g)) return ["Dance", "Electro"];
  if (/latin|reggaeton|urbano/.test(g)) return ["Latin Music", itunesGenre];
  if (/soundtrack/.test(g)) return ["Films/Games"];
  return [itunesGenre];
}

export interface ItunesInfo {
  genres: string[];
  img: string | null;
}

/** 장르·커버. 한 달간 저장한다 (못 찾은 것도 저장해 다시 묻지 않는다). 한도 초과·오류는 저장하지 않는다. */
export function itunesInfo(artist: string, title: string): Promise<ItunesInfo> {
  const key = `itunes:v1:${artist.toLowerCase()}|${title.toLowerCase()}`;
  return persisted(key, MONTH, async () => {
    const t = await search(artist, title);
    return {
      genres: t?.primaryGenreName ? deezerGenres(t.primaryGenreName) : [],
      img: t?.artworkUrl100?.replace(/100x100bb/, "250x250bb") ?? null,
    };
  });
}

/** 30초 미리듣기 주소. 시간이 지나면 바뀔 수 있어 저장하지 않는다. */
export async function itunesPreview(artist: string, title: string): Promise<string | null> {
  return (await search(artist, title))?.previewUrl ?? null;
}
