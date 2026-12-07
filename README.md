# DJ Set Finder

디제잉 셋을 짤 때, 기준 곡과 BPM·비트·느낌이 비슷한 곡을 찾아주는 사이트.

- **BPM**: 기준 ±3(조절 가능) + 두 배/절반 템포(60 ↔ 120)도 같은 템포로 취급
- **비트**: 박자표 일치 + 댄서빌리티(그루브) 근접도
- **느낌**: 장르(힙합, R&B 등) 겹침 + 키 호환(Camelot 휠 기준 하모닉 믹싱)
- 점수 = BPM 45% + 비트 20% + 장르 20% + 키 15% (`lib/match.ts`의 `WEIGHTS`)

## 실행

```
npm install
npm run dev
```

API 키가 없으면 내장 샘플 곡으로 동작하는 데모 모드입니다.
실제 곡 DB를 쓰려면 <https://getsongbpm.com/api> 에서 무료 키를 발급받아 `.env.local`에 넣으세요.

```
GETSONGBPM_API_KEY=발급받은_키
```

GetSongBPM 무료 API는 사이트에 getsongbpm.com 링크를 표시하는 것이 조건입니다(푸터에 포함).

## 테스트

```
npm test
```
