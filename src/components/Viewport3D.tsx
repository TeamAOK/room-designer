import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Eye, EyeOff, Ruler } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  findNearestInteractable,
  getEyeOffsetY,
  type CameraPerspective,
  type InteractableTarget,
  type PlayerSnapshot,
} from '../scene/avatar';
import { getFinish } from '../scene/catalog';
import {
  computeRoomMetrics,
  getAllWallGeometries,
  resolveWalkCollision,
  type WallGeometry,
} from '../scene/geometry';
import type { Opening, RoomItem } from '../scene/schema';
import { formatArea, formatDimensions3D } from '../scene/units';
import { registerPreviewCapturer, useRoomStore } from '../state/useRoomStore';
import { GlbModelMesh } from './GlbModelMesh';
import { PlayerAvatar } from './PlayerAvatar';
import { RoomLights3D } from './RoomLights3D';

/**
 * Builds watertight wall ExtrudeGeometry with doors notched cleanly along y=0
 * and windows punched as interior Path holes (zero collinear hole bugs).
 */
function buildWallExtrusion(length: number, height: number, thickness: number, openings: Opening[]) {
  const doors = openings
    .filter((o) => o.type === 'door')
    .sort((a, b) => a.offset - b.offset)
    .map((o) => ({
      x0: Math.max(0.02, o.offset - o.width / 2),
      x1: Math.min(length - 0.02, o.offset + o.width / 2),
      y1: Math.min(height - 0.04, o.sillHeight + o.height),
    }))
    .filter((d) => d.x1 > d.x0 + 0.05);

  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const door of doors) {
    shape.lineTo(door.x0, 0);
    shape.lineTo(door.x0, door.y1);
    shape.lineTo(door.x1, door.y1);
    shape.lineTo(door.x1, 0);
  }
  shape.lineTo(length, 0);
  shape.lineTo(length, height);
  shape.lineTo(0, height);
  shape.closePath();

  const windows = openings.filter((o) => o.type === 'window');
  for (const win of windows) {
    const x0 = Math.max(0.03, win.offset - win.width / 2);
    const x1 = Math.min(length - 0.03, win.offset + win.width / 2);
    const y0 = Math.max(0.03, win.sillHeight);
    const y1 = Math.min(height - 0.04, win.sillHeight + win.height);
    if (x1 > x0 + 0.05 && y1 > y0 + 0.05) {
      const hole = new THREE.Path();
      hole.moveTo(x0, y0);
      hole.lineTo(x1, y0);
      hole.lineTo(x1, y1);
      hole.lineTo(x0, y1);
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -thickness / 2);
  geo.computeVertexNormals();
  return geo;
}

function WallMesh({
  geom,
  openings,
  selected,
  onSelect,
  onSelectOpening,
  selectedOpeningId,
}: {
  geom: WallGeometry;
  openings: Opening[];
  selected: boolean;
  onSelect: () => void;
  onSelectOpening: (id: string) => void;
  selectedOpeningId: string | null;
}) {
  const finish = getFinish(geom.wall.finishId, 'wall-warm-white');
  const wallGeo = useMemo(
    () => buildWallExtrusion(geom.length, geom.wall.height, geom.wall.thickness, openings),
    [geom.length, geom.wall.height, geom.wall.thickness, openings]
  );
  const plasterNorm = useMemo(() => {
    const tex = new THREE.TextureLoader().load('/textures/plaster/normal.jpg');
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(Math.max(1, geom.length / 2.2), Math.max(1, geom.wall.height / 2.2));
    return tex;
  }, [geom.length, geom.wall.height]);

  useEffect(() => () => {
    wallGeo.dispose();
    plasterNorm.dispose();
  }, [wallGeo, plasterNorm]);

  return (
    <group
      position={[geom.start.x, 0, geom.start.z]}
      rotation={[0, -geom.angle, 0]}
    >
      <mesh
        geometry={wallGeo}
        castShadow
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <meshStandardMaterial
          color={selected ? '#dbeafe' : finish.color}
          roughness={finish.roughness}
          metalness={finish.metalness}
          normalMap={plasterNorm}
          normalScale={new THREE.Vector2(0.18, 0.18)}
        />
      </mesh>

      {/* Baseboard trim */}
      <mesh position={[geom.length / 2, 0.045, 0]} receiveShadow>
        <boxGeometry args={[geom.length, 0.09, geom.wall.thickness + 0.012]} />
        <meshStandardMaterial color="#e5e2dc" roughness={0.65} />
      </mesh>

      {/* Doors & Windows */}
      {openings.map((op) => {
        const frameFinish = getFinish(op.finishId, op.type === 'door' ? 'opening-oak' : 'opening-white');
        const opSelected = selectedOpeningId === op.id;
        const ft = 0.055; // frame width
        const t = geom.wall.thickness;
        if (op.type === 'window') {
          return (
            <group
              key={op.id}
              position={[op.offset, op.sillHeight, 0]}
              onClick={(e) => {
                e.stopPropagation();
                onSelectOpening(op.id);
              }}
            >
              {/* Glass pane */}
              <mesh position={[0, op.height / 2, 0]}>
                <boxGeometry args={[op.width - ft, op.height - ft, 0.025]} />
                <meshPhysicalMaterial
                  color="#cfe7ff"
                  transparent
                  opacity={0.34}
                  roughness={0.08}
                  metalness={0.05}
                />
              </mesh>
              {/* Top / bottom / left / right frame */}
              <mesh position={[0, op.height - ft / 2, 0]} castShadow>
                <boxGeometry args={[op.width, ft, t + 0.02]} />
                <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
              </mesh>
              <mesh position={[0, ft / 2, 0]} castShadow>
                <boxGeometry args={[op.width + 0.06, ft, t + 0.07]} />
                <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
              </mesh>
              <mesh position={[-op.width / 2 + ft / 2, op.height / 2, 0]} castShadow>
                <boxGeometry args={[ft, op.height, t + 0.02]} />
                <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
              </mesh>
              <mesh position={[op.width / 2 - ft / 2, op.height / 2, 0]} castShadow>
                <boxGeometry args={[ft, op.height, t + 0.02]} />
                <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
              </mesh>
              {/* Mullion */}
              <mesh position={[0, op.height / 2, 0]}>
                <boxGeometry args={[0.035, op.height - ft, 0.04]} />
                <meshStandardMaterial color={frameFinish.color} roughness={frameFinish.roughness} />
              </mesh>
            </group>
          );
        }

        // Door
        const isSliding = op.swing === 'sliding';
        return (
          <group
            key={op.id}
            position={[op.offset, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOpening(op.id);
            }}
          >
            {/* Frame */}
            <mesh position={[0, op.height - ft / 2, 0]} castShadow>
              <boxGeometry args={[op.width, ft, t + 0.025]} />
              <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
            </mesh>
            <mesh position={[-op.width / 2 + ft / 2, op.height / 2, 0]} castShadow>
              <boxGeometry args={[ft, op.height, t + 0.025]} />
              <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
            </mesh>
            <mesh position={[op.width / 2 - ft / 2, op.height / 2, 0]} castShadow>
              <boxGeometry args={[ft, op.height, t + 0.025]} />
              <meshStandardMaterial color={opSelected ? '#3b82f6' : frameFinish.color} roughness={frameFinish.roughness} />
            </mesh>

            {/* Door leaf / sliding glass */}
            {isSliding ? (
              <mesh position={[-op.width * 0.22, op.height / 2, 0]}>
                <boxGeometry args={[op.width * 0.5, op.height - 0.06, 0.04]} />
                <meshPhysicalMaterial color="#dbeafe" transparent opacity={0.45} roughness={0.12} />
              </mesh>
            ) : (
              <group position={[op.swing?.includes('right') ? op.width / 2 - ft : -op.width / 2 + ft, 0, 0]} rotation={[0, op.swing?.includes('right') ? -0.35 : 0.35, 0]}>
                <mesh position={[op.swing?.includes('right') ? -(op.width - ft * 2) / 2 : (op.width - ft * 2) / 2, (op.height - ft) / 2, 0]} castShadow>
                  <boxGeometry args={[op.width - ft * 2, op.height - ft, 0.045]} />
                  <meshStandardMaterial color={opSelected ? '#60a5fa' : frameFinish.color} roughness={0.55} />
                </mesh>
                {/* Handle */}
                <mesh position={[op.swing?.includes('right') ? -(op.width - 0.18) : op.width - 0.18, 0.98, 0.04]}>
                  <boxGeometry args={[0.1, 0.025, 0.045]} />
                  <meshStandardMaterial color="#1f2937" metalness={0.8} roughness={0.25} />
                </mesh>
              </group>
            )}
          </group>
        );
      })}
    </group>
  );
}

function FurnitureModel({ item, selected, onSelect }: { item: RoomItem; selected: boolean; onSelect: () => void }) {
  if (item.kind === 'custom_model' && item.modelUrl) {
    return <GlbModelMesh item={item} selected={selected} onSelect={onSelect} />;
  }
  const finish = getFinish(item.finishId);
  const { width: w, depth: d, height: h } = item;
  const col = selected ? '#93c5fd' : finish.color;

  return (
    <group
      position={[item.x, item.elevation, item.z]}
      rotation={[0, item.rotation, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {item.kind === 'wardrobe_hinged' && (
        <>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} metalness={finish.metalness} />
          </mesh>
          {/* Kick plinth */}
          <mesh position={[0, 0.04, 0]}>
            <boxGeometry args={[w - 0.02, 0.08, d - 0.04]} />
            <meshStandardMaterial color="#2f353d" roughness={0.7} />
          </mesh>
          {/* Vertical door seams + handles */}
          {(() => {
            const doors = Math.max(2, Math.round(w / 0.48));
            return Array.from({ length: doors }).map((_, idx) => {
              const doorW = w / doors;
              const cx = -w / 2 + doorW * (idx + 0.5);
              return (
                <group key={idx}>
                  {idx > 0 && (
                    <mesh position={[-w / 2 + doorW * idx, h / 2 + 0.02, d / 2 + 0.004]}>
                      <boxGeometry args={[0.008, h - 0.1, 0.008]} />
                      <meshStandardMaterial color="#334155" />
                    </mesh>
                  )}
                  <mesh position={[cx + (idx % 2 === 0 ? doorW * 0.34 : -doorW * 0.34), 1.08, d / 2 + 0.018]} castShadow>
                    <boxGeometry args={[0.016, 0.24, 0.02]} />
                    <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.28} />
                  </mesh>
                </group>
              );
            });
          })()}
        </>
      )}

      {item.kind === 'wardrobe_sliding' && (
        <>
          <mesh position={[0, h / 2, -0.02]} castShadow receiveShadow>
            <boxGeometry args={[w, h, d - 0.04]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          {/* Left sliding panel */}
          <mesh position={[-w * 0.245, h / 2 + 0.02, d / 2 - 0.025]} castShadow>
            <boxGeometry args={[w * 0.495, h - 0.08, 0.03]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          {/* Right sliding panel (mirror accent stripe) */}
          <mesh position={[w * 0.245, h / 2 + 0.02, d / 2 - 0.005]} castShadow>
            <boxGeometry args={[w * 0.495, h - 0.08, 0.03]} />
            <meshStandardMaterial color={selected ? '#93c5fd' : '#dce2e8'} roughness={0.18} metalness={0.45} />
          </mesh>
          {/* Track trim */}
          <mesh position={[0, h - 0.02, d / 2 - 0.01]}>
            <boxGeometry args={[w, 0.04, 0.06]} />
            <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.35} />
          </mesh>
        </>
      )}

      {item.kind === 'wardrobe_corner' && (
        <>
          <mesh position={[0, h / 2, -d / 4]} castShadow receiveShadow>
            <boxGeometry args={[w, h, d / 2]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          <mesh position={[-w / 4, h / 2, d / 4]} castShadow receiveShadow>
            <boxGeometry args={[w / 2, h, d / 2]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          <mesh position={[w * 0.02, 1.08, 0.02]}>
            <boxGeometry args={[0.018, 0.22, 0.02]} />
            <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.28} />
          </mesh>
        </>
      )}

      {item.kind === 'bed' && (
        <>
          {/* Platform base */}
          <mesh position={[0, 0.14, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.28, d]} />
            <meshStandardMaterial color={col} roughness={0.9} />
          </mesh>
          {/* Headboard */}
          <mesh position={[0, h / 2, -d / 2 + 0.06]} castShadow receiveShadow>
            <boxGeometry args={[w + 0.04, h, 0.12]} />
            <meshStandardMaterial color={col} roughness={0.92} />
          </mesh>
          {/* Mattress */}
          <mesh position={[0, 0.37, 0.04]} castShadow receiveShadow>
            <boxGeometry args={[w - 0.08, 0.22, d - 0.18]} />
            <meshStandardMaterial color="#f4f2ee" roughness={0.95} />
          </mesh>
          {/* Duvet */}
          <mesh position={[0, 0.42, 0.28]} castShadow receiveShadow>
            <boxGeometry args={[w - 0.04, 0.16, d * 0.62]} />
            <meshStandardMaterial color="#c9c2b8" roughness={0.96} />
          </mesh>
          {/* Pillows */}
          <mesh position={[-w * 0.23, 0.53, -d * 0.29]} castShadow>
            <boxGeometry args={[w * 0.38, 0.11, 0.42]} />
            <meshStandardMaterial color="#ffffff" roughness={0.96} />
          </mesh>
          <mesh position={[w * 0.23, 0.53, -d * 0.29]} castShadow>
            <boxGeometry args={[w * 0.38, 0.11, 0.42]} />
            <meshStandardMaterial color="#ffffff" roughness={0.96} />
          </mesh>
        </>
      )}

      {item.kind === 'nightstand' && (
        <>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          <mesh position={[0, h * 0.7, d / 2 + 0.008]}>
            <boxGeometry args={[w * 0.88, h * 0.35, 0.015]} />
            <meshStandardMaterial color={col} roughness={0.5} />
          </mesh>
          <mesh position={[0, h * 0.7, d / 2 + 0.024]}>
            <boxGeometry args={[0.1, 0.016, 0.02]} />
            <meshStandardMaterial color="#1f2937" metalness={0.8} roughness={0.3} />
          </mesh>
        </>
      )}

      {item.kind === 'sofa' && (
        <>
          {/* Base + Seat */}
          <mesh position={[0, 0.24, 0.04]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.36, d - 0.08]} />
            <meshStandardMaterial color={col} roughness={0.92} />
          </mesh>
          {/* Backrest */}
          <mesh position={[0, 0.56, -d / 2 + 0.12]} castShadow receiveShadow>
            <boxGeometry args={[w, h - 0.3, 0.22]} />
            <meshStandardMaterial color={col} roughness={0.94} />
          </mesh>
          {/* Arms */}
          <mesh position={[-w / 2 + 0.1, 0.42, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.2, 0.56, d]} />
            <meshStandardMaterial color={col} roughness={0.92} />
          </mesh>
          <mesh position={[w / 2 - 0.1, 0.42, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.2, 0.56, d]} />
            <meshStandardMaterial color={col} roughness={0.92} />
          </mesh>
        </>
      )}

      {item.kind === 'coffee_table' && (
        <>
          <mesh position={[0, h - 0.025, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.05, d]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          {[
            [-w / 2 + 0.06, -d / 2 + 0.06],
            [w / 2 - 0.06, -d / 2 + 0.06],
            [-w / 2 + 0.06, d / 2 - 0.06],
            [w / 2 - 0.06, d / 2 - 0.06],
          ].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, (h - 0.05) / 2, lz]} castShadow>
              <boxGeometry args={[0.045, h - 0.05, 0.045]} />
              <meshStandardMaterial color="#1f2937" metalness={0.6} roughness={0.4} />
            </mesh>
          ))}
        </>
      )}

      {item.kind === 'rug' && (
        <mesh position={[0, h / 2 + 0.002, 0]} receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={col} roughness={0.98} />
        </mesh>
      )}

      {item.kind === 'desk' && (
        <>
          <mesh position={[0, h - 0.02, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, 0.04, d]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          {[
            [-w / 2 + 0.05, -d / 2 + 0.05],
            [w / 2 - 0.05, -d / 2 + 0.05],
            [-w / 2 + 0.05, d / 2 - 0.05],
            [w / 2 - 0.05, d / 2 - 0.05],
          ].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, (h - 0.04) / 2, lz]} castShadow>
              <boxGeometry args={[0.04, h - 0.04, 0.04]} />
              <meshStandardMaterial color="#272c33" metalness={0.55} roughness={0.4} />
            </mesh>
          ))}
        </>
      )}

      {item.kind === 'chair' && (
        <>
          <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.88, 0.08, d * 0.84]} />
            <meshStandardMaterial color={col} roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.66, -d * 0.36]} castShadow receiveShadow>
            <boxGeometry args={[w * 0.84, 0.38, 0.08]} />
            <meshStandardMaterial color={col} roughness={0.9} />
          </mesh>
          {[
            [-w * 0.34, -d * 0.3],
            [w * 0.34, -d * 0.3],
            [-w * 0.34, d * 0.3],
            [w * 0.34, d * 0.3],
          ].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, 0.21, lz]} castShadow>
              <boxGeometry args={[0.035, 0.42, 0.035]} />
              <meshStandardMaterial color="#272c33" metalness={0.5} roughness={0.45} />
            </mesh>
          ))}
        </>
      )}

      {item.kind === 'tv' && (
        <>
          {/* Outer bezel */}
          <mesh position={[0, h / 2, 0]} castShadow>
            <boxGeometry args={[w, h, 0.045]} />
            <meshStandardMaterial color="#111827" roughness={0.35} metalness={0.65} />
          </mesh>
          {/* Screen panel */}
          <mesh position={[0, h / 2, 0.024]}>
            <boxGeometry args={[w - 0.04, h - 0.04, 0.008]} />
            <meshStandardMaterial color="#0b1220" roughness={0.14} metalness={0.35} emissive="#0e1b30" emissiveIntensity={0.45} />
          </mesh>
          {/* Stand feet if sitting low */}
          {item.elevation < 0.7 && (
            <>
              <mesh position={[-w * 0.32, 0.015, 0.04]}>
                <boxGeometry args={[0.04, 0.03, 0.18]} />
                <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.3} />
              </mesh>
              <mesh position={[w * 0.32, 0.015, 0.04]}>
                <boxGeometry args={[0.04, 0.03, 0.18]} />
                <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.3} />
              </mesh>
            </>
          )}
        </>
      )}

      {item.kind === 'tv_console' && (
        <>
          <mesh position={[0, h / 2 + 0.05, 0]} castShadow receiveShadow>
            <boxGeometry args={[w, h - 0.1, d]} />
            <meshStandardMaterial color={col} roughness={finish.roughness} />
          </mesh>
          {/* Slatted front detail */}
          <mesh position={[0, h / 2 + 0.05, d / 2 + 0.006]}>
            <boxGeometry args={[w - 0.06, h - 0.16, 0.01]} />
            <meshStandardMaterial color={selected ? '#93c5fd' : '#3d2d20'} roughness={0.6} />
          </mesh>
          {[-w * 0.42, w * 0.42].map((lx, i) => (
            <mesh key={i} position={[lx, 0.06, 0]}>
              <boxGeometry args={[0.04, 0.12, d - 0.1]} />
              <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} />
            </mesh>
          ))}
        </>
      )}
    </group>
  );
}

function FloorAndCeiling({ forceHideCeiling = false }: { forceHideCeiling?: boolean }) {
  const scene = useRoomStore((s) => s.scene);
  const showCeiling = useRoomStore((s) => s.showCeiling);
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const floorFinish = getFinish(scene.floorFinishId, 'floor-oak');
  const ceilFinish = getFinish(scene.ceilingFinishId, 'wall-crisp-white');

  const floorGeo = useMemo(() => {
    if (!metrics.isClosed || metrics.polygon.length < 3) return null;
    const shape = new THREE.Shape();
    metrics.polygon.forEach((p, i) => {
      if (i === 0) shape.moveTo(p.x, -p.z);
      else shape.lineTo(p.x, -p.z);
    });
    shape.closePath();
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    // World-meter planar UVs so herringbone parquet scales accurately on EVERY room shape!
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = pos.getX(i) / 1.85;
      uvs[i * 2 + 1] = pos.getZ(i) / 1.85;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    return g;
  }, [metrics.isClosed, metrics.polygon]);

  const parquetMaps = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const load = (url: string, isColor: boolean) => {
      const t = loader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return {
      map: load('/textures/parquet/diffuse.jpg', true),
      roughnessMap: load('/textures/parquet/roughness.jpg', false),
      normalMap: load('/textures/parquet/normal.jpg', false),
    };
  }, []);

  useEffect(() => () => {
    parquetMaps.map.dispose();
    parquetMaps.roughnessMap.dispose();
    parquetMaps.normalMap.dispose();
  }, [parquetMaps]);

  useEffect(() => () => floorGeo?.dispose(), [floorGeo]);

  if (!floorGeo) return null;

  const isWood = scene.floorFinishId.includes('oak') || scene.floorFinishId.includes('walnut') || scene.floorFinishId.includes('wood') || scene.floorFinishId.includes('parquet');

  return (
    <group>
      <mesh geometry={floorGeo} receiveShadow position={[0, 0, 0]}>
        {isWood ? (
          <meshStandardMaterial
            map={parquetMaps.map}
            roughnessMap={parquetMaps.roughnessMap}
            normalMap={parquetMaps.normalMap}
            normalScale={new THREE.Vector2(0.42, 0.42)}
            color={scene.floorFinishId.includes('walnut') ? '#b6957c' : '#f4ece1'}
            roughness={0.75}
            metalness={0.03}
          />
        ) : (
          <meshStandardMaterial color={floorFinish.color} roughness={floorFinish.roughness} metalness={floorFinish.metalness} />
        )}
      </mesh>
      {showCeiling && !forceHideCeiling && (
        <mesh geometry={floorGeo} position={[0, scene.ceilingHeight, 0]} rotation={[Math.PI, 0, 0]}>
          <meshStandardMaterial color={ceilFinish.color} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

interface WalkControllerState {
  perspective: CameraPerspective;
  onPerspectiveChange?: (p: CameraPerspective) => void;
  onPromptChange: (prompt: InteractableTarget | null, activeState: 'sit' | 'lie' | null, activeLabel: string | null) => void;
  onStatusChange: (locked: boolean, flying: boolean) => void;
  interactTriggerRef: React.MutableRefObject<number>;
}

function MinecraftWalkController({
  perspective,
  onPerspectiveChange,
  onPromptChange,
  onStatusChange,
  interactTriggerRef,
  playerRef,
}: WalkControllerState & { playerRef: React.MutableRefObject<PlayerSnapshot> }) {
  const scene = useRoomStore((s) => s.scene);
  const { camera, gl } = useThree();
  const keysRef = useRef<Set<string>>(new Set());
  const velYRef = useRef(0);
  const onGroundRef = useRef(true);
  const lastSpaceTapRef = useRef(0);
  const smoothEyeYRef = useRef(1.62);
  const lastPromptKeyRef = useRef('');
  const lastLockedRef = useRef(false);
  const lastFlyingRef = useRef(false);
  const activeInteractionRef = useRef<InteractableTarget | null>(null);
  const standingPosRef = useRef<{ x: number; z: number } | null>(null);
  const lastInteractTriggerRef = useRef(interactTriggerRef.current);
  const draggingRef = useRef(false);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);

  // Spawn on open floor inside room facing room center (avoiding beds/wardrobes)
  useEffect(() => {
    const startX = metrics.isClosed ? metrics.centerX : 0;
    const startZ = metrics.isClosed ? Math.min(metrics.maxZ - 0.65, metrics.centerZ + Math.min(1.0, metrics.depthM * 0.28)) : 0;
    const toCenterYaw = Math.atan2(metrics.centerX - startX, metrics.centerZ - 0.4 - startZ);
    playerRef.current = {
      x: startX,
      y: 0,
      z: startZ,
      yaw: Number.isFinite(toCenterYaw) ? toCenterYaw : Math.PI,
      pitch: -0.06,
      pose: 'idle',
      speed: 0,
      isFlying: false,
    };
    velYRef.current = 0;
    onGroundRef.current = true;
    smoothEyeYRef.current = 1.62;
    activeInteractionRef.current = null;
    standingPosRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.id]);

  const toggleInteract = useCallback(() => {
    const p = playerRef.current;
    if (activeInteractionRef.current) {
      // Stand back up cleanly
      const restore = standingPosRef.current;
      activeInteractionRef.current = null;
      if (restore) {
        p.x = restore.x;
        p.z = restore.z;
      }
      p.y = 0;
      p.pose = 'idle';
      velYRef.current = 0;
      onGroundRef.current = true;
      standingPosRef.current = null;
      return;
    }

    const target = findNearestInteractable(scene, p.x, p.z, 2.2);
    if (!target) return;
    standingPosRef.current = { x: p.x, z: p.z };
    activeInteractionRef.current = target;
    p.x = target.anchorX;
    p.y = target.anchorY;
    p.z = target.anchorZ;
    p.yaw = target.yaw;
    p.pitch = target.action === 'lie' ? 0.52 : -0.04;
    p.pose = target.action;
    p.speed = 0;
    p.isFlying = false;
    velYRef.current = 0;
  }, [playerRef, scene]);

  // Input listeners: WASD, Space jump/double-tap fly, Shift sprint, C/Ctrl crouch, E sit/lie, V/F5 perspective
  useEffect(() => {
    const canvas = gl.domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        const now = performance.now();
        if (activeInteractionRef.current) {
          toggleInteract();
          return;
        }
        // Double-tap Space toggles creative fly (Minecraft!)
        if (now - lastSpaceTapRef.current < 290) {
          playerRef.current.isFlying = !playerRef.current.isFlying;
          velYRef.current = 0;
          lastSpaceTapRef.current = 0;
        } else {
          lastSpaceTapRef.current = now;
          if (!playerRef.current.isFlying && onGroundRef.current) {
            velYRef.current = 4.6;
            onGroundRef.current = false;
          }
        }
      }

      if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        toggleInteract();
      }

      if (e.code === 'KeyF' && !e.repeat) {
        playerRef.current.isFlying = !playerRef.current.isFlying;
        velYRef.current = 0;
      }

      if ((e.code === 'KeyV' || e.code === 'F5') && !e.repeat) {
        e.preventDefault();
        if (onPerspectiveChange) {
          const order: CameraPerspective[] = ['first', 'third-back', 'third-front'];
          const next = order[(order.indexOf(perspective) + 1) % order.length];
          onPerspectiveChange(next);
        }
      }

      keysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onMouseMove = (e: MouseEvent) => {
      const sens = 0.0024;
      if (document.pointerLockElement === canvas) {
        playerRef.current.yaw -= e.movementX * sens;
        playerRef.current.pitch = THREE.MathUtils.clamp(playerRef.current.pitch - e.movementY * sens, -1.32, 1.32);
      } else if (draggingRef.current) {
        const dx = e.clientX - lastMouseRef.current.x;
        const dy = e.clientY - lastMouseRef.current.y;
        lastMouseRef.current = { x: e.clientX, y: e.clientY };
        playerRef.current.yaw -= dx * 0.005;
        playerRef.current.pitch = THREE.MathUtils.clamp(playerRef.current.pitch - dy * 0.005, -1.32, 1.32);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      draggingRef.current = true;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
    };

    const onClick = () => {
      if (document.pointerLockElement !== canvas) {
        try {
          canvas.requestPointerLock?.();
        } catch {
          // drag-look fallback stays active
        }
      }
    };

    const onMouseUp = () => {
      draggingRef.current = false;
    };

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      if (locked !== lastLockedRef.current) {
        lastLockedRef.current = locked;
        onStatusChange(locked, playerRef.current.isFlying);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('click', onClick);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('click', onClick);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      keysRef.current.clear();
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }
    };
  }, [gl.domElement, onPerspectiveChange, onStatusChange, perspective, playerRef, toggleInteract]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const p = playerRef.current;
    const keys = keysRef.current;

    // External button trigger (e.g., clicking prompt pill)
    if (interactTriggerRef.current !== lastInteractTriggerRef.current) {
      lastInteractTriggerRef.current = interactTriggerRef.current;
      toggleInteract();
    }

    const forwardX = Math.sin(p.yaw);
    const forwardZ = Math.cos(p.yaw);
    const rightX = -Math.cos(p.yaw);
    const rightZ = Math.sin(p.yaw);

    let moveF = 0;
    let moveR = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;

    // Moving forward/back automatically stands up from sitting/lying
    if (activeInteractionRef.current && (moveF !== 0 || moveR !== 0)) {
      toggleInteract();
    }

    const isCrouching = !activeInteractionRef.current && (keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight'));
    const isSprinting = !isCrouching && !activeInteractionRef.current && (keys.has('ShiftLeft') || keys.has('ShiftRight')) && moveF > 0;

    let targetFov = 68;
    if (!activeInteractionRef.current) {
      const moveLen = Math.hypot(moveF, moveR);
      if (moveLen > 0) {
        moveF /= moveLen;
        moveR /= moveLen;
      }
      const speed = isCrouching ? 1.55 : isSprinting ? 4.8 : p.isFlying ? 3.8 : 2.9;
      p.speed = moveLen * speed;
      targetFov = isSprinting ? 76 : isCrouching ? 64 : 68;

      const dx = (forwardX * moveF + rightX * moveR) * speed * dt;
      const dz = (forwardZ * moveF + rightZ * moveR) * speed * dt;
      if (dx !== 0 || dz !== 0) {
        const resolved = resolveWalkCollision(scene, p.x, p.z, p.x + dx, p.z + dz, 0.28);
        p.x = resolved.x;
        p.z = resolved.z;
      }

      if (p.isFlying) {
        let vy = 0;
        if (keys.has('Space')) vy += 2.6;
        if (keys.has('KeyC') || keys.has('ShiftLeft') || keys.has('ControlLeft')) vy -= 2.6;
        p.y = Math.max(0, Math.min(scene.ceilingHeight + 2.5, p.y + vy * dt));
        onGroundRef.current = p.y <= 0.001;
      } else {
        velYRef.current -= 13.5 * dt;
        p.y += velYRef.current * dt;
        if (p.y <= 0) {
          p.y = 0;
          velYRef.current = 0;
          onGroundRef.current = true;
        }
      }

      // Determine avatar animation pose
      if (!onGroundRef.current) p.pose = 'jump';
      else if (isCrouching) p.pose = 'crouch';
      else if (moveLen > 0) p.pose = 'walk';
      else p.pose = 'idle';
    }

    // Smooth eye height interpolation
    const desiredEyeOffset = getEyeOffsetY(p.pose);
    smoothEyeYRef.current = THREE.MathUtils.lerp(smoothEyeYRef.current, desiredEyeOffset, Math.min(1, dt * 11));
    const eyeY = p.y + smoothEyeYRef.current;

    // Smooth FOV sprint boost
    if (camera instanceof THREE.PerspectiveCamera) {
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 8));
        camera.updateProjectionMatrix();
      }
    }

    // Position camera based on perspective (1P / 3P Back / 3P Front)
    const cosP = Math.cos(p.pitch);
    const lookX = Math.sin(p.yaw) * cosP;
    const lookY = Math.sin(p.pitch);
    const lookZ = Math.cos(p.yaw) * cosP;

    if (perspective === 'first') {
      camera.position.set(p.x, eyeY, p.z);
      camera.lookAt(p.x + lookX, eyeY + lookY, p.z + lookZ);
    } else if (p.pose === 'lie') {
      // Elevated side-front showcase angle so the full avatar lying on the bed is visible without clipping the headboard/wall
      const sideX = rightX * 1.45;
      const sideZ = rightZ * 1.45;
      let camX = p.x + forwardX * 1.25 + sideX;
      let camZ = p.z + forwardZ * 1.25 + sideZ;
      let camY = Math.min(scene.ceilingHeight - 0.18, p.y + 1.35);
      if (metrics.isClosed && metrics.widthM > 0) {
        const margin = 0.24;
        camX = THREE.MathUtils.clamp(camX, metrics.minX + margin, metrics.maxX - margin);
        camZ = THREE.MathUtils.clamp(camZ, metrics.minZ + margin, metrics.maxZ - margin);
      }
      camera.position.set(camX, camY, camZ);
      camera.lookAt(p.x, p.y + 0.15, p.z);
    } else {
      const sign = perspective === 'third-back' ? -1 : 1;
      const dist = 2.65;
      const focusY = p.pose === 'sit' ? p.y + 0.35 : p.pose === 'crouch' ? p.y + 0.85 : p.y + 1.08;
      let camX = p.x + lookX * dist * sign;
      let camZ = p.z + lookZ * dist * sign;
      let camY = Math.max(0.55, Math.min(scene.ceilingHeight - 0.16, focusY + (perspective === 'third-back' ? 0.65 : 0.32) - lookY * dist * sign * 0.45));
      // Soft clamp inside room walls so camera never clips outside the room
      if (metrics.isClosed && metrics.widthM > 0) {
        const margin = 0.24;
        camX = THREE.MathUtils.clamp(camX, metrics.minX + margin, metrics.maxX - margin);
        camZ = THREE.MathUtils.clamp(camZ, metrics.minZ + margin, metrics.maxZ - margin);
      }
      camera.position.set(camX, camY, camZ);
      camera.lookAt(p.x, focusY, p.z);
    }

    // Emit interactable prompt updates only when changed
    const nearest = activeInteractionRef.current ? null : findNearestInteractable(scene, p.x, p.z, 2.2);
    const activeState = activeInteractionRef.current?.action ?? null;
    const activeLabel = activeInteractionRef.current?.item.label ?? null;
    const promptKey = `${nearest?.item.id ?? ''}:${activeState ?? ''}:${p.isFlying}`;
    if (promptKey !== lastPromptKeyRef.current) {
      lastPromptKeyRef.current = promptKey;
      onPromptChange(nearest, activeState, activeLabel);
    }
    if (p.isFlying !== lastFlyingRef.current) {
      lastFlyingRef.current = p.isFlying;
      onStatusChange(lastLockedRef.current, p.isFlying);
    }
  });

  return null;
}

function OrbitCameraController({
  tourOn = false,
  onTourStop,
}: {
  tourOn?: boolean;
  onTourStop?: () => void;
}) {
  const scene = useRoomStore((s) => s.scene);
  const cameraTarget = useRoomStore((s) => s.cameraTarget);
  const setCameraTarget = useRoomStore((s) => s.setCameraTarget);
  const { camera, size } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const phaseRef = useRef(0);

  useEffect(() => {
    if (!cameraTarget && !tourOn) {
      const aspect = size.height > 0 ? size.width / size.height : 1;
      const narrowBoost = aspect < 1 ? Math.min(2.6, 1.18 / Math.max(0.36, aspect)) : 1.05;
      const baseSpan = Math.max(4.8, Math.hypot(metrics.widthM, metrics.depthM));
      const dist = baseSpan * 1.1 * narrowBoost;
      camera.position.set(metrics.centerX + dist * 0.48, dist * 0.86, metrics.centerZ + dist * 0.68);
      if (controlsRef.current) {
        controlsRef.current.target.set(metrics.centerX, scene.ceilingHeight * 0.22, metrics.centerZ);
        controlsRef.current.update();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.id, size.width, size.height]);

  useEffect(() => {
    if (!cameraTarget) return;
    if (cameraTarget.position) camera.position.set(...cameraTarget.position);
    if (cameraTarget.lookAt && controlsRef.current) {
      controlsRef.current.target.set(...cameraTarget.lookAt);
      controlsRef.current.update();
    }
    setCameraTarget(null);
  }, [camera, cameraTarget, setCameraTarget]);

  useFrame((_, delta) => {
    if (!tourOn || !controlsRef.current) return;
    const dt = Math.min(0.05, delta);
    phaseRef.current = (phaseRef.current + dt / 48) % 1;
    const a = phaseRef.current * Math.PI * 2;
    const hw = Math.max(1.2, metrics.widthM / 2);
    const hd = Math.max(1.2, metrics.depthM / 2);
    const span = Math.max(3.8, Math.hypot(hw, hd));
    // Smooth figure-8 sweep: high dollhouse orbit -> low interior glide -> back up
    const insideBlend = Math.pow(Math.max(0, Math.sin(phaseRef.current * Math.PI * 2 - Math.PI / 2)), 1.6);
    const r = THREE.MathUtils.lerp(span * 1.38, Math.min(hw, hd) * 0.72, insideBlend);
    const y = THREE.MathUtils.lerp(Math.max(3.8, scene.ceilingHeight * 1.55), 1.62, insideBlend);
    const tx = metrics.centerX + Math.sin(a * 2) * hw * 0.16;
    const tz = metrics.centerZ + Math.cos(a * 2) * hd * 0.16;
    const ty = THREE.MathUtils.lerp(scene.ceilingHeight * 0.28, 1.05, insideBlend);
    camera.position.lerp(new THREE.Vector3(metrics.centerX + Math.sin(a) * r, y, metrics.centerZ + Math.cos(a) * r), Math.min(1, dt * 3.5));
    controlsRef.current.target.lerp(new THREE.Vector3(tx, ty, tz), Math.min(1, dt * 3.5));
    controlsRef.current.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI / 2 - 0.02}
      minDistance={0.8}
      maxDistance={28}
      onStart={() => {
        if (tourOn && onTourStop) onTourStop();
      }}
    />
  );
}

const DYN_SKY_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DYN_SKY_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSkyDay;
  uniform sampler2D uSkyDusk;
  uniform sampler2D uSkyNight;
  uniform vec3 uWeights;
  uniform float uDim;
  varying vec2 vUv;
  void main() {
    vec3 d = texture2D(uSkyDay, vUv).rgb;
    vec3 s = texture2D(uSkyDusk, vUv).rgb;
    vec3 n = texture2D(uSkyNight, vUv).rgb;
    float wSum = max(0.0001, uWeights.x + uWeights.y + uWeights.z);
    vec3 col = ((d * uWeights.x + s * uWeights.y + n * uWeights.z) / wSum) * uDim;
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;

function computeAtmosphere(hourRaw: number, rainOn: boolean) {
  const h = ((hourRaw % 24) + 24) % 24;
  let dayW = 0;
  let duskW = 0;
  let nightW = 0;
  if (h < 5.2) nightW = 1;
  else if (h < 8.0) {
    const t = (h - 5.2) / 2.8;
    nightW = 1 - t;
    duskW = Math.sin(t * Math.PI) * 0.65;
    dayW = t;
  } else if (h < 15.8) dayW = 1;
  else if (h < 19.2) {
    const t = (h - 15.8) / 3.4;
    dayW = 1 - t;
    duskW = Math.sin(t * Math.PI) * 0.95;
    nightW = Math.max(0, t - 0.35) / 0.65;
  } else if (h < 21.0) {
    const t = (h - 19.2) / 1.8;
    duskW = (1 - t) * 0.7;
    nightW = t;
  } else nightW = 1;

  const s = Math.max(0.0001, dayW + duskW + nightW);
  dayW /= s;
  duskW /= s;
  nightW /= s;

  const sunAngle = ((h - 6) / 12) * Math.PI;
  const sunElev = Math.max(0.15, Math.sin(sunAngle));
  const sunPos: [number, number, number] = [
    Math.cos(sunAngle) * 9,
    sunElev * 10 + 1.5,
    6.5,
  ];
  const sunCol = new THREE.Color('#fff9ee')
    .lerp(new THREE.Color('#ffad6b'), Math.min(1, duskW * 1.4))
    .lerp(new THREE.Color('#8ab8ff'), nightW);
  const bg = new THREE.Color('#dce5ee')
    .lerp(new THREE.Color('#2c2f44'), duskW * 0.85)
    .lerp(new THREE.Color('#0c1322'), nightW);
  if (rainOn) bg.lerp(new THREE.Color('#303d4c'), 0.45);

  const hemiIntensity = (dayW * 0.98 + duskW * 0.56 + nightW * 0.24) * (rainOn ? 0.78 : 1.0);
  const sunIntensity = (dayW * 1.45 + duskW * 0.75 + nightW * 0.16) * (rainOn ? 0.55 : 1.0);
  const mood: 'day' | 'evening' | 'night' = nightW > 0.55 ? 'night' : duskW > 0.28 ? 'evening' : 'day';

  return { dayW, duskW, nightW, sunPos, sunColor: `#${sunCol.getHexString()}`, bgColor: `#${bg.getHexString()}`, hemiIntensity, sunIntensity, mood };
}

function ExteriorSkyline({
  centerX,
  centerZ,
  radius,
  weights,
  dim,
}: {
  centerX: number;
  centerZ: number;
  radius: number;
  weights: [number, number, number];
  dim: number;
}) {
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const textures = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const load = (url: string) => {
      const t = loader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.repeat.set(5, 1);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return {
      day: load('/immersive/grand-hall/city_skyline_day.jpg'),
      dusk: load('/immersive/grand-hall/city_skyline_dusk.jpg'),
      night: load('/immersive/grand-hall/city_skyline_night.jpg'),
    };
  }, []);

  useEffect(() => () => {
    textures.day.dispose();
    textures.dusk.dispose();
    textures.night.dispose();
  }, [textures]);

  useFrame(() => {
    if (!matRef.current) return;
    matRef.current.uniforms.uWeights.value.set(weights[0], weights[1], weights[2]);
    matRef.current.uniforms.uDim.value = dim;
  });

  return (
    <mesh position={[centerX, 2.2, centerZ]}>
      <cylinderGeometry args={[radius, radius, 14, 64, 1, true]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={DYN_SKY_VERT}
        fragmentShader={DYN_SKY_FRAG}
        side={THREE.BackSide}
        depthWrite={false}
        uniforms={{
          uSkyDay: { value: textures.day },
          uSkyDusk: { value: textures.dusk },
          uSkyNight: { value: textures.night },
          uWeights: { value: new THREE.Vector3(...weights) },
          uDim: { value: dim },
        }}
      />
    </mesh>
  );
}

function ExteriorRain({
  active,
  centerX,
  centerZ,
  widthM,
  depthM,
}: {
  active: boolean;
  centerX: number;
  centerZ: number;
  widthM: number;
  depthM: number;
}) {
  const geo = useMemo(() => {
    const count = 420;
    const pos = new Float32Array(count * 6);
    const padX = widthM / 2 + 1.2;
    const padZ = depthM / 2 + 1.2;
    for (let i = 0; i < count; i++) {
      const side = i % 4;
      let rx = centerX;
      let rz = centerZ;
      if (side === 0) { rx = centerX + (Math.random() - 0.5) * (widthM + 6); rz = centerZ - padZ - Math.random() * 2.5; }
      else if (side === 1) { rx = centerX + (Math.random() - 0.5) * (widthM + 6); rz = centerZ + padZ + Math.random() * 2.5; }
      else if (side === 2) { rx = centerX - padX - Math.random() * 2.5; rz = centerZ + (Math.random() - 0.5) * (depthM + 6); }
      else { rx = centerX + padX + Math.random() * 2.5; rz = centerZ + (Math.random() - 0.5) * (depthM + 6); }
      const ry = Math.random() * 6.5;
      const idx = i * 6;
      pos[idx] = rx; pos[idx + 1] = ry; pos[idx + 2] = rz;
      pos[idx + 3] = rx; pos[idx + 4] = ry - 0.48; pos[idx + 5] = rz;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, [centerX, centerZ, widthM, depthM]);

  useEffect(() => () => geo.dispose(), [geo]);

  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(0.05, delta);
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 6) {
      arr[i + 1] -= dt * 11.5;
      arr[i + 4] -= dt * 11.5;
      if (arr[i + 1] < 0) {
        const ry = 5.8 + Math.random() * 1.4;
        arr[i + 1] = ry;
        arr[i + 4] = ry - 0.48;
      }
    }
    attr.needsUpdate = true;
  });

  if (!active) return null;
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial color="#b9d5f4" transparent opacity={0.45} />
    </lineSegments>
  );
}

function PreviewBridgeRegistrar() {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    registerPreviewCapturer(async () => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    });
    return () => registerPreviewCapturer(null);
  }, [gl, scene, camera]);
  return null;
}

export function Viewport3D({
  mode,
  perspective = 'first',
  onPerspectiveChange,
  hourOverride,
  rainOn = false,
  tourOn = false,
  onTourStop,
  showSkyline = false,
  hideHud = false,
  onItemClick,
}: {
  mode: 'orbit' | 'walk';
  perspective?: CameraPerspective;
  onPerspectiveChange?: (p: CameraPerspective) => void;
  hourOverride?: number;
  rainOn?: boolean;
  tourOn?: boolean;
  onTourStop?: () => void;
  showSkyline?: boolean;
  hideHud?: boolean;
  onItemClick?: (itemId: string) => void;
}) {
  const scene = useRoomStore((s) => s.scene);
  const selected = useRoomStore((s) => s.selected);
  const showCeiling = useRoomStore((s) => s.showCeiling);
  const showDimensions3D = useRoomStore((s) => s.showDimensions3D);
  const setSelected = useRoomStore((s) => s.setSelected);
  const setShowCeiling = useRoomStore((s) => s.setShowCeiling);
  const setShowDimensions3D = useRoomStore((s) => s.setShowDimensions3D);
  const applyOp = useRoomStore((s) => s.applyOp);

  const mood = scene.lightingMood ?? 'day';
  const atmo = useMemo(() => {
    if (hourOverride !== undefined) return computeAtmosphere(hourOverride, rainOn);
    return {
      dayW: mood === 'day' ? 1 : 0,
      duskW: mood === 'evening' ? 1 : 0,
      nightW: mood === 'night' ? 1 : 0,
      sunPos: [6, 10, 7] as [number, number, number],
      bgColor: mood === 'night' ? '#0f172a' : mood === 'evening' ? '#2c2f3f' : '#dbe3eb',
      hemiIntensity: mood === 'night' ? 0.22 : mood === 'evening' ? 0.45 : 0.92,
      sunIntensity: mood === 'night' ? 0.14 : mood === 'evening' ? 0.55 : 1.35,
      sunColor: mood === 'night' ? '#93c5fd' : mood === 'evening' ? '#ffbe7d' : '#ffffff',
      mood,
    };
  }, [hourOverride, rainOn, mood]);
  const { bgColor, hemiIntensity, sunIntensity, sunColor, sunPos } = atmo;

  const playerRef = useRef<PlayerSnapshot>({
    x: 0,
    y: 0,
    z: 0,
    yaw: Math.PI,
    pitch: 0,
    pose: 'idle',
    speed: 0,
    isFlying: false,
  });
  const interactTriggerRef = useRef(0);

  const [prompt, setPrompt] = useState<InteractableTarget | null>(null);
  const [activePoseState, setActivePoseState] = useState<'sit' | 'lie' | null>(null);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [isFlying, setIsFlying] = useState(false);

  const handlePromptChange = useCallback(
    (nextPrompt: InteractableTarget | null, nextState: 'sit' | 'lie' | null, nextLabel: string | null) => {
      setPrompt(nextPrompt);
      setActivePoseState(nextState);
      setActiveLabel(nextLabel);
    },
    []
  );

  const handleStatusChange = useCallback((_locked: boolean, flying: boolean) => {
    setIsFlying(flying);
  }, []);

  const wallGeoms = useMemo(() => getAllWallGeometries(scene), [scene]);
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-gradient-to-b from-[#cfdce9] via-[#e4eaf0] to-[#dce2e8]">
      {/* Top-left HUD */}
      {!hideHud && (
      <div
        className="pointer-events-auto absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 overflow-x-auto whitespace-nowrap rounded-lg border border-white/25 px-2 py-1 text-[11px] shadow-sm backdrop-blur"
        style={{ backgroundColor: 'rgba(15, 23, 42, 0.84)', color: '#f1f5f9' }}
      >
        <span className="font-semibold">
          {mode === 'walk'
            ? perspective === 'first'
              ? '1P Walk'
              : perspective === 'third-back'
                ? '3P Back'
                : '3P Front'
            : '3D Orbit'}
        </span>
        {mode === 'walk' && isFlying && (
          <span className="rounded bg-indigo-500/40 px-1.5 py-0.5 text-[10px] font-medium text-indigo-100">
            Fly
          </span>
        )}
        <span style={{ color: '#64748b' }}>|</span>
        <button
          type="button"
          onClick={() => setShowCeiling(!showCeiling)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 transition"
          style={{
            backgroundColor: showCeiling ? 'rgba(99, 102, 241, 0.35)' : 'transparent',
            color: showCeiling ? '#e0e7ff' : '#e2e8f0',
            border: 'none',
            cursor: 'pointer',
          }}
          title="Toggle ceiling"
        >
          {showCeiling ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
          Ceiling
        </button>
        <button
          type="button"
          onClick={() => setShowDimensions3D(!showDimensions3D)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 transition"
          style={{
            backgroundColor: showDimensions3D ? 'rgba(99, 102, 241, 0.35)' : 'transparent',
            color: showDimensions3D ? '#e0e7ff' : '#e2e8f0',
            border: 'none',
            cursor: 'pointer',
          }}
          title="Toggle 3D dimension badge"
        >
          <Ruler className="h-3 w-3" />
          Size
        </button>
        <span style={{ color: '#64748b' }}>|</span>
        {(['day', 'evening', 'night'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => applyOp({ type: 'set_meta', lightingMood: m }, { recordHistory: false })}
            className="rounded px-1.5 py-0.5 capitalize transition"
            style={{
              backgroundColor: mood === m ? 'rgba(255, 255, 255, 0.2)' : 'transparent',
              color: mood === m ? '#ffffff' : '#cbd5e1',
              border: 'none',
              cursor: 'pointer',
            }}
            title={`Set lighting to ${m}`}
          >
            {m === 'evening' ? 'Eve' : m}
          </button>
        ))}
      </div>
      )}

      {/* Subtle Minecraft-style center crosshair in First-Person */}
      {mode === 'walk' && perspective === 'first' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 select-none font-mono text-base font-light text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
        >
          +
        </div>
      )}

      {/* Contextual Sit / Lie Down prompt */}
      {mode === 'walk' && (prompt || activePoseState) && (
        <button
          type="button"
          onClick={() => {
            interactTriggerRef.current += 1;
          }}
          className="pointer-events-auto absolute bottom-14 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 px-4 py-1.5 text-xs font-medium shadow-lg backdrop-blur transition hover:opacity-95"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)', color: '#f8fafc' }}
        >
          <kbd className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]">E</kbd>
          <span>
            {activePoseState
              ? `Stand up (${activePoseState === 'lie' ? 'lying on' : 'sitting on'} ${activeLabel ?? 'furniture'})`
              : prompt?.label}
          </span>
        </button>
      )}

      {/* Bottom-left live size badge */}
      {showDimensions3D && metrics.widthM > 0 && (
        <div
          className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-md border border-white/20 px-2.5 py-1 font-mono text-[10px] backdrop-blur"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.82)', color: '#f8fafc' }}
        >
          {formatDimensions3D(metrics.widthM, metrics.depthM, metrics.heightM, scene.units)}
          {metrics.areaSqM > 0 && ` · ${formatArea(metrics.areaSqM, scene.units)}`}
        </div>
      )}

      {/* Compact Minecraft controls hint */}
      {mode === 'walk' && !hideHud && (
        <div
          className="pointer-events-none absolute bottom-3 right-3 z-10 hidden items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1 text-[10px] backdrop-blur sm:flex"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.78)', color: '#e2e8f0' }}
        >
          <span>WASD move · Space jump (2× fly) · Shift sprint · C crouch · E sit/lie · V camera</span>
        </div>
      )}

      <Canvas
        shadows="soft"
        dpr={[1, 2]}
        camera={{ fov: mode === 'walk' ? 68 : 44, near: 0.08, far: 140 }}
        gl={{
          preserveDrawingBuffer: true,
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: atmo.mood === 'night' ? 0.92 : atmo.mood === 'evening' ? 1.02 : 1.04,
        }}
        onPointerMissed={() => mode === 'orbit' && setSelected(null)}
      >
        <color attach="background" args={[bgColor]} />
        {/* Real physical IBL reflections for herringbone parquet, walnut, brass, glass & TV screens! */}
        <Environment resolution={128} frames={1} environmentIntensity={atmo.mood === 'night' ? 0.25 : atmo.mood === 'evening' ? 0.48 : 0.68}>
          <Lightformer form="rect" intensity={2.2} position={[0, 8, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[14, 14, 1]} color="#eef4ff" />
          <Lightformer form="rect" intensity={1.8} position={[8, 3, 6]} rotation={[0, -Math.PI / 3, 0]} scale={[8, 5, 1]} color="#fff1dc" />
          <Lightformer form="rect" intensity={1.1} position={[-8, 3, -5]} rotation={[0, Math.PI / 4, 0]} scale={[8, 5, 1]} color="#c4d9f5" />
          <Lightformer form="ring" intensity={0.7} position={[0, -4, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[16, 16, 1]} color="#7a6452" />
        </Environment>
        {showSkyline && (
          <ExteriorSkyline
            centerX={metrics.centerX}
            centerZ={metrics.centerZ}
            radius={Math.max(16, Math.hypot(metrics.widthM, metrics.depthM) * 2.1)}
            weights={[atmo.dayW, atmo.duskW, atmo.nightW]}
            dim={rainOn ? 0.72 : 1.0}
          />
        )}
        <ExteriorRain
          active={rainOn}
          centerX={metrics.centerX}
          centerZ={metrics.centerZ}
          widthM={metrics.widthM}
          depthM={metrics.depthM}
        />
        <hemisphereLight args={[atmo.mood === 'night' ? '#334155' : '#f8fafc', '#c8bcae', hemiIntensity]} />
        <directionalLight
          position={sunPos}
          intensity={sunIntensity}
          color={sunColor}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-12}
          shadow-camera-right={12}
          shadow-camera-top={12}
          shadow-camera-bottom={-12}
          shadow-bias={-0.0004}
        />
        <directionalLight position={[-5, 6, -4]} intensity={atmo.mood === 'night' ? 0.08 : 0.42} color="#fff7ed" />
        <RoomLights3D lights={scene.lights ?? []} ceilingHeight={scene.ceilingHeight} mood={atmo.mood} />

        {/* Subtle exterior reference ground grid */}
        {!showSkyline && (
          <gridHelper args={[24, 24, '#cbd5e1', '#e2e8f0']} position={[0, -0.015, 0]} />
        )}

        <FloorAndCeiling forceHideCeiling={tourOn} />

        {wallGeoms.map((geom) => {
          const wallOpenings = scene.openings.filter((o) => o.wallId === geom.wall.id);
          return (
            <WallMesh
              key={geom.wall.id}
              geom={geom}
              openings={wallOpenings}
              selected={mode === 'orbit' && selected?.kind === 'wall' && selected.id === geom.wall.id}
              onSelect={() => mode === 'orbit' && setSelected({ kind: 'wall', id: geom.wall.id })}
              onSelectOpening={(id) => mode === 'orbit' && setSelected({ kind: 'opening', id })}
              selectedOpeningId={mode === 'orbit' && selected?.kind === 'opening' ? selected.id : null}
            />
          );
        })}

        {scene.items.map((item) => (
          <FurnitureModel
            key={item.id}
            item={item}
            selected={!onItemClick && mode === 'orbit' && selected?.kind === 'item' && selected.id === item.id}
            onSelect={() => {
              if (onItemClick) onItemClick(item.id);
              else if (mode === 'orbit') setSelected({ kind: 'item', id: item.id });
            }}
          />
        ))}

        {mode === 'walk' && (
          <PlayerAvatar playerRef={playerRef} visible={perspective !== 'first'} />
        )}

        <ContactShadows position={[metrics.centerX, 0.005, metrics.centerZ]} opacity={0.28} scale={14} blur={2} far={4} />
        {mode === 'walk' && !tourOn ? (
          <MinecraftWalkController
            perspective={perspective}
            onPerspectiveChange={onPerspectiveChange}
            onPromptChange={handlePromptChange}
            onStatusChange={handleStatusChange}
            interactTriggerRef={interactTriggerRef}
            playerRef={playerRef}
          />
        ) : (
          <OrbitCameraController tourOn={tourOn} onTourStop={onTourStop} />
        )}
        <PreviewBridgeRegistrar />
      </Canvas>
    </div>
  );
}
