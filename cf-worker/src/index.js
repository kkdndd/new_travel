/**
 * 대교홀딩스 출장비 정산 앱 - Cloudflare Worker
 *
 * 정적 프론트엔드(index.html, /public)와 경로/거리 계산 API를 하나의 Worker로 서빙한다.
 * 원래 FastAPI(route-distance-app/backend/main.py)에 있던 두 엔드포인트를 그대로 이식했다.
 *
 *  - GET  /api/geocode?q=검색어      : 주소/장소 자동완성 (카카오 로컬 "키워드로 장소 검색" API)
 *  - POST /api/route                : 경로/거리 계산 (카카오모빌리티 "길찾기" API), waypoints 최대 5개
 *  - GET  /api/fuel-price?prodcd=..  : 오피넷(opinet.co.kr) 최근 7일 평균 유가 조회
 *  - GET  /health                    : 헬스체크 (다른 서비스에서 연동 전 점검용)
 *  - 그 외 경로                       : env.ASSETS 로 정적 파일(/public) 서빙
 *
 * KAKAO_REST_API_KEY는 반드시 `wrangler secret put KAKAO_REST_API_KEY` 로 등록한 시크릿으로만
 * 접근한다. 코드에는 값이 하드코딩되어 있지 않고, 브라우저로도 전달되지 않는다.
 *
 * /api/fuel-price는 원래 프론트엔드에서 corsproxy.io 같은 제3자 CORS 프록시를 거쳐 오피넷을
 * 직접 호출했으나, corsproxy.io가 프로덕션 도메인(workers.dev 등)을 자체 정책으로 차단
 * (blocked-by-allowlist)하면서 실패하게 됐다. 오피넷 API 자체는 서버 대 서버 호출에는 별다른
 * 제약이 없어서, 이 Worker가 대신 서버 사이드에서 호출해 그대로 중계한다 — 더 이상 제3자
 * 프록시에 의존하지 않는다.
 *
 * OPINET_KEY(오피넷 오픈API 회원가입 시 발급되는 개인 인증키)도 KAKAO_REST_API_KEY와 동일하게
 * 반드시 `wrangler secret put OPINET_KEY` 로 등록한 시크릿으로만 접근한다. 소스 코드에는 값이
 * 하드코딩되어 있지 않다.
 *
 * API는 다른 프론트엔드(예: 사내의 다른 앱)에서도 fetch()로 직접 호출할 수 있도록
 * CORS를 열어둔다(Access-Control-Allow-Origin: *). 필요하면 CORS_ALLOWED_ORIGIN 환경변수로
 * 좁힐 수 있다.
 */

const MAX_WAYPOINTS = 5;
const OPINET_URL = 'https://www.opinet.co.kr/api/avgRecentPrice.do';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/') && request.method === 'OPTIONS') {
      return corsPreflight(env);
    }

    if (url.pathname === '/api/geocode' && request.method === 'GET') {
      return handleGeocode(url, env);
    }

    if (url.pathname === '/api/route' && request.method === 'POST') {
      return handleRoute(request, env);
    }

    if (url.pathname === '/api/fuel-price' && request.method === 'GET') {
      return handleFuelPrice(url, env);
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return json(env, {
        status: 'ok',
        kakao_rest_key_configured: Boolean(env.KAKAO_REST_API_KEY),
        opinet_key_configured: Boolean(env.OPINET_KEY),
      });
    }

    // API 경로가 아니면 정적 자산(index.html 등)으로 위임한다.
    return env.ASSETS.fetch(request);
  },
};

// ─── 공통 유틸 ────────────────────────────────────────────────────────────────

function corsOrigin(env) {
  return env.CORS_ALLOWED_ORIGIN && env.CORS_ALLOWED_ORIGIN.trim()
    ? env.CORS_ALLOWED_ORIGIN.trim()
    : '*';
}

function corsPreflight(env) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': corsOrigin(env),
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function json(env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': corsOrigin(env),
    },
  });
}

function errorJson(env, status, detail) {
  return json(env, { detail }, status);
}

// ─── /api/geocode ─────────────────────────────────────────────────────────────

async function handleGeocode(url, env) {
  const q = (url.searchParams.get('q') || '').trim();
  if (q.length < 2) {
    return errorJson(env, 422, '검색어(q)는 2글자 이상이어야 합니다.');
  }
  if (!env.KAKAO_REST_API_KEY) {
    return errorJson(
      env,
      500,
      'KAKAO_REST_API_KEY가 설정되어 있지 않습니다. `wrangler secret put KAKAO_REST_API_KEY`로 등록해주세요.'
    );
  }

  const kakaoUrl = new URL('https://dapi.kakao.com/v2/local/search/keyword.json');
  kakaoUrl.searchParams.set('query', q);
  kakaoUrl.searchParams.set('size', '8');

  let resp;
  try {
    resp = await fetch(kakaoUrl.toString(), {
      headers: { Authorization: `KakaoAK ${env.KAKAO_REST_API_KEY}` },
    });
  } catch (err) {
    return errorJson(env, 502, `주소 검색 서비스 오류: ${err.message}`);
  }
  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => '');
    return errorJson(env, 502, `주소 검색 서비스 오류: HTTP ${resp.status} ${bodyText}`.trim());
  }

  const data = await resp.json();
  const results = (data.documents || []).map((doc) => {
    const placeName = doc.place_name || '';
    const roadAddress = doc.road_address_name || '';
    const address = doc.address_name || '';
    const location = roadAddress || address;
    const displayName =
      placeName && location ? `${placeName} (${location})` : placeName || location;
    return {
      display_name: displayName,
      lat: parseFloat(doc.y),
      lon: parseFloat(doc.x),
    };
  });

  return json(env, { results });
}

// ─── /api/route ───────────────────────────────────────────────────────────────

async function handleRoute(request, env) {
  if (!env.KAKAO_REST_API_KEY) {
    return errorJson(
      env,
      500,
      'KAKAO_REST_API_KEY가 설정되어 있지 않습니다. `wrangler secret put KAKAO_REST_API_KEY`로 등록해주세요.'
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson(env, 400, '잘못된 요청 본문(JSON)입니다.');
  }

  const origin = body && body.origin;
  const destination = body && body.destination;
  const waypoints = (body && body.waypoints) || [];

  const isLatLon = (p) => p && typeof p.lat === 'number' && typeof p.lon === 'number';
  if (!isLatLon(origin) || !isLatLon(destination) || !waypoints.every(isLatLon)) {
    return errorJson(env, 422, 'origin/destination/waypoints 좌표(lat, lon)가 올바르지 않습니다.');
  }
  if (waypoints.length > MAX_WAYPOINTS) {
    return errorJson(env, 400, `경유지는 최대 ${MAX_WAYPOINTS}개까지 추가할 수 있습니다.`);
  }

  const kakaoUrl = new URL('https://apis-navi.kakaomobility.com/v1/directions');
  kakaoUrl.searchParams.set('origin', `${origin.lon},${origin.lat}`);
  kakaoUrl.searchParams.set('destination', `${destination.lon},${destination.lat}`);
  kakaoUrl.searchParams.set('priority', 'RECOMMEND');
  kakaoUrl.searchParams.set('summary', 'false');
  if (waypoints.length) {
    kakaoUrl.searchParams.set('waypoints', waypoints.map((wp) => `${wp.lon},${wp.lat}`).join('|'));
  }

  let resp;
  try {
    resp = await fetch(kakaoUrl.toString(), {
      headers: { Authorization: `KakaoAK ${env.KAKAO_REST_API_KEY}` },
    });
  } catch (err) {
    return errorJson(env, 502, `경로 계산 서비스 오류: ${err.message}`);
  }
  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => '');
    return errorJson(env, 502, `경로 계산 서비스 오류: HTTP ${resp.status} ${bodyText}`.trim());
  }

  const data = await resp.json();
  const routes = data.routes || [];
  if (!routes.length) {
    return errorJson(env, 400, '두 지점 간 경로를 찾을 수 없습니다.');
  }

  const best = routes[0];
  if (best.result_code !== 0) {
    return errorJson(env, 400, best.result_msg || '두 지점 간 경로를 찾을 수 없습니다.');
  }

  const summary = best.summary;
  const coordinates = [];
  for (const section of best.sections || []) {
    for (const road of section.roads || []) {
      const vertexes = road.vertexes || [];
      for (let i = 0; i < vertexes.length - 1; i += 2) {
        coordinates.push([vertexes[i], vertexes[i + 1]]);
      }
    }
  }

  const distanceKm = Math.round((summary.distance / 1000) * 100) / 100;
  const durationMin = Math.round((summary.duration / 60) * 10) / 10;

  return json(env, {
    // 편도(one-way)
    distance_km: distanceKm,
    duration_min: durationMin,
    // 왕복(round-trip) - 편도 값을 2배 한 근사치
    round_trip_distance_km: Math.round(distanceKm * 2 * 100) / 100,
    round_trip_duration_min: Math.round(durationMin * 2 * 10) / 10,
    geometry: { type: 'LineString', coordinates },
  });
}

// ─── /api/fuel-price (오피넷 유가 조회, 서버 사이드 프록시) ───────────────────

async function handleFuelPrice(url, env) {
  const prodcd = url.searchParams.get('prodcd') || '';
  if (!prodcd) {
    return errorJson(env, 422, 'prodcd 파라미터가 필요합니다.');
  }
  if (!env.OPINET_KEY) {
    return errorJson(
      env,
      500,
      'OPINET_KEY가 설정되어 있지 않습니다. `wrangler secret put OPINET_KEY`로 등록해주세요.'
    );
  }

  const target = new URL(OPINET_URL);
  target.searchParams.set('out', 'json');
  target.searchParams.set('code', env.OPINET_KEY);
  target.searchParams.set('prodcd', prodcd);

  let resp;
  try {
    resp = await fetch(target.toString());
  } catch (err) {
    return errorJson(env, 502, `오피넷 조회 오류: ${err.message}`);
  }
  if (!resp.ok) {
    return errorJson(env, 502, `오피넷 조회 오류: HTTP ${resp.status}`);
  }

  // 오피넷 응답은 Content-Type이 text/html로 오는 경우가 있어 그냥 text()로 받은 뒤 직접 파싱한다.
  const text = await resp.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return errorJson(env, 502, '오피넷 응답을 해석할 수 없습니다.');
  }

  return json(env, data);
}
