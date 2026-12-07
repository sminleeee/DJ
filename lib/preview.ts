import { MPEGDecoder } from "mpg123-decoder";
import { estimateTempo } from "./tempo.ts";

export interface PreviewFeatures {
  bpm: number;
  danceability: number | null;
  energy: number | null;
  valence: number | null;
}

const pct = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) : null);

async function decodeMono(mp3: Uint8Array): Promise<{ mono: Float32Array; sampleRate: number }> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    const { channelData, sampleRate } = decoder.decode(mp3);
    const left = channelData[0] ?? new Float32Array(0);
    const right = channelData[1] ?? left;
    const mono = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) mono[i] = (left[i] + right[i]) / 2;
    return { mono, sampleRate };
  } finally {
    decoder.free();
  }
}

// ReccoBeats의 음원 분석(키 불필요). 템포는 부정확해서 쓰지 않고 춤추기 좋은 정도·에너지·밝기만 쓴다.
async function reccoAnalysis(mp3: Uint8Array): Promise<any> {
  const form = new FormData();
  form.append("audioFile", new Blob([mp3 as BlobPart], { type: "audio/mpeg" }), "preview.mp3");
  const res = await fetch("https://api.reccobeats.com/v1/analysis/audio-features", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  return res.ok ? res.json() : null;
}

/**
 * ReccoBeats에 등록되지 않은 곡을 위해, 30초 미리듣기 음원을 직접 분석한다.
 * BPM은 자체 계산하고(lib/tempo.ts), 나머지 특성은 ReccoBeats 분석을 쓴다. 키는 알 수 없다.
 */
export async function analyzePreview(url: string): Promise<PreviewFeatures | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const mp3 = new Uint8Array(await res.arrayBuffer());
  const [audio, extra] = await Promise.all([decodeMono(mp3), reccoAnalysis(mp3).catch(() => null)]);
  let bpm = estimateTempo(audio.mono, audio.sampleRate);
  if (bpm == null) return null;
  // 70 미만은 대개 절반으로 잡힌 것이라 두 배로 본다 (어차피 두 배·절반 템포도 함께 추천한다)
  if (bpm < 70) bpm = Math.round(bpm * 20) / 10;
  return {
    bpm,
    danceability: pct(extra?.danceability),
    energy: pct(extra?.energy),
    valence: pct(extra?.valence),
  };
}
