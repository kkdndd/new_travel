// ------------------------------------------------------------
// 자동차 경로 거리 계산기 - 프론트엔드 로직 (Kakao Maps 기반, 경유지 지원)
// ------------------------------------------------------------

const API_BASE = "";
const MAX_WAYPOINTS = window.MAX_WAYPOINTS || 5;

const state = {
  origin: null, // { lat, lon, display_name }
  destination: null,
  waypoints: [], // [{ lat, lon, display_name } | null, ...] - 인덱스가 경유지 순서/행과 대응
};

// ---- Kakao 지도 초기화 (서울 시청 기준) ----
const mapContainer = document.getElementById("map");
const map = new kakao.maps.Map(mapContainer, {
  center: new kakao.maps.LatLng(37.5665, 126.978),
  level: 7,
});

let originMarker = null;
let originLabel = null;
let destinationMarker = null;
let destinationLabel = null;
const waypointMarkers = []; // waypoint 행과 같은 인덱스로 관리, 값 없으면 null
const waypointLabels = [];
let routeLine = null;

function makeLabelOverlay(position, text, bgColor) {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText = `background:${bgColor};color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:9999px;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.3);`;
  return new kakao.maps.CustomOverlay({
    position,
    content: el,
    yAnchor: 2.4,
  });
}

function clearMarker(marker, label) {
  if (marker) marker.setMap(null);
  if (label) label.setMap(null);
}

function setOriginMarker(lat, lon) {
  clearMarker(originMarker, originLabel);
  const position = new kakao.maps.LatLng(lat, lon);
  originMarker = new kakao.maps.Marker({ position, map });
  originLabel = makeLabelOverlay(position, "출발", "#2563eb");
  originLabel.setMap(map);
}

function setDestinationMarker(lat, lon) {
  clearMarker(destinationMarker, destinationLabel);
  const position = new kakao.maps.LatLng(lat, lon);
  destinationMarker = new kakao.maps.Marker({ position, map });
  destinationLabel = makeLabelOverlay(position, "도착", "#dc2626");
  destinationLabel.setMap(map);
}

function setWaypointMarker(index, lat, lon) {
  clearMarker(waypointMarkers[index], waypointLabels[index]);
  const position = new kakao.maps.LatLng(lat, lon);
  waypointMarkers[index] = new kakao.maps.Marker({ position, map });
  waypointLabels[index] = makeLabelOverlay(position, String(index + 1), "#059669");
  waypointLabels[index].setMap(map);
}

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

async function fetchSuggestions(query) {
  const res = await fetch(`${API_BASE}/api/geocode?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error("주소 검색에 실패했습니다.");
  const data = await res.json();
  return data.results;
}

// input/list DOM 요소와 선택 콜백을 받아 자동완성을 연결한다.
// 출발지/목적지/경유지 입력창 모두 이 함수 하나로 처리한다.
function wireAutocomplete(input, list, onSelect) {
  const runSearch = debounce(async (value) => {
    if (value.trim().length < 2) {
      list.classList.add("hidden");
      list.innerHTML = "";
      return;
    }
    try {
      const results = await fetchSuggestions(value);
      renderSuggestions(results);
    } catch (err) {
      console.error(err);
      list.classList.add("hidden");
    }
  }, 400);

  function renderSuggestions(results) {
    list.innerHTML = "";
    if (!results.length) {
      list.classList.add("hidden");
      return;
    }
    results.forEach((r) => {
      const li = document.createElement("li");
      li.textContent = r.display_name;
      li.className = "suggestion-item px-3 py-2 text-sm cursor-pointer border-b border-gray-100 last:border-b-0";
      li.addEventListener("click", () => {
        input.value = r.display_name;
        list.classList.add("hidden");
        onSelect(r);
      });
      list.appendChild(li);
    });
    list.classList.remove("hidden");
  }

  input.addEventListener("input", (e) => runSearch(e.target.value));
  input.addEventListener("focus", () => {
    if (list.children.length) list.classList.remove("hidden");
  });
  document.addEventListener("click", (e) => {
    if (!list.contains(e.target) && e.target !== input) {
      list.classList.add("hidden");
    }
  });
}

// ---- 경유지 UI ----
const waypointsContainer = document.getElementById("waypoints-container");
const addWaypointBtn = document.getElementById("add-waypoint-btn");
const waypointCountEl = document.getElementById("waypoint-count");

function updateWaypointCountUI() {
  waypointCountEl.textContent = String(state.waypoints.length);
  addWaypointBtn.disabled = state.waypoints.length >= MAX_WAYPOINTS;
}

function relabelWaypointRows() {
  const rows = waypointsContainer.querySelectorAll("[data-waypoint-row]");
  rows.forEach((row, i) => {
    row.querySelector("[data-waypoint-label]").textContent = `경유지 ${i + 1}`;
  });
}

function removeWaypointAt(index) {
  clearMarker(waypointMarkers[index], waypointLabels[index]);
  waypointMarkers.splice(index, 1);
  waypointLabels.splice(index, 1);
  state.waypoints.splice(index, 1);

  const rows = waypointsContainer.querySelectorAll("[data-waypoint-row]");
  rows[index].remove();
  relabelWaypointRows();
  updateWaypointCountUI();
  fitMapToMarkers();
}

function addWaypointRow() {
  if (state.waypoints.length >= MAX_WAYPOINTS) return;

  const index = state.waypoints.length;
  state.waypoints.push(null);
  waypointMarkers.push(null);
  waypointLabels.push(null);

  const row = document.createElement("div");
  row.className = "relative";
  row.setAttribute("data-waypoint-row", "");
  row.innerHTML = `
    <div class="flex items-center justify-between mb-1">
      <label class="block text-sm font-medium text-gray-700" data-waypoint-label>경유지 ${index + 1}</label>
      <button type="button" class="text-xs text-gray-400 hover:text-red-500" data-remove-btn>삭제</button>
    </div>
    <input type="text" placeholder="경유지 주소/장소를 입력하세요"
           class="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400" />
    <ul class="absolute z-20 w-full bg-white border border-gray-200 rounded-lg shadow mt-1 hidden max-h-56 overflow-y-auto"></ul>
  `;

  const input = row.querySelector("input");
  const list = row.querySelector("ul");
  const removeBtn = row.querySelector("[data-remove-btn]");

  wireAutocomplete(input, list, (r) => {
    // 현재 행이 컨테이너 내 몇 번째인지 다시 계산 (앞의 행이 삭제되었을 수 있으므로)
    const currentIndex = Array.from(waypointsContainer.children).indexOf(row);
    state.waypoints[currentIndex] = { lat: r.lat, lon: r.lon, display_name: r.display_name };
    setWaypointMarker(currentIndex, r.lat, r.lon);
    fitMapToMarkers();
  });

  removeBtn.addEventListener("click", () => {
    const currentIndex = Array.from(waypointsContainer.children).indexOf(row);
    removeWaypointAt(currentIndex);
  });

  waypointsContainer.appendChild(row);
  updateWaypointCountUI();
}

addWaypointBtn.addEventListener("click", addWaypointRow);

function allMarkers() {
  return [originMarker, ...waypointMarkers, destinationMarker].filter(Boolean);
}

function fitMapToMarkers() {
  const markers = allMarkers();
  if (markers.length === 0) return;
  if (markers.length === 1) {
    map.setCenter(markers[0].getPosition());
    map.setLevel(5);
    return;
  }
  const bounds = new kakao.maps.LatLngBounds();
  markers.forEach((m) => bounds.extend(m.getPosition()));
  map.setBounds(bounds);
}

function showError(message) {
  const box = document.getElementById("error-box");
  box.textContent = message;
  box.classList.remove("hidden");
}

function clearError() {
  const box = document.getElementById("error-box");
  box.classList.add("hidden");
  box.textContent = "";
}

function formatDuration(durationMin) {
  const hours = Math.floor(durationMin / 60);
  const mins = Math.round(durationMin % 60);
  return hours > 0 ? `${hours}시간 ${mins}분` : `${mins}분`;
}

function showResult(data) {
  document.getElementById("distance-text").textContent = `${data.distance_km.toFixed(2)} km`;
  document.getElementById("duration-text").textContent = formatDuration(data.duration_min);
  document.getElementById("round-trip-text").textContent =
    `왕복 ${data.round_trip_distance_km.toFixed(2)} km · ${formatDuration(data.round_trip_duration_min)}`;
  document.getElementById("result-box").classList.remove("hidden");
}

async function calculateRoute() {
  clearError();
  document.getElementById("result-box").classList.add("hidden");

  if (!state.origin || !state.destination) {
    showError("출발지와 목적지를 목록에서 선택해주세요.");
    return;
  }

  const selectedWaypoints = state.waypoints.filter(Boolean);

  const btn = document.getElementById("route-btn");
  btn.disabled = true;
  btn.textContent = "계산 중...";

  try {
    const res = await fetch(`${API_BASE}/api/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: { lat: state.origin.lat, lon: state.origin.lon },
        destination: { lat: state.destination.lat, lon: state.destination.lon },
        waypoints: selectedWaypoints.map((wp) => ({ lat: wp.lat, lon: wp.lon })),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || "경로 계산에 실패했습니다.");
    }

    if (routeLine) routeLine.setMap(null);
    const path = data.geometry.coordinates.map(
      ([lon, lat]) => new kakao.maps.LatLng(lat, lon)
    );
    routeLine = new kakao.maps.Polyline({
      path,
      strokeWeight: 5,
      strokeColor: "#2563eb",
      strokeOpacity: 0.85,
      strokeStyle: "solid",
    });
    routeLine.setMap(map);

    const bounds = new kakao.maps.LatLngBounds();
    path.forEach((p) => bounds.extend(p));
    map.setBounds(bounds);

    showResult(data);
  } catch (err) {
    console.error(err);
    showError(err.message || "알 수 없는 오류가 발생했습니다.");
  } finally {
    btn.disabled = false;
    btn.textContent = "경로 찾기";
  }
}

wireAutocomplete(
  document.getElementById("origin-input"),
  document.getElementById("origin-suggestions"),
  (r) => {
    state.origin = { lat: r.lat, lon: r.lon, display_name: r.display_name };
    setOriginMarker(r.lat, r.lon);
    fitMapToMarkers();
  }
);

wireAutocomplete(
  document.getElementById("destination-input"),
  document.getElementById("destination-suggestions"),
  (r) => {
    state.destination = { lat: r.lat, lon: r.lon, display_name: r.display_name };
    setDestinationMarker(r.lat, r.lon);
    fitMapToMarkers();
  }
);

updateWaypointCountUI();
document.getElementById("route-btn").addEventListener("click", calculateRoute);
