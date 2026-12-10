const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const { allocateShelters } = require('./allocate_shelters');

const app = express();
app.use(cors());
app.use(express.json());
const ADMIN_USER = process.env.ADMIN_USER || 'dooms';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'dooms';

function requireAdminAuth(req, res, next) {
    if (req.path === '/' || req.path === '/index.html') {
        const authHeader = req.headers.authorization || '';
        const base64 = authHeader.startsWith('Basic ') ? authHeader.slice(6) : '';
        const decoded = Buffer.from(base64, 'base64').toString('utf8');
        const [user, pass] = decoded.split(':');
        if (user === ADMIN_USER && pass === ADMIN_PASSWORD) {
            return next();
        }
        res.set('WWW-Authenticate', 'Basic realm="DOOMS Command Centre"');
        return res.status(401).send('Authentication required for DOOMS Command Centre.');
    }
    return next();
}

app.use(requireAdminAuth);
app.use(express.static(path.join(__dirname)));

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

// --- Load Shelters ---
const sheltersPath = path.join(__dirname, 'shelters.json');
let shelters = JSON.parse(fs.readFileSync(sheltersPath, 'utf8'));

// --- Optional Twilio SMS Fallback ---
let twilioClient = null;
const TWILIO_FROM = process.env.TWILIO_PHONE_NUMBER || null;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    try {
        const twilio = require('twilio');
        twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
        console.log('[TWILIO] SMS fallback enabled.');
    } catch (err) {
        console.warn('[TWILIO] Credentials set but twilio package not installed:', err.message);
    }
} else {
    console.log('[TWILIO] SMS fallback disabled (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN not set).');
}

async function sendSmsFallback(to, body) {
    if (!twilioClient || !TWILIO_FROM || !to) return { sent: false, reason: 'Twilio not configured' };
    try {
        const msg = await twilioClient.messages.create({ body, from: TWILIO_FROM, to });
        return { sent: true, sid: msg.sid };
    } catch (err) {
        console.error('[TWILIO] Failed to send SMS:', err.message);
        return { sent: false, reason: err.message };
    }
}

// --- Live User Tracking & Simulated Civilians ---
const GL_BAJAJ_CENTER = { lat: 28.4744, lon: 77.4930 };
const trackedUsers = new Map(); // socketId -> { id, name, phone, lat, lon, lastUpdate, assignedShelter }
const simulatedUsers = [];

const SIMULATED_NAMES = [
    'Aarav Mishra', 'Ananya Tiwari', 'Rohan Srivastava', 'Priya Singh', 'Utkarsh Pandey',
    'Shreya Dubey', 'Aditya Yadav', 'Neha Verma', 'Vivek Tripathi', 'Pooja Chauhan',
    'Harshvardhan Shukla', 'Sakshi Rai', 'Prashant Kumar', 'Kajal Gupta', 'Saurabh Maurya',
    'Divya Rajput', 'Ankit Chaturvedi', 'Ritu Kashyap', 'Mayank Dwivedi', 'Swati Jha',
    'Abhishek Thakur', 'Nidhi Patel', 'Kunal Pratap Singh', 'Aishwarya Ojha', 'Rishabh Pathak',
    'Muskan Agarwal', 'Shubham Barnwal', 'Tanvi Dixit', 'Nikhil Sinha', 'Pallavi Sharma',
    'Deepak Kushwaha', 'garima Saxena', 'Pankaj Yadav', 'Meenakshi Awasthi', 'atul Kumar',
    'komal Bharti', 'Vishal Nishad', 'Rashmi Upadhyay', 'Mohit Jaiswal', 'Sneha Kumari'
];

function initSimulatedUsers() {
    simulatedUsers.length = 0;
    for (let i = 0; i < 40; i++) {
        const rawName = SIMULATED_NAMES[i % SIMULATED_NAMES.length];
        const name = rawName.replace(/\b\w/g, (c) => c.toUpperCase());
        simulatedUsers.push({
            id: `sim_glbajaj_${i}`,
            name,
            lat: GL_BAJAJ_CENTER.lat + (Math.random() - 0.5) * 0.015,
            lon: GL_BAJAJ_CENTER.lon + (Math.random() - 0.5) * 0.015,
            isSimulated: true,
            assignedShelter: null
        });
    }
}
initSimulatedUsers();

let demoCiviliansEnabled = true;

function getAllUsers() {
    const all = {};
    trackedUsers.forEach((u, k) => { all[k] = u; });
    if (demoCiviliansEnabled) {
        simulatedUsers.forEach((u) => { all[u.id] = u; });
    }
    return all;
}

// --- Socket.IO Events ---
io.on('connection', (socket) => {
    console.log(`[CONNECT] ${socket.id}`);

    socket.emit('tracking:update', getAllUsers());
    socket.emit('tracking:count', trackedUsers.size + simulatedUsers.length);
    socket.emit('shelters:update', shelters);

    socket.on('user:join', (data = {}) => {
        const { name, lat, lon, phone } = data;
        trackedUsers.set(socket.id, {
            id: socket.id,
            name: name || 'Unknown',
            phone: phone || null,
            lat: typeof lat === 'number' ? lat : GL_BAJAJ_CENTER.lat,
            lon: typeof lon === 'number' ? lon : GL_BAJAJ_CENTER.lon,
            lastUpdate: Date.now(),
            assignedShelter: null
        });
        console.log(`[JOIN] ${name || 'Unknown'} at (${lat}, ${lon}) — Live: ${trackedUsers.size}`);

        io.emit('tracking:update', getAllUsers());
        io.emit('tracking:count', trackedUsers.size + simulatedUsers.length);
    });

    socket.on('user:location', (data = {}) => {
        const user = trackedUsers.get(socket.id);
        if (user && typeof data.lat === 'number' && typeof data.lon === 'number') {
            user.lat = data.lat;
            user.lon = data.lon;
            user.lastUpdate = Date.now();
            io.emit('tracking:update', getAllUsers());
        }
    });

    async function runEvacuation() {
        console.log('[EVACUATE] Running shelter allocation...');
        shelters.forEach((s) => { s.current_occupancy = 0; });

        const allUsers = getAllUsers();
        const userList = Object.values(allUsers);
        const result = await allocateShelters(userList, shelters);
        const rawAssignments = Array.isArray(result) ? result : (result.allocations || result.assignments || []);
        const assignments = rawAssignments.map((item) => ({
            ...item,
            socketId: item.socketId || item.userId,
            bunkerId: item.bunkerId || item.shelterId,
            bunkerName: item.bunkerName || item.shelterName,
            bunkerLat: item.bunkerLat ?? item.shelterLat,
            bunkerLon: item.bunkerLon ?? item.shelterLon
        }));

        for (const item of assignments) {
            const userId = item.userId || item.socketId;
            const user = allUsers[userId];
            if (user) {
                user.assignedShelter = item.shelterId || item.shelterName;
                user.arrived = false;
                if (user.isSimulated && item.bunkerLat && item.bunkerLon) {
                    fetchOsrmRoute(user.lon, user.lat, item.bunkerLon, item.bunkerLat).then((coords) => {
                        user.routeCoords = coords;
                        user.routeIndex = 0;
                    });
                }
            }
            const assignedShelter = shelters.find((s) => s.id === item.shelterId || s.name === item.shelterName);
            if (assignedShelter) {
                item.bunkerLat = item.bunkerLat ?? assignedShelter.lat;
                item.bunkerLon = item.bunkerLon ?? assignedShelter.lon;
                item.bunkerName = item.bunkerName || assignedShelter.name;
            }
            if (item.distMeters == null && item.distanceKm != null) {
                item.distMeters = Math.round(item.distanceKm * 1000);
            }
            if (user && !user.isSimulated) {
                io.to(userId).emit('evacuate:assigned', item);
                if (user.phone) {
                    const smsText = `EMERGENCY EVACUATION: Proceed to ${item.shelterName || item.shelterId} (${Math.round(item.distMeters || 0)}m away).`;
                    sendSmsFallback(user.phone, smsText);
                }
            }
        }

        io.emit('evacuate:assignments', {
            assignments,
            shelters: shelters.map((s) => ({ ...s }))
        });
        io.emit('shelters:update', shelters);
        io.emit('tracking:update', getAllUsers());
        console.log(`[EVACUATE] ${assignments.length} users assigned to shelters.`);
    }

    socket.on('admin:evacuate', async () => {
        await runEvacuation();
    });

    socket.on('civilian:arrived', () => {
        const user = trackedUsers.get(socket.id);
        if (!user || user.arrived) return;
        user.arrived = true;
        const target = shelters.find((s) => s.id === user.assignedShelter || s.name === user.assignedShelter);
        if (target) {
            target.current_occupancy = (target.current_occupancy || 0) + 1;
            io.emit('shelters:update', shelters);
        }
        io.emit('tracking:update', getAllUsers());
        io.emit('admin:log', {
            message: `✅ ${user.name} reached ${user.assignedShelter || 'shelter'} safely!`,
            type: 'success'
        });
        console.log(`[ARRIVED] ${user.name} checked in safely at ${user.assignedShelter || 'shelter'}`);
    });

    socket.on('civilian:sos', () => {
        const user = trackedUsers.get(socket.id);
        if (!user) return;
        user.sos = true;
        io.emit('tracking:update', getAllUsers());
        io.emit('admin:sos', {
            id: socket.id,
            name: user.name,
            lat: user.lat,
            lon: user.lon
        });
        io.emit('admin:log', {
            message: `🚨 SOS ALERT: ${user.name} needs immediate help!`,
            type: 'alert'
        });
        console.log(`[SOS] ${user.name} triggered SOS at (${user.lat}, ${user.lon})`);
    });

    socket.on('civilian:audio', ({ audio, mimeType } = {}) => {
        const user = trackedUsers.get(socket.id);
        if (!user || !audio) return;
        io.emit('admin:audio', { name: user.name, audio, mimeType });
        io.emit('admin:log', {
            message: `🎙️ Voice message received from ${user.name}`,
            type: 'sys'
        });
        console.log(`[AUDIO] Voice message from ${user.name}`);
    });

    socket.on('civilian:message', ({ text } = {}) => {
        const user = trackedUsers.get(socket.id);
        if (!user || !text) return;
        io.emit('admin:message', { name: user.name, text });
        io.emit('admin:log', {
            message: `💬 ${user.name}: ${text}`,
            type: 'sys'
        });
        console.log(`[MSG] ${user.name}: ${text}`);
    });

    // --- WebRTC Voice Call Signaling ---
    socket.on('call:offer', (data) => {
        const user = trackedUsers.get(socket.id);
        socket.broadcast.emit('call:offer', { ...data, fromId: socket.id, name: user?.name || 'Civilian' });
    });
    socket.on('call:answer', (data) => {
        if (data?.toId) io.to(data.toId).emit('call:answer', data);
    });
    socket.on('call:ice', (data) => {
        if (data?.toId) io.to(data.toId).emit('call:ice', data);
        else socket.broadcast.emit('call:ice', { ...data, fromId: socket.id });
    });
    socket.on('call:end', (data) => {
        if (data?.toId) io.to(data.toId).emit('call:end');
        else socket.broadcast.emit('call:end');
    });

    socket.on('admin:toggleDemo', () => {
        demoCiviliansEnabled = !demoCiviliansEnabled;
        console.log(`[DEMO] Simulated civilians ${demoCiviliansEnabled ? 'ENABLED' : 'DISABLED'}`);
        io.emit('demo:status', { enabled: demoCiviliansEnabled });
        io.emit('tracking:update', getAllUsers());
        io.emit('tracking:count', trackedUsers.size + (demoCiviliansEnabled ? simulatedUsers.length : 0));
    });

    socket.on('admin:updateShelter', ({ id, name, max_capacity } = {}) => {
        const shelter = shelters.find((s) => s.id === id);
        if (!shelter) return;
        if (name && name.trim()) shelter.name = name.trim();
        const cap = Number(max_capacity);
        if (Number.isFinite(cap) && cap > 0) shelter.max_capacity = cap;
        try {
            fs.writeFileSync(sheltersPath, JSON.stringify(shelters, null, 2));
        } catch (err) {
            console.error('[SHELTERS] Failed to save shelters.json:', err.message);
        }
        io.emit('shelters:update', shelters);
        console.log(`[SHELTER] Updated ${shelter.name} (cap: ${shelter.max_capacity})`);
    });

    socket.on('admin:addShelter', ({ name, max_capacity, lat, lon } = {}) => {
        if (!name || typeof lat !== 'number' || typeof lon !== 'number') return;
        const newShelter = {
            id: `shelter-${Date.now()}`,
            name: name.trim(),
            lat,
            lon,
            max_capacity: Number(max_capacity) > 0 ? Number(max_capacity) : 500,
            strength: 85,
            current_occupancy: 0,
            status: 'open'
        };
        shelters.push(newShelter);
        try {
            fs.writeFileSync(sheltersPath, JSON.stringify(shelters, null, 2));
        } catch (err) {
            console.error('[SHELTERS] Failed to save shelters.json:', err.message);
        }
        io.emit('shelters:update', shelters);
        console.log(`[SHELTER] Added ${newShelter.name} at (${lat.toFixed(4)}, ${lon.toFixed(4)})`);
    });

    socket.on('admin:reset', () => {
        initSimulatedUsers();
        shelters.forEach((s) => {
            s.current_occupancy = 0;
            s.status = 'open';
        });
        for (const u of trackedUsers.values()) {
            u.assignedShelter = null;
            u.arrived = false;
        }
        io.emit('shelters:update', shelters);
        io.emit('tracking:update', getAllUsers());
        io.emit('evacuate:reset');
        console.log('[RESET] Simulation reset to initial campus state.');
    });

    socket.on('admin:toggleShelter', async ({ shelterId } = {}) => {
        const shelter = shelters.find((s) => s.id === shelterId || s.name === shelterId);
        if (!shelter) return;
        shelter.status = shelter.status === 'closed' ? 'open' : 'closed';
        console.log(`[SHELTER] ${shelter.name} is now ${shelter.status.toUpperCase()}`);
        io.emit('shelters:update', shelters);

        const anyAssigned = simulatedUsers.some((u) => u.assignedShelter) ||
            Array.from(trackedUsers.values()).some((u) => u.assignedShelter);
        if (anyAssigned) {
            await runEvacuation();
        }
    });

    socket.on('admin:broadcast', async (data = {}) => {
        const message = (data.message || '').trim();
        if (!message) return;

        const payload = {
            message,
            severity: data.severity || 'critical',
            timestamp: Date.now()
        };
        console.log(`[BROADCAST] (${payload.severity}) ${message}`);
        io.emit('emergency:broadcast', payload);

        if (twilioClient && TWILIO_FROM) {
            for (const user of trackedUsers.values()) {
                if (user.phone) {
                    sendSmsFallback(user.phone, `DOOMS ALERT: ${message}`);
                }
            }
        }
    });

    socket.on('disconnect', () => {
        const user = trackedUsers.get(socket.id);
        if (user) {
            console.log(`[DISCONNECT] ${user.name} (keeping last known location for 5m)`);
            user.offline = true;
            user.disconnectedAt = Date.now();
            const disconnectedSocketId = socket.id;
            setTimeout(() => {
                const current = trackedUsers.get(disconnectedSocketId);
                if (current && current.offline && Date.now() - current.disconnectedAt >= 299000) {
                    trackedUsers.delete(disconnectedSocketId);
                    io.emit('tracking:update', getAllUsers());
                    io.emit('tracking:count', trackedUsers.size + simulatedUsers.length);
                }
            }, 300000);
        }
    });
});

// --- REST Endpoints ---
app.get('/api/shelters', (req, res) => {
    res.json(shelters);
});

app.post('/api/broadcast', async (req, res) => {
    const { message, severity = 'critical', phone } = req.body || {};
    if (!message) {
        return res.status(400).json({ error: 'Missing message' });
    }
    const payload = { message, severity, timestamp: Date.now() };
    io.emit('emergency:broadcast', payload);

    let smsResult = null;
    if (phone) {
        smsResult = await sendSmsFallback(phone, `DOOMS ALERT: ${message}`);
    }
    res.json({ success: true, broadcast: payload, sms: smsResult });
});

// --- OSRM Road Route Helper for Simulated Civilians ---
async function fetchOsrmRoute(startLon, startLat, endLon, endLat) {
    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${startLon},${startLat};${endLon},${endLat}?overview=full&geometries=geojson`;
        const res = await fetch(url);
        if (res.ok) {
            const data = await res.json();
            if (data.code === 'Ok' && data.routes && data.routes[0]?.geometry?.coordinates?.length) {
                return data.routes[0].geometry.coordinates; // [lon, lat]
            }
        }
    } catch (_) {
        // Fallback to straight-line below
    }
    return [[startLon, startLat], [endLon, endLat]];
}

// --- Simulated Civilian Movement Loop ---
setInterval(() => {
    if (!demoCiviliansEnabled) return;
    let moved = false;
    let occupancyChanged = false;
    for (const u of simulatedUsers) {
        if (u.assignedShelter && Array.isArray(u.routeCoords) && u.routeCoords.length > 0) {
            if (u.routeIndex < u.routeCoords.length) {
                const [lon, lat] = u.routeCoords[u.routeIndex];
                u.lat = lat;
                u.lon = lon;
                u.routeIndex += 1;
                u.lastUpdate = Date.now();
                moved = true;
            } else if (!u.arrived) {
                u.arrived = true;
                const target = shelters.find((s) => s.id === u.assignedShelter || s.name === u.assignedShelter);
                if (target) {
                    target.current_occupancy = (target.current_occupancy || 0) + 1;
                    occupancyChanged = true;
                }
            }
        } else if (u.assignedShelter) {
            const target = shelters.find((s) => s.id === u.assignedShelter || s.name === u.assignedShelter);
            if (!target) continue;
            const dLat = target.lat - u.lat;
            const dLon = target.lon - u.lon;
            if (Math.abs(dLat) > 0.00015 || Math.abs(dLon) > 0.00015) {
                u.lat += dLat * 0.08;
                u.lon += dLon * 0.08;
                u.lastUpdate = Date.now();
                moved = true;
            } else if (!u.arrived) {
                u.arrived = true;
                target.current_occupancy = (target.current_occupancy || 0) + 1;
                occupancyChanged = true;
            }
        } else {
            // Gentle random walk around campus before evacuation
            u.lat += (Math.random() - 0.5) * 0.00018;
            u.lon += (Math.random() - 0.5) * 0.00018;
            u.lastUpdate = Date.now();
            moved = true;
        }
    }
    if (moved || occupancyChanged) {
        io.emit('tracking:update', getAllUsers());
    }
    if (occupancyChanged) {
        io.emit('shelters:update', shelters);
    }
}, 1500);

// --- Start Server ---
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`\n========================================`);
    console.log(`  DOOMS SHELTER COMMAND SERVER`);
    console.log(`  Admin Map:  http://localhost:${PORT}`);
    console.log(`  Join Link:  http://localhost:${PORT}/join.html`);
    console.log(`========================================\n`);
});
