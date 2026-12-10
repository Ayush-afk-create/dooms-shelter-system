// G.L. Bajaj Institute of Technology & Management, Knowledge Park 3, Greater Noida
const GL_BAJAJ_CENTER = [28.4744, 77.4930];

// Define Map Tile Layers
const streetMap = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19
});

const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19
});

// Initialize Map centered on G.L. Bajaj
const map = L.map('map', {
    center: GL_BAJAJ_CENTER,
    zoom: 16,
    layers: [streetMap]
});

const baseMaps = {
    "Street Map (OSM)": streetMap,
    "Satellite View": satellite
};

L.control.layers(baseMaps, null, { collapsed: false, position: 'topright' }).addTo(map);

// --- SOCKET.IO CONNECTION ---
const socket = io();

// --- FIXED REFERENCE POINTS (G.L. Bajaj Campus & Knowledge Park 3) ---
const hostels = [];

const bunkers = [
    { id: 'GL Bajaj Academic Block A Shelter', lat: 28.4744, lon: 77.4930, max_capacity: 1200, current_occupancy: 0, color: '#138808' },
    { id: 'Knowledge Park III Central Ground Shelter', lat: 28.4768, lon: 77.4905, max_capacity: 900, current_occupancy: 0, color: '#138808' },
    { id: 'Ram-Eesh Institute Campus Shelter', lat: 28.4782, lon: 77.4962, max_capacity: 1500, current_occupancy: 0, color: '#138808' },
    { id: 'APJ Abdul Kalam Road / Sharda Gate Shelter', lat: 28.4712, lon: 77.4888, max_capacity: 2000, current_occupancy: 0, color: '#138808' },
    { id: 'Kaladham / KCC Institute Safe Zone', lat: 28.4720, lon: 77.4968, max_capacity: 800, current_occupancy: 0, color: '#138808' }
];

// --- LIVE USER TRACKING ---
const liveUserMarkers = {}; // socketId -> { marker, tooltip }
let routeLines = [];
let isEvacuationActive = false;

// --- TOOLTIP HTML GENERATORS ---
function getHostelTooltipHTML(id, count = 0) {
    const statusText = count > 0 ? "PEOPLE TRAPPED" : "CLEARED";
    const statusClass = count > 0 ? "status-danger" : "status-success";
    return `
        <div class="hud-card hostel-card">
            <div class="hud-header">
                <span class="hud-tag">HOSTEL LOCATION</span>
                <span class="hud-status ${statusClass}">${statusText}</span>
            </div>
            <div class="hud-title">${id}</div>
            <div class="hud-divider"></div>
            <div class="hud-body">
                <div class="hud-row">
                    <span class="hud-label">REMAINING:</span>
                    <span class="hud-value ${statusClass}">${count}</span>
                </div>
            </div>
        </div>
    `;
}

function getBunkerTooltipHTML(id, occupancy, capacity) {
    const pct = Math.min((occupancy / capacity) * 100, 100);
    let statusText = "AVAILABLE";
    let statusClass = "status-success";
    if (pct >= 100) {
        statusText = "FULL CAPACITY";
        statusClass = "status-danger";
    } else if (pct >= 80) {
        statusText = "CRITICAL LIMIT";
        statusClass = "status-warning";
    } else if (pct > 0) {
        statusText = "RECEIVING CIVILIANS";
        statusClass = "status-info";
    }
    return `
        <div class="hud-card bunker-card">
            <div class="hud-header">
                <span class="hud-tag">DOOMS SHELTER</span>
                <span class="hud-status ${statusClass}">${statusText}</span>
            </div>
            <div class="hud-title">${id}</div>
            <div class="hud-divider"></div>
            <div class="hud-body">
                <div class="hud-row">
                    <span class="hud-label">OCCUPANCY:</span>
                    <span class="hud-value">${occupancy} / ${capacity}</span>
                </div>
                <div class="hud-progress-bar-container">
                    <div class="hud-progress-bar ${statusClass}" style="width: ${pct}%"></div>
                </div>
                <div class="hud-row hud-row-sub">
                    <span class="hud-label-sub">CAPACITY USED</span>
                    <span class="hud-value-sub">${Math.round(pct)}%</span>
                </div>
            </div>
        </div>
    `;
}

function getUserTooltipHTML(name, assignedBunker) {
    const status = assignedBunker ? `→ ${assignedBunker}` : 'Tracking...';
    const statusClass = assignedBunker ? 'status-danger' : 'status-info';
    const statusText = assignedBunker ? 'EVACUATING' : 'ONLINE';
    return `
        <div class="hud-card" style="min-width: 200px;">
            <div class="hud-header">
                <span class="hud-tag">CIVILIAN</span>
                <span class="hud-status ${statusClass}">${statusText}</span>
            </div>
            <div class="hud-title" style="font-size: 0.85rem;">${name}</div>
            <div class="hud-divider"></div>
            <div class="hud-body">
                <div class="hud-row">
                    <span class="hud-label">STATUS:</span>
                    <span class="hud-value" style="font-size: 0.75rem; color: ${assignedBunker ? 'var(--error)' : '#63e6be'}">${status}</span>
                </div>
            </div>
        </div>
    `;
}

// --- INIT FIXED MARKERS ---
function initMapMarkers() {
    // Hostels (fixed reference)
    hostels.forEach(h => {
        const icon = L.divIcon({
            className: 'custom-div-icon',
            html: `
                <div style="display: flex; flex-direction: column; align-items: center; width: 40px; cursor: pointer;">
                    <div style="font-size: 20px; background: rgba(0,0,0,0.6); border-radius: 50%; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border: 1.5px solid ${h.color}; box-shadow: 0 0 10px ${h.color};">🏢</div>
                    <div style="color: #e2e2e2; font-size: 9px; font-weight: bold; background: rgba(0,0,0,0.8); padding: 2px 5px; border-radius: 3px; margin-top: 4px; border: 1px solid rgba(255,255,255,0.15); white-space: nowrap; letter-spacing: 0.05em; pointer-events: none;">${h.id.toUpperCase()}</div>
                </div>
            `,
            iconSize: [40, 60],
            iconAnchor: [20, 16]
        });
        h.marker = L.marker([h.lat, h.lon], { icon }).addTo(map)
            .bindTooltip(getHostelTooltipHTML(h.id, 0), { permanent: false, direction: 'top', offset: [0, -20], className: 'custom-tooltip' });
    });

    // Shelters (fixed reference with capacity tracking)
    bunkers.forEach(b => {
        const icon = L.divIcon({
            className: 'custom-div-icon',
            html: `
                <div style="display: flex; flex-direction: column; align-items: center; width: 40px; cursor: pointer;">
                    <div style="font-size: 24px; background: rgba(0,0,0,0.7); border-radius: 50%; width: 38px; height: 38px; display: flex; align-items: center; justify-content: center; border: 2px solid ${b.color}; box-shadow: 0 0 15px ${b.color};">🛡️</div>
                    <div style="color: ${b.color}; font-size: 10px; font-weight: bold; background: rgba(0,0,0,0.9); padding: 3px 6px; border-radius: 4px; margin-top: 5px; border: 1px solid ${b.color}; white-space: nowrap; text-transform: uppercase; box-shadow: 0 0 10px ${b.color}40; pointer-events: none;">${b.id}</div>
                </div>
            `,
            iconSize: [40, 65],
            iconAnchor: [20, 19]
        });
        b.marker = L.marker([b.lat, b.lon], { icon }).addTo(map)
            .bindTooltip(getBunkerTooltipHTML(b.id, b.current_occupancy, b.max_capacity), { permanent: false, direction: 'bottom', offset: [0, 25], className: 'bunker-tooltip' });
    });
}

initMapMarkers();

// --- DASHBOARD LOGGING ---
function logToDashboard(msg, type = 'normal') {
    const logBox = document.getElementById('log-container');
    const p = document.createElement('p');
    p.className = `log-entry ${type}`;
    p.innerHTML = `<span style="color:#555; font-size:0.7rem;">[${new Date().toLocaleTimeString()}]</span> ${msg}`;
    logBox.appendChild(p);
    logBox.scrollTop = logBox.scrollHeight;
    if (logBox.childElementCount > 100) {
        logBox.removeChild(logBox.firstChild);
    }
}

// --- HANDLE LIVE USER UPDATES FROM SERVER ---
socket.on('tracking:update', (users) => {
    const currentIds = new Set(Object.keys(users));

    // Remove markers for disconnected users
    for (const id of Object.keys(liveUserMarkers)) {
        if (!currentIds.has(id)) {
            map.removeLayer(liveUserMarkers[id].marker);
            delete liveUserMarkers[id];
            logToDashboard(`📴 Civilian disconnected`, 'alert');
        }
    }

    // Add or update markers for connected users
    for (const [id, user] of Object.entries(users)) {
        if (liveUserMarkers[id]) {
            // Update existing marker position
            liveUserMarkers[id].marker.setLatLng([user.lat, user.lon]);
            liveUserMarkers[id].marker.setTooltipContent(getUserTooltipHTML(user.name, user.assignedBunker));
        } else {
            // Create new marker for this user
            const isSim = user.isSimulated;
            const ringColor = isSim ? '168,85,247' : '0,204,255'; // Purple for sim, Cyan for real
            const coreColor = isSim ? '#a855f7' : '#00ccff';

            const icon = L.divIcon({
                className: 'custom-div-icon',
                html: `
                    <div style="position:relative; width:24px; height:24px; display:flex; justify-content:center; align-items:center;">
                        <div style="position:absolute; width:32px; height:32px; border:2px solid rgba(${ringColor},0.6); border-radius:50%; animation: user-gps-pulse 1.5s infinite ease-out;"></div>
                        <div style="width:14px; height:14px; background:${coreColor}; border:2px solid white; border-radius:50%; box-shadow: 0 0 12px rgba(${ringColor},0.7); z-index:2;"></div>
                    </div>
                `,
                iconSize: [24, 24],
                iconAnchor: [12, 12]
            });

            const marker = L.marker([user.lat, user.lon], { icon }).addTo(map);
            marker.bindTooltip(getUserTooltipHTML(user.name, user.assignedBunker), {
                permanent: false,
                direction: 'top',
                offset: [0, -15],
                className: 'custom-tooltip'
            });

            liveUserMarkers[id] = { marker, isSimulated: isSim };

            if (!isSim) {
                logToDashboard(`📡 <b>${user.name}</b> connected — GPS locked`, 'success');
            }
        }
    }

    // Show live indicator if any users connected
    const liveInd = document.getElementById('live-indicator');
    if (Object.keys(users).length > 0) {
        liveInd.classList.remove('hidden');
    } else {
        liveInd.classList.add('hidden');
    }
});

// Update connected civilians count
socket.on('tracking:count', (count) => {
    document.getElementById('user-count').textContent = count;
});

// --- EVACUATION LOGIC ---
function triggerEvacuation() {
    const btn = document.getElementById('evacuate-btn');
    btn.disabled = true;
    btn.textContent = '⏳ EVACUATING...';

    logToDashboard('🚨 EVACUATION TRIGGERED — Assigning DOOMS shelters to all connected civilians...', 'alert');

    socket.emit('admin:evacuate');
}

// --- OSRM ROUTING HELPERS ---
async function fetchRoute(startLng, startLat, endLng, endLat) {
    const url = `http://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?geometries=geojson&overview=full`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        // geojson is [lng, lat]
        return data.routes[0].geometry.coordinates;
    }
    return null;
}

function animateAlongPolyline(marker, coordinates, durationMs) {
    if (!coordinates || coordinates.length < 2) return;

    let totalDist = 0;
    const segmentDistances = [];

    for (let i = 0; i < coordinates.length - 1; i++) {
        const p1 = L.latLng(coordinates[i][1], coordinates[i][0]);
        const p2 = L.latLng(coordinates[i + 1][1], coordinates[i + 1][0]);
        const d = p1.distanceTo(p2);
        segmentDistances.push(d);
        totalDist += d;
    }

    const startTime = Date.now();

    function step() {
        const now = Date.now();
        const progress = Math.min((now - startTime) / durationMs, 1);

        const targetDist = progress * totalDist;
        let distAccum = 0;
        let segmentIndex = 0;

        while (segmentIndex < segmentDistances.length) {
            if (distAccum + segmentDistances[segmentIndex] >= targetDist) {
                break;
            }
            distAccum += segmentDistances[segmentIndex];
            segmentIndex++;
        }

        if (segmentIndex >= segmentDistances.length) {
            segmentIndex = segmentDistances.length - 1;
        }

        const segmentProgress = segmentDistances[segmentIndex] === 0 ? 1 :
            (targetDist - distAccum) / segmentDistances[segmentIndex];

        const p1 = coordinates[segmentIndex];
        const p2 = coordinates[segmentIndex + 1];

        const currentLng = p1[0] + (p2[0] - p1[0]) * segmentProgress;
        const currentLat = p1[1] + (p2[1] - p1[1]) * segmentProgress;

        marker.setLatLng([currentLat, currentLng]);

        if (progress < 1) {
            requestAnimationFrame(step);
        }
    }
    requestAnimationFrame(step);
}

// Receive assignments from server
socket.on('evacuate:assignments', (data) => {
    const { assignments } = data;

    // Clear old route lines
    routeLines.forEach(line => map.removeLayer(line));
    routeLines = [];

    isEvacuationActive = true;

    // Draw route lines from each civilian to their assigned shelter via OSRM
    assignments.forEach((a, index) => {
        setTimeout(async () => {
            const userEntry = liveUserMarkers[a.socketId];
            if (!userEntry) return;

            const startLatLng = userEntry.marker.getLatLng();
            const endLatLng = [a.bunkerLat, a.bunkerLon];

            let coordinates = null;

            try {
                coordinates = await fetchRoute(startLatLng.lng, startLatLng.lat, endLatLng[1], endLatLng[0]);
            } catch (err) {
                console.error("OSRM Route error", err);
            }

            // Fallback to straight line if API fails
            if (!coordinates) {
                coordinates = [
                    [startLatLng.lng, startLatLng.lat],
                    [endLatLng[1], endLatLng[0]]
                ];
            }

            // L.polyline expects [lat, lng]
            const latLngs = coordinates.map(c => [c[1], c[0]]);

            const polyline = L.polyline(latLngs, {
                color: '#ff9933',
                weight: 3,
                dashArray: '8, 12',
                opacity: 0.8,
                lineCap: 'round'
            }).addTo(map);

            routeLines.push(polyline);
            logToDashboard(`→ <b>${a.userName}</b> assigned to <b>${a.bunkerName}</b> (${a.distMeters}m)`);

            // Animate simulated civilians physically walking to the shelter along roads
            if (userEntry.isSimulated) {
                const durationMs = Math.max(5000, (a.distMeters / (1.5 * 5)) * 1000);
                animateAlongPolyline(userEntry.marker, coordinates, durationMs);
            }
        }, index * 80); // 80ms stagger to prevent OSRM API IP rate limiting
    });

    logToDashboard(`✅ ${assignments.length} civilians routing to shelters.`, 'success');

    const btn = document.getElementById('evacuate-btn');
    btn.disabled = false;
    btn.textContent = '🚨 EVACUATE ALL';
});

// --- EMERGENCY BROADCAST ---
async function sendTelegramBroadcast() {
    const btn = document.getElementById('send-sms-btn');
    btn.innerText = "SENDING...";
    btn.disabled = true;

    const contacts = [
        { id: "5056826173", token: "8796395695:AAEVYiGBBkQcMJkltnqjdMoAMcsF7PZWxWk" },
        { id: "7220392698", token: "8804249699:AAFXdonMWpo_J04wH8v1B8ZEgJsTUZuMwTc" }
    ];

    const bunkerList = bunkers.map(b => b.id).join(", ");

    try {
        const customMsg = (document.getElementById('broadcast-input')?.value || '').trim();
        const message = customMsg || `EMERGENCY ALERT: Proceed to nearest open DOOMS shelter (${bunkers.map(b => b.id).join(', ')}).`;
        socket.emit('admin:broadcast', { message, severity: 'critical' });
        if (document.getElementById('broadcast-input')) document.getElementById('broadcast-input').value = '';

        const res = await fetch('/api/broadcast', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, severity: 'critical' })
        });
        const data = await res.json();

        if (data.success) {
            logToDashboard(`📱 Emergency Broadcast sent to all connected civilians.`, 'success');
        } else {
            logToDashboard(`📱 Some emergency alerts failed.`, 'alert');
        }
    } catch (err) {
        logToDashboard(`📱 Server error — could not send emergency alert.`, 'alert');
    }

    btn.innerText = "BROADCAST EMERGENCY ALERT";
    btn.disabled = false;
}

// --- DYNAMIC HUD UPDATES ---
setInterval(() => {
    // 1. Hostel Remaining Counts (people within 120m)
    hostels.forEach(h => {
        let remaining = 0;
        Object.values(liveUserMarkers).forEach(userEntry => {
            if (!userEntry.marker) return;
            const latlng = userEntry.marker.getLatLng();
            const dist = L.latLng(latlng.lat, latlng.lng).distanceTo([h.lat, h.lon]);
            if (dist < 120) remaining++;
        });
        if (h.marker) {
            h.marker.setTooltipContent(getHostelTooltipHTML(h.id, remaining));
        }
    });

    // 2. Shelter Occupancy (people within 50m)
    bunkers.forEach(b => {
        let arrived = 0;
        Object.values(liveUserMarkers).forEach(userEntry => {
            if (!userEntry.marker) return;
            const latlng = userEntry.marker.getLatLng();
            const dist = L.latLng(latlng.lat, latlng.lng).distanceTo([b.lat, b.lon]);
            if (dist < 50) arrived++;
        });

        b.current_occupancy = arrived;
        if (b.marker) {
            b.marker.setTooltipContent(getBunkerTooltipHTML(b.id, b.current_occupancy, b.max_capacity));
        }
    });
}, 1000);

// --- Add CSS animation for user GPS pulse (injected dynamically) ---
const styleSheet = document.createElement('style');
styleSheet.textContent = `
    @keyframes user-gps-pulse {
        0% { transform: scale(0.5); opacity: 1; }
        100% { transform: scale(1.8); opacity: 0; }
    }
`;
document.head.appendChild(styleSheet);

// --- LIVE SHELTER MANAGEMENT ---
function renderShelterList(sheltersData) {
    const container = document.getElementById('shelter-list');
    if (!container || !Array.isArray(sheltersData)) return;
    container.innerHTML = sheltersData.map((s) => {
        const isClosed = s.status === 'closed';
        const badgeColor = isClosed ? '#ef4444' : '#22c55e';
        const btnText = isClosed ? 'REOPEN' : 'CLOSE';
        return `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 8px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08); border-radius:6px;">
                <div style="min-width:0; margin-right:8px;">
                    <div style="font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:${isClosed ? '#94a3b8' : '#e2e8f0'};">${s.name}</div>
                    <div style="font-size:0.7rem; color:#94a3b8;">Occ: ${s.current_occupancy || 0}/${s.max_capacity} • <span style="color:${badgeColor}; font-weight:700;">${(s.status || 'open').toUpperCase()}</span></div>
                </div>
                <button onclick="toggleShelterStatus('${s.id}')" style="padding:4px 8px; font-size:0.68rem; border-radius:4px; border:1px solid ${badgeColor}; background:transparent; color:${badgeColor}; cursor:pointer; flex-shrink:0;">
                    ${btnText}
                </button>
            </div>
        `;
    }).join('');
}

window.toggleShelterStatus = function (shelterId) {
    socket.emit('admin:toggleShelter', { shelterId });
    logToDashboard(`🔄 Toggled shelter status: ${shelterId}`, 'sys');
};

socket.on('shelters:update', (sheltersData) => {
    renderShelterList(sheltersData);
});

fetch('/api/shelters')
    .then((r) => r.json())
    .then(renderShelterList)
    .catch(() => {});

// --- MEMBER SEARCH ---
let latestUsersMap = {};

function renderMemberSearch() {
    const input = document.getElementById('member-search-input');
    const resultsEl = document.getElementById('member-search-results');
    if (!input || !resultsEl) return;

    const q = input.value.trim().toLowerCase();
    if (!q) {
        resultsEl.innerHTML = '';
        return;
    }

    const matches = Object.entries(latestUsersMap)
        .filter(([, u]) => (u.name || '').toLowerCase().includes(q))
        .slice(0, 12);

    if (matches.length === 0) {
        resultsEl.innerHTML = '<div style="color:#94a3b8; padding:4px;">No matching civilians found.</div>';
        return;
    }

    resultsEl.innerHTML = matches.map(([id, u]) => {
        const shelterText = u.assignedShelter ? u.assignedShelter : 'Not assigned yet';
        const statusText = u.arrived ? 'Arrived' : (u.assignedShelter ? 'En route' : 'Tracking');
        const statusColor = u.arrived ? '#22c55e' : (u.assignedShelter ? '#f59e0b' : '#38bdf8');
        return `
            <div onclick="focusMember('${id}')" style="padding:6px 8px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08); border-radius:6px; cursor:pointer;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-weight:600; color:#e2e8f0;">${u.name}</span>
                    <span style="font-size:0.68rem; color:${statusColor}; font-weight:700;">${statusText}</span>
                </div>
                <div style="font-size:0.7rem; color:#94a3b8; margin-top:2px;">Shelter: ${shelterText}</div>
            </div>
        `;
    }).join('');
}

window.focusMember = function (id) {
    const entry = liveUserMarkers[id];
    if (!entry) return;
    const latLng = entry.marker.getLatLng();
    map.setView(latLng, 17, { animate: true });
    entry.marker.openTooltip();
};

document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('member-search-input');
    if (input) {
        input.addEventListener('input', renderMemberSearch);
    }
});

socket.on('tracking:update', (users) => {
    latestUsersMap = users || {};
    renderMemberSearch();
});

// --- QR CODE & SHAREABLE JOIN LINK ---
function getJoinUrl() {
    return `${window.location.origin}/join.html`;
}

function getQrImageUrl(size = 260) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(getJoinUrl())}`;
}

window.openQrModal = function () {
    let modal = document.getElementById('qr-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'qr-modal';
        modal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.8); display:flex; align-items:center; justify-content:center; z-index:9999;';
        modal.innerHTML = `
            <div style="background:#0f172a; border:1px solid #334155; border-radius:12px; padding:24px; text-align:center; max-width:340px; width:90%; color:#e2e8f0;">
                <h3 style="margin-top:0; color:#38bdf8;">Scan to Join DOOMS</h3>
                <img id="qr-large" src="${getQrImageUrl(260)}" alt="DOOMS QR" style="width:240px; height:240px; background:white; padding:8px; border-radius:8px; margin:12px 0;" />
                <div style="font-size:0.75rem; color:#94a3b8; word-break:break-all; margin-bottom:14px;">${getJoinUrl()}</div>
                <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
                    <a href="${getQrImageUrl(400)}" download="dooms-join-qr.png" target="_blank" style="padding:8px 12px; background:#38bdf8; color:#0f172a; font-weight:700; border-radius:6px; text-decoration:none; font-size:0.8rem;">Download QR</a>
                    <a href="https://wa.me/?text=${encodeURIComponent('Join DOOMS Evacuation Grid: ' + getJoinUrl())}" target="_blank" style="padding:8px 12px; background:#22c55e; color:#0f172a; font-weight:700; border-radius:6px; text-decoration:none; font-size:0.8rem;">WhatsApp</a>
                    <button onclick="shareJoinLink()" style="padding:8px 12px; background:#6366f1; color:white; font-weight:700; border:none; border-radius:6px; cursor:pointer; font-size:0.8rem;">Share</button>
                    <button onclick="document.getElementById('qr-modal').style.display='none'" style="padding:8px 12px; background:#334155; color:white; border:none; border-radius:6px; cursor:pointer; font-size:0.8rem;">Close</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    } else {
        modal.style.display = 'flex';
    }
};

window.shareJoinLink = async function () {
    const url = getJoinUrl();
    if (navigator.share) {
        try {
            await navigator.share({ title: 'DOOMS Evacuation Grid', text: 'Join the DOOMS live evacuation map:', url });
            return;
        } catch (_) {}
    }
    try {
        await navigator.clipboard.writeText(url);
        logToDashboard(`📋 Join link copied: ${url}`, 'success');
    } catch (_) {
        prompt('Copy DOOMS Join Link:', url);
    }
};

document.addEventListener('DOMContentLoaded', () => {
    const thumb = document.getElementById('qr-thumb');
    if (thumb) {
        thumb.src = getQrImageUrl(140);
    }
});

// --- RETRACTABLE SIDEBAR ---
window.toggleSidebar = function () {
    const container = document.getElementById('ui-container');
    if (!container) return;
    container.classList.toggle('sidebar-collapsed');
    setTimeout(() => map.invalidateSize(), 150);
};

// --- FLOATING LIVE TELEMETRY HUD ---
function updateLiveHud(usersMap, sheltersData, assignments) {
    const users = Object.values(usersMap || latestUsersMap || {});
    const total = users.length;
    const arrived = users.filter((u) => u.arrived).length;
    const pct = total > 0 ? Math.round((arrived / total) * 100) : 0;

    const evacEl = document.getElementById('hud-evac-count');
    const barEl = document.getElementById('hud-evac-bar');
    if (evacEl) evacEl.textContent = `${arrived} / ${total} (${pct}%)`;
    if (barEl) barEl.style.width = `${pct}%`;

    if (Array.isArray(sheltersData)) {
        const openCount = sheltersData.filter((s) => s.status !== 'closed').length;
        const openEl = document.getElementById('hud-open-shelters');
        if (openEl) openEl.textContent = `${openCount} / ${sheltersData.length}`;
    }

    if (Array.isArray(assignments) && assignments.length > 0) {
        const valid = assignments.filter((a) => typeof a.distMeters === 'number' || typeof a.distanceKm === 'number');
        if (valid.length > 0) {
            const avgM = Math.round(valid.reduce((sum, a) => sum + (a.distMeters ?? (a.distanceKm * 1000)), 0) / valid.length);
            const avgEl = document.getElementById('hud-avg-dist');
            if (avgEl) avgEl.textContent = `${avgM} m`;
        }
    }
}

socket.on('tracking:update', (users) => updateLiveHud(users, null, null));
socket.on('shelters:update', (sheltersData) => updateLiveHud(null, sheltersData, null));
socket.on('evacuate:assignments', (data) => updateLiveHud(null, data?.shelters, data?.assignments));

// --- RESET SIMULATION ---
window.resetSimulation = function () {
    socket.emit('admin:reset');
    logToDashboard('🔄 Simulation reset to initial campus state.', 'sys');
};

socket.on('evacuate:reset', () => {
    routeLines.forEach((line) => map.removeLayer(line));
    routeLines = [];
    isEvacuationActive = false;
    const avgEl = document.getElementById('hud-avg-dist');
    if (avgEl) avgEl.textContent = '—';
});

// --- TOGGLE DEMO CIVILIANS ---
window.toggleDemoCivilians = function () {
    socket.emit('admin:toggleDemo');
};

socket.on('demo:status', ({ enabled }) => {
    const btn = document.getElementById('toggle-demo-btn');
    if (btn) {
        btn.textContent = enabled ? '👥 DEMO CIVILIANS: ON' : '👥 DEMO CIVILIANS: OFF';
        btn.style.borderColor = enabled ? '#a855f7' : '#64748b';
        btn.style.color = enabled ? '#e9d5ff' : '#94a3b8';
    }
    logToDashboard(`👥 Demo civilians ${enabled ? 'enabled' : 'disabled'}.`, 'sys');
});

// --- ADMIN SETTINGS MODAL (EDIT & ADD SHELTERS) ---
let latestSheltersList = [];
let dynamicShelterMarkers = [];

socket.on('shelters:update', (sheltersData) => {
    latestSheltersList = sheltersData || [];
    // Sync updated capacities & occupancies to existing map bunkers
    latestSheltersList.forEach((s) => {
        const match = bunkers.find((b) => b.id === s.name || b.id === s.id);
        if (match) {
            match.max_capacity = s.max_capacity;
            match.current_occupancy = s.current_occupancy || 0;
            match.status = s.status || 'open';
        }
    });
    // Sync newly added shelters onto the Leaflet map
    dynamicShelterMarkers.forEach((m) => map.removeLayer(m));
    dynamicShelterMarkers = [];
    latestSheltersList.forEach((s) => {
        const existsInStatic = bunkers.some((b) => b.id === s.name);
        if (!existsInStatic) {
            const marker = L.marker([s.lat, s.lon], {
                icon: L.divIcon({
                    className: 'custom-div-icon',
                    html: `
                        <div style="position:relative; width:36px; height:36px; display:flex; justify-content:center; align-items:center;">
                            <div style="position:absolute; width:44px; height:44px; background:rgba(19,136,8,0.22); border-radius:50%;"></div>
                            <div style="width:28px; height:28px; background:#0f172a; border:2.5px solid #22c55e; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 0 12px rgba(34,197,94,0.75); z-index:2; font-size:14px;">🛡️</div>
                        </div>
                    `,
                    iconSize: [36, 36],
                    iconAnchor: [18, 18]
                })
            })
                .addTo(map)
                .bindTooltip(s.name, { permanent: true, direction: 'bottom', className: 'bunker-label' })
                .bindPopup(`<b>${s.name}</b><br>Occupancy: ${s.current_occupancy || 0} / ${s.max_capacity}<br>Status: ${(s.status || 'open').toUpperCase()}`);
            dynamicShelterMarkers.push(marker);
        }
    });
});

window.openAdminSettings = function () {
    let modal = document.getElementById('admin-settings-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'admin-settings-modal';
        modal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.8); display:flex; align-items:center; justify-content:center; z-index:9999;';
        document.body.appendChild(modal);
    }

    const listHtml = latestSheltersList.map((s) => `
        <div style="display:flex; gap:6px; align-items:center; margin-bottom:8px;">
            <input id="edit-name-${s.id}" type="text" value="${s.name}" style="flex:1; padding:6px 8px; border-radius:4px; border:1px solid #334155; background:#1e293b; color:#e2e8f0; font-size:0.78rem;" />
            <input id="edit-cap-${s.id}" type="number" value="${s.max_capacity}" style="width:76px; padding:6px 8px; border-radius:4px; border:1px solid #334155; background:#1e293b; color:#e2e8f0; font-size:0.78rem;" />
            <button onclick="saveShelterEdit('${s.id}')" style="padding:6px 10px; background:#22c55e; color:#0f172a; font-weight:700; border:none; border-radius:4px; cursor:pointer; font-size:0.75rem;">Save</button>
        </div>
    `).join('');

    modal.innerHTML = `
        <div style="background:#0f172a; border:1px solid #334155; border-radius:12px; padding:20px; max-width:480px; width:92%; max-height:85vh; overflow-y:auto; color:#e2e8f0;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
                <h3 style="margin:0; color:#38bdf8;">⚙️ Admin Settings — Shelters</h3>
                <button onclick="document.getElementById('admin-settings-modal').style.display='none'" style="background:#334155; color:white; border:none; border-radius:6px; padding:4px 10px; cursor:pointer;">✕</button>
            </div>
            <div style="font-size:0.78rem; color:#94a3b8; margin-bottom:8px;">Edit Existing Shelters (Name & Capacity)</div>
            ${listHtml}
            <hr style="border-color:#1e293b; margin:16px 0;" />
            <div style="font-size:0.78rem; color:#94a3b8; margin-bottom:8px;">Add New Shelter (click map to place)</div>
            <div style="display:flex; gap:6px; align-items:center;">
                <input id="new-shelter-name" type="text" placeholder="Shelter Name" style="flex:1; padding:6px 8px; border-radius:4px; border:1px solid #334155; background:#1e293b; color:#e2e8f0; font-size:0.78rem;" />
                <input id="new-shelter-cap" type="number" placeholder="Cap" value="500" style="width:76px; padding:6px 8px; border-radius:4px; border:1px solid #334155; background:#1e293b; color:#e2e8f0; font-size:0.78rem;" />
                <button onclick="startPlaceShelter()" style="padding:6px 10px; background:#38bdf8; color:#0f172a; font-weight:700; border:none; border-radius:4px; cursor:pointer; font-size:0.75rem;">Place on Map</button>
            </div>
            <hr style="border-color:#1e293b; margin:16px 0;" />
            <button onclick="exportEvacuationCsv()" style="width:100%; padding:8px 12px; background:#22c55e; color:#0f172a; font-weight:800; border:none; border-radius:6px; cursor:pointer; font-size:0.8rem;">
                📄 EXPORT EVACUATION REPORT (CSV)
            </button>
        </div>
    `;
    modal.style.display = 'flex';
};

window.saveShelterEdit = function (id) {
    const nameEl = document.getElementById(`edit-name-${id}`);
    const capEl = document.getElementById(`edit-cap-${id}`);
    if (!nameEl || !capEl) return;
    socket.emit('admin:updateShelter', {
        id,
        name: nameEl.value,
        max_capacity: Number(capEl.value)
    });
    logToDashboard(`💾 Saved shelter: ${nameEl.value} (Cap: ${capEl.value})`, 'success');
};

window.startPlaceShelter = function () {
    const name = (document.getElementById('new-shelter-name')?.value || '').trim();
    const max_capacity = Number(document.getElementById('new-shelter-cap')?.value || 500);
    if (!name) {
        alert('Please enter a shelter name first.');
        return;
    }
    document.getElementById('admin-settings-modal').style.display = 'none';
    document.getElementById('map').style.cursor = 'crosshair';
    logToDashboard(`📍 Click anywhere on the map to place "${name}"...`, 'sys');
    map.once('click', (e) => {
        document.getElementById('map').style.cursor = '';
        socket.emit('admin:addShelter', {
            name,
            max_capacity,
            lat: e.latlng.lat,
            lon: e.latlng.lng
        });
        logToDashboard(`🛡️ Added shelter "${name}" at (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`, 'success');
    });
};

socket.on('admin:log', ({ message, type } = {}) => {
    if (message) logToDashboard(message, type || 'sys');
});

// --- SOS PRIORITY BEACON & NOTIFICATION ---
let adminAudioCtx = null;
document.addEventListener('click', () => {
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx && !adminAudioCtx) adminAudioCtx = new AudioCtx();
        if (adminAudioCtx && adminAudioCtx.state === 'suspended') adminAudioCtx.resume();
    } catch (_) {}
}, { once: true });

function playAdminSosSiren() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = adminAudioCtx || new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        for (let i = 0; i < 4; i++) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'square';
            osc.frequency.setValueAtTime(980, now + i * 0.42);
            osc.frequency.linearRampToValueAtTime(620, now + i * 0.42 + 0.35);
            gain.gain.setValueAtTime(1.0, now + i * 0.42);
            gain.gain.exponentialRampToValueAtTime(0.05, now + i * 0.42 + 0.38);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + i * 0.42);
            osc.stop(now + i * 0.42 + 0.4);
        }
    } catch (_) {}
}

socket.on('admin:sos', ({ id, name, lat, lon } = {}) => {
    playAdminSosSiren();
    let banner = document.getElementById('admin-sos-banner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'admin-sos-banner';
        banner.style.cssText = 'position:fixed; top:14px; left:50%; transform:translateX(-50%); z-index:9999; background:linear-gradient(135deg,#dc2626,#991b1b); color:white; border:2px solid #fca5a5; border-radius:10px; padding:12px 18px; display:flex; align-items:center; gap:14px; box-shadow:0 8px 28px rgba(239,68,68,0.65); font-weight:700;';
        document.body.appendChild(banner);
    }
    banner.innerHTML = `
        <span style="font-size:1.5rem;">🚨</span>
        <div>
            <div style="font-size:0.95rem;">SOS EMERGENCY: ${name}</div>
            <div style="font-size:0.75rem; color:#fecaca;">Immediate assistance requested</div>
        </div>
        <button onclick="document.getElementById('admin-sos-banner').style.display='none'" style="padding:6px 10px; background:white; color:#991b1b; border:none; border-radius:6px; font-weight:800; cursor:pointer; font-size:0.75rem;">DISMISS</button>
    `;
    banner.style.display = 'flex';

    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('🚨 DOOMS SOS ALERT', {
            body: `${name} needs immediate assistance!`,
            requireInteraction: true
        });
    }
    if (typeof lat === 'number' && typeof lon === 'number') {
        const sosRing = L.circleMarker([lat, lon], {
            radius: 22,
            color: '#ef4444',
            fillColor: '#ef4444',
            fillOpacity: 0.35,
            weight: 3
        }).addTo(map).bindTooltip(`🚨 SOS: ${name}`, { permanent: true, direction: 'top' }).openTooltip();
        map.setView([lat, lon], 17, { animate: true });
        setTimeout(() => map.removeLayer(sosRing), 30000);
    }
});

// --- EXPORT EVACUATION REPORT (CSV) ---
window.exportEvacuationCsv = function () {
    const rows = [['Name', 'Type', 'Latitude', 'Longitude', 'Assigned Shelter', 'Status']];
    Object.values(latestUsersMap || {}).forEach((u) => {
        const status = u.sos ? 'SOS' : (u.arrived ? 'Arrived' : (u.assignedShelter ? 'En route' : 'Tracking'));
        rows.push([
            `"${(u.name || '').replace(/"/g, '""')}"`,
            u.isSimulated ? 'Simulated' : 'Live GPS',
            u.lat ?? '',
            u.lon ?? '',
            `"${(u.assignedShelter || 'Unassigned').replace(/"/g, '""')}"`,
            status
        ]);
    });
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dooms-evacuation-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    logToDashboard('📄 Exported evacuation report (CSV).', 'success');
};

// --- RECEIVE CIVILIAN AUDIO AT HQ ---
socket.on('admin:audio', ({ name, audio } = {}) => {
    if (!audio) return;
    let box = document.getElementById('hq-audio-box');
    if (!box) {
        box = document.createElement('div');
        box.id = 'hq-audio-box';
        box.style.cssText = 'position:fixed; top:14px; right:18px; z-index:9998; background:rgba(15,23,42,0.95); border:1px solid #6366f1; border-radius:10px; padding:10px 14px; color:#e2e8f0; box-shadow:0 8px 24px rgba(0,0,0,0.5); max-width:300px;';
        document.body.appendChild(box);
    }
    box.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <span style="font-size:0.8rem; font-weight:700; color:#a5b4fc;">🎙️ HQ AUDIO: ${name}</span>
            <button onclick="document.getElementById('hq-audio-box').style.display='none'" style="background:transparent; border:none; color:#94a3b8; cursor:pointer;">✕</button>
        </div>
        <audio id="hq-audio-player" controls src="${audio}" style="width:100%; height:34px; margin-bottom:6px;"></audio>
        <button onclick="document.getElementById('hq-audio-player').play()" style="width:100%; padding:6px; background:#6366f1; color:white; font-weight:700; border:none; border-radius:6px; cursor:pointer; font-size:0.78rem;">▶ PLAY VOICE MESSAGE</button>
    `;
    box.style.display = 'block';
    const player = document.getElementById('hq-audio-player');
    if (player) player.play().catch(() => {});
});

socket.on('admin:message', ({ name, text } = {}) => {
    if (!text) return;
    let box = document.getElementById('hq-msg-box');
    if (!box) {
        box = document.createElement('div');
        box.id = 'hq-msg-box';
        box.style.cssText = 'position:fixed; bottom:18px; left:50%; transform:translateX(-50%); z-index:9998; background:rgba(15,23,42,0.96); border:1px solid #6366f1; border-radius:10px; padding:10px 16px; color:#e2e8f0; box-shadow:0 8px 24px rgba(0,0,0,0.5); max-width:360px;';
        document.body.appendChild(box);
    }
    box.innerHTML = `<span style="color:#a5b4fc; font-weight:700;">💬 ${name}:</span> ${text}`;
    box.style.display = 'block';
    setTimeout(() => { box.style.display = 'none'; }, 10000);
});

// --- LIVE 2-WAY WEBRTC VOICE CALL AT HQ ---
let hqPc = null;
let hqCallStream = null;
let hqCallerId = null;

socket.on('call:offer', async ({ offer, fromId, name }) => {
    hqCallerId = fromId;
    let box = document.getElementById('hq-call-box');
    if (!box) {
        box = document.createElement('div');
        box.id = 'hq-call-box';
        box.style.cssText = 'position:fixed; top:76px; right:18px; z-index:9998; background:rgba(15,23,42,0.96); border:2px solid #0ea5e9; border-radius:10px; padding:12px 16px; color:#e2e8f0; box-shadow:0 8px 24px rgba(14,165,233,0.45); min-width:250px;';
        document.body.appendChild(box);
    }
    box.innerHTML = `
        <div style="font-weight:800; color:#38bdf8; margin-bottom:8px;">📞 INCOMING CALL: ${name}</div>
        <div style="display:flex; gap:8px;">
            <button id="hq-accept-call" style="flex:1; padding:8px; background:#22c55e; color:#0f172a; font-weight:800; border:none; border-radius:6px; cursor:pointer;">Accept</button>
            <button onclick="endHqCall()" style="flex:1; padding:8px; background:#ef4444; color:white; font-weight:800; border:none; border-radius:6px; cursor:pointer;">Hang Up</button>
        </div>
        <audio id="hq-remote-audio" autoplay></audio>
    `;
    box.style.display = 'block';
    document.getElementById('hq-accept-call').onclick = async () => {
        try {
            hqCallStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            hqPc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
            hqCallStream.getTracks().forEach((t) => hqPc.addTrack(t, hqCallStream));
            hqPc.ontrack = (e) => {
                const audio = document.getElementById('hq-remote-audio');
                if (audio) audio.srcObject = e.streams[0];
            };
            hqPc.onicecandidate = (e) => {
                if (e.candidate) socket.emit('call:ice', { toId: hqCallerId, candidate: e.candidate });
            };
            await hqPc.setRemoteDescription(new RTCSessionDescription(offer));
            const answer = await hqPc.createAnswer();
            await hqPc.setLocalDescription(answer);
            socket.emit('call:answer', { toId: hqCallerId, answer });
            document.getElementById('hq-accept-call').textContent = '🔊 Connected';
            document.getElementById('hq-accept-call').disabled = true;
        } catch (_) {
            alert('Microphone access is required to answer the call.');
        }
    };
});

window.endHqCall = function () {
    if (hqPc) { hqPc.close(); hqPc = null; }
    if (hqCallStream) { hqCallStream.getTracks().forEach((t) => t.stop()); hqCallStream = null; }
    if (hqCallerId) socket.emit('call:end', { toId: hqCallerId });
    hqCallerId = null;
    const box = document.getElementById('hq-call-box');
    if (box) box.style.display = 'none';
};

socket.on('call:ice', async ({ candidate }) => {
    if (hqPc && candidate) {
        try { await hqPc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    }
});
socket.on('call:end', endHqCall);
