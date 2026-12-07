import { isSameSong, scoreSong, targetBpms } from "./match.ts";
import { getSong, source, songsByTempo } from "./provider.ts";
import { reccoCandidates, similarArtistSongs, withCovers, withGenres } from "./recco.ts";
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
    const [recs, similar, seeded] = await Promise.all([
      // 직접 분석한 곡은 ReccoBeats에 없어 추천 API를 쓸 수 없다 (비슷한 아티스트 곡만 후보)
      seed.analyzed ? ([] as Song[]) : reccoCandidates(seed.id, wanted).catch((): Song[] => []),
      similarArtistSongs(seed).catch(() => []),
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
  const [withCover, ...covered] = await withCovers<Song>([seed, ...top]);
  return { seed: withCover, results: covered as Recommendation[] };
}
