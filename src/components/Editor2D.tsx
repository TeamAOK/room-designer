import { DoorOpen, Grid, Maximize2, PenLine, Square } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CATALOG_MAP } from '../scene/catalog';
import {
  clampOpeningOffset,
  computeRoomMetrics,
  findNearestWall,
  getAllWallGeometries,
  getOpeningWorldCenter,
  projectPointToWall,
  snapAngle,
  snapValue,
} from '../scene/geometry';
import type { ItemKind, RoomItem, RoomScene } from '../scene/schema';
import {
  formatArea,
  formatCompactLength,
  formatDimensions2D,
  formatLength,
  getGridStepMeters,
  getSnapStepMeters,
} from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';

const PX_PER_M = 100; // internal SVG user units per meter

interface DragState {
  kind: 'pan' | 'node' | 'wall' | 'opening' | 'item';
  id?: string;
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldZ: number;
  startViewCenterX: number;
  startViewCenterZ: number;
  snapshot: RoomScene;
  wallStartNodes?: { sId: string; sx: number; sz: number; eId: string; ex: number; ez: number; nx: number; nz: number };
  itemStart?: { x: number; z: number };
}

function renderItemDetails(item: RoomItem) {
  const hw = item.width / 2;
  const hd = item.depth / 2;
  const w = item.width * PX_PER_M;
  const d = item.depth * PX_PER_M;
  const x0 = -hw * PX_PER_M;
  const z0 = -hd * PX_PER_M;

  switch (item.kind) {
    case 'wardrobe_hinged': {
      const doors = Math.max(2, Math.round(item.width / 0.48));
      const lines = [];
      for (let i = 1; i < doors; i++) {
        const lx = x0 + (w / doors) * i;
        lines.push(<line key={i} x1={lx} y1={z0} x2={lx} y2={z0 + d} stroke="#475569" strokeWidth={1.2} />);
      }
      return (
        <>
          <line x1={x0} y1={z0 + d - 5} x2={x0 + w} y2={z0 + d - 5} stroke="#334155" strokeWidth={1.6} />
          {lines}
          <line x1={x0 + 6} y1={z0 + 5} x2={x0 + w - 6} y2={z0 + 5} stroke="#94a3b8" strokeWidth={1} strokeDasharray="4 3" />
        </>
      );
    }
    case 'wardrobe_sliding':
      return (
        <>
          <line x1={0} y1={z0 + 2} x2={0} y2={z0 + d - 2} stroke="#475569" strokeWidth={1.5} />
          <line x1={x0 + 6} y1={z0 + d - 7} x2={-4} y2={z0 + d - 7} stroke="#334155" strokeWidth={2.5} />
          <line x1={4} y1={z0 + d - 3} x2={x0 + w - 6} y2={z0 + d - 3} stroke="#334155" strokeWidth={2.5} />
        </>
      );
    case 'wardrobe_corner': {
      const arm = Math.min(w, d) * 0.5;
      const path = `M ${x0} ${z0} L ${x0 + w} ${z0} L ${x0 + w} ${z0 + arm} L ${x0 + arm} ${z0 + arm} L ${x0 + arm} ${z0 + d} L ${x0} ${z0 + d} Z`;
      return <path d={path} fill="#bfb8ad" stroke="#475569" strokeWidth={1.4} />;
    }
    case 'bed':
      return (
        <>
          {/* headboard */}
          <rect x={x0} y={z0} width={w} height={10} fill="#8c8071" stroke="#475569" strokeWidth={1} />
          {/* pillows */}
          <rect x={x0 + 10} y={z0 + 14} width={w * 0.42} height={d * 0.16} rx={4} fill="#faf8f5" stroke="#94a3b8" strokeWidth={1} />
          <rect x={x0 + w * 0.58 - 10} y={z0 + 14} width={w * 0.42} height={d * 0.16} rx={4} fill="#faf8f5" stroke="#94a3b8" strokeWidth={1} />
          {/* duvet fold */}
          <line x1={x0 + 3} y1={z0 + d * 0.42} x2={x0 + w - 3} y2={z0 + d * 0.42} stroke="#64748b" strokeWidth={1.4} />
        </>
      );
    case 'sofa':
      return (
        <>
          <rect x={x0} y={z0} width={w} height={d * 0.28} rx={3} fill="#6b7f92" stroke="#475569" strokeWidth={1} />
          <rect x={x0} y={z0} width={14} height={d} rx={3} fill="#6b7f92" stroke="#475569" strokeWidth={1} />
          <rect x={x0 + w - 14} y={z0} width={14} height={d} rx={3} fill="#6b7f92" stroke="#475569" strokeWidth={1} />
          <line x1={-w * 0.15} y1={z0 + d * 0.28} x2={-w * 0.15} y2={z0 + d} stroke="#475569" strokeWidth={1} />
          <line x1={w * 0.15} y1={z0 + d * 0.28} x2={w * 0.15} y2={z0 + d} stroke="#475569" strokeWidth={1} />
        </>
      );
    case 'tv':
      return (
        <>
          <rect x={x0} y={-4} width={w} height={8} rx={2} fill="#0f172a" />
          <line x1={x0 + 6} y1={3} x2={x0 + w - 6} y2={3} stroke="#38bdf8" strokeWidth={1.5} />
        </>
      );
    case 'rug':
      return (
        <rect
          x={x0 + 8}
          y={z0 + 8}
          width={Math.max(4, w - 16)}
          height={Math.max(4, d - 16)}
          fill="none"
          stroke="#b6ad9e"
          strokeWidth={1.2}
          strokeDasharray="6 4"
        />
      );
    default:
      return null;
  }
}

export function Editor2D() {
  const scene = useRoomStore((s) => s.scene);
  const selected = useRoomStore((s) => s.selected);
  const tool = useRoomStore((s) => s.tool);
  const pendingItemKind = useRoomStore((s) => s.pendingItemKind);
  const snapToGrid = useRoomStore((s) => s.snapToGrid);
  const fit2DTrigger = useRoomStore((s) => s.fit2DTrigger);

  const applyOp = useRoomStore((s) => s.applyOp);
  const commitHistorySnapshot = useRoomStore((s) => s.commitHistorySnapshot);
  const setSelected = useRoomStore((s) => s.setSelected);
  const setTool = useRoomStore((s) => s.setTool);
  const setSnapToGrid = useRoomStore((s) => s.setSnapToGrid);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [size, setSize] = useState({ width: 800, height: 600 });
  const [hasMeasured, setHasMeasured] = useState(false);
  const [viewCenter, setViewCenter] = useState({ x: 0, z: 0 });
  const [zoom, setZoom] = useState(0.88); // pixels per SVG user unit (1 user unit = 1cm)
  const [drawStart, setDrawStart] = useState<{ x: number; z: number } | null>(null);
  const [hoverWorld, setHoverWorld] = useState<{ x: number; z: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const hasAutoFittedRef = useRef(false);

  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const wallGeoms = useMemo(() => getAllWallGeometries(scene), [scene]);
  const gridStep = getGridStepMeters(scene.units);
  const snapStep = getSnapStepMeters(scene.units);

  const fitToView = useCallback(() => {
    const w = size.width;
    const h = size.height;
    if (w < 40 || h < 40) return;
    if (scene.walls.length === 0) {
      setViewCenter({ x: 0, z: 0 });
      setZoom(0.65);
      return;
    }
    const m = computeRoomMetrics(scene);
    const padMeters = 2.6;
    const worldW = Math.max(3.8, m.widthM + padMeters);
    const worldD = Math.max(3.8, m.depthM + padMeters);
    const nextZoom = Math.max(0.2, Math.min(2.0, Math.min(w / (worldW * PX_PER_M), h / (worldD * PX_PER_M))));
    setViewCenter({ x: m.centerX - 0.15, z: m.centerZ - 0.15 });
    setZoom(nextZoom);
  }, [scene, size.width, size.height]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setSize({ width: r.width, height: r.height });
        setHasMeasured(true);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!hasMeasured) return;
    if (!hasAutoFittedRef.current) {
      hasAutoFittedRef.current = true;
      fitToView();
    }
  }, [hasMeasured, fitToView]);

  useEffect(() => {
    if (!hasMeasured) return;
    fitToView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit2DTrigger, scene.id]);

  // Screen client coords -> world meters (x, z)
  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, z: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const viewW = rect.width / zoom;
      const viewH = rect.height / zoom;
      const minX = viewCenter.x * PX_PER_M - viewW / 2;
      const minZ = viewCenter.z * PX_PER_M - viewH / 2;
      return {
        x: (minX + sx / zoom) / PX_PER_M,
        z: (minZ + sy / zoom) / PX_PER_M,
      };
    },
    [viewCenter, zoom]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const raw = clientToWorld(e.clientX, e.clientY);
      const snappedX = snapToGrid ? snapValue(raw.x, snapStep) : raw.x;
      const snappedZ = snapToGrid ? snapValue(raw.z, snapStep) : raw.z;
      setHoverWorld({ x: snappedX, z: snappedZ });

      const drag = dragRef.current;
      if (!drag) return;

      if (drag.kind === 'pan') {
        const dxPx = e.clientX - drag.startClientX;
        const dyPx = e.clientY - drag.startClientY;
        setViewCenter({
          x: drag.startViewCenterX - dxPx / (zoom * PX_PER_M),
          z: drag.startViewCenterZ - dyPx / (zoom * PX_PER_M),
        });
        return;
      }

      if (drag.kind === 'node' && drag.id) {
        applyOp(
          { type: 'move_node', nodeId: drag.id, x: snappedX, z: snappedZ },
          { recordHistory: false }
        );
      } else if (drag.kind === 'wall' && drag.id && drag.wallStartNodes) {
        const { sId, sx, sz, eId, ex, ez, nx, nz } = drag.wallStartNodes;
        const dx = raw.x - drag.startWorldX;
        const dz = raw.z - drag.startWorldZ;
        // Project motion along wall normal for clean room stretching
        const proj = snapToGrid ? snapValue(dx * nx + dz * nz, snapStep) : dx * nx + dz * nz;
        applyOp(
          { type: 'move_node', nodeId: sId, x: sx + nx * proj, z: sz + nz * proj },
          { recordHistory: false }
        );
        applyOp(
          { type: 'move_node', nodeId: eId, x: ex + nx * proj, z: ez + nz * proj },
          { recordHistory: false }
        );
      } else if (drag.kind === 'opening' && drag.id) {
        const op = scene.openings.find((o) => o.id === drag.id);
        const geom = op ? wallGeoms.find((g) => g.wall.id === op.wallId) : null;
        if (op && geom) {
          const p = projectPointToWall(raw.x, raw.z, geom);
          const offset = clampOpeningOffset(geom.length, op.width, snapToGrid ? snapValue(p.offset, 0.05) : p.offset);
          applyOp(
            { type: 'update_opening', openingId: op.id, offset },
            { recordHistory: false }
          );
        }
      } else if (drag.kind === 'item' && drag.id && drag.itemStart) {
        const dx = raw.x - drag.startWorldX;
        const dz = raw.z - drag.startWorldZ;
        const nx = snapToGrid ? snapValue(drag.itemStart.x + dx, snapStep) : drag.itemStart.x + dx;
        const nz = snapToGrid ? snapValue(drag.itemStart.z + dz, snapStep) : drag.itemStart.z + dz;
        applyOp(
          { type: 'update_item', itemId: drag.id, patch: { x: nx, z: nz } },
          { recordHistory: false }
        );
      }
    },
    [applyOp, clientToWorld, scene.openings, snapStep, snapToGrid, wallGeoms, zoom]
  );

  const handlePointerUp = useCallback(() => {
    const drag = dragRef.current;
    if (drag && drag.kind !== 'pan') {
      commitHistorySnapshot(drag.snapshot);
    }
    dragRef.current = null;
  }, [commitHistorySnapshot]);

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: 0,
        startWorldZ: 0,
        startViewCenterX: viewCenter.x,
        startViewCenterZ: viewCenter.z,
        snapshot: scene,
      };
      return;
    }

    const raw = clientToWorld(e.clientX, e.clientY);
    const sx = snapToGrid ? snapValue(raw.x, snapStep) : raw.x;
    const sz = snapToGrid ? snapValue(raw.z, snapStep) : raw.z;

    if (tool === 'draw-wall') {
      if (!drawStart) {
        // Snap start to existing node if close
        const nearNode = scene.nodes.find((n) => Math.hypot(n.x - raw.x, n.z - raw.z) < 0.25);
        setDrawStart(nearNode ? { x: nearNode.x, z: nearNode.z } : { x: sx, z: sz });
      } else {
        const angled = snapAngle(drawStart.x, drawStart.z, sx, sz, true);
        const nearNode = scene.nodes.find((n) => Math.hypot(n.x - raw.x, n.z - raw.z) < 0.25);
        const end = nearNode ? { x: nearNode.x, z: nearNode.z } : angled;
        const res = applyOp({
          type: 'add_wall',
          startX: drawStart.x,
          startZ: drawStart.z,
          endX: end.x,
          endZ: end.z,
        });
        if (res.ok) {
          // Stop chaining if we snapped onto an existing node (closed loop)
          setDrawStart(nearNode ? null : end);
        }
      }
      return;
    }

    if ((tool === 'place-door' || tool === 'place-window') && wallGeoms.length > 0) {
      const hit = findNearestWall(scene, raw.x, raw.z, 0.9);
      if (hit) {
        applyOp(
          {
            type: 'add_opening',
            wallId: hit.geom.wall.id,
            openingType: tool === 'place-door' ? 'door' : 'window',
            offset: hit.projection.offset,
          },
          { selectCreated: true }
        );
        setTool('select');
      }
      return;
    }

    if (tool === 'place-item' && pendingItemKind) {
      const def = CATALOG_MAP.get(pendingItemKind);
      applyOp(
        {
          type: 'add_item',
          kind: pendingItemKind,
          x: sx,
          z: sz,
          snapToWall: def?.wallSnap ?? false,
        },
        { selectCreated: true }
      );
      setTool('select');
      return;
    }

    setSelected(null);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.9;
    setZoom((z) => Math.max(0.2, Math.min(3.5, z * factor)));
  };

  const handleDrop = (e: React.DragEvent<SVGSVGElement>) => {
    e.preventDefault();
    const raw = clientToWorld(e.clientX, e.clientY);
    const sx = snapToGrid ? snapValue(raw.x, snapStep) : raw.x;
    const sz = snapToGrid ? snapValue(raw.z, snapStep) : raw.z;

    const itemKind = e.dataTransfer.getData('application/x-room-item') as ItemKind;
    if (itemKind && CATALOG_MAP.has(itemKind)) {
      const def = CATALOG_MAP.get(itemKind)!;
      applyOp(
        { type: 'add_item', kind: itemKind, x: sx, z: sz, snapToWall: def.wallSnap },
        { selectCreated: true }
      );
      return;
    }

    const openingType = e.dataTransfer.getData('application/x-room-opening');
    if (openingType === 'door' || openingType === 'window') {
      const hit = findNearestWall(scene, raw.x, raw.z, 1.2);
      if (hit) {
        applyOp(
          { type: 'add_opening', wallId: hit.geom.wall.id, openingType, offset: hit.projection.offset },
          { selectCreated: true }
        );
      }
    }
  };

  const viewW = size.width / zoom;
  const viewH = size.height / zoom;
  const viewBox = `${viewCenter.x * PX_PER_M - viewW / 2} ${viewCenter.z * PX_PER_M - viewH / 2} ${viewW} ${viewH}`;

  // Sort items so rugs render underneath everything else
  const sortedItems = useMemo(
    () => [...scene.items].sort((a, b) => (a.kind === 'rug' ? -1 : b.kind === 'rug' ? 1 : a.elevation - b.elevation)),
    [scene.items]
  );

  // Build dynamic SVG grid pattern size in SVG user units
  const minorGrid = gridStep * PX_PER_M;
  const majorGrid = (scene.units === 'ft' ? gridStep * 5 : gridStep * 2) * PX_PER_M;

  // Live preview endpoint when drawing a wall
  const drawPreviewEnd = useMemo(() => {
    if (!drawStart || !hoverWorld) return null;
    return snapAngle(drawStart.x, drawStart.z, hoverWorld.x, hoverWorld.z, true);
  }, [drawStart, hoverWorld]);

  const floorPolyPoints = useMemo(
    () => metrics.polygon.map((p) => `${p.x * PX_PER_M},${p.z * PX_PER_M}`).join(' '),
    [metrics.polygon]
  );

  return (
    <div ref={containerRef} className="relative h-full w-full select-none overflow-hidden bg-[#f5f2eb]">
      {/* Top-left drafting tools */}
      <div
        className="pointer-events-auto absolute left-3 top-3 z-10 flex items-center gap-1 rounded-lg border border-stone-300 px-1.5 py-1 text-[11px] shadow-sm backdrop-blur"
        style={{ backgroundColor: 'rgba(255, 255, 255, 0.94)', color: '#1e293b' }}
      >
        <button
          type="button"
          onClick={() => {
            setDrawStart(null);
            setTool(tool === 'draw-wall' ? 'select' : 'draw-wall');
          }}
          className={`flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
            tool === 'draw-wall' ? 'bg-zinc-900 text-white' : 'text-stone-700 hover:bg-stone-100'
          }`}
          title="Draw walls"
        >
          <PenLine className="h-3 w-3" aria-hidden="true" />
          Wall
        </button>
        <button
          type="button"
          onClick={() => setTool(tool === 'place-door' ? 'select' : 'place-door')}
          className={`flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
            tool === 'place-door' ? 'bg-zinc-900 text-white' : 'text-stone-700 hover:bg-stone-100'
          }`}
          title="Place door on wall"
        >
          <DoorOpen className="h-3 w-3" aria-hidden="true" />
          Door
        </button>
        <button
          type="button"
          onClick={() => setTool(tool === 'place-window' ? 'select' : 'place-window')}
          className={`flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
            tool === 'place-window' ? 'bg-zinc-900 text-white' : 'text-stone-700 hover:bg-stone-100'
          }`}
          title="Place window on wall"
        >
          <Square className="h-3 w-3" aria-hidden="true" />
          Window
        </button>
        <span className="mx-0.5 h-3.5 w-[1px] bg-stone-300" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setSnapToGrid(!snapToGrid)}
          className={`flex items-center gap-1 rounded px-1.5 py-1 transition ${
            snapToGrid ? 'bg-stone-200 font-medium text-stone-900' : 'text-stone-500 hover:bg-stone-100'
          }`}
          title="Toggle grid snap"
          aria-label="Toggle grid snap"
          aria-pressed={snapToGrid}
        >
          <Grid className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={fitToView}
          className="flex items-center rounded px-1.5 py-1 text-stone-600 transition hover:bg-stone-100"
          title="Fit room to view"
          aria-label="Fit room to view"
        >
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      {/* Floating room size & area badge (never covered by furniture or toolbar) */}
      {metrics.isClosed && (
        <div className="pointer-events-none absolute left-3 top-12 z-10 flex items-center gap-1.5 rounded-md border border-stone-300 bg-white/92 px-2 py-0.5 shadow-sm backdrop-blur">
          <span className="font-mono text-[11px] font-bold text-stone-900">
            {formatArea(metrics.areaSqM, scene.units)}
          </span>
          <span className="text-stone-300">·</span>
          <span className="font-mono text-[10px] text-stone-600">
            {formatDimensions2D(metrics.widthM, metrics.depthM, scene.units)}
          </span>
        </div>
      )}

      {/* Mode hint pill */}
      {tool !== 'select' && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-ink-900/90 px-3 py-1 text-[11px] font-medium text-white shadow">
          {tool === 'draw-wall' && (drawStart ? 'Click end point (Esc to stop)' : 'Click start point on grid')}
          {tool === 'place-door' && 'Click any wall to place a door'}
          {tool === 'place-window' && 'Click any wall to place a window'}
          {tool === 'place-item' && pendingItemKind && `Click inside room to place ${CATALOG_MAP.get(pendingItemKind)?.name}`}
        </div>
      )}

      <svg
        ref={svgRef}
        className={`h-full w-full ${
          tool === 'draw-wall' || tool === 'place-door' || tool === 'place-window' || tool === 'place-item'
            ? 'cursor-crosshair'
            : 'cursor-default'
        }`}
        viewBox={viewBox}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        <defs>
          <pattern id="grid-minor" width={minorGrid} height={minorGrid} patternUnits="userSpaceOnUse">
            <path d={`M ${minorGrid} 0 L 0 0 0 ${minorGrid}`} fill="none" stroke="#e5e0d5" strokeWidth={0.8} />
          </pattern>
          <pattern id="grid-major" width={majorGrid} height={majorGrid} patternUnits="userSpaceOnUse">
            <rect width={majorGrid} height={majorGrid} fill="url(#grid-minor)" />
            <path d={`M ${majorGrid} 0 L 0 0 0 ${majorGrid}`} fill="none" stroke="#d4cec1" strokeWidth={1.3} />
          </pattern>
        </defs>

        {/* Infinite drafted grid */}
        <rect
          x={viewCenter.x * PX_PER_M - viewW * 2}
          y={viewCenter.z * PX_PER_M - viewH * 2}
          width={viewW * 4}
          height={viewH * 4}
          fill="url(#grid-major)"
        />

        {/* Filled floor polygon */}
        {metrics.isClosed && floorPolyPoints && (
          <polygon points={floorPolyPoints} fill="#fffdf9" stroke="none" />
        )}

        {/* Exterior overall dimension lines */}
        {metrics.widthM > 0 && metrics.depthM > 0 && (
          <g className="pointer-events-none" stroke="#64748b" fill="#334155">
            {/* Top width line */}
            {(() => {
              const x1 = metrics.minX * PX_PER_M;
              const x2 = metrics.maxX * PX_PER_M;
              const y = metrics.minZ * PX_PER_M - 78;
              return (
                <g>
                  <line x1={x1} y1={y - 6} x2={x1} y2={metrics.minZ * PX_PER_M - 18} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                  <line x1={x2} y1={y - 6} x2={x2} y2={metrics.minZ * PX_PER_M - 18} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                  <line x1={x1} y1={y} x2={x2} y2={y} strokeWidth={1.3} />
                  <line x1={x1 - 4} y1={y + 4} x2={x1 + 4} y2={y - 4} strokeWidth={1.6} />
                  <line x1={x2 - 4} y1={y + 4} x2={x2 + 4} y2={y - 4} strokeWidth={1.6} />
                  <rect x={(x1 + x2) / 2 - 38} y={y - 10} width={76} height={20} rx={4} fill="#f5f2eb" stroke="#cbd5e1" strokeWidth={1} />
                  <text x={(x1 + x2) / 2} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={600} stroke="none" fontFamily="ui-monospace, monospace">
                    {formatLength(metrics.widthM, scene.units)}
                  </text>
                </g>
              );
            })()}
            {/* Left depth line */}
            {(() => {
              const z1 = metrics.minZ * PX_PER_M;
              const z2 = metrics.maxZ * PX_PER_M;
              const x = metrics.minX * PX_PER_M - 78;
              return (
                <g>
                  <line x1={x - 6} y1={z1} x2={metrics.minX * PX_PER_M - 18} y2={z1} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                  <line x1={x - 6} y1={z2} x2={metrics.minX * PX_PER_M - 18} y2={z2} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                  <line x1={x} y1={z1} x2={x} y2={z2} strokeWidth={1.3} />
                  <line x1={x - 4} y1={z1 + 4} x2={x + 4} y2={z1 - 4} strokeWidth={1.6} />
                  <line x1={x - 4} y1={z2 + 4} x2={x + 4} y2={z2 - 4} strokeWidth={1.6} />
                  <g transform={`translate(${x}, ${(z1 + z2) / 2}) rotate(-90)`}>
                    <rect x={-38} y={-10} width={76} height={20} rx={4} fill="#f5f2eb" stroke="#cbd5e1" strokeWidth={1} />
                    <text y={4} textAnchor="middle" fontSize={11} fontWeight={600} stroke="none" fontFamily="ui-monospace, monospace">
                      {formatLength(metrics.depthM, scene.units)}
                    </text>
                  </g>
                </g>
              );
            })()}
          </g>
        )}

        {/* Furniture & Wardrobes */}
        {sortedItems.map((item) => {
          const def = CATALOG_MAP.get(item.kind);
          const isSelected = selected?.kind === 'item' && selected.id === item.id;
          const deg = -(item.rotation * 180) / Math.PI;
          const w = item.width * PX_PER_M;
          const d = item.depth * PX_PER_M;
          return (
            <g
              key={item.id}
              transform={`translate(${item.x * PX_PER_M}, ${item.z * PX_PER_M}) rotate(${deg})`}
              className="cursor-move"
              onPointerDown={(e) => {
                if (tool !== 'select' || e.button !== 0) return;
                e.stopPropagation();
                setSelected({ kind: 'item', id: item.id });
                const raw = clientToWorld(e.clientX, e.clientY);
                dragRef.current = {
                  kind: 'item',
                  id: item.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startWorldX: raw.x,
                  startWorldZ: raw.z,
                  startViewCenterX: viewCenter.x,
                  startViewCenterZ: viewCenter.z,
                  snapshot: scene,
                  itemStart: { x: item.x, z: item.z },
                };
              }}
            >
              <rect
                x={-w / 2}
                y={-d / 2}
                width={w}
                height={d}
                rx={item.kind === 'rug' ? 2 : 3}
                fill={def?.color2D ?? '#d1d5db'}
                fillOpacity={item.kind === 'rug' ? 0.55 : 0.92}
                stroke={isSelected ? '#257de8' : '#475569'}
                strokeWidth={isSelected ? 2.6 : 1.3}
              />
              {renderItemDetails(item)}
              {item.kind !== 'tv' && item.width >= 0.45 && (() => {
                const normDeg = ((deg % 360) + 360) % 360;
                const flipText = normDeg > 90 && normDeg < 270;
                return (
                  <g className="pointer-events-none" transform={flipText ? 'rotate(180)' : undefined}>
                    <text
                      y={item.kind === 'rug' ? (flipText ? -d / 2 + 12 : d / 2 - 14) : -2}
                      textAnchor="middle"
                      fontSize={Math.max(9, Math.min(11, w / 9))}
                      fontWeight={600}
                      fill="#1e293b"
                    >
                      {item.label}
                    </text>
                    {item.width >= 0.8 && item.depth >= 0.35 && (
                      <text
                        y={item.kind === 'rug' ? (flipText ? -d / 2 + 23 : d / 2 - 3) : 10}
                        textAnchor="middle"
                        fontSize={9}
                        fill="#475569"
                        fontFamily="ui-monospace, monospace"
                      >
                        {formatDimensions2D(item.width, item.depth, scene.units)}
                      </text>
                    )}
                  </g>
                );
              })()}
              {isSelected && (
                <line x1={0} y1={d / 2} x2={0} y2={d / 2 + 12} stroke="#257de8" strokeWidth={2} />
              )}
            </g>
          );
        })}

        {/* Walls */}
        {wallGeoms.map((geom) => {
          const isSelected = selected?.kind === 'wall' && selected.id === geom.wall.id;
          const x1 = geom.start.x * PX_PER_M;
          const y1 = geom.start.z * PX_PER_M;
          const x2 = geom.end.x * PX_PER_M;
          const y2 = geom.end.z * PX_PER_M;
          const strokeW = geom.wall.thickness * PX_PER_M;
          const labelX = (geom.midX - geom.normalX * 0.28) * PX_PER_M;
          const labelZ = (geom.midZ - geom.normalZ * 0.28) * PX_PER_M;

          return (
            <g key={geom.wall.id}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isSelected ? '#257de8' : '#262d36'}
                strokeWidth={strokeW}
                strokeLinecap="square"
                className={tool === 'select' ? 'cursor-pointer' : ''}
                onPointerDown={(e) => {
                  if (tool !== 'select' || e.button !== 0) return;
                  e.stopPropagation();
                  setSelected({ kind: 'wall', id: geom.wall.id });
                  const raw = clientToWorld(e.clientX, e.clientY);
                  dragRef.current = {
                    kind: 'wall',
                    id: geom.wall.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startWorldX: raw.x,
                    startWorldZ: raw.z,
                    startViewCenterX: viewCenter.x,
                    startViewCenterZ: viewCenter.z,
                    snapshot: scene,
                    wallStartNodes: {
                      sId: geom.start.id,
                      sx: geom.start.x,
                      sz: geom.start.z,
                      eId: geom.end.id,
                      ex: geom.end.x,
                      ez: geom.end.z,
                      nx: geom.normalX,
                      nz: geom.normalZ,
                    },
                  };
                }}
              />
              {/* Wall length label */}
              <g transform={`translate(${labelX}, ${labelZ})`} className="pointer-events-none">
                <rect x={-26} y={-9} width={52} height={18} rx={4} fill="rgba(255,255,255,0.9)" stroke="#cbd5e1" strokeWidth={0.8} />
                <text y={3.5} textAnchor="middle" fontSize={9.5} fontWeight={600} fill="#334155" fontFamily="ui-monospace, monospace">
                  {formatCompactLength(geom.length, scene.units)}
                </text>
              </g>
            </g>
          );
        })}

        {/* Openings (Doors & Windows) */}
        {scene.openings.map((op) => {
          const geom = wallGeoms.find((g) => g.wall.id === op.wallId);
          if (!geom) return null;
          const center = getOpeningWorldCenter(geom, op);
          const isSelected = selected?.kind === 'opening' && selected.id === op.id;
          const angleDeg = (geom.angle * 180) / Math.PI;
          const w = op.width * PX_PER_M;
          const t = geom.wall.thickness * PX_PER_M;
          // Determine sign of inward normal in wall local coords (+Y is perpendicular to +X)
          const localInSign = -geom.dirZ * geom.normalX + geom.dirX * geom.normalZ >= 0 ? 1 : -1;
          const swingIn = !op.swing || op.swing.includes('in');
          const swingLeft = !op.swing || op.swing.includes('left');
          const swingDirY = (swingIn ? localInSign : -localInSign);

          return (
            <g
              key={op.id}
              transform={`translate(${center.x * PX_PER_M}, ${center.z * PX_PER_M}) rotate(${angleDeg})`}
              className="cursor-ew-resize"
              onPointerDown={(e) => {
                if (tool !== 'select' || e.button !== 0) return;
                e.stopPropagation();
                setSelected({ kind: 'opening', id: op.id });
                const raw = clientToWorld(e.clientX, e.clientY);
                dragRef.current = {
                  kind: 'opening',
                  id: op.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startWorldX: raw.x,
                  startWorldZ: raw.z,
                  startViewCenterX: viewCenter.x,
                  startViewCenterZ: viewCenter.z,
                  snapshot: scene,
                };
              }}
            >
              {/* Clear cutout background */}
              <rect x={-w / 2} y={-t / 2 - 1} width={w} height={t + 2} fill="#fffdf9" stroke={isSelected ? '#257de8' : 'none'} strokeWidth={2} />
              {op.type === 'window' ? (
                <>
                  <rect x={-w / 2} y={-t / 2} width={w} height={t} fill="#dbeafe" fillOpacity={0.65} stroke={isSelected ? '#257de8' : '#2563eb'} strokeWidth={1.6} />
                  <line x1={-w / 2} y1={-2} x2={w / 2} y2={-2} stroke="#1d4ed8" strokeWidth={1.4} />
                  <line x1={-w / 2} y1={2} x2={w / 2} y2={2} stroke="#1d4ed8" strokeWidth={1.4} />
                </>
              ) : op.swing === 'sliding' ? (
                <>
                  <line x1={-w / 2} y1={-3} x2={4} y2={-3} stroke="#8b5e34" strokeWidth={3.5} />
                  <line x1={-4} y1={3} x2={w / 2} y2={3} stroke="#8b5e34" strokeWidth={3.5} />
                </>
              ) : (
                <>
                  {/* Door leaf + arc */}
                  {(() => {
                    const hingeX = swingLeft ? -w / 2 : w / 2;
                    const tipX = hingeX;
                    const tipY = swingDirY * w;
                    const closedX = swingLeft ? w / 2 : -w / 2;
                    const sweep = swingLeft ? (swingDirY > 0 ? 1 : 0) : (swingDirY > 0 ? 0 : 1);
                    return (
                      <>
                        <path
                          d={`M ${closedX} 0 A ${w} ${w} 0 0 ${sweep} ${tipX} ${tipY}`}
                          fill="none"
                          stroke={isSelected ? '#257de8' : '#94a3b8'}
                          strokeWidth={1.3}
                          strokeDasharray="4 3"
                        />
                        <line x1={hingeX} y1={0} x2={tipX} y2={tipY} stroke={isSelected ? '#257de8' : '#8b5e34'} strokeWidth={4} />
                      </>
                    );
                  })()}
                </>
              )}
            </g>
          );
        })}

        {/* Corner Nodes (draggable handles) */}
        {scene.nodes.map((node) => {
          const isSelected = selected?.kind === 'node' && selected.id === node.id;
          return (
            <circle
              key={node.id}
              cx={node.x * PX_PER_M}
              cy={node.z * PX_PER_M}
              r={isSelected ? 8 : 6}
              fill="#ffffff"
              stroke={isSelected ? '#257de8' : '#262d36'}
              strokeWidth={2.5}
              className={tool === 'select' ? 'cursor-move hover:fill-accent-100' : ''}
              onPointerDown={(e) => {
                if (tool !== 'select' || e.button !== 0) return;
                e.stopPropagation();
                setSelected({ kind: 'node', id: node.id });
                const raw = clientToWorld(e.clientX, e.clientY);
                dragRef.current = {
                  kind: 'node',
                  id: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startWorldX: raw.x,
                  startWorldZ: raw.z,
                  startViewCenterX: viewCenter.x,
                  startViewCenterZ: viewCenter.z,
                  snapshot: scene,
                };
              }}
            />
          );
        })}

        {/* Live wall drawing preview */}
        {tool === 'draw-wall' && drawStart && drawPreviewEnd && (
          <g className="pointer-events-none">
            <line
              x1={drawStart.x * PX_PER_M}
              y1={drawStart.z * PX_PER_M}
              x2={drawPreviewEnd.x * PX_PER_M}
              y2={drawPreviewEnd.z * PX_PER_M}
              stroke="#257de8"
              strokeWidth={12}
              strokeOpacity={0.55}
              strokeDasharray="10 6"
            />
            <circle cx={drawStart.x * PX_PER_M} cy={drawStart.z * PX_PER_M} r={6} fill="#257de8" />
            <circle cx={drawPreviewEnd.x * PX_PER_M} cy={drawPreviewEnd.z * PX_PER_M} r={6} fill="#257de8" />
            <g
              transform={`translate(${((drawStart.x + drawPreviewEnd.x) / 2) * PX_PER_M}, ${((drawStart.z + drawPreviewEnd.z) / 2) * PX_PER_M - 16})`}
            >
              <rect x={-32} y={-10} width={64} height={20} rx={4} fill="#1e293b" />
              <text y={4} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#ffffff" fontFamily="ui-monospace, monospace">
                {formatLength(Math.hypot(drawPreviewEnd.x - drawStart.x, drawPreviewEnd.z - drawStart.z), scene.units)}
              </text>
            </g>
          </g>
        )}
      </svg>

      {/* Bottom-left physical scale bar */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 rounded-md border border-stone-300/90 bg-white/90 px-2.5 py-1.5 text-[10px] text-stone-700 shadow-sm">
        <div className="flex items-center justify-between gap-2 font-mono">
          <span>Grid: {formatCompactLength(gridStep, scene.units)}</span>
          <span className="text-stone-400">·</span>
          <span>1:{Math.round(100 / zoom)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div
            className="h-1.5 border-b-2 border-l-2 border-r-2 border-stone-800"
            style={{ width: `${Math.max(36, Math.min(140, majorGrid * zoom))}px` }}
          />
          <span className="font-mono font-semibold text-stone-900">
            {formatCompactLength(majorGrid / PX_PER_M, scene.units)}
          </span>
        </div>
      </div>

      {/* Empty room prompt */}
      {scene.walls.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-xl border border-stone-300 bg-white/92 px-5 py-4 text-center shadow-lg">
            <div className="text-sm font-semibold text-stone-900">Blank Slate Ready</div>
            <p className="mt-1 max-w-xs text-xs text-stone-600">
              Click <strong>Wall</strong> above to draw walls point-to-point, or use <strong>Quick Box Size</strong> in the left panel to set exact room dimensions.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
