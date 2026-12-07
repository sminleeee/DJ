import { isSameSong, scoreSong, targetBpms } from "./match.ts";
import { getSong, source, songsByTempo } from "./provider.ts";
import { listenedTogetherSongs, reccoCandidates, similarArtistSongs, withCovers, withGenres } from "./recco.ts";
import type { Recommendation, Song } from "./types.ts";

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>) {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        try {
          out[idx] = { status: "fulfilled", value: await fn(items[idx]) };
        } catch (reason) {
          out[idx] = { status: "rejected", reason };
        }
      }
    }),
  );
  return out;
}

/** 장르를 조회할 상위 후보 수 (Deezer 조회가 곡당 최대 2번 들어 너무 늘리면 느려진다) */
const GENRE_CHECK = 120;

/**
 * 기준 곡의 장르를 비슷한 아티스트들의 곡으로 검증한다.
 * 앨범 장르가 실제 계열과 다르게 붙은 곡이 있어서(예: R&B 곡인데 "Pop"),
 * 비슷한 아티스트 곡 중 그 장르가 거의 없으면 그들 사이에서 가장 흔한 장르(최대 2개)로 바꾼다.
 */
export function seedGenres(own: string[], candidates: Song[]): string[] {
  const related = candidates.filter((c) => c.related && c.genres.length);
  if (related.length < 5) return own;
  const count = new Map<string, number>();
  for (const c of related) for (const g of c.genres) count.set(g, (count.get(g) ?? 0) + 1);
  const supported = own.filter((g) => (count.get(g) ?? 0) / related.length >= 0.15);
  if (supported.length) return supported;
  // 가장 흔한 장르와, 그에 버금가게(60% 이상) 흔한 장르 하나까지 쓴다 (예: 힙합과 R&B가 섞인 계열)
  const sorted = [...count.entries()].sort((a, b) => b[1] - a[1]);
  if (!sorted.length) return own;
  return sorted.slice(0, 2).filter(([, n]) => n >= sorted[0][1] * 0.6).map(([g]) => g);
}

export async function recommend(
  id: string,
  tol: number,
  octave: boolean,
): Promise<{ seed: Song; results: Recommendation[] }> {
  const found = await getSong(id);
  if (!found) throw new Error("곡을 찾을 수 없습니다.");
  let seed: Song = found;
  if (seed.bpm == null) throw new Error("이 곡은 BPM 정보가 없어 추천할 수 없습니다.");

  // 기준 곡 자신과, 피처링·리믹스 등 버전만 다른 같은 곡은 추천에서 뺀다
  const same = (s: Song) => s.id === seed.id || isSameSong(s, seed);
  const byId = new Map<string, Song>();

  if (source === "recco") {
    // 같은 템포, 두 배, 절반 근처에서 시드와 비슷한 곡을 모은다
    const wanted = [seed.bpm, ...(octave ? [seed.bpm * 2, seed.bpm / 2] : [])].filter(
      (b) => b >= 40 && b <= 220,
    );
    // 시드 장르(화면 표시용)까지 한꺼번에 병렬로 가져온다
    // 직접 분석한 곡은 ReccoBeats에 없어 추천 API를 쓸 수 없다 (비슷한 아티스트 곡만 후보)
    const fromApi = seed.analyzed
      ? Promise.resolve([] as Song[])
      : reccoCandidates(seed.id, wanted).catch((): Song[] => []);
    // 추천 API 후보는 몇 초 만에 오고 비슷한 아티스트 곡은 10초쯤 걸린다. 그 사이에 BPM이 맞는
    // 추천 API 후보의 장르를 미리 조회해 두어, 뒤의 장르 확인 단계가 따로 시간을 쓰지 않게 한다.
    const start = seed;
    const fromApiWithGenres = fromApi.then(async (songs) => {
      const fits = songs.filter((c) => !isSameSong(c, start) && scoreSong(start, c, tol, octave));
      const checked = new Map((await withGenres(fits, 8000)).map((c) => [c.id, c]));
      return songs.map((c) => checked.get(c.id) ?? c);
    });
    const [recs, similar, together, seeded] = await Promise.all([
      fromApiWithGenres,
      similarArtistSongs(seed).catch(() => []),
      listenedTogetherSongs(seed).catch((): Song[] => []),
      withGenres([seed]),
    ]);
    if (!recs.length && !similar.length) throw new Error("추천 후보를 가져오지 못했습니다.");
    seed = seeded[0];
    // 직접 분석한 곡은 비슷한 아티스트 곡 중 가장 잘 맞는 곡을 대신 추천 API의 기준으로 삼아 후보를 넓힌다
    if (seed.analyzed) {
      const proxy = similar
        .filter((s) => !same(s))
        .map((s) => scoreSong(seed, s, tol, octave))
        .filter((r): r is Recommendation => !!r)
        .sort((a, b) => b.match - a.match)[0];
      if (proxy) recs.push(...(await reccoCandidates(proxy.id, wanted).catch((): Song[] => [])));
    }
    // 같은 곡이 양쪽에 있으면 "비슷한 아티스트" 표시가 남도록 similar를 뒤에 넣는다
    for (const song of [...recs, ...similar]) if (!same(song)) byId.set(song.id, song);
    // 함께 듣는 곡은 이미 있는 후보의 "비슷한 아티스트" 표시를 지우지 않게 겹쳐 넣는다
    for (const song of together) if (!same(song)) byId.set(song.id, { ...byId.get(song.id), ...song });
  } else {
    const settled = await pool(targetBpms(seed.bpm, tol, octave), 4, songsByTempo);
    if (settled.every((s) => s.status === "rejected")) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }
    for (const s of settled) {
      if (s.status !== "fulfilled") continue;
      for (const song of s.value) if (!same(song)) byId.set(song.id, song);
    }
  }

  const rank = (songs: Song[]) =>
    songs
      .map((c) => scoreSong(seed, c, tol, octave))
      .filter((r): r is Recommendation => !!r)
      // 1단계: 인기도와 무관하게 매칭 점수로 줄을 세운다
      .sort((a, b) => b.match - a.match || a.bpmDiff - b.bpmDiff);

  let ranked = rank([...byId.values()]).slice(0, 200);

  // 템포 목록에는 키·박자 정보가 빠져 있을 수 있어 상위 후보만 상세 조회로 보강한다.
  if (source === "getsongbpm") {
    const need = ranked.slice(0, 24).filter((r) => !r.key || !r.timeSig);
    const details = await pool(need, 4, (r) => getSong(r.id));
    details.forEach((d, i) => {
      if (d.status === "fulfilled" && d.value) {
        byId.set(need[i].id, { ...byId.get(need[i].id)!, ...d.value });
      }
    });
    ranked = rank(ranked.map((r) => byId.get(r.id)!));
  }

  // 상위 후보의 장르를 조회해 다시 줄을 세운다. 장르를 모르면 BPM·키만 맞는 전혀 다른 느낌의 곡이 올라온다.
  if (source === "recco" && seed.genres.length) {
    // 비슷한 아티스트·함께 듣는 곡은 장르와 상관없이 느낌 만점이라, 기준 곡 장르를 검증할 만큼만 조회하고
    // 나머지 조회는 장르로 판단해야 하는 곡에 쓴다.
    let known = 0;
    const toCheck = ranked.slice(0, GENRE_CHECK).filter((r) => !(r.related || r.together) || known++ < 15);
    // 추천 API 후보는 위에서 이미 조회했으므로, 여기서는 남은 곡(주로 비슷한 아티스트 15곡)만 본다
    const head = await withGenres(toCheck.map((r) => byId.get(r.id)!), 5000);
    for (const song of head) byId.set(song.id, song);
    seed = { ...seed, genres: seedGenres(seed.genres, head) };
    ranked = rank(ranked.map((r) => byId.get(r.id)!));
  }

  // 같은 곡의 다른 버전(앨범·재발매)은 순위가 높은 하나만 남긴다
  const kept: Recommendation[] = [];
  const results = ranked.filter((r) => {
    if (kept.some((k) => (r.isrc && k.isrc === r.isrc) || isSameSong(k, r))) return false;
    kept.push(r);
    return true;
  });
  // 2단계: 매칭 점수 상위 40곡으로 추린 뒤, 그 안에서만 인기도를 섞은 점수로 정렬한다
  const top = results.slice(0, 40).sort((a, b) => b.score - a.score || b.match - a.match);
  if (source !== "recco") return { seed, results: top };
  // 화면에 장르 표시가 빠지지 않도록, 보여줄 곡 중 아직 장르를 안 본 곡을 커버와 함께 채운다
  const [withCover, ...covered] = await withCovers<Song>(await withGenres<Song>([seed, ...top], 3000));
  return { seed: withCover, results: covered as Recommendation[] };
}
