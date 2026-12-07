export interface Song {
  id: string;
  title: string;
  artist: string;
  bpm: number | null;
  /** 예: "C♯m", "Em", "A" */
  key: string | null;
  /** 예: "4/4" */
  timeSig: string | null;
  /** 0–100 */
  danceability: number | null;
  /** 0–100 */
  energy?: number | null;
  /** 0–100, 밝은 정도 */
  valence?: number | null;
  /** 0–100, 대중적 인기 */
  popularity?: number | null;
  genres: string[];
  isrc?: string | null;
  /** 기준 곡과 비슷한 아티스트의 곡인지 */
  related?: boolean;
  /** 곡을 들을 수 있는 링크 */
  url?: string | null;
  year?: string | null;
  img?: string | null;
}

export type BpmRelation = "same" | "double" | "half";

export interface Recommendation extends Song {
  score: number; // 0–100
  bpmDiff: number; // 시드 템포 기준으로 환산한 차이
  relation: BpmRelation;
  camelot: string | null;
  keyCompatible: boolean;
  parts: { bpm: number; beat: number; genre: number; key: number; popularity: number | null };
}
