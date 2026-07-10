# Cloudflare Workers 배포 가이드

대교홀딩스 출장비 정산 앱 + 경로/거리 계산 API를 **하나의 Cloudflare Worker**로 배포합니다.
정적 프론트엔드(`public/index.html`)는 Worker의 static assets로, `/api/geocode`·`/api/route`·
`/health`는 Worker 코드(`src/index.js`)가 처리합니다. 기존 FastAPI 백엔드(`route-distance-app`)를
따로 실행할 필요가 없어집니다.

## 폴더 구성

```
cf-worker/
├── wrangler.jsonc      # Worker 설정 (이름, 정적 자산 경로 등)
├── package.json
├── src/
│   └── index.js        # /api/geocode, /api/route, /health + 정적 자산 fallback
└── public/
    └── index.html       # 기존 index.html에서 ROUTE_SERVICE_URL만 ''(동일 오리진)으로 수정
```

## 1) 사전 준비

- Node.js 18 이상 (npx 포함)
- Cloudflare 계정 로그인 정보 (브라우저로 로그인)

## 2) 이 폴더로 이동 후 패키지 설치

```bash
cd cf-worker
npm install
```

## 3) Cloudflare 로그인 (최초 1회)

```bash
npx wrangler login
```

브라우저가 열리면 Cloudflare 계정으로 로그인 및 권한 승인을 완료하세요.

## 4) 카카오 REST API 키를 시크릿으로 등록

**절대 `wrangler.jsonc`에 값을 직접 쓰지 마세요.** 시크릿으로만 등록합니다.
값은 기존 `route-distance-app/backend/.env` 파일의 `KAKAO_REST_API_KEY` 항목을 그대로 사용하면 됩니다.

```bash
npx wrangler secret put KAKAO_REST_API_KEY
```

실행하면 값을 붙여넣으라는 프롬프트가 뜹니다. `.env` 파일을 열어 값을 복사해 붙여넣으세요.

(참고: Kakao **JavaScript 키**는 브라우저에 노출되는 것이 정상 사용 방식이라 지금처럼
`public/index.html`에 그대로 두었습니다. 시크릿로 등록할 필요 없습니다.)

## 4-1) 오피넷 유가 조회 키도 시크릿으로 등록

`route-distance-app/backend/.env`의 `OPINET_KEY` 값을 그대로 사용하면 됩니다
(기존에 `index.html`에 하드코딩되어 있던 값과 동일). 장기적으로는
https://www.opinet.co.kr 에서 오픈API 회원가입 후 본인 명의 키를 새로 발급받는 것을 권장합니다.

```bash
npx wrangler secret put OPINET_KEY
```

이 키를 등록하지 않으면 유가 자동 조회(오피넷 버튼)만 500 에러가 나고, 나머지 기능(주소 검색,
경로 계산)은 정상 동작합니다.

## 5) 배포

```bash
npx wrangler deploy
```

배포가 끝나면 아래와 같은 형태의 URL이 출력됩니다.

```
https://dkholdings-travel-expense.<your-subdomain>.workers.dev
```

이 URL이 바로 서비스 주소입니다. (처음 배포하는 계정이면 workers.dev 서브도메인을 먼저
설정하라는 안내가 나올 수 있습니다 — 안내에 따라 원하는 서브도메인을 한 번 정하면 됩니다.)

## 6) Kakao Developers 콘솔에 배포 도메인 등록 (필수)

지도가 뜨려면 배포된 도메인을 Kakao 콘솔에 등록해야 합니다.

1. https://developers.kakao.com 접속 → 내 애플리케이션 선택
2. **앱 설정 > 플랫폼 > Web** 에서 5)에서 받은 workers.dev 주소를 **사이트 도메인**으로 추가
   (예: `https://dkholdings-travel-expense.<your-subdomain>.workers.dev`)
3. 저장 후 몇 분 내 반영됩니다.

이 등록을 하지 않으면 지도가 뜨지 않고 콘솔에 도메인 관련 에러가 표시됩니다(로컬에서
`localhost:8000`을 등록했던 것과 동일한 원리입니다).

## 7) 동작 확인

1. 배포된 URL로 접속
2. ③ 교통비 > 자기차량 탭에서 출발지/도착지 검색 → 자동완성 확인
3. "경로·거리 계산" 클릭 → 지도에 경로선, 왕복 거리/시간 표시 + 운행거리(km) 자동 입력 확인
4. "오피넷" 버튼 클릭 → 유가 자동 조회 확인
5. `https://<배포주소>/health` 접속 →
   `{"status":"ok","kakao_rest_key_configured":true,"opinet_key_configured":true}` 확인

## 코드 수정 후 재배포

`src/index.js`나 `public/index.html`을 수정한 뒤에는 다시 `npx wrangler deploy` 만 실행하면
반영됩니다.

## 참고: 다른 사내 앱에서 이 API 재사용하기

이 Worker의 `/api/geocode`, `/api/route`는 CORS가 열려 있어(`Access-Control-Allow-Origin: *`)
다른 앱에서도 그대로 fetch()로 호출할 수 있습니다. 필요하면 `wrangler.jsonc`의 `vars`에
`CORS_ALLOWED_ORIGIN`을 추가해 허용 도메인을 좁힐 수 있습니다.

```jsonc
"vars": { "CORS_ALLOWED_ORIGIN": "https://other-app.example.com" }
```
