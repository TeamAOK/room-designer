import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import { getInteractionAnchor } from '../scene/avatar';
import { buildExportSceneGraph, type BuildSceneGraphOptions, type SceneGraphStats } from '../scene/buildSceneGraph';
import { computeRoomMetrics } from '../scene/geometry';
import type { RoomScene } from '../scene/schema';

export type VrExportFormat = 'glb' | 'gltf' | 'usdz' | 'obj' | 'vr-html' | 'manifest';

export function sceneSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'room';
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function buildVrManifest(scene: RoomScene) {
  const metrics = computeRoomMetrics(scene);
  const spawnX = metrics.isClosed ? metrics.centerX : 0;
  const spawnZ = metrics.isClosed ? Math.min(metrics.maxZ - 0.7, metrics.centerZ + Math.min(1.0, metrics.depthM * 0.25)) : 0;
  const interactables = scene.items
    .map((item) => getInteractionAnchor(item))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .map((a) => ({
      itemId: a.item.id,
      label: a.item.label,
      action: a.action,
      position: [Number(a.anchorX.toFixed(3)), Number(a.anchorY.toFixed(3)), Number(a.anchorZ.toFixed(3))],
      yawRad: Number(a.yaw.toFixed(4)),
    }));

  return {
    format: 'room-designer-vr-v1',
    exportedAt: new Date().toISOString(),
    coordinateSystem: {
      units: 'meters',
      handedness: 'right-handed',
      upAxis: 'Y',
      floorY: 0,
    },
    room: {
      id: scene.id,
      name: scene.name,
      category: scene.category,
      widthM: metrics.widthM,
      depthM: metrics.depthM,
      heightM: metrics.heightM,
      areaSqM: metrics.areaSqM,
      perimeterM: metrics.perimeterM,
      isClosed: metrics.isClosed,
    },
    lightingMood: scene.lightingMood ?? 'day',
    spawnPoint: {
      position: [Number(spawnX.toFixed(3)), 1.62, Number(spawnZ.toFixed(3))],
      lookAt: [Number(metrics.centerX.toFixed(3)), 1.45, Number(metrics.centerZ.toFixed(3))],
    },
    teleportBounds: {
      minX: Number((metrics.minX + 0.35).toFixed(3)),
      maxX: Number((metrics.maxX - 0.35).toFixed(3)),
      minZ: Number((metrics.minZ + 0.35).toFixed(3)),
      maxZ: Number((metrics.maxZ - 0.35).toFixed(3)),
    },
    lights: scene.lights ?? [],
    interactables,
    openings: scene.openings,
    items: scene.items.map((item) => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      position: [item.x, item.elevation, item.z],
      size: [item.width, item.height, item.depth],
      rotationY: item.rotation,
      modelUrl: item.modelUrl ?? null,
    })),
  };
}

export interface ExportResult {
  filename: string;
  byteLength: number;
  stats?: SceneGraphStats;
}

export async function exportGlbBuffer(
  scene: RoomScene,
  options: BuildSceneGraphOptions = {}
): Promise<{ buffer: ArrayBuffer; stats: SceneGraphStats }> {
  const { root, stats } = await buildExportSceneGraph(scene, options);
  const exporter = new GLTFExporter();
  const result = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (res) => resolve(res as ArrayBuffer),
      (err) => reject(err),
      { binary: true, includeCustomExtensions: true }
    );
  });
  return { buffer: result, stats };
}

export async function exportRoom(
  scene: RoomScene,
  format: VrExportFormat,
  options: BuildSceneGraphOptions = {}
): Promise<ExportResult> {
  const slug = sceneSlug(scene.name);

  if (format === 'manifest') {
    const manifest = buildVrManifest(scene);
    const json = JSON.stringify(manifest, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const filename = `${slug}.vr-manifest.json`;
    triggerDownload(blob, filename);
    return { filename, byteLength: blob.size };
  }

  if (format === 'glb') {
    const { buffer, stats } = await exportGlbBuffer(scene, options);
    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    const filename = `${slug}.glb`;
    triggerDownload(blob, filename);
    return { filename, byteLength: blob.size, stats };
  }

  if (format === 'gltf') {
    const { root, stats } = await buildExportSceneGraph(scene, options);
    const exporter = new GLTFExporter();
    const jsonObj = await new Promise<Record<string, unknown>>((resolve, reject) => {
      exporter.parse(
        root,
        (res) => resolve(res as Record<string, unknown>),
        (err) => reject(err),
        { binary: false, includeCustomExtensions: true }
      );
    });
    const text = JSON.stringify(jsonObj, null, 2);
    const blob = new Blob([text], { type: 'model/gltf+json' });
    const filename = `${slug}.gltf`;
    triggerDownload(blob, filename);
    return { filename, byteLength: blob.size, stats };
  }

  if (format === 'usdz') {
    // Note: USDZExporter expects meshes/materials only (strips punctual lights cleanly)
    const { root, stats } = await buildExportSceneGraph(scene, { ...options, includeLights: false });
    const exporter = new USDZExporter();
    const arrayBuf = await exporter.parseAsync(root);
    const copy = new Uint8Array(arrayBuf.byteLength);
    copy.set(arrayBuf);
    const blob = new Blob([copy], { type: 'model/vnd.usdz+zip' });
    const filename = `${slug}.usdz`;
    triggerDownload(blob, filename);
    return { filename, byteLength: blob.size, stats };
  }

  if (format === 'obj') {
    const { root, stats } = await buildExportSceneGraph(scene, { ...options, includeLights: false });
    const exporter = new OBJExporter();
    const text = exporter.parse(root);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const filename = `${slug}.obj`;
    triggerDownload(blob, filename);
    return { filename, byteLength: blob.size, stats };
  }

  // Standalone WebXR interactive VR HTML bundle (single file with embedded GLB!)
  const { buffer, stats } = await exportGlbBuffer(scene, options);
  const b64 = arrayBufferToBase64(buffer);
  const manifest = buildVrManifest(scene);
  const html = buildStandaloneVrHtmlDocument(scene.name, b64, manifest);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const filename = `${slug}-vr.html`;
  triggerDownload(blob, filename);
  return { filename, byteLength: blob.size, stats };
}

function buildStandaloneVrHtmlDocument(
  title: string,
  glbBase64: string,
  manifest: ReturnType<typeof buildVrManifest>
): string {
  const safeTitle = title.replace(/[<>&"']/g, '');
  const bg = manifest.lightingMood === 'night' ? '#0f172a' : manifest.lightingMood === 'evening' ? '#2c2f3f' : '#dbe3eb';
  const hemi = manifest.lightingMood === 'night' ? 0.35 : manifest.lightingMood === 'evening' ? 0.55 : 1.05;
  const sun = manifest.lightingMood === 'night' ? 0.2 : manifest.lightingMood === 'evening' ? 0.6 : 1.25;
  const [sx, sy, sz] = manifest.spawnPoint.position;
  const [lx, , lz] = manifest.spawnPoint.lookAt;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — VR Walkthrough</title>
  <style>
    html, body { margin: 0; height: 100%; overflow: hidden; background: ${bg}; font-family: system-ui, -apple-system, sans-serif; }
    #hud { position: fixed; left: 16px; top: 16px; z-index: 10; background: rgba(15,23,42,.8); color: #f8fafc; padding: 10px 14px; border-radius: 10px; font-size: 13px; backdrop-filter: blur(6px); }
    #hud strong { display: block; font-size: 14px; margin-bottom: 2px; }
    #hud small { color: #cbd5e1; font-family: ui-monospace, monospace; font-size: 11px; }
    #hint { position: fixed; left: 16px; bottom: 16px; z-index: 10; background: rgba(15,23,42,.72); color: #e2e8f0; padding: 6px 10px; border-radius: 8px; font-size: 11px; }
  </style>
  <script type="importmap">
    {
      "imports": {
        "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
        "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <div id="hud">
    <strong>${safeTitle}</strong>
    <small>${manifest.room.widthM}m × ${manifest.room.depthM}m × ${manifest.room.heightM}m · ${manifest.room.areaSqM.toFixed(1)} m²</small>
  </div>
  <div id="hint">Drag to look · WASD / Arrows to walk · Space to jump · Click "Enter VR" on headset</div>
  <script type="module">
    import * as THREE from 'three';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
    import { VRButton } from 'three/addons/webxr/VRButton.js';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('${bg}');

    const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.05, 100);
    const rig = new THREE.Group();
    rig.position.set(${sx}, 0, ${sz});
    camera.position.set(0, ${sy}, 0);
    let yaw = Math.atan2(${lx - sx}, ${lz - sz});
    let pitch = -0.05;
    rig.add(camera);
    scene.add(rig);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(innerWidth, innerHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.xr.enabled = true;
    document.body.appendChild(renderer.domElement);
    document.body.appendChild(VRButton.createButton(renderer));

    scene.add(new THREE.HemisphereLight(0xf8fafc, 0xc8bcae, ${hemi}));
    const dir = new THREE.DirectionalLight(0xffffff, ${sun});
    dir.position.set(6, 10, 7);
    dir.castShadow = true;
    scene.add(dir);

    const b64 = "${glbBase64}";
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    new GLTFLoader().parse(bin.buffer, '', (gltf) => {
      scene.add(gltf.scene);
    }, (err) => console.error(err));

    let dragging = false, lx = 0, ly = 0;
    renderer.domElement.addEventListener('pointerdown', e => { dragging = true; lx = e.clientX; ly = e.clientY; });
    addEventListener('pointerup', () => { dragging = false; });
    addEventListener('pointermove', e => {
      if (!dragging || renderer.xr.isPresenting) return;
      yaw -= (e.clientX - lx) * 0.004;
      pitch = Math.max(-1.25, Math.min(1.25, pitch - (e.clientY - ly) * 0.004));
      lx = e.clientX; ly = e.clientY;
    });

    const keys = new Set();
    addEventListener('keydown', e => keys.add(e.code));
    addEventListener('keyup', e => keys.delete(e.code));
    addEventListener('resize', () => {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
    });

    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const clock = new THREE.Clock();

    renderer.setAnimationLoop(() => {
      const dt = Math.min(0.05, clock.getDelta());
      if (!renderer.xr.isPresenting) {
        const cp = Math.cos(pitch);
        camera.lookAt(rig.position.x + Math.sin(yaw) * cp, ${sy} + Math.sin(pitch), rig.position.z + Math.cos(yaw) * cp);
      }
      const speed = (keys.has('ShiftLeft') ? 4.2 : 2.5) * dt;
      camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq()) fwd.normalize();
      right.crossVectors(fwd, THREE.Object3D.DEFAULT_UP).normalize();
      if (keys.has('KeyW') || keys.has('ArrowUp')) rig.position.addScaledVector(fwd, speed);
      if (keys.has('KeyS') || keys.has('ArrowDown')) rig.position.addScaledVector(fwd, -speed);
      if (keys.has('KeyD') || keys.has('ArrowRight')) rig.position.addScaledVector(right, speed);
      if (keys.has('KeyA') || keys.has('ArrowLeft')) rig.position.addScaledVector(right, -speed);
      renderer.render(scene, camera);
    });
  </script>
</body>
</html>`;
}
