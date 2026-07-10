# 자동차 경로 거리 계산기 (Kakao API 기반)

출발지와 목적지를 입력하면 자동차 경로를 지도에 표시하고, 편도/왕복 거리(km)와 예상 소요 시간을
계산해주는 웹앱입니다. 출발지-목적지 사이에 **경유지를 최대 5개까지** 추가할 수 있습니다.

이 서비스는 자체 화면(`/`)도 제공하지만, **독립적인 백엔드 API로도 동작**하도록 설계되어
있습니다. 출장비 정산 앱처럼 "운행거리(왕복)"가 필요한 다른 웹앱이 이 서비스를 별도로 띄워두고
브라우저에서 직접 호출(fetch)해서 거리 계산 기능만 가져다 쓸 수 있습니다. 자세한 연동 방법은
아래 "다른 서비스에서 호출하기" 참고.

## 구성

- **백엔드**: FastAPI
  - `GET /api/geocode?q=검색어` — 주소/장소 자동완성 (카카오 로컬 "키워드로 장소 검색" API)
  - `POST /api/route` — 경로/거리 계산, `waypoints` 배열로 경유지 전달 가능 (카카오모빌리티 "길찾기 API").
    편도 값(`distance_km`, `duration_min`)과 왕복 값(`round_trip_distance_km`, `round_trip_duration_min`)을
    함께 반환합니다.
  - `GET /health` — 서비스 가용성 및 키 설정 여부 확인용 헬스체크 (다른 서비스에서 연동 전 점검용)
  - `GET /` — Kakao Maps JavaScript SDK 키를 서버가 주입한 `index.html` 렌더링
  - `GET /static/*` — `app.js` 등 정적 자산 서빙
- **프론트엔드**: Tailwind CSS(CDN) + 바닐라 JS + **Kakao Maps JavaScript SDK** (지도/마커/경로선 표시)

## 폴더 구조

```
route-distance-app/
├── backend/
│   ├── main.py            # FastAPI 앱 (API + 템플릿/정적 파일 서빙)
│   ├── requirements.txt
│   ├── .env.example        # 이 파일을 복사해 .env로 만들고 실제 키 입력
│   ├── .gitignore          # .env, venv, __pycache__ 등 제외
│   ├── templates/
│   │   └── index.html      # {{ kakao_js_key }} 자리에 서버가 키를 주입
│   ├── static/
│   │   └── app.js
│   └── test_*.py           # 오프라인 로직 테스트 (실제 API 호출 없이 검증)
└── README.md
```

## 경유지 기능

- 입력 패널에서 "+ 경유지 추가" 버튼을 누르면 출발지와 목적지 사이에 경유지 입력창이 하나씩
  추가됩니다 (최대 5개, 카카오모빌리티 길찾기 API 제한).
- 각 경유지도 출발지/목적지와 동일하게 자동완성 검색으로 선택합니다.
- 지도 위에 출발지는 "출발", 경유지는 "1", "2"... 순서, 목적지는 "도착" 라벨이 표시됩니다.
- "삭제" 버튼으로 개별 경유지를 제거할 수 있고, 순서(번호)는 자동으로 다시 매겨집니다.
- 거리/소요시간은 출발→경유1→경유2→...→목적지 전체 구간의 합계로 계산됩니다.
- 경유지 순서를 바꾸고 싶으면 해당 경유지를 삭제 후 원하는 위치에 다시 추가해주세요 (드래그로
  순서 바꾸기는 아직 지원하지 않습니다).

## API 키 보안 처리 방식 (중요)

카카오 앱에는 REST API 키와 JavaScript 키가 있는데, 이 둘은 성격이 다릅니다.

- **REST API 키** (주소 검색 · 길찾기 호출용): 오직 백엔드(FastAPI 서버) 안에서만 사용되고,
  `backend/.env` 파일에서만 읽어옵니다. 코드 어디에도 값이 하드코딩되어 있지 않고, 브라우저로도
  전혀 전달되지 않습니다 — 사용자가 브라우저 개발자도구의 네트워크 탭을 봐도 이 키는 보이지 않습니다.
- **JavaScript 키** (Kakao Maps SDK 로딩용): 이 키는 원래 브라우저에서 지도를 그리기 위해
  프론트엔드 코드에 포함되는 것이 카카오의 정상적인 사용 방식입니다. 대신 이 키가 등록되지 않은
  도메인에서는 아예 동작하지 않도록 **Kakao Developers 콘솔에서 도메인을 등록**해 보호합니다
  (아래 "카카오 개발자 콘솔 설정" 참고). 이 앱에서는 이 키조차 정적 파일(`.html`, `.js`)에
  평문으로 저장해두지 않고, 서버가 매 요청마다 `.env` 값을 템플릿에 주입하는 방식으로 처리해서,
  깃 저장소나 압축파일 등 산출물 어디에도 실제 키 값이 남지 않습니다.
- `.env` 파일은 `.gitignore`에 포함되어 있어 git에 커밋되지 않습니다. `.env.example`만 커밋용으로
  제공되며, 실제 값은 비어 있는 placeholder입니다.

## 카카오 개발자 콘솔 설정

1. https://developers.kakao.com 접속 → 내 애플리케이션에서 앱 선택(또는 새로 생성)
2. **앱 키** 메뉴에서 REST API 키, JavaScript 키를 확인합니다.
3. **앱 설정 > 플랫폼 > Web** 메뉴에서 사이트 도메인을 등록합니다. 로컬 테스트용으로
   `http://localhost:8000` 을 등록하세요. 실제 배포 시에는 배포 도메인도 추가로 등록해야 합니다.
   (이 등록을 하지 않으면 지도가 뜨지 않고 브라우저 콘솔에 도메인 관련 에러가 표시됩니다.)
4. 카카오모빌리티 길찾기 API, 카카오 로컬 API는 별도 활성화 절차 없이 REST API 키로 바로
   호출 가능하지만, 사용량에 따라 무료 할당량을 초과하면 과금될 수 있으니 콘솔의 사용량/가격
   정책을 확인하세요.

## 다른 서비스에서 호출하기 (예: 출장비 정산 앱)

이 서비스는 화면(`/`) 없이도 API만 독립적으로 띄워서, 다른 웹앱의 프론트엔드 자바스크립트에서
fetch()로 직접 호출하는 용도로 쓸 수 있습니다. 예를 들어 출장비 정산 앱에서 "운행거리(km, 왕복)"를
사용자가 수동으로 입력하는 대신, 출발지/경유지/목적지를 선택하면 자동으로 계산해 채워 넣을 수 있습니다.

### 1) CORS 허용 도메인 설정

`backend/.env`의 `ALLOWED_ORIGINS`에 호출할 앱의 도메인을 콤마로 구분해 등록하세요. 비워두거나
생략하면 기본값 `*`(모든 도메인 허용)로 동작하는데, 이는 개발 단계에서만 권장하고 운영 배포 시에는
실제 호출처 도메인으로 좁히는 것이 안전합니다.

```
ALLOWED_ORIGINS=http://localhost:5500,https://travel.example.com
```

### 2) 헬스체크로 연동 전 확인

```js
fetch("http://localhost:8000/health")
  .then((r) => r.json())
  .then(console.log);
// { status: "ok", kakao_rest_key_configured: true, kakao_js_key_configured: true }
```

### 3) 거리 계산 호출 예시

```js
async function getRoundTripDistanceKm(origin, destination, waypoints = []) {
  const res = await fetch("http://localhost:8000/api/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin, destination, waypoints }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.detail || "경로 계산에 실패했습니다.");
  }
  const data = await res.json();
  return data.round_trip_distance_km; // 왕복 거리(km) - 유류비 계산 공식에 바로 사용 가능
}

// 예: 출장비 정산 앱의 "운행거리(km)" 입력창을 자동으로 채우기
const roundTripKm = await getRoundTripDistanceKm(
  { lat: 37.5665, lon: 126.978 }, // 출발지 좌표
  { lat: 35.1796, lon: 129.0756 } // 목적지 좌표
);
document.getElementById("distance").value = roundTripKm;
```

호출하는 쪽에 좌표가 아니라 주소 문자열만 있다면, 먼저 `GET /api/geocode?q=주소`로 좌표를 조회한
뒤 그 결과(`lat`, `lon`)를 위 예시에 그대로 넣으면 됩니다.

### 4) 편도/왕복 값에 대한 주의

`/api/route` 응답에는 편도 값(`distance_km`, `duration_min`)과 왕복 값
(`round_trip_distance_km`, `round_trip_duration_min`)이 함께 들어있습니다. 왕복 값은 편도 값을
단순히 2배 한 근사치이며, 실제로 귀로가 다른 경로이거나 교통 상황이 다르면 오차가 있을 수 있습니다.
정확한 왕복 실측이 필요하면 목적지→출발지로 별도 요청을 한 번 더 보내 두 편도 값을 더해서
사용하세요.

## 실행 방법

**먼저** `route-distance-app` 폴더 전체를 경로가 짧은 위치(예: `C:\projects\route-distance-app`,
바탕화면 등)로 복사해서 그 안에서 실행하세요. 매우 깊은 경로에서는 Windows 경로 길이 제한
(MAX_PATH) 때문에 `venv` 생성이 `[WinError 3]`로 실패할 수 있습니다.

### 1) .env 파일 만들기

Windows(cmd):
```bat
cd C:\projects\route-distance-app\backend
copy .env.example .env
```

Windows(PowerShell):
```powershell
cd C:\projects\route-distance-app\backend
Copy-Item .env.example .env
```

`.env` 파일을 메모장으로 열어 `KAKAO_REST_API_KEY`, `KAKAO_JS_KEY` 값을 카카오 개발자 콘솔에서
복사한 실제 키 값으로 채워주세요.

### 2) Windows (cmd)

```bat
cd C:\projects\route-distance-app\backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 2) Windows (PowerShell)

```powershell
cd C:\projects\route-distance-app\backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

PowerShell 스크립트 실행이 차단된다는 오류가 나오면 아래 명령을 한 번 실행한 뒤 다시 시도하세요
(현재 창에만 적용되는 임시 허용이라 시스템 설정을 영구적으로 바꾸지 않습니다):
```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

### 3) macOS / Linux (bash)

```bash
cd route-distance-app/backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

브라우저에서 `http://localhost:8000` 접속. (반드시 `localhost`로 접속하세요. `127.0.0.1`로
접속하면 카카오 콘솔에 등록한 도메인과 달라서 지도가 뜨지 않을 수 있습니다.)

주의: 명령어는 반드시 `backend` 폴더 안에서 한 줄씩 실행하세요 (터미널에 표시된 `(venv) C:\...>`
같은 프롬프트 문구는 복사하지 말고, 실제 명령어만 입력/붙여넣기 하세요).

## 사용 방법

1. 출발지 입력창에 주소나 장소명을 2글자 이상 입력하면 자동완성 목록이 뜹니다. 목록에서 항목을 클릭해 선택하세요.
2. 필요하면 "+ 경유지 추가"를 눌러 경유지를 추가하고 동일하게 검색 후 선택합니다 (최대 5개).
3. 목적지도 동일하게 검색 후 선택합니다.
4. "경로 찾기" 버튼을 누르면 지도에 전체 구간 경로선이 그려지고, 좌측 패널에 편도 거리(km)·
   소요 시간과 함께 왕복 거리·소요 시간도 함께 표시됩니다.

## 문제 해결

- **지도가 안 뜨고 콘솔에 도메인 에러**: Kakao Developers 콘솔의 "앱 설정 > 플랫폼 > Web"에
  현재 접속 중인 도메인(`http://localhost:8000` 등)이 등록되어 있는지 확인하세요.
- **"KAKAO_REST_API_KEY가 설정되어 있지 않습니다" 500 에러**: `backend/.env` 파일이 없거나
  값이 비어 있는 경우입니다. `.env.example`을 복사해 값을 채워 넣었는지 확인하세요.
- **경로를 찾을 수 없다는 400 에러**: 두 지점(또는 경유지)이 도로로 연결되지 않은 경우
  (예: 섬, 바다 건너) 발생할 수 있습니다.
- **경유지가 6개 이상이라는 400 에러**: 카카오모빌리티 길찾기 API 자체의 제한으로 경유지는
  최대 5개까지만 가능합니다.
- **다른 앱에서 fetch 호출 시 CORS 에러**: `backend/.env`의 `ALLOWED_ORIGINS`에 호출하는 앱의
  정확한 도메인(프로토콜+호스트+포트)이 등록되어 있는지 확인하세요. 개발 중 임시로 막혔다면
  `ALLOWED_ORIGINS=*`로 두고 서버를 재시작해 원인을 좁혀보세요.
