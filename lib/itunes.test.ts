import test from "node:test";
import assert from "node:assert/strict";
import { deezerGenres, sameTrack } from "./itunes.ts";

const t = (trackName: string, artistName: string) => ({ trackName, artistName });

test("iTunes 곡은 제목과 가수가 맞을 때만 같은 곡으로 본다", () => {
  assert.ok(sameTrack(t("Opening", "Ed Sheeran"), "Ed Sheeran", "Opening"));
  assert.ok(sameTrack(t("Kde Kde", "Harvi"), "Harvi", "Kde Kde"));
  // 같은 제목의 다른 가수 곡은 쓰지 않는다
  assert.ok(!sameTrack(t("Kde Kde", "Maninder Buttar"), "Harvi", "Kde Kde"));
  // 피처링·버전 표기와 가수 표기 차이(쉼표 vs &)는 무시한다
  assert.ok(sameTrack(t("Snooze (feat. Justin Bieber)", "SZA & Justin Bieber"), "Justin Bieber, SZA", "SNOOZE"));
  assert.ok(sameTrack(t("Beyoncé", "Beyoncé"), "Beyonce", "Beyonce"));
  assert.ok(!sameTrack(t("Opening Night", "Ed Sheeran"), "Ed Sheeran", "Opening"));
});

test("iTunes 장르를 Deezer 장르 이름에 맞춘다", () => {
  assert.deepEqual(deezerGenres("Hip-Hop/Rap"), ["Rap/Hip Hop"]);
  assert.deepEqual(deezerGenres("R&B/Soul"), ["R&B"]);
  assert.deepEqual(deezerGenres("Punjabi Pop"), ["Indian Music", "Punjabi Pop"]);
  assert.deepEqual(deezerGenres("Pop"), ["Pop"]);
});
