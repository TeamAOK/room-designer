# Room Designer

Interactive **2D Floorplan Editor + Instant 3D Walkable Room** web app for TeamAOK, with built-in **MCP tools** so an `agy` CLI agent can design, validate, and display rooms live in your browser.

## Features

- **Real-world physical units everywhere:** Switch live between `m`, `cm`, `mm`, and `ft/in`. Every preset card, wall label, overall bounding dimension line, interior area badge (`m²` / `sq ft`), grid scale bar, and catalog item displays exact real-world dimensions.
- **Demo & Standard Rooms:**
  - Blank Slate (draw from scratch or set exact box dimensions)
  - Compact Bedroom (`3.4m × 3.0m · 10.2 m²`)
  - Standard Bedroom (`4.2m × 3.6m · 15.1 m²`)
  - Master Bedroom Suite (`5.4m × 4.2m · 22.7 m²`)
  - Cozy Living Room (`4.4m × 3.6m · 15.8 m²`)
  - Spacious Living Room (`6.2m × 4.6m · 28.5 m²`)
  - Compact Studio (`5.0m × 3.8m · 19.0 m²`)
  - Walk-In Wardrobe (`3.4m × 2.6m · 8.8 m²`)
- **2D Floorplan Editor:** Drag corners and walls to resize live, draw custom walls with angle/grid snapping, drag-and-drop doors/windows onto walls, and drop in **wardrobes** (hinged, sliding, corner), **bed**, **nightstand**, **sofa**, **coffee table**, **rug**, **desk**, **chair**, **TV media console**, and **Smart TV**.
- **Instant 3D Walkable Room:** Synced directly from the same scene state with watertight extruded wall cutouts, configurable finishes, soft shadows, ceiling toggle, **Orbit** mode, and first-person **Walk** mode (WASD / Arrow keys + mouse look + wall collision).
- **Live Agent Bridge + MCP Server (`server/mcp.ts`):** When running `npm run dev:all`, any `agy` CLI agent connected via MCP can create rooms, place doors/windows/wardrobes/TVs, check clearances, switch browser view modes, and capture live previews while your open browser updates immediately.

## Quick Start

Requires **Node.js 20+** (e.g., Node 22 via nvm).

```bash
npm install
npm run dev:all
```

- Web app: `http://localhost:5173`
- Live bridge API/WebSocket: `http://127.0.0.1:4177`

Run standalone UI without the live agent bridge:

```bash
npm run dev
```

## Run Tests & Build

```bash
npm test
npm run build
```

## Connecting to `agy` CLI (MCP)

Copy the server entry from [`mcp-config.example.json`](./mcp-config.example.json) into your MCP config (updating the Node / repo path if needed).

While `npm run dev:all` is running and `http://localhost:5173` is open, you can ask an `agy` CLI agent things like:
- *"Create a 4.8m × 4.0m master bedroom with a north window, south door, sliding wardrobe on the east wall, king bed, and 55" TV on the south wall, then switch to 3D orbit and capture a preview."*
- *"Load the spacious living room preset and swap the sofa finish to olive."*

## Quick CLI Testing

```bash
npm run cli -- status
npm run cli -- presets
npm run cli -- load-preset living-spacious
npm run cli -- size 5.0 4.0 2.8
npm run cli -- view 3d-orbit
npm run cli -- preview
```
