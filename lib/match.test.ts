import test from "node:test";
import assert from "node:assert/strict";
import { baseTitle, bpmMatch, camelot, isCoverVersion, isSameSong, keyScore, scoreSong, targetBpms } from "./match.ts";
import { seedGenres } from "./recommend.ts";
import type { Song } from "./types.ts";

// 같은 가수 감점이 다른 테스트에 섞이지 않도록 곡마다 다른 가수를 기본값으로 준다
let n = 0;
const song = (o: Partial<Song>): Song => ({
  id: "x", title: "t", artist: `a${n++}`, bpm: 100, key: null, timeSig: "4/4",
  danceability: 70, genres: [], ...o,
});

test("60과 120은 두 배 관계로 일치", () => {
  assert.deepEqual(bpmMatch(60, 120), { diff: 0, relation: "double" });
  assert.deepEqual(bpmMatch(120, 60), { diff: 0, relation: "half" });
  assert.equal(bpmMatch(60, 126).diff, 3);
});

test("조회 대상 BPM", () => {
  const t = targetBpms(60, 3, true);
  for (const b of [57, 60, 63, 114, 120, 126]) assert.ok(t.includes(b), String(b));
  assert.ok(!t.includes(30)); // 40 미만 제외
  assert.deepEqual(targetBpms(100, 3, false), [97, 98, 99, 100, 101, 102, 103]);
});

test("Camelot 변환과 호환", () => {
  assert.equal(camelot("Am"), "8A");
  assert.equal(camelot("C"), "8B");
  assert.equal(camelot("C♯m"), "12A");
  assert.equal(camelot("B♭"), "6B");
  assert.equal(keyScore("Am", "Am"), 1);
  assert.equal(keyScore("Am", "C"), 0.8);
  assert.equal(keyScore("Am", "Em"), 0.8);
  assert.equal(keyScore("Am", "F♯"), 0);
});

test("허용 범위 밖은 제외, 옥타브 끄면 두 배 제외", () => {
  const seed = song({ bpm: 60 });
  assert.equal(scoreSong(seed, song({ bpm: 64 }), 3, true), null);
  assert.ok(scoreSong(seed, song({ bpm: 63 }), 3, true));
  assert.equal(scoreSong(seed, song({ bpm: 120 }), 3, true)?.relation, "double");
  assert.equal(scoreSong(seed, song({ bpm: 120 }), 3, false), null);
});

test("같은 BPM·장르·키가 더 높은 점수", () => {
  const seed = song({ bpm: 93, key: "Am", genres: ["r&b"] });
  const a = scoreSong(seed, song({ bpm: 93, key: "Am", genres: ["r&b"] }), 3, true)!;
  const b = scoreSong(seed, song({ bpm: 96, key: "F♯", genres: ["hip hop"] }), 3, true)!;
  assert.equal(a.score, 100);
  assert.ok(a.score > b.score);
});

test("커버·가라오케 버전 판별", () => {
  const cover: [string, string][] = [
    ["Die for You (Originally Performed by the Weeknd) - Karaoke Version", "Hit The Button Karaoke"],
    ["Die For You", "Vitamin String Quartet"],
    ["Die For You - Piano Rendition", "The Blue Notes"],
    ["One More Time - Karaoke Edit", "Daft Funk"],
    ["prove it - nightcore version", "21 Savage"],
    ["Kill Bill (9D Audio)", "Someone"],
    ["Kill Bill (Acoustic Cover)", "Someone"],
    ["Starboy", "Nightcore by Halocene"],
    ["Die For You - Live", "The Weeknd"],
    ["Starboy (Live at SoFi Stadium)", "The Weeknd"],
    ["Kill Bill - Sped Up Version", "SZA"],
    ["Snooze (Slowed + Reverb)", "SZA"],
    ["Kill Bill - Acoustic", "SZA"],
    ["Snooze (Acoustic) (feat. Justin Bieber)", "SZA, Justin Bieber"],
    ["Kill Bill - Instrumental", "SZA"],
    ["Kill Bill - Vocals", "SZA"],
    ["Mercy - MTV Unplugged", "Shawn Mendes"],
    ["Torce o Olho - Ao Vivo", "Someone"],
    ["Hasta la Raíz (En Vivo)", "Natalia Lafourcade"],
    ["Bad Habits (Live from the BBC Radio 1 Live Lounge)", "Ed Sheeran"],
    ["Electric Feel - Tiny Desk Concert", "MGMT"],
    ["Snooze - Recorded at Spotify Studios NYC", "SZA"],
    ["Bloodstream - BBC Session", "Someone"],
  ];
  for (const [t, a] of cover) assert.ok(isCoverVersion(t, a), t);
  const original: [string, string][] = [
    ["Kill Bill", "SZA"],
    ["Starboy (feat. Daft Punk) - Kygo Remix", "The Weeknd"],
    ["Acoustic", "Billy Raffoul"],
    ["Instrumental Love", "Someone"],
    ["Cover Me", "Bruce Springsteen"],
    ["Undercover", "Kehlani"],
    ["Live Forever", "Oasis"],
    ["Live Your Life (feat. Rihanna)", "T.I."],
    ["Unplugged", "Someone"],
    ["Vivo (feat. Someone)", "Someone"],
    ["Concerto - Radio Edit", "Someone"],
  ];
  for (const [t, a] of original) assert.ok(!isCoverVersion(t, a), t);
});

test("인기도는 정렬용 점수에만 섞이고 매칭 점수는 그대로", () => {
  const seed = song({ bpm: 93, key: "Am" });
  const hit = scoreSong(seed, song({ bpm: 93, key: "Am", popularity: 90 }), 3, true)!;
  const obscure = scoreSong(seed, song({ bpm: 93, key: "Am", popularity: 10 }), 3, true)!;
  assert.equal(hit.match, obscure.match);
  assert.equal(hit.score - obscure.score, 12); // 인기도 80 차이 × 15%
  // 잘 맞는 무명 곡이 덜 맞는 인기곡보다 위
  const offKey = scoreSong(seed, song({ bpm: 96, key: "F♯", popularity: 90 }), 3, true)!;
  assert.ok(obscure.score > offKey.score);
  // 장르·비트가 달라도 탈락시키지 않는다 (BPM만 통과 조건)
  const s2 = song({ bpm: 93, genres: ["r&b"], danceability: 70 });
  assert.ok(scoreSong(s2, song({ bpm: 93, genres: ["country"], danceability: 20 }), 3, true));
});

test("비트(그루브·에너지) 차이가 클수록 크게 감점", () => {
  const seed = song({ bpm: 93, danceability: 70, energy: 60 });
  const at = (d: number, e: number) =>
    scoreSong(seed, song({ bpm: 93, danceability: d, energy: e }), 3, true)!.parts.beat;
  assert.equal(at(70, 60), 1);
  assert.ok(at(60, 50) < 0.6); // 둘 다 10 차이
  assert.ok(at(50, 40) < 0.25); // 둘 다 20 차이
  // 한쪽만 크게 어긋나도 평균에 묻히지 않는다
  assert.ok(at(70, 25) < 0.3);
  // 비트가 어긋난 곡은 BPM이 같아도 비트가 맞는 곡보다 뚜렷하게 아래
  const good = scoreSong(seed, song({ bpm: 93, danceability: 68, energy: 62 }), 3, true)!;
  const bad = scoreSong(seed, song({ bpm: 93, danceability: 45, energy: 30 }), 3, true)!;
  assert.ok(good.match - bad.match > 20);
});

test("버전만 다른 같은 곡 판별", () => {
  assert.equal(baseTitle("Kill Bill (feat. Doja Cat)"), "kill bill");
  assert.equal(baseTitle("Die For You (with Ariana Grande) - Remix"), "die for you");
  assert.equal(baseTitle('All The Stars - From "Black Panther: The Album"'), "all the stars");
  const seed = { title: "Kill Bill", artist: "SZA" };
  assert.ok(isSameSong(seed, { title: "Kill Bill (feat. Doja Cat)", artist: "SZA, Doja Cat" }));
  assert.ok(isSameSong(seed, { title: "Kill Bill - Remix", artist: "SZA" }));
  // 제목이 같아도 아티스트가 다르면 다른 곡
  assert.ok(!isSameSong(seed, { title: "Kill Bill", artist: "Shania Yan" }));
  assert.ok(!isSameSong(seed, { title: "Snooze", artist: "SZA" }));
});

test("같은 가수의 곡은 피처링으로만 겹쳐도 크게 감점", () => {
  const seed = song({ artist: "SZA" });
  const other = scoreSong(seed, song({ artist: "Summer Walker" }), 3, true)!;
  const same = scoreSong(seed, song({ artist: "SZA, Doja Cat" }), 3, true)!;
  const feat = scoreSong(seed, song({ artist: "Doja Cat, SZA" }), 3, true)!;
  assert.ok(Math.abs(same.match - other.match * 0.6) < 0.1);
  assert.equal(feat.match, same.match);
});

test("가사 없는 연주곡은 빼고, 기준 곡이 연주곡이면 둔다", () => {
  const beat = song({ instrumental: 90 });
  assert.equal(scoreSong(song({ instrumental: 10 }), beat, 3, true), null);
  assert.ok(scoreSong(song({}), song({ instrumental: 20 }), 3, true));
  assert.ok(scoreSong(song({ instrumental: 80 }), beat, 3, true));
});

test("함께 듣는 곡은 장르를 몰라도 느낌 점수 만점", () => {
  const seed = song({ genres: ["R&B"] });
  const plain = scoreSong(seed, song({}), 3, true)!;
  const together = scoreSong(seed, song({ together: true }), 3, true)!;
  assert.equal(together.parts.genre, 1);
  assert.ok(together.match > plain.match);
});

test("장르가 확인됐는데 다르면 전체 점수를 깎는다", () => {
  const seed = song({ genres: ["R&B"] });
  const unknown = scoreSong(seed, song({}), 3, true)!;
  const same = scoreSong(seed, song({ genres: ["R&B"] }), 3, true)!;
  const near = scoreSong(seed, song({ genres: ["Rap/Hip Hop"] }), 3, true)!;
  const far = scoreSong(seed, song({ genres: ["Indian Music"] }), 3, true)!;
  assert.ok(same.match > near.match && near.match > far.match);
  // 장르를 모르는 곡은 인접 장르와 같은 취급: 장르가 다르다고 확인된 곡보다 유리하지 않게
  assert.ok(Math.abs(unknown.match - near.match) < 0.01, `${unknown.match} vs ${near.match}`);
  assert.ok(unknown.match > far.match);
  // 기준 곡 장르를 모르면 후보 장르를 몰라도 깎지 않는다
  const noSeedGenre = song({});
  const plain = scoreSong(noSeedGenre, song({}), 3, true)!;
  assert.ok(plain.match > unknown.match);
  // 비슷한 아티스트의 곡은 장르가 달라도 깎지 않는다
  const related = scoreSong(seed, song({ genres: ["Rap/Hip Hop"], related: true }), 3, true)!;
  assert.ok(related.match > same.match - 0.01);
});

test("기준 곡 장르는 비슷한 아티스트 곡으로 검증해 바로잡는다", () => {
  const rel = (genres: string[]) => song({ related: true, genres });
  const circle = [rel(["R&B"]), rel(["R&B"]), rel(["Alternative", "R&B"]), rel(["Rap/Hip Hop"]), rel(["Dance"])];
  // 주변에 Pop이 없으면 가장 흔한 장르로 바꾼다
  assert.deepEqual(seedGenres(["Pop"], circle), ["R&B"]);
  // 주변에서도 확인되는 장르는 그대로 둔다
  assert.deepEqual(seedGenres(["R&B"], circle), ["R&B"]);
  // 버금가게 흔한 장르가 있으면 둘 다 쓴다
  assert.deepEqual(seedGenres(["Pop"], [...circle, rel(["Rap/Hip Hop"])]), ["R&B", "Rap/Hip Hop"]);
  // 비교할 곡이 적으면 건드리지 않는다
  assert.deepEqual(seedGenres(["Pop"], circle.slice(0, 3)), ["Pop"]);
});
