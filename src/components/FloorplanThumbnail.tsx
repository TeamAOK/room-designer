import { useMemo } from 'react';
import { CATALOG_MAP, getFinish } from '../scene/catalog';
import { computeRoomMetrics, getAllWallGeometries, getOpeningWorldCenter } from '../scene/geometry';
import type { RoomScene } from '../scene/schema';

interface FloorplanThumbnailProps {
  scene: RoomScene;
  height?: number;
  dark?: boolean;
}

export function FloorplanThumbnail({ scene, height = 148, dark = false }: FloorplanThumbnailProps) {
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const wallGeoms = useMemo(() => getAllWallGeometries(scene), [scene]);

  const floorFill = scene.walls.length > 0 ? getFinish(scene.floorFinishId, 'floor-oak').color : 'transparent';
  const bgColor = dark ? '#14171f' : '#f6f4ef';
  const wallStroke = dark ? '#e5e7eb' : '#1f2937';

  if (scene.walls.length === 0) {
    return (
      <div
        style={{ height, backgroundColor: bgColor }}
        className="flex w-full items-center justify-center rounded-lg border border-dashed border-gray-400/40"
      >
        <svg viewBox="0 0 240 120" className="h-full w-full opacity-55">
          <defs>
            <pattern id="mini-empty-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke={dark ? '#334155' : '#cbd5e1'} strokeWidth="0.8" />
            </pattern>
          </defs>
          <rect width="240" height="120" fill="url(#mini-empty-grid)" />
          <text
            x="120"
            y="64"
            textAnchor="middle"
            fontSize="12"
            fontWeight="600"
            fill={dark ? '#94a3b8' : '#64748b'}
          >
            Empty Canvas
          </text>
        </svg>
      </div>
    );
  }

  const scale = 100;
  const pad = 1.0;
  const vbW = Math.max(3, metrics.widthM + pad * 2) * scale;
  const vbH = Math.max(2.6, metrics.depthM + pad * 2) * scale;
  const minX = metrics.centerX * scale - vbW / 2;
  const minZ = metrics.centerZ * scale - vbH / 2;
  const floorPoly = metrics.polygon.map((p) => `${p.x * scale},${p.z * scale}`).join(' ');

  return (
    <div
      style={{ height, backgroundColor: bgColor }}
      className="w-full overflow-hidden rounded-lg border border-black/10"
    >
      <svg viewBox={`${minX} ${minZ} ${vbW} ${vbH}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
        <defs>
          <pattern id={`mini-grid-${scene.id}`} width="50" height="50" patternUnits="userSpaceOnUse">
            <path d="M 50 0 L 0 0 0 50" fill="none" stroke={dark ? '#232936' : '#e5e0d6'} strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={minX} y={minZ} width={vbW} height={vbH} fill={`url(#mini-grid-${scene.id})`} />

        {metrics.isClosed && floorPoly && (
          <polygon points={floorPoly} fill={floorFill} fillOpacity={dark ? 0.3 : 0.24} />
        )}

        {/* Items */}
        {scene.items.map((item) => {
          const def = CATALOG_MAP.get(item.kind);
          const deg = -(item.rotation * 180) / Math.PI;
          const w = item.width * scale;
          const d = item.depth * scale;
          return (
            <g key={item.id} transform={`translate(${item.x * scale}, ${item.z * scale}) rotate(${deg})`}>
              <rect
                x={-w / 2}
                y={-d / 2}
                width={w}
                height={d}
                rx={2}
                fill={def?.color2D ?? '#94a3b8'}
                fillOpacity={item.kind === 'rug' ? 0.55 : 0.92}
                stroke={dark ? '#111827' : '#475569'}
                strokeWidth={2}
              />
            </g>
          );
        })}

        {/* Walls */}
        {wallGeoms.map((geom) => (
          <line
            key={geom.wall.id}
            x1={geom.start.x * scale}
            y1={geom.start.z * scale}
            x2={geom.end.x * scale}
            y2={geom.end.z * scale}
            stroke={wallStroke}
            strokeWidth={Math.max(10, geom.wall.thickness * scale)}
            strokeLinecap="square"
          />
        ))}

        {/* Openings */}
        {scene.openings.map((op) => {
          const geom = wallGeoms.find((g) => g.wall.id === op.wallId);
          if (!geom) return null;
          const c = getOpeningWorldCenter(geom, op);
          const deg = (geom.angle * 180) / Math.PI;
          const w = op.width * scale;
          const t = Math.max(12, geom.wall.thickness * scale + 2);
          return (
            <g key={op.id} transform={`translate(${c.x * scale}, ${c.z * scale}) rotate(${deg})`}>
              <rect
                x={-w / 2}
                y={-t / 2}
                width={w}
                height={t}
                fill={op.type === 'window' ? '#60a5fa' : '#f59e0b'}
                fillOpacity={op.type === 'window' ? 0.85 : 0.95}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
