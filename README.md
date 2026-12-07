# DJ Set Finder

디제잉 셋을 짤 때, 기준 곡과 BPM·비트·느낌이 비슷한 곡을 찾아주는 사이트.

- **BPM**: 기준 ±3(조절 가능) + 두 배/절반 템포(60 ↔ 120)도 같은 템포로 취급
- **비트**: 박자표 일치 + 댄서빌리티(그루브) 근접도
- **느낌**: 장르 겹침(없으면 분위기 근접도) + 키 호환(Camelot 휠 기준 하모닉 믹싱)
- 점수 = BPM 45% + 비트 20% + 장르 20% + 키 15% (`lib/match.ts`의 `WEIGHTS`)

## 실행

```
npm install
npm run dev
```

## 데이터 소스

기본값은 **ReccoBeats**(BPM·키·그루브·에너지, API 키 불필요)이고, 곡 검색은 Deezer 공개 검색을 함께 씁니다.
ReccoBeats에는 장르 정보가 없어, Deezer의 "비슷한 아티스트" 곡을 후보에 넣고 그 곡들을 우선합니다.
첫 조회는 외부 API를 수십 번 호출해 5~15초 걸릴 수 있고, 같은 조회는 CDN에 하루 동안 캐시됩니다.

`.env.local`에 `GETSONGBPM_API_KEY`를 넣으면 GetSongBPM(장르 포함)으로 전환됩니다.
`DATA_SOURCE=demo`로 두면 내장 샘플 곡으로 동작합니다.

## 테스트

```
npm test
```
