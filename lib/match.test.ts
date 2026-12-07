import test from "node:test";
import assert from "node:assert/strict";
import { bpmMatch, camelot, isCoverVersion, keyScore, scoreSong, targetBpms } from "./match.ts";
import type { Song } from "./types.ts";

const song = (o: Partial<Song>): Song => ({
  id: "x", title: "t", artist: "a", bpm: 100, key: null, timeSig: "4/4",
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
  ];
  for (const [t, a] of cover) assert.ok(isCoverVersion(t, a), t);
  const original: [string, string][] = [
    ["Kill Bill", "SZA"],
    ["Kill Bill - Acoustic", "SZA"],
    ["Starboy (feat. Daft Punk) - Kygo Remix", "The Weeknd"],
    ["Cover Me", "Bruce Springsteen"],
    ["Undercover", "Kehlani"],
    ["Live Forever", "Oasis"],
    ["Live Your Life (feat. Rihanna)", "T.I."],
  ];
  for (const [t, a] of original) assert.ok(!isCoverVersion(t, a), t);
});

test("인기도가 점수에 반영된다", () => {
  const seed = song({ bpm: 93, key: "Am" });
  const hit = scoreSong(seed, song({ bpm: 93, key: "Am", popularity: 90 }), 3, true)!;
  const obscure = scoreSong(seed, song({ bpm: 93, key: "Am", popularity: 10 }), 3, true)!;
  assert.equal(hit.score - obscure.score, 12); // 인기도 80 차이 × 15%
  // BPM이 딱 맞는 무명 곡이 BPM이 어긋난 인기곡보다는 여전히 위
  const offBeat = scoreSong(seed, song({ bpm: 96, key: "F♯", popularity: 60 }), 3, true)!;
  assert.ok(obscure.score > offBeat.score);
});

test("비트·느낌이 안 맞으면 인기가 높아도 탈락", () => {
  const seed = song({ bpm: 93, genres: ["r&b"], danceability: 70, energy: 60 });
  const ok = { bpm: 93, danceability: 70, energy: 60, popularity: 50 };
  assert.ok(scoreSong(seed, song({ ...ok, genres: ["r&b"] }), 3, true));
  assert.ok(scoreSong(seed, song({ ...ok, genres: ["hip hop"] }), 3, true)); // 인접 장르
  assert.ok(scoreSong(seed, song({ ...ok, related: true }), 3, true)); // 비슷한 아티스트
  // 장르가 다름
  assert.equal(scoreSong(seed, song({ ...ok, genres: ["country"], popularity: 100 }), 3, true), null);
  // 장르를 모르는 곡
  assert.equal(scoreSong(seed, song({ ...ok, popularity: 100 }), 3, true), null);
  // 그루브·에너지가 크게 다름
  assert.equal(
    scoreSong(seed, song({ ...ok, genres: ["r&b"], danceability: 30, energy: 20, popularity: 100 }), 3, true),
    null,
  );
});
