import asyncio

import httpx
import pytest
from fastapi import HTTPException

import main
from main import geocode


def test_geocode_upstream_failure_returns_502(monkeypatch):
    # TestClient + respx 조합에서 발생하는 라이브러리 특유의 상태 누수를 피하기 위해,
    # 엔드포인트 함수를 직접 호출하고 httpx.AsyncClient.get을 몽키패치해서
    # "외부 호출 실패 -> HTTPException(502) 변환" 로직만 검증한다.
    monkeypatch.setattr(main, "KAKAO_REST_API_KEY", "test-rest-key")

    async def boom(*args, **kwargs):
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(httpx.AsyncClient, "get", boom)

    async def call():
        return await geocode(q="서울")

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(call())
    assert exc_info.value.status_code == 502


def test_geocode_without_api_key_returns_500(monkeypatch):
    # REST API 키가 설정되지 않았을 때 명확한 500 에러를 반환하는지 확인한다.
    monkeypatch.setattr(main, "KAKAO_REST_API_KEY", "")

    async def call():
        return await geocode(q="서울")

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(call())
    assert exc_info.value.status_code == 500
