"""
카카오 API를 실제로 호출하지 않고, respx로 응답을 모킹해서
main.py의 라우팅/파싱 로직만 검증하는 오프라인 테스트.
"""
import respx
from fastapi.testclient import TestClient
from httpx import Response

import main
from main import app, KAKAO_LOCAL_KEYWORD_URL, KAKAO_DIRECTIONS_URL

client = TestClient(app)


def setup_module(module):
    # 테스트 동안에는 실제 키가 없어도 되도록 더미 값으로 채운다.
    main.KAKAO_REST_API_KEY = "test-rest-key"
    main.KAKAO_JS_KEY = "test-js-key"


@respx.mock
def test_geocode_returns_parsed_results():
    respx.get(KAKAO_LOCAL_KEYWORD_URL).mock(
        return_value=Response(
            200,
            json={
                "documents": [
                    {
                        "place_name": "서울특별시청",
                        "address_name": "서울 중구 태평로1가 31",
                        "road_address_name": "서울 중구 세종대로 110",
                        "x": "126.9780",
                        "y": "37.5665",
                    },
                ]
            },
        )
    )
    res = client.get("/api/geocode", params={"q": "서울시청"})
    assert res.status_code == 200
    body = res.json()
    assert len(body["results"]) == 1
    assert body["results"][0]["lat"] == 37.5665
    assert body["results"][0]["lon"] == 126.978
    assert "서울특별시청" in body["results"][0]["display_name"]


@respx.mock
def test_route_returns_distance_and_geometry():
    respx.get(url__startswith=KAKAO_DIRECTIONS_URL).mock(
        return_value=Response(
            200,
            json={
                "trans_id": "abc123",
                "routes": [
                    {
                        "result_code": 0,
                        "result_msg": "길찾기 성공",
                        "summary": {"distance": 12345.6, "duration": 1500},
                        "sections": [
                            {
                                "roads": [
                                    {
                                        "vertexes": [126.978, 37.5665, 126.99, 37.55],
                                    }
                                ]
                            }
                        ],
                    }
                ],
            },
        )
    )
    res = client.post(
        "/api/route",
        json={
            "origin": {"lat": 37.5665, "lon": 126.978},
            "destination": {"lat": 37.55, "lon": 126.99},
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["distance_km"] == 12.35  # round(12345.6/1000, 2)
    assert body["duration_min"] == 25.0  # round(1500/60, 1)
    assert body["round_trip_distance_km"] == 24.7  # 편도 * 2
    assert body["round_trip_duration_min"] == 50.0  # 편도 * 2
    assert body["geometry"]["coordinates"] == [[126.978, 37.5665], [126.99, 37.55]]


@respx.mock
def test_route_with_waypoints_passes_param_and_concatenates_sections():
    route_mock = respx.get(url__startswith=KAKAO_DIRECTIONS_URL).mock(
        return_value=Response(
            200,
            json={
                "trans_id": "abc124",
                "routes": [
                    {
                        "result_code": 0,
                        "result_msg": "길찾기 성공",
                        "summary": {"distance": 20000, "duration": 3000},
                        "sections": [
                            {"roads": [{"vertexes": [126.9, 37.5, 126.95, 37.52]}]},
                            {"roads": [{"vertexes": [126.95, 37.52, 127.0, 37.55]}]},
                        ],
                    }
                ],
            },
        )
    )
    res = client.post(
        "/api/route",
        json={
            "origin": {"lat": 37.5, "lon": 126.9},
            "destination": {"lat": 37.55, "lon": 127.0},
            "waypoints": [{"lat": 37.52, "lon": 126.95}],
        },
    )
    assert res.status_code == 200
    body = res.json()
    # 두 섹션(출발->경유, 경유->도착)의 vertexes가 순서대로 이어붙여졌는지 확인
    assert body["geometry"]["coordinates"] == [
        [126.9, 37.5],
        [126.95, 37.52],
        [126.95, 37.52],
        [127.0, 37.55],
    ]
    sent_url = route_mock.calls.last.request.url
    assert "waypoints=126.95%2C37.52" in str(sent_url)


def test_route_with_too_many_waypoints_returns_400():
    res = client.post(
        "/api/route",
        json={
            "origin": {"lat": 37.5665, "lon": 126.978},
            "destination": {"lat": 37.55, "lon": 126.99},
            "waypoints": [{"lat": 37.5, "lon": 127.0} for _ in range(6)],
        },
    )
    assert res.status_code == 400


@respx.mock
def test_route_no_route_found_returns_400():
    respx.get(url__startswith=KAKAO_DIRECTIONS_URL).mock(
        return_value=Response(
            200,
            json={"routes": [{"result_code": 104, "result_msg": "경로 없음"}]},
        )
    )
    res = client.post(
        "/api/route",
        json={
            "origin": {"lat": 37.5665, "lon": 126.978},
            "destination": {"lat": 1.0, "lon": 1.0},
        },
    )
    assert res.status_code == 400


def test_frontend_is_served():
    res = client.get("/")
    assert res.status_code == 200
    assert "text/html" in res.headers["content-type"]
    # 서버가 템플릿에 JS 키를 주입했는지 확인 (정적 파일 자체에는 키가 없어야 함)
    assert "test-js-key" in res.text


def test_static_app_js_is_served():
    res = client.get("/static/app.js")
    assert res.status_code == 200


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["kakao_rest_key_configured"] is True
    assert body["kakao_js_key_configured"] is True
