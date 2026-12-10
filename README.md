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

## System Architecture
```mermaid
flowchart LR
    subgraph Clients["Clients (Web / Mobile)"]
        C1["Civilian / Student Portal (/join.html)<br/>GPS • Route Map • SOS • Check-in"]
        C2["Command Centre (/index.html)<br/>Leaflet Map • Telemetry HUD • Admin Settings"]
    end

    subgraph Server["Node.js + Express + Socket.IO (server.js)"]
        S1["Auth & Static Server"]
        S2["Live Tracking & Sim Loop"]
        S3["Shelter Manager (shelters.json)"]
        S4["Allocation Engine (allocate_shelters.js)"]
    end

    subgraph External["External Services"]
        E1["OSRM API (Road-Network Matrix & Routes)"]
        E2["OpenStreetMap / Esri (Map Tiles)"]
        E3["Twilio SMS (Optional Fallback)"]
    end

    C1 <-->|"Socket.IO"| S2
    C2 <-->|"Socket.IO"| S2
    S1 --> C1 & C2
    S2 --> S4
    S3 --> S4
    S4 <-->|"table/v1/driving (Haversine fallback)"| E1
    C1 & C2 -->|"Tiles & Routes"| E2
    S2 -.->|"Optional SMS"| E3
```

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

## Team & Academic Credits
- **Project:** B.Tech Major Project (Computer Science & Engineering, 2026–2027)
- **Institution:** G.L. Bajaj Institute of Technology & Management, Greater Noida (AKTU, Lucknow)
- **Project Guide:** Ms. Nitika (Assistant Professor)
- **Team Members:**
  - Divyanshu Maurya (`2301920100121`)
  - Ayush Awasthi (`2301920100097`)
  - Arpit Kumar (`2301920100079`)
  - Devesh Talan (`2301920100118`)
