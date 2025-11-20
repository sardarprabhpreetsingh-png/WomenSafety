/* script.js - SaferU main JS
   Features:
   - Live user tracking (moving marker + accuracy circle)
   - Danger heatmap (toggle, add points)
   - Safe zones from Overpass (police/hospital)
   - Route to nearest safe zone (Leaflet Routing Machine)
   - SOS POST to backend, Chatbot POST to backend
   - UI controls binding
*/

/* ====== CONFIG - REPLACE THESE ====== */
const BACKEND_URL = "https://your-backend-url.com"; // e.g. https://saferu.example.com
const USER_ID = "REPLACE_WITH_USER_ID";
/* =================================== */

let map;
let userMarker = null;
let accuracyCircle = null;
let heatLayer = null;
let unsafePoints = []; // [ [lat, lng, intensity], ... ]
let unsafeMarkers = []; // optional visible markers for debugging
let safeZones = []; // { lat, lon, name, type, marker }
let safeZoneMarkers = [];
let routingControl = null;
let heatEnabled = true;

/* ---------- DOM refs ---------- */
const statusEl = document.getElementById("status");
const recenterBtn = document.getElementById("recenterBtn");
const locBtn = document.getElementById("locBtn");
const toggleHeatBtn = document.getElementById("toggleHeatBtn");
const reportBtn = document.getElementById("reportBtn");
const findNearestBtn = document.getElementById("findNearestBtn");
const sosTopBtn = document.getElementById("sosTopBtn");

const chatWindow = document.getElementById("chatWindow");
const chatInput = document.getElementById("chatInput");
const chatSend = document.getElementById("chatSend");

/* ---------- UTILITIES ---------- */
function showStatus(txt, short = true) {
  if (statusEl) statusEl.innerText =`Status: ${txt}`;
  if (!short) showToast(txt);
}
function showToast(txt, ms = 2500) {
  // simple temporary toast using status bar for demo
  const prev = statusEl.innerText;
  statusEl.innerText = `Status: ${txt}`;
  setTimeout(()=> { if (statusEl) statusEl.innerText = prev; }, ms);
}
function distanceMeters(lat1,lon1,lat2,lon2){
  // haversine
  const R = 6371000;
  const toRad = (d)=> d * Math.PI/180;
  const dLat = toRad(lat2-lat1), dLon = toRad(lon2-lon1);
  const a = Math.sin(dLat/2)*2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)*2;
  const c = 2*Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R*c;
}

/* ---------- MAP & USER TRACKING ---------- */
function initMap() {
  map = L.map("liveMap", { zoomControl: true }).setView([20.5937, 78.9629], 5);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  // initialize heat layer (empty)
  heatLayer = L.heatLayer(unsafePoints, { radius: 25, blur: 18, maxZoom: 17 }).addTo(map);

  // start tracking user
  startUserTracking();

  // bind UI controls
  bindUI();

  showStatus("Map ready");
}

function startUserTracking() {
  if (!navigator.geolocation) {
    showStatus("Geolocation unsupported");
    return;
  }

  const watchOptions = { enableHighAccuracy: true, maximumAge: 3000, timeout: 8000 };

  navigator.geolocation.watchPosition(pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude, acc = pos.coords.accuracy || 20;

    // create marker if first time
    if (!userMarker) {
      userMarker = L.marker([lat, lon], {
        icon: L.icon({ iconUrl: 'https://cdn-icons-png.flaticon.com/512/64/64113.png', iconSize:[30,30], iconAnchor:[15,30] })
      }).addTo(map).bindPopup("You are here");

      accuracyCircle = L.circle([lat, lon], { radius: acc, color: '#2563eb', fillOpacity: 0.08 }).addTo(map);

      // center to user on first fix
      map.setView([lat, lon], 15);

      // fetch nearby safe zones once we have a position
      fetchSafeZones(lat, lon);
      // also optionally fetch unsafe points from backend (not implemented here)
    } else {
      userMarker.setLatLng([lat, lon]);
      accuracyCircle.setLatLng([lat, lon]).setRadius(acc);
    }

  }, err => {
    console.error("watchPosition error", err);
    showStatus("Location permission denied or error", false);
  }, watchOptions);
}

/* ---------- HEATMAP (Danger Zones) ---------- */
function setHeatData(points) {
  // points: array of [lat, lng, intensity] OR [lat,lng]
  unsafePoints = points.map(p => (p.length === 3 ? [p[0], p[1], p[2]] : [p[0], p[1], 0.6]));
  if (heatLayer) {
    heatLayer.setLatLngs(unsafePoints);
  } else {
    heatLayer = L.heatLayer(unsafePoints, { radius: 25, blur: 18 }).addTo(map);
  }
}

function toggleHeatmap() {
  heatEnabled = !heatEnabled;
  if (heatEnabled) {
    if (!heatLayer) setHeatData(unsafePoints);
    map.addLayer(heatLayer);
    toggleHeatBtn.innerText = "Hide Danger Heatmap";
    showStatus("Heatmap shown");
  } else {
    if (heatLayer && map.hasLayer(heatLayer)) map.removeLayer(heatLayer);
    toggleHeatBtn.innerText = "Show Danger Heatmap";
    showStatus("Heatmap hidden");
  }
}

/* ---------- UNSAFE POINTS: demo seed + report ---------- */
function seedUnsafeDemo() {
  // demo points around Hyderabad
  const demo = [
    [17.3850, 78.4867, 0.9],
    [17.3920, 78.4740, 0.7],
    [17.3740, 78.4900, 0.8],
    [17.3875, 78.4800, 0.5],
  ];
  setHeatData(demo);
}
function reportUnsafeHere() {
  if (!userMarker) { alert("No location yet. Allow location and try."); return; }
  const latlng = userMarker.getLatLng();
  // add point (intensity default 0.9)
  unsafePoints.push([latlng.lat, latlng.lng, 0.9]);
  setHeatData(unsafePoints);
  showToast("Reported unsafe location. Thank you");

  // optionally POST to backend
  try {
    fetch(`${BACKEND_URL}`/api/safety/report, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reporterUserId: USER_ID,
        type: "unsafe",
        message: "User reported unsafe from frontend",
        location: { type: "Point", coordinates: [latlng.lng, latlng.lat] },
        severity: 4
      })
    }).catch(e => console.warn("report post failed", e));
  } catch(e) {}
}

/* ---------- SAFE ZONES (Overpass) ---------- */
async function fetchSafeZones(lat, lon, radius = 3000) {
  // clear previous safe markers
  safeZones = [];
  safeZoneMarkers.forEach(m => map.removeLayer(m));
  safeZoneMarkers = [];

  const query = `
    [out:json];
    (
      node["amenity"="police"](around:${radius},${lat},${lon});
      node["amenity"="hospital"](around:${radius},${lat},${lon});
    );
    out body;
  `;

  showStatus("Fetching nearby safe zones...", true);
  try {
    const res = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: query });
    const json = await res.json();
    if (!json.elements || json.elements.length === 0) {
      showStatus("No safe zones found around you", true);
      return;
    }

    json.elements.forEach(el => {
      const name = el.tags && el.tags.name ? el.tags.name : (el.tags.amenity === "police" ? "Police" : "Hospital");
      const type = el.tags.amenity === "police" ? "police" : "hospital";
      const latp = el.lat, lonp = el.lon;

      safeZones.push({ lat: latp, lon: lonp, name, type });

      const iconUrl = type === "police"
        ? "https://cdn-icons-png.flaticon.com/512/190/190411.png"
        : "https://cdn-icons-png.flaticon.com/512/2965/2965567.png";

      const icon = L.icon({ iconUrl, iconSize: [28,28], iconAnchor:[14,28] });
      const marker = L.marker([latp, lonp], { icon }).addTo(map).bindPopup(`<b>${type === "police" ? "Police Station" : "Hospital"}</b><br>${name}`);
      safeZoneMarkers.push(marker);
    });

    showStatus(`Found ${safeZones.length} safe zones, true`);

  } catch (err) {
    console.error("Overpass error", err);
    showStatus("Failed fetching safe zones", true);
  }
}

/* ---------- ROUTE TO NEAREST SAFE ZONE ---------- */
function routeToNearestSafe() {
  if (!userMarker) { alert("No user location available"); return; }
  if (safeZones.length === 0) { alert("No safe zones loaded yet"); return; }

  const userLatLng = userMarker.getLatLng();
  // find nearest by straight-line distance
  let nearest = null;
  let bestDist = Infinity;
  safeZones.forEach(s => {
    const d = distanceMeters(userLatLng.lat, userLatLng.lng, s.lat, s.lon);
    if (d < bestDist) { bestDist = d; nearest = s; }
  });

  if (!nearest) { alert("Could not find nearest safe zone"); return; }

  showStatus(`Routing to ${nearest.name} (${Math.round(bestDist)} m), false`);

  // remove previous route
  if (routingControl) {
    try { map.removeControl(routingControl); } catch(e){ console.warn(e); }
    routingControl = null;
  }

  routingControl = L.Routing.control({
    waypoints: [
      L.latLng(userLatLng.lat, userLatLng.lng),
      L.latLng(nearest.lat, nearest.lon)
    ],
    lineOptions: { styles: [{ color: '#2563eb', weight: 5 }] },
    createMarker: function(i, wp, n) {
      if (i === 0) return L.marker(wp.latLng, { icon: L.icon({ iconUrl:'https://cdn-icons-png.flaticon.com/512/64/64113.png', iconSize:[28,28] }) }).bindPopup("You");
      return L.marker(wp.latLng, { icon: L.icon({ iconUrl: nearest.type === 'police' ? 'https://cdn-icons-png.flaticon.com/512/190/190411.png' : 'https://cdn-icons-png.flaticon.com/512/2965/2965567.png', iconSize:[28,28] }) }).bindPopup(nearest.name);
    },
    addWaypoints: false,
    draggableWaypoints: false,
    fitSelectedRoutes: true,
    show: false
  }).addTo(map);
}

/* ---------- SOS ---------- */
function sendSOS() {
  if (!userMarker) { alert("No location available for SOS"); return; }

  const latlng = userMarker.getLatLng();
  showStatus("Sending SOS...", true);

  fetch(`${BACKEND_URL}`/api/sos, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: USER_ID, lat: latlng.lat, lng: latlng.lng, message: "SOS from SaferU web demo" })
  }).then(r => r.json()).then(j => {
    showToast("SOS sent to your trusted contacts");
  }).catch(err => {
    console.warn("SOS failed", err);
    showStatus("SOS failed", true);
  });
}

/* ---------- CHATBOT ---------- */
async function sendChatMessage() {
  const text = (chatInput.value || "").trim();
  if (!text) return;
  appendChatUser(text);
  chatInput.value = "";
  showStatus("Asking SafeBot...", true);

  try {
    const res = await fetch(`${BACKEND_URL}`/api/chat, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: USER_ID, message: text })
    });
    const j = await res.json();
    const reply = j.reply || j.answer || "Sorry, I couldn't find an answer.";
    appendChatBot(reply);
    showStatus("SafeBot replied", true);
  } catch(err) {
    console.warn("chat error", err);
    appendChatBot("Error contacting bot.");
    showStatus("Chat failed", true);
  }
}
function appendChatUser(txt) {
  const d = document.createElement("div"); d.className = "chat-user"; d.innerText = txt;
  chatWindow.appendChild(d); chatWindow.scrollTop = chatWindow.scrollHeight;
}
function appendChatBot(txt) {
  const d = document.createElement("div"); d.className = "chat-bot"; d.innerText = txt;
  chatWindow.appendChild(d); chatWindow.scrollTop = chatWindow.scrollHeight;
}

/* ---------- UI BINDING ---------- */
function bindUI() {
  if (recenterBtn) recenterBtn.addEventListener("click", () => {
    if (userMarker) map.setView(userMarker.getLatLng(), 16);
  });
  if (locBtn) locBtn.addEventListener("click", () => {
    if (!userMarker) showStatus("Waiting for location...", true);
    else map.setView(userMarker.getLatLng(), 16);
  });
  if (toggleHeatBtn) toggleHeatBtn.addEventListener("click", toggleHeatmap);
  if (reportBtn) reportBtn.addEventListener("click", reportUnsafeHere);
  if (findNearestBtn) findNearestBtn.addEventListener("click", routeToNearestSafe);
  if (sosTopBtn) sosTopBtn.addEventListener("click", sendSOS);

  if (chatSend) chatSend.addEventListener("click", sendChatMessage);
  if (chatInput) chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendChatMessage(); });

  // seed demo heat data if none
  seedIfEmpty();
}

/* ---------- Helper: seed demo points ---------- */
function seedIfEmpty() {
  if (unsafePoints.length === 0) {
    // small seed
    unsafePoints = [
      [17.3850, 78.4867, 0.9], // hyderabad central
      [17.3920, 78.4740, 0.7],
      [17.3740, 78.4900, 0.75]
    ];
    setHeatData(unsafePoints);
  }
}

/* ---------- setHeatData used by report & seed ---------- */
function setHeatData(points) {
  unsafePoints = points.map(p => (p.length === 3 ? [p[0], p[1], p[2]] : [p[0], p[1], 0.6]));
  if (!heatLayer) {
    heatLayer = L.heatLayer(unsafePoints, { radius: 25, blur: 18, maxZoom: 17 });
    if (heatEnabled) heatLayer.addTo(map);
  } else {
    heatLayer.setLatLngs(unsafePoints);
    if (heatEnabled && !map.hasLayer(heatLayer)) map.addLayer(heatLayer);
  }
}

/* ---------- INIT ---------- */
window.addEventListener("load", () => {
initMap();
});