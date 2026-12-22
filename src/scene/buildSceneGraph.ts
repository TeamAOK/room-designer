import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getFinish } from './catalog';
import { computeRoomMetrics, getAllWallGeometries } from './geometry';
import type { Opening, RoomItem, RoomScene } from './schema';

export interface BuildSceneGraphOptions {
  includeCeiling?: boolean;
  includeLights?: boolean;
  includeExternalModels?: boolean;
}

export interface SceneGraphStats {
  wallCount: number;
  openingCount: number;
  itemCount: number;
  glbModelCount: number;
  lightCount: number;
  meshCount: number;
}

/**
 * Watertight wall ExtrudeGeometry: doors are notched along y=0 and windows
 * are punched as interior Path holes (identical to Viewport3D).
 */
export function buildWallExtrusionGeometry(
  length: number,
  height: number,
  thickness: number,
  openings: Opening[]
): THREE.ExtrudeGeometry {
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

function makeBox(
  w: number,
  h: number,
  d: number,
  color: string,
  pos: [number, number, number],
  opts?: { roughness?: number; metalness?: number; opacity?: number; emissive?: string; emissiveIntensity?: number; name?: string }
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: opts?.roughness ?? 0.65,
    metalness: opts?.metalness ?? 0.02,
    ...(opts?.opacity !== undefined && opts.opacity < 1 ? { transparent: true, opacity: opts.opacity } : {}),
    ...(opts?.emissive ? { emissive: opts.emissive, emissiveIntensity: opts.emissiveIntensity ?? 1 } : {}),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...pos);
  if (opts?.name) mesh.name = opts.name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildParametricItemGroup(item: RoomItem): THREE.Group {
  const g = new THREE.Group();
  g.name = `Item_${item.id}`;
  g.position.set(item.x, item.elevation, item.z);
  g.rotation.set(0, item.rotation, 0);

  const finish = getFinish(item.finishId);
  const { width: w, depth: d, height: h } = item;
  const col = finish.color;
  const r = finish.roughness;
  const m = finish.metalness;

  switch (item.kind) {
    case 'wardrobe_hinged': {
      g.add(makeBox(w, h, d, col, [0, h / 2, 0], { roughness: r, metalness: m }));
      g.add(makeBox(w - 0.02, 0.08, d - 0.04, '#2f353d', [0, 0.04, 0], { roughness: 0.7 }));
      const doors = Math.max(2, Math.round(w / 0.48));
      for (let idx = 0; idx < doors; idx++) {
        const doorW = w / doors;
        const cx = -w / 2 + doorW * (idx + 0.5);
        if (idx > 0) {
          g.add(makeBox(0.008, h - 0.1, 0.008, '#334155', [-w / 2 + doorW * idx, h / 2 + 0.02, d / 2 + 0.004]));
        }
        g.add(makeBox(0.016, 0.24, 0.02, '#1e293b', [cx + (idx % 2 === 0 ? doorW * 0.34 : -doorW * 0.34), 1.08, d / 2 + 0.018], { metalness: 0.8, roughness: 0.28 }));
      }
      break;
    }
    case 'wardrobe_sliding':
      g.add(makeBox(w, h, d - 0.04, col, [0, h / 2, -0.02], { roughness: r }));
      g.add(makeBox(w * 0.495, h - 0.08, 0.03, col, [-w * 0.245, h / 2 + 0.02, d / 2 - 0.025], { roughness: r }));
      g.add(makeBox(w * 0.495, h - 0.08, 0.03, '#dce2e8', [w * 0.245, h / 2 + 0.02, d / 2 - 0.005], { roughness: 0.18, metalness: 0.45 }));
      g.add(makeBox(w, 0.04, 0.06, '#1e293b', [0, h - 0.02, d / 2 - 0.01], { metalness: 0.7, roughness: 0.35 }));
      break;
    case 'wardrobe_corner':
      g.add(makeBox(w, h, d / 2, col, [0, h / 2, -d / 4], { roughness: r }));
      g.add(makeBox(w / 2, h, d / 2, col, [-w / 4, h / 2, d / 4], { roughness: r }));
      g.add(makeBox(0.018, 0.22, 0.02, '#1e293b', [w * 0.02, 1.08, 0.02], { metalness: 0.8, roughness: 0.28 }));
      break;
    case 'bed':
      g.add(makeBox(w, 0.28, d, col, [0, 0.14, 0], { roughness: 0.9 }));
      g.add(makeBox(w + 0.04, h, 0.12, col, [0, h / 2, -d / 2 + 0.06], { roughness: 0.92 }));
      g.add(makeBox(w - 0.08, 0.22, d - 0.18, '#f4f2ee', [0, 0.37, 0.04], { roughness: 0.95 }));
      g.add(makeBox(w - 0.04, 0.16, d * 0.62, '#c9c2b8', [0, 0.42, 0.28], { roughness: 0.96 }));
      g.add(makeBox(w * 0.38, 0.11, 0.42, '#ffffff', [-w * 0.23, 0.53, -d * 0.29], { roughness: 0.96 }));
      g.add(makeBox(w * 0.38, 0.11, 0.42, '#ffffff', [w * 0.23, 0.53, -d * 0.29], { roughness: 0.96 }));
      break;
    case 'nightstand':
      g.add(makeBox(w, h, d, col, [0, h / 2, 0], { roughness: r }));
      g.add(makeBox(w * 0.88, h * 0.35, 0.015, col, [0, h * 0.7, d / 2 + 0.008], { roughness: 0.5 }));
      g.add(makeBox(0.1, 0.016, 0.02, '#1f2937', [0, h * 0.7, d / 2 + 0.024], { metalness: 0.8, roughness: 0.3 }));
      break;
    case 'sofa':
      g.add(makeBox(w, 0.36, d - 0.08, col, [0, 0.24, 0.04], { roughness: 0.92 }));
      g.add(makeBox(w, h - 0.3, 0.22, col, [0, 0.56, -d / 2 + 0.12], { roughness: 0.94 }));
      g.add(makeBox(0.2, 0.56, d, col, [-w / 2 + 0.1, 0.42, 0], { roughness: 0.92 }));
      g.add(makeBox(0.2, 0.56, d, col, [w / 2 - 0.1, 0.42, 0], { roughness: 0.92 }));
      break;
    case 'coffee_table':
      g.add(makeBox(w, 0.05, d, col, [0, h - 0.025, 0], { roughness: r }));
      for (const [lx, lz] of [[-w / 2 + 0.06, -d / 2 + 0.06], [w / 2 - 0.06, -d / 2 + 0.06], [-w / 2 + 0.06, d / 2 - 0.06], [w / 2 - 0.06, d / 2 - 0.06]]) {
        g.add(makeBox(0.045, h - 0.05, 0.045, '#1f2937', [lx, (h - 0.05) / 2, lz], { metalness: 0.6, roughness: 0.4 }));
      }
      break;
    case 'rug':
      g.add(makeBox(w, h, d, col, [0, h / 2 + 0.002, 0], { roughness: 0.98 }));
      break;
    case 'desk':
      g.add(makeBox(w, 0.04, d, col, [0, h - 0.02, 0], { roughness: r }));
      for (const [lx, lz] of [[-w / 2 + 0.05, -d / 2 + 0.05], [w / 2 - 0.05, -d / 2 + 0.05], [-w / 2 + 0.05, d / 2 - 0.05], [w / 2 - 0.05, d / 2 - 0.05]]) {
        g.add(makeBox(0.04, h - 0.04, 0.04, '#272c33', [lx, (h - 0.04) / 2, lz], { metalness: 0.55, roughness: 0.4 }));
      }
      break;
    case 'chair':
      g.add(makeBox(w * 0.88, 0.08, d * 0.84, col, [0, 0.44, 0], { roughness: 0.9 }));
      g.add(makeBox(w * 0.84, 0.38, 0.08, col, [0, 0.66, -d * 0.36], { roughness: 0.9 }));
      for (const [lx, lz] of [[-w * 0.34, -d * 0.3], [w * 0.34, -d * 0.3], [-w * 0.34, d * 0.3], [w * 0.34, d * 0.3]]) {
        g.add(makeBox(0.035, 0.42, 0.035, '#272c33', [lx, 0.21, lz], { metalness: 0.5, roughness: 0.45 }));
      }
      break;
    case 'tv':
      g.add(makeBox(w, h, 0.045, '#111827', [0, h / 2, 0], { roughness: 0.35, metalness: 0.65 }));
      g.add(makeBox(w - 0.04, h - 0.04, 0.008, '#0b1220', [0, h / 2, 0.024], { roughness: 0.14, metalness: 0.35, emissive: '#0e1b30', emissiveIntensity: 0.45 }));
      if (item.elevation < 0.7) {
        g.add(makeBox(0.04, 0.03, 0.18, '#1f2937', [-w * 0.32, 0.015, 0.04], { metalness: 0.7, roughness: 0.3 }));
        g.add(makeBox(0.04, 0.03, 0.18, '#1f2937', [w * 0.32, 0.015, 0.04], { metalness: 0.7, roughness: 0.3 }));
      }
      break;
    case 'tv_console':
      g.add(makeBox(w, h - 0.1, d, col, [0, h / 2 + 0.05, 0], { roughness: r }));
      g.add(makeBox(w - 0.06, h - 0.16, 0.01, '#3d2d20', [0, h / 2 + 0.05, d / 2 + 0.006], { roughness: 0.6 }));
      g.add(makeBox(0.04, 0.12, d - 0.1, '#1f2937', [-w * 0.42, 0.06, 0], { metalness: 0.7, roughness: 0.35 }));
      g.add(makeBox(0.04, 0.12, d - 0.1, '#1f2937', [w * 0.42, 0.06, 0], { metalness: 0.7, roughness: 0.35 }));
      break;
    default:
      g.add(makeBox(w, h, d, col, [0, h / 2, 0], { roughness: r, metalness: m }));
  }

  return g;
}

async function loadNormalizedGlb(item: RoomItem, loader: GLTFLoader): Promise<THREE.Group | null> {
  if (!item.modelUrl) return null;
  try {
    const gltf = await loader.loadAsync(item.modelUrl);
    const clone = gltf.scene.clone(true);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const sx = item.width / (size.x > 0.001 ? size.x : 1);
    const sy = item.height / (size.y > 0.001 ? size.y : 1);
    const sz = item.depth / (size.z > 0.001 ? size.z : 1);
    clone.scale.set(sx, sy, sz);
    clone.position.set(-center.x * sx, -box.min.y * sy, -center.z * sz);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    const wrapper = new THREE.Group();
    wrapper.name = `Model_${item.id}`;
    wrapper.position.set(item.x, item.elevation, item.z);
    wrapper.rotation.set(0, item.rotation, 0);
    wrapper.add(clone);
    return wrapper;
  } catch {
    return null;
  }
}

/**
 * Constructs a clean, self-contained, VR-ready Three.js scene graph
 * (right-handed Y-up, 1 unit = 1 meter, floor at y = 0) with zero editor UI artifacts.
 */
export async function buildExportSceneGraph(
  scene: RoomScene,
  options: BuildSceneGraphOptions = {}
): Promise<{ root: THREE.Group; stats: SceneGraphStats }> {
  const includeCeiling = options.includeCeiling ?? true;
  const includeLights = options.includeLights ?? true;
  const includeExternalModels = options.includeExternalModels ?? true;

  const root = new THREE.Group();
  root.name = `Room_${scene.name.replace(/[^a-zA-Z0-9]+/g, '_')}`;

  const metrics = computeRoomMetrics(scene);
  const wallGeoms = getAllWallGeometries(scene);

  // Floor & Ceiling
  if (metrics.isClosed && metrics.polygon.length >= 3) {
    const shape = new THREE.Shape();
    metrics.polygon.forEach((p, i) => {
      if (i === 0) shape.moveTo(p.x, -p.z);
      else shape.lineTo(p.x, -p.z);
    });
    shape.closePath();

    const floorFinish = getFinish(scene.floorFinishId, 'floor-oak');
    const floorGeo = new THREE.ShapeGeometry(shape);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.computeVertexNormals();
    const floorMesh = new THREE.Mesh(
      floorGeo,
      new THREE.MeshStandardMaterial({
        color: floorFinish.color,
        roughness: floorFinish.roughness,
        metalness: floorFinish.metalness,
      })
    );
    floorMesh.name = 'Room_Floor';
    floorMesh.receiveShadow = true;
    root.add(floorMesh);

    if (includeCeiling) {
      const ceilFinish = getFinish(scene.ceilingFinishId, 'wall-crisp-white');
      const ceilGeo = floorGeo.clone();
      const ceilMesh = new THREE.Mesh(
        ceilGeo,
        new THREE.MeshStandardMaterial({
          color: ceilFinish.color,
          roughness: 0.95,
          side: THREE.DoubleSide,
        })
      );
      ceilMesh.name = 'Room_Ceiling';
      ceilMesh.position.set(0, scene.ceilingHeight, 0);
      ceilMesh.rotation.set(Math.PI, 0, 0);
      root.add(ceilMesh);
    }
  }

  // Walls & Openings
  const wallsGroup = new THREE.Group();
  wallsGroup.name = 'Room_Walls';
  const openingsGroup = new THREE.Group();
  openingsGroup.name = 'Room_Openings';

  for (const geom of wallGeoms) {
    const wallOpenings = scene.openings.filter((o) => o.wallId === geom.wall.id);
    const finish = getFinish(geom.wall.finishId, 'wall-warm-white');

    const wGroup = new THREE.Group();
    wGroup.name = `Wall_${geom.wall.id}`;
    wGroup.position.set(geom.start.x, 0, geom.start.z);
    wGroup.rotation.set(0, -geom.angle, 0);

    const wallGeo = buildWallExtrusionGeometry(geom.length, geom.wall.height, geom.wall.thickness, wallOpenings);
    const wallMesh = new THREE.Mesh(
      wallGeo,
      new THREE.MeshStandardMaterial({ color: finish.color, roughness: finish.roughness, metalness: finish.metalness })
    );
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    wGroup.add(wallMesh);
    // Baseboard trim
    wGroup.add(makeBox(geom.length, 0.09, geom.wall.thickness + 0.012, '#e5e2dc', [geom.length / 2, 0.045, 0], { roughness: 0.65 }));
    wallsGroup.add(wGroup);

    // Openings in world transform matching parent wall
    const oAnchor = new THREE.Group();
    oAnchor.position.set(geom.start.x, 0, geom.start.z);
    oAnchor.rotation.set(0, -geom.angle, 0);

    for (const op of wallOpenings) {
      const frameFinish = getFinish(op.finishId, op.type === 'door' ? 'opening-oak' : 'opening-white');
      const ft = 0.055;
      const t = geom.wall.thickness;
      const opG = new THREE.Group();
      opG.name = `${op.type === 'door' ? 'Door' : 'Window'}_${op.id}`;

      if (op.type === 'window') {
        opG.position.set(op.offset, op.sillHeight, 0);
        opG.add(makeBox(op.width - ft, op.height - ft, 0.025, '#cfe7ff', [0, op.height / 2, 0], { roughness: 0.08, opacity: 0.34 }));
        opG.add(makeBox(op.width, ft, t + 0.02, frameFinish.color, [0, op.height - ft / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(op.width + 0.06, ft, t + 0.07, frameFinish.color, [0, ft / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(ft, op.height, t + 0.02, frameFinish.color, [-op.width / 2 + ft / 2, op.height / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(ft, op.height, t + 0.02, frameFinish.color, [op.width / 2 - ft / 2, op.height / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(0.035, op.height - ft, 0.04, frameFinish.color, [0, op.height / 2, 0], { roughness: frameFinish.roughness }));
      } else {
        opG.position.set(op.offset, 0, 0);
        opG.add(makeBox(op.width, ft, t + 0.025, frameFinish.color, [0, op.height - ft / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(ft, op.height, t + 0.025, frameFinish.color, [-op.width / 2 + ft / 2, op.height / 2, 0], { roughness: frameFinish.roughness }));
        opG.add(makeBox(ft, op.height, t + 0.025, frameFinish.color, [op.width / 2 - ft / 2, op.height / 2, 0], { roughness: frameFinish.roughness }));
        if (op.swing === 'sliding') {
          opG.add(makeBox(op.width * 0.5, op.height - 0.06, 0.04, '#dbeafe', [-op.width * 0.22, op.height / 2, 0], { roughness: 0.12, opacity: 0.45 }));
        } else {
          const isRight = Boolean(op.swing?.includes('right'));
          const leafGroup = new THREE.Group();
          leafGroup.position.set(isRight ? op.width / 2 - ft : -op.width / 2 + ft, 0, 0);
          leafGroup.rotation.set(0, isRight ? -0.35 : 0.35, 0);
          leafGroup.add(makeBox(op.width - ft * 2, op.height - ft, 0.045, frameFinish.color, [isRight ? -(op.width - ft * 2) / 2 : (op.width - ft * 2) / 2, (op.height - ft) / 2, 0], { roughness: 0.55 }));
          leafGroup.add(makeBox(0.1, 0.025, 0.045, '#1f2937', [isRight ? -(op.width - 0.18) : op.width - 0.18, 0.98, 0.04], { metalness: 0.8, roughness: 0.25 }));
          opG.add(leafGroup);
        }
      }
      oAnchor.add(opG);
    }
    if (oAnchor.children.length > 0) openingsGroup.add(oAnchor);
  }
  root.add(wallsGroup);
  if (openingsGroup.children.length > 0) root.add(openingsGroup);

  // Furniture & bundled/imported GLB models
  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = 'Room_Furniture';
  const loader = new GLTFLoader();
  let glbModelCount = 0;

  for (const item of scene.items) {
    if (item.kind === 'custom_model' && item.modelUrl && includeExternalModels) {
      const loaded = await loadNormalizedGlb(item, loader);
      if (loaded) {
        glbModelCount += 1;
        furnitureGroup.add(loaded);
        continue;
      }
    }
    furnitureGroup.add(buildParametricItemGroup(item));
  }
  root.add(furnitureGroup);

  // Lights (real fixtures + punctual lights for KHR_lights_punctual in glTF)
  const lightsGroup = new THREE.Group();
  lightsGroup.name = 'Room_Lights';
  let lightCount = 0;
  if (includeLights) {
    const mood = scene.lightingMood ?? 'day';
    const moodBoost = mood === 'night' ? 3.2 : mood === 'evening' ? 2.1 : 1.0;

    for (const light of scene.lights ?? []) {
      const lGroup = new THREE.Group();
      lGroup.name = `Light_${light.id}`;
      lGroup.position.set(light.x, light.height, light.z);
      const cordLen = Math.max(0.15, scene.ceilingHeight - light.height);

      if (light.kind === 'ceiling_pendant') {
        const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 18), new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.65, roughness: 0.4 }));
        canopy.position.set(0, cordLen, 0);
        const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, cordLen, 10), new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.5 }));
        cord.position.set(0, cordLen / 2, 0);
        const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.25, 0.17, 24), new THREE.MeshStandardMaterial({ color: '#c8a65a', metalness: 0.82, roughness: 0.28 }));
        dome.position.set(0, 0.08, 0);
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 14, 14),
          new THREE.MeshStandardMaterial({ color: light.enabled ? light.color : '#cbd5e1', emissive: light.enabled ? light.color : '#000000', emissiveIntensity: light.enabled ? 1.8 : 0 })
        );
        bulb.position.set(0, -0.01, 0);
        lGroup.add(canopy, cord, dome, bulb);
      } else if (light.kind === 'wall_sconce') {
        const sconce = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, 0.22, 16),
          new THREE.MeshStandardMaterial({ color: light.enabled ? light.color : '#94a3b8', emissive: light.enabled ? light.color : '#000000', emissiveIntensity: light.enabled ? 1.5 : 0 })
        );
        lGroup.add(sconce);
      }

      if (light.enabled) {
        const pt = new THREE.PointLight(light.color, light.intensity * moodBoost, light.distance, 1.4);
        pt.name = `PointLight_${light.id}`;
        lGroup.add(pt);
        lightCount += 1;
      }
      lightsGroup.add(lGroup);
    }
    if (lightsGroup.children.length > 0) root.add(lightsGroup);
  }

  let meshCount = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshCount += 1;
  });

  return {
    root,
    stats: {
      wallCount: scene.walls.length,
      openingCount: scene.openings.length,
      itemCount: scene.items.length,
      glbModelCount,
      lightCount,
      meshCount,
    },
  };
}
