import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateTempo } from "./tempo.ts";

// 주어진 BPM으로 킥(박마다)과 하이햇(반 박마다) 소리를 내는 가짜 음원
function clickTrack(bpm: number, seconds = 30, sr = 22050): Float32Array {
  const out = new Float32Array(seconds * sr);
  const beat = (60 / bpm) * sr;
  for (let n = 0; n * beat < out.length; n += 0.5) {
    const start = Math.round(n * beat);
    const kick = Number.isInteger(n);
    for (let i = 0; i < 1500 && start + i < out.length; i++) {
      const decay = Math.exp(-i / (kick ? 400 : 120));
      out[start + i] += kick
        ? Math.sin((2 * Math.PI * 70 * i) / sr) * decay
        : (((i * 7919) % 101) / 50 - 1) * 0.3 * decay;
    }
  }
  return out;
}

const octaveDiff = (a: number, b: number) =>
  Math.min(Math.abs(a - b), Math.abs(a - 2 * b) / 2, Math.abs(a - b / 2) * 2);

test("일정한 박의 BPM을 1 이내로 맞춘다", () => {
  for (const bpm of [89, 100, 121, 128, 140]) {
    const got = estimateTempo(clickTrack(bpm), 22050);
    assert.ok(got != null && octaveDiff(got, bpm) <= 1, `${bpm} → ${got}`);
  }
});

test("너무 짧거나 소리가 없으면 null", () => {
  assert.equal(estimateTempo(new Float32Array(1000), 22050), null);
  assert.equal(estimateTempo(new Float32Array(22050 * 30), 22050), null);
});
