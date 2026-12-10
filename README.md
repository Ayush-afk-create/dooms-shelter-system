# DOOMS — Disaster Oriented Operations & Management of Shelters

A real-time, campus- and neighbourhood-oriented disaster response and shelter allocation web application built for **G.L. Bajaj Institute of Technology & Management, Knowledge Park 3, Greater Noida**.

## Live Deployment
- **Command Centre (Admin):** https://dooms-shelter-system.onrender.com *(Username: `dooms`, Password: `dooms`)*
- **Civilian / Student Portal:** https://dooms-shelter-system.onrender.com/join.html

## Key Features
- **Real-Time GPS Tracking:** Bidirectional WebSocket (`Socket.IO`) tracking of connected civilians alongside 40 simulated civilians.
- **OSRM Road-Network Allocation:** Capacity-aware shelter assignment (`allocate_shelters.js`) using OSRM's `table/v1/driving` matrix with automatic Haversine fallback.
- **Live Shelter Management:** Open/close shelters dynamically with automatic re-routing of affected civilians, plus **⚙️ Admin Settings** to edit capacities or place new shelters on the map.
- **Student Portal (`/join.html`):** Embedded live OSRM route map, **✅ I Reached Safely** check-in, **🚨 SOS / Need Help** priority beacon + browser notifications, and nearby open shelters list.
- **Command Centre HUD & Tools:** Floating **Live Telemetry HUD**, **Scan to Join** shareable QR code, **Search Civilians**, **Emergency Broadcast**, **Reset Simulation**, and **Export Evacuation Report (CSV)**.

## Tech Stack
- **Frontend:** HTML5, CSS3 (Tactical Glassmorphism), JavaScript, Leaflet.js, OpenStreetMap
- **Backend:** Node.js, Express.js, Socket.IO
- **Routing:** OSRM (`router.project-osrm.org`) + Haversine fallback

## Local Setup
```bash
npm install
node server.js
```
Open `http://localhost:3001` (Command Centre) and `http://localhost:3001/join.html` (Civilian Portal).
