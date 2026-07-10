"""
자동차 경로 거리 계산기 - FastAPI 백엔드 (카카오 API 기반)

- /api/geocode : 주소/장소 자동완성 검색 (카카오 로컬 "키워드로 장소 검색" API)
- /api/route   : 출발지-경유지(최대 5개)-목적지 간 자동차 경로/거리(편도+왕복) 계산 (카카오모빌리티 길찾기 API)
- /health      : 다른 서비스(예: 출장비 정산 앱)를 위한 헬스체크
- /            : Kakao Maps JavaScript SDK 키를 서버에서 주입한 index.html 렌더링
- /static/*    : app.js 등 정적 자산 서빙

이 서비스는 독립적으로 배포되어 다른 프론트엔드(예: 출장비 정산 앱)가 브라우저에서 직접
fetch()로 호출하는 것을 염두에 두고 설계되었다. CORS는 ALLOWED_ORIGINS 환경변수로 제어한다.

보안 원칙
---------
- REST API 키(카카오 로컬/길찾기 호출용)는 절대 프론트엔드로 전달되지 않고, 이 서버 프로세스
  안에서만 사용됩니다. 브라우저 네트워크 탭에는 노출되지 않습니다.
- JavaScript 키(Kakao Maps SDK 로딩용)는 원래 브라우저에 노출되는 것이 정상 사용 방식이며,
  Kakao Developers 콘솔에서 "사이트 도메인"을 등록해 그 키가 허용된 도메인에서만 동작하도록
  제한하는 것이 표준 보호 방법입니다. 이 앱에서는 정적 파일에 하드코딩하지 않고, 서버가 매
  요청마다 템플릿에 주입하는 방식으로 구성해 저장소/배포 산출물에 평문으로 남지 않게 했습니다.
- 두 키 모두 `.env` 파일에서만 읽어오며, 코드에는 값이 절대 하드코딩되어 있지 않습니다.
"""

import os
import pathlib

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

BASE_DIR = pathlib.Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")  # backend/.env 에서 키를 읽어온다 (레포에는 커밋하지 않음)

KAKAO_REST_API_KEY = os.environ.get("KAKAO_REST_API_KEY", "")
KAKAO_JS_KEY = os.environ.get("KAKAO_JS_KEY", "")

MAX_WAYPOINTS = 5  # 카카오모빌리티 길찾기 API 제한

# 이 서비스는 독립된 마이크로서비스로 운영되며, 출장비 정산 앱 등 다른 프론트엔드에서
# 브라우저를 통해 직접 호출(fetch)하는 것을 전제로 한다. 개발 중에는 "*"로 모두 허용하되,
# 운영 환경에서는 .env의 ALLOWED_ORIGINS에 실제 호출처 도메인을 콤마로 구분해 넣어 제한할 것.
_allowed_origins_raw = os.environ.get("ALLOWED_ORIGINS", "*").strip()
ALLOWED_ORIGINS = (
    ["*"] if _allowed_origins_raw == "*" else [o.strip() for o in _allowed_origins_raw.split(",") if o.strip()]
)

app = FastAPI(title="자동차 경로 거리 계산기 (Kakao)")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))

KAKAO_LOCAL_KEYWORD_URL = "https://dapi.kakao.com/v2/local/search/keyword.json"
KAKAO_DIRECTIONS_URL = "https://apis-navi.kakaomobility.com/v1/directions"


def kakao_auth_headers() -> dict:
    if not KAKAO_REST_API_KEY:
        raise HTTPException(
            status_code=500,
            detail=(
                "KAKAO_REST_API_KEY가 설정되어 있지 않습니다. "
                "backend/.env 파일에 카카오 REST API 키를 넣어주세요."
            ),
        )
    return {"Authorization": f"KakaoAK {KAKAO_REST_API_KEY}"}


class LatLon(BaseModel):
    lat: float
    lon: float


class RouteRequest(BaseModel):
    origin: LatLon
    destination: LatLon
    waypoints: list[LatLon] = Field(default_factory=list)


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    if not KAKAO_JS_KEY:
        raise HTTPException(
            status_code=500,
            detail=(
                "KAKAO_JS_KEY가 설정되어 있지 않습니다. "
                "backend/.env 파일에 카카오 JavaScript 키를 넣어주세요."
            ),
        )
    return templates.TemplateResponse(
        request, "index.html", {"kakao_js_key": KAKAO_JS_KEY, "max_waypoints": MAX_WAYPOINTS}
    )


@app.get("/api/geocode")
async def geocode(q: str = Query(..., min_length=2, description="검색할 주소/장소명")):
    """주소/장소 자동완성: 카카오 로컬 키워드 검색 API로 후보 목록(위경도 포함)을 반환한다."""
    params = {"query": q, "size": 8}
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(
                KAKAO_LOCAL_KEYWORD_URL, params=params, headers=kakao_auth_headers()
            )
            resp.raise_for_status()
            data = resp.json()
    except HTTPException:
        raise
    except Exception as exc:  # 네트워크/파싱 등 모든 외부 호출 오류를 502로 변환
        raise HTTPException(status_code=502, detail=f"주소 검색 서비스 오류: {exc}") from exc

    results = []
    for doc in data.get("documents", []):
        place_name = doc.get("place_name", "")
        road_address = doc.get("road_address_name") or ""
        address = doc.get("address_name") or ""
        location = road_address or address
        display_name = f"{place_name} ({location})" if place_name and location else (place_name or location)
        results.append(
            {
                "display_name": display_name,
                "lat": float(doc["y"]),
                "lon": float(doc["x"]),
            }
        )
    return {"results": results}


@app.post("/api/route")
async def route(req: RouteRequest):
    """출발지 -> (경유지...) -> 목적지 자동차 경로를 계산해 거리(km), 소요시간(분), 경로 좌표를 반환한다."""
    if len(req.waypoints) > MAX_WAYPOINTS:
        raise HTTPException(
            status_code=400, detail=f"경유지는 최대 {MAX_WAYPOINTS}개까지 추가할 수 있습니다."
        )

    o, d = req.origin, req.destination
    params = {
        "origin": f"{o.lon},{o.lat}",
        "destination": f"{d.lon},{d.lat}",
        "priority": "RECOMMEND",
        "summary": "false",  # sections.roads.vertexes를 받아 경로선을 그리기 위해 상세 정보 포함
    }
    if req.waypoints:
        params["waypoints"] = "|".join(f"{wp.lon},{wp.lat}" for wp in req.waypoints)

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(
                KAKAO_DIRECTIONS_URL, params=params, headers=kakao_auth_headers()
            )
            resp.raise_for_status()
            data = resp.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"경로 계산 서비스 오류: {exc}") from exc

    routes = data.get("routes") or []
    if not routes:
        raise HTTPException(status_code=400, detail="두 지점 간 경로를 찾을 수 없습니다.")

    best = routes[0]
    if best.get("result_code") != 0:
        raise HTTPException(
            status_code=400,
            detail=best.get("result_msg", "두 지점 간 경로를 찾을 수 없습니다."),
        )

    summary = best["summary"]

    # sections[].roads[].vertexes ([lon, lat, lon, lat, ...] 1차원 배열)를 이어붙여
    # 하나의 경로선 좌표 목록으로 변환한다. 경유지가 있으면 sections가 여러 구간으로
    # 나뉘어 오는데(출발->경유1, 경유1->경유2, ... ), 순서대로 이어 붙이면 전체 경로가 된다.
    coordinates: list[list[float]] = []
    for section in best.get("sections", []):
        for road in section.get("roads", []):
            vertexes = road.get("vertexes", [])
            for i in range(0, len(vertexes) - 1, 2):
                coordinates.append([vertexes[i], vertexes[i + 1]])

    distance_km = round(summary["distance"] / 1000, 2)
    duration_min = round(summary["duration"] / 60, 1)

    return {
        # 편도(one-way) 값 - 기존 필드, 하위 호환을 위해 그대로 유지
        "distance_km": distance_km,
        "duration_min": duration_min,
        # 왕복(round-trip) 값 - 출장비 유류비 정산처럼 왕복 거리가 필요한 소비 서비스를 위해 추가.
        # 편도 값을 단순히 2배 한 근사치이며(귀로가 다른 경로/교통 상황일 수 있음), 정확한
        # 왕복 실측이 필요하면 목적지->출발지로 별도 요청을 보내는 것을 권장한다.
        "round_trip_distance_km": round(distance_km * 2, 2),
        "round_trip_duration_min": round(duration_min * 2, 1),
        "geometry": {"type": "LineString", "coordinates": coordinates},
    }


OPINET_URL = "https://www.opinet.co.kr/api/avgRecentPrice.do"


@app.get("/api/fuel-price")
async def fuel_price(prodcd: str = Query(..., min_length=1, description="오피넷 유종 코드(예: B027)")):
    """오피넷(opinet.co.kr) 최근 7일 평균 유가를 서버 사이드에서 조회해 그대로 중계한다.

    출장비 정산 앱이 예전에는 브라우저에서 corsproxy.io 같은 제3자 CORS 프록시를 거쳐 이 API를
    직접 호출했는데, corsproxy.io가 프로덕션 도메인을 자체 정책으로 차단하면서 실패하게 됐다.
    오피넷 API 자체는 서버 대 서버 호출에는 제약이 없어서, 이 백엔드가 대신 호출해준다.

    OPINET_KEY(오피넷 오픈API 회원가입 시 발급되는 개인 인증키)는 KAKAO_REST_API_KEY와 동일하게
    반드시 backend/.env 파일에서만 읽어오며, 코드에는 하드코딩되어 있지 않다.
    """
    opinet_key = os.environ.get("OPINET_KEY", "")
    if not opinet_key:
        raise HTTPException(
            status_code=500,
            detail="OPINET_KEY가 설정되어 있지 않습니다. backend/.env 파일에 오피넷 인증키를 넣어주세요.",
        )
    params = {"out": "json", "code": opinet_key, "prodcd": prodcd}
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(OPINET_URL, params=params)
            resp.raise_for_status()
            data = resp.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"오피넷 조회 오류: {exc}") from exc

    return data


@app.get("/health")
async def health():
    """다른 서비스(예: 출장비 정산 앱)에서 이 서버의 가용성을 확인할 때 사용하는 헬스체크."""
    return {
        "status": "ok",
        "kakao_rest_key_configured": bool(KAKAO_REST_API_KEY),
        "kakao_js_key_configured": bool(KAKAO_JS_KEY),
        "opinet_key_configured": bool(os.environ.get("OPINET_KEY", "")),
    }


# ---- 정적 프론트엔드 자산 서빙 (JS 키가 포함되지 않는 파일들) ----
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")
