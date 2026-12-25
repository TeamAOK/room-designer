import { BlendFunction, BloomEffect, EffectComposer, EffectPass, NoiseEffect, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { GradeEffect } from './grade';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RoomItem, RoomScene } from '../scene/schema';
import { kitIdFor } from './kit';
import { disposeTextures, makeDepthMaterial, makeFx, patchMaterial, setAnisotropy, shellMaterial, slotMaterial, type FxUniforms, type ReflectionUniforms } from './materials';

type V3 = [number, number, number];
interface LightDef { type: 'spot' | 'area'; p: V3; dir: V3; angle?: number; k: number; penumbra?: number; shadow?: boolean; w?: number; h?: number }
interface PropDef { model: string; x: number; y: number; z: number; rot?: number; w?: number; d?: number; h?: number; wall?: number; art?: number; group?: string; cord?: number }
export interface RoomManifest {
  slug: string; name: string; category: string; height: number; bounds: [number, number, number, number]; poly: Array<[number, number]>; floorFinishId: string;
  walls: Array<{ i: number; n: V3; p: V3; L: number; color: string }>;
  windows: Array<{ c: V3; n: V3; d: V3; w: number; h: number; wall: number }>;
  suns: { sunAm?: V3; sunPm?: V3 };
  lightmaps: Record<string, { url: string; max: number }>;
  lights: Record<string, LightDef[]>;
  fixtures: PropDef[]; props: PropDef[];
}
export type TourMode = 'orbit' | 'walk' | 'tour' | 'focus';
export interface LampState { on: boolean; level: number }
export interface TourStop { itemId: string | null; index: number; total: number }
export interface TourEvents {
  onProgress?: (f: number) => void;
  onMode?: (m: TourMode) => void;
  onHover?: (itemId: string | null) => void;
  onSelect?: (itemId: string | null) => void;
  onStop?: (s: TourStop) => void;
  onSwap?: (busy: boolean) => void;
  onTick?: () => void;
  onQuality?: (q: 'high' | 'fast') => void;
}

interface Piece {
  item: RoomItem; kit: string; group: THREE.Group; fx: FxUniforms; mats: THREE.MeshStandardMaterial[]; decal: THREE.Mesh | null;
  probe: Probe; emissive: Array<{ m: THREE.MeshStandardMaterial; slot: string }>; lampGroup: string | null; wall: number;
}
interface Probe { pos: THREE.Vector3; rt: THREE.WebGLRenderTarget | null; exposure: number; mats: THREE.MeshStandardMaterial[]; dead?: boolean }
interface DayKey { h: number; sky: V3; skyI: number; am: number; pm: number; sunC: V3; view: [number, number, number, number]; viewI: number; key: number; bg: V3; bg2: V3 }

const KIT = '/tour/kit/';
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const LAMP_COLOR: Record<string, V3> = { ceiling: [1, 0.74, 0.46], floor: [1, 0.68, 0.38], bedside: [1, 0.66, 0.36], accent: [1, 0.78, 0.54], tv: [0.62, 0.78, 1] };
const LAMP_POWER: Record<string, number> = { ceiling: 7, floor: 6.5, bedside: 7, accent: 5, tv: 0.55 };
export const LAMP_LABEL: Record<string, string> = { ceiling: 'Ceiling pendant', floor: 'Floor lamp', bedside: 'Bedside lamps', accent: 'Accent lights', tv: 'Television' };
// view = weights of the four sky photographs: morning, noon, sunset, night
const DAY: DayKey[] = [
  { h: 0, sky: [0.3, 0.42, 0.85], skyI: 0.05, am: 0, pm: 0, sunC: [1, 1, 1], view: [0, 0, 0, 1], viewI: 0.006, key: 0.42, bg: [0.02, 0.026, 0.045], bg2: [0.055, 0.06, 0.095] },
  { h: 5.2, sky: [0.3, 0.42, 0.85], skyI: 0.05, am: 0, pm: 0, sunC: [1, 1, 1], view: [0, 0, 0, 1], viewI: 0.006, key: 0.42, bg: [0.02, 0.026, 0.045], bg2: [0.055, 0.06, 0.095] },
  { h: 7.6, sky: [0.9, 0.95, 1], skyI: 0.9, am: 4.2, pm: 0, sunC: [1, 0.84, 0.62], view: [1, 0, 0, 0], viewI: 0.62, key: 0.27, bg: [0.3, 0.28, 0.25], bg2: [0.56, 0.5, 0.43] },
  { h: 12, sky: [0.93, 0.97, 1], skyI: 1.4, am: 5, pm: 0, sunC: [1, 0.93, 0.82], view: [0.2, 0.8, 0, 0], viewI: 0.95, key: 0.31, bg: [0.34, 0.34, 0.33], bg2: [0.6, 0.58, 0.55] },
  { h: 15.4, sky: [0.94, 0.95, 1], skyI: 1.0, am: 0, pm: 0.8, sunC: [1, 0.86, 0.66], view: [0, 0.9, 0.1, 0], viewI: 0.95, key: 0.33, bg: [0.3, 0.27, 0.24], bg2: [0.55, 0.47, 0.39] },
  { h: 17.6, sky: [0.8, 0.72, 0.8], skyI: 0.42, am: 0, pm: 5.6, sunC: [1, 0.6, 0.3], view: [0, 0, 1, 0], viewI: 1.0, key: 0.44, bg: [0.075, 0.05, 0.042], bg2: [0.24, 0.145, 0.1] },
  { h: 19, sky: [0.62, 0.56, 0.78], skyI: 0.22, am: 0, pm: 2.6, sunC: [1, 0.42, 0.17], view: [0, 0, 1, 0], viewI: 0.5, key: 0.42, bg: [0.1, 0.07, 0.08], bg2: [0.28, 0.17, 0.15] },
  { h: 20.6, sky: [0.34, 0.42, 0.8], skyI: 0.1, am: 0, pm: 0, sunC: [1, 0.4, 0.2], view: [0, 0, 0.45, 0.55], viewI: 0.06, key: 0.42, bg: [0.03, 0.032, 0.055], bg2: [0.09, 0.08, 0.12] },
  { h: 24, sky: [0.3, 0.42, 0.85], skyI: 0.05, am: 0, pm: 0, sunC: [1, 1, 1], view: [0, 0, 0, 1], viewI: 0.006, key: 0.42, bg: [0.02, 0.026, 0.045], bg2: [0.055, 0.06, 0.095] },
];

/** Renders the scene mirrored in a plane. Used for the polished floor and for mirror doors. */
class PlanarReflection {
  cam = new THREE.PerspectiveCamera(); rt: THREE.WebGLRenderTarget;
  uniforms: ReflectionUniforms = { tRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 } };
  constructor(mips: boolean) {
    this.rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.uniforms.tRefl.value = this.rt.texture;
  }
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, point: THREE.Vector3, normal: THREE.Vector3, hide: THREE.Object3D[]) {
    const eye = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld), view = point.clone().sub(eye);
    if (view.dot(normal) > 0) { this.uniforms.uReflOn.value = 0; return; }
    const v = this.cam; view.reflect(normal).negate().add(point);
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorld), look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(eye);
    const target = point.clone().sub(look).reflect(normal).negate().add(point);
    v.position.copy(view); v.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal); v.lookAt(target); v.near = cam.near; v.far = cam.far; v.updateMatrixWorld(); v.projectionMatrix.copy(cam.projectionMatrix);
    this.uniforms.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(v.matrixWorldInverse), c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), p = v.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + p[8]) / p[0], (Math.sign(c.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]); c.multiplyScalar(2 / c.dot(q)); p[2] = c.x; p[6] = c.y; p[10] = c.z + 1 - 0.002; p[14] = c.w;
    const vis = hide.map((o) => o.visible); hide.forEach((o) => { o.visible = false; });
    this.uniforms.uReflOn.value = 0; const old = r.getRenderTarget(); r.setRenderTarget(this.rt); r.clear(); r.render(scene, v); r.setRenderTarget(old);
    hide.forEach((o, i) => { o.visible = vis[i]; }); this.uniforms.uReflOn.value = 1;
  }
}

export class TourEngine {
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.05, 260);
  mode: TourMode = 'orbit';
  hour = 17.6;
  lamps: Record<string, LampState> = {};
  busy = false;
  room!: RoomManifest;

  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private composer: EffectComposer; private ao: N8AOPostPass; private bloom: BloomEffect;
  private gltf = new GLTFLoader(); private texLoader = new THREE.TextureLoader(); private kitCache = new Map<string, Promise<THREE.Group>>(); private kitTex = new Map<string, THREE.Texture>();
  private raf = 0; private last = 0; private time = 0; private disposed = false; private resizeObs: ResizeObserver;
  private shell = new THREE.Group(); private pieces = new Map<string, Piece>(); private dressing: Piece[] = []; private floorMesh: THREE.Mesh | null = null; private hitboxes: THREE.Mesh[] = [];
  private wallFx: FxUniforms[] = []; private ceilFx = makeFx(); private floorFx = makeFx();
  private mixer!: { rt: THREE.WebGLRenderTarget; mat: THREE.ShaderMaterial; scene: THREE.Scene; cam: THREE.OrthographicCamera; names: string[]; mean: Record<string, number> };
  private sun = new THREE.DirectionalLight(); private spots: Array<{ l: THREE.SpotLight; k: number; group: string }> = []; private sky!: THREE.Mesh; private skyU!: Record<string, THREE.IUniform>; private shafts: THREE.Mesh | null = null; private dust!: THREE.Points; private sparks!: THREE.Points; private sparkData: Array<{ v: THREE.Vector3; life: number }> = []; private sparkNext = 0;
  private floorRefl = new PlanarReflection(true); private mirrorRefl = new PlanarReflection(false); private mirror: { p: THREE.Vector3; n: THREE.Vector3; mesh: THREE.Mesh } | null = null; private noReflect: THREE.Object3D[] = [];
  private pmrem: THREE.PMREMGenerator; private cube: THREE.CubeCamera; private shellProbe: Probe = { pos: new THREE.Vector3(), rt: null, exposure: 1, mats: [] }; private probeQueue: Probe[] = [];
  private exposure = 1; private lampNow: Record<string, number> = {}; private lightKey = ''; private shadowDirty = 3; private tvTex: THREE.Texture | null = null;
  private quality: 'high' | 'fast' = 'high'; private frames = 0; private fpsT = 0; private slow = 0;
  // camera rig
  private orb = { t: new THREE.Vector3(), az: 0.7, el: 0.72, r: 10, gaz: 0.7, gel: 0.72, gr: 10 }; private eye = { p: new THREE.Vector3(), yaw: 0, pit: 0, gy: 0, gp: 0, fov: 62, vx: 0, vz: 0, to: null as THREE.Vector3 | null };
  private flight: { t: number; d: number; p0: THREE.Vector3; q0: THREE.Quaternion; f0: number; p1: THREE.Vector3; q1: THREE.Quaternion; f1: number; lift: number; done?: () => void } | null = null;
  private dolly: { p: THREE.Vector3; look: THREE.Vector3; side: THREE.Vector3; t: number } | null = null; private tour: { stops: Array<string | null>; i: number; t: number; hold: number; paused: boolean } | null = null;
  private keys = new Set<string>(); private ptr = { down: false, x: 0, y: 0, moved: 0, id: -1 }; private touches = new Map<number, [number, number]>(); private pinch = 0; private selected: string | null = null; private hovered: string | null = null; private cleanup: Array<() => void> = [];

  constructor(private host: HTMLElement, private ev: TourEvents = {}) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false }));
    r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.SRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false; r.info.autoReset = true; setAnisotropy(r.capabilities.getMaxAnisotropy());
    r.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none'; host.appendChild(r.domElement);
    this.pmrem = new THREE.PMREMGenerator(r); this.cube = new THREE.CubeCamera(0.06, 120, new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType })); this.cube.layers.set(1); this.cube.children.forEach((c) => c.layers.set(1));
    this.scene.add(this.shell);
    this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new N8AOPostPass(this.scene, this.camera, 2, 2); Object.assign(this.ao.configuration, { aoRadius: 0.55, distanceFalloff: 0.6, intensity: 2.6, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 8, halfRes: true, depthAwareUpsampling: true, gammaCorrection: false, transparencyAware: false, screenSpaceRadius: false }); this.composer.addPass(this.ao);
    this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.9, luminanceSmoothing: 0.6, intensity: 0.34, radius: 0.72 });
    const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false }); noise.blendMode.opacity.value = 0.022;
    this.composer.addPass(new EffectPass(this.camera, this.bloom, new ToneMappingEffect({ mode: ToneMappingMode.AGX }), new GradeEffect(0.42, 0.16), new VignetteEffect({ offset: 0.24, darkness: 0.52 }), noise));
    this.composer.addPass(new EffectPass(this.camera, new SMAAEffect()));
    this.resizeObs = new ResizeObserver(() => this.resize()); this.resizeObs.observe(host); this.bindInput(); this.buildSky(); this.buildParticles();
  }

  /* ------------------------------------------------ loading */
  async load(slug: string, scene: RoomScene) {
    const base = `/tour/rooms/${slug}/`; const res = await fetch(`${base}room.json`);
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error('not-prepared');
    this.room = (await res.json()) as RoomManifest; const M = this.room; const [x0, z0, x1, z1] = M.bounds; let done = 0;
    const ids = [...new Set([...scene.items.map(kitIdFor).filter((k): k is string => Boolean(k)), ...M.props.map((p) => p.model), ...M.fixtures.map((p) => p.model)])]; const total = ids.length + Object.keys(M.lightmaps).length + 1; const tick = () => this.ev.onProgress?.(++done / total);
    const [shell, maps] = await Promise.all([this.gltf.loadAsync(`${base}shell.glb`).then((g) => (tick(), g.scene)), Promise.all(Object.entries(M.lightmaps).map(async ([k, m]) => { const t = await this.texLoader.loadAsync(base + m.url); t.flipY = false; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace; tick(); return [k, t] as const; })), Promise.all(ids.map((k) => this.kit(k).then(tick)))]);
    if (this.disposed) return;
    this.buildMixer(Object.fromEntries(maps)); this.buildShell(shell); this.buildLights();
    M.props.forEach((p) => this.dress(p)); M.fixtures.forEach((p) => this.dress(p)); scene.items.forEach((i) => { const p = this.makePiece(i); if (p) this.addPiece(p); });
    for (const g of Object.keys(M.lights)) { this.lamps[g] = { on: g !== 'accent', level: 1 }; this.lampNow[g] = 0; }
    this.shellProbe.pos.set((x0 + x1) / 2, 1.35, (z0 + z1) / 2);
    const o = this.orb; o.t.set((x0 + x1) / 2, 0.55, (z0 + z1) / 2); o.gr = o.r = Math.hypot(x1 - x0, z1 - z0) * 1.62 + 1.2; const w = M.windows[0]; if (w) { o.gaz = Math.atan2(w.n[0], w.n[2]) + 0.62; } o.az = o.gaz - 0.9; o.r *= 1.25; o.gel = 0.66; o.el = 1.05;
    this.resize(); this.applyDay(99); this.updateProbes(true); this.last = performance.now(); this.raf = requestAnimationFrame(this.frame);
  }

  private kit(id: string): Promise<THREE.Group> {
    let p = this.kitCache.get(id);
    if (!p) {
      const extra = (suffix: string, cs: THREE.ColorSpace) => new Promise<void>((ok) => this.texLoader.load(`${KIT}${id}.${suffix}.jpg`, (t) => { t.flipY = false; t.colorSpace = cs; this.kitTex.set(`${id}.${suffix}`, t); ok(); }, undefined, () => ok()));
      const hasAo = !/^decor-(curtain|rug|pendant|plant)$/.test(id), hasFloor = !/^(media-tv|decor-(pendant|curtain|art|rug))/.test(id);
      p = Promise.all([this.gltf.loadAsync(`${KIT}${id}.glb`), hasAo ? extra('ao', THREE.NoColorSpace) : null, hasFloor ? extra('floor', THREE.NoColorSpace) : null]).then(([g]) => g.scene);
      this.kitCache.set(id, p); p.then((g) => this.kitReady.set(id, g)).catch(() => this.kitCache.delete(id));
    }
    return p;
  }
  /** Warms the cache so a swap never waits on the network. */
  preload(ids: string[]) { ids.forEach((i) => void this.kit(i).catch(() => undefined)); }
  private kitReady = new Map<string, THREE.Group>();

  private buildMixer(maps: Record<string, THREE.Texture>) {
    const names = Object.keys(maps), size = 1024, u: Record<string, THREE.IUniform> = {}; const mean: Record<string, number> = {}; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d', { willReadFrequently: true })!;
    names.forEach((n, i) => {
      u[`t${i}`] = { value: maps[n] }; u[`w${i}`] = { value: new THREE.Color(0, 0, 0) }; g.clearRect(0, 0, 64, 64); g.drawImage(maps[n].image as CanvasImageSource, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data; let s = 0, k = 0;
      for (let j = 0; j < d.length; j += 4) { const v = (d[j] * 0.2126 + d[j + 1] * 0.7152 + d[j + 2] * 0.0722) / 255; if (v > 0.02) { s += v * v; k++; } } mean[n] = (s / Math.max(1, k)) * this.room.lightmaps[n].max;
    });
    const mat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: u, vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: `varying vec2 vUv;${names.map((_, i) => `uniform sampler2D t${i};uniform vec3 w${i};`).join('')}void main(){vec3 s=vec3(0.),e;${names.map((_, i) => `e=texture2D(t${i},vUv).rgb;s+=e*e*w${i};`).join('')}gl_FragColor=vec4(s,1.);}` });
    const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); rt.texture.channel = 1;
    const scene = new THREE.Scene(); const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); q.frustumCulled = false; scene.add(q); this.mixer = { rt, mat, scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), names, mean };
  }

  private buildShell(root: THREE.Object3D) {
    const M = this.room; this.wallFx = M.walls.map(() => makeFx()); const meshes: THREE.Mesh[] = []; root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    for (const m of meshes) {
      const key = m.name || m.parent?.name || ''; const [kind, idx] = key.split('_'); const i = Number(idx); const wall = Number.isFinite(i) && idx !== undefined ? i : -1; const fx = kind === 'floor' ? this.floorFx : kind === 'ceiling' ? this.ceilFx : this.wallFx[wall] ?? this.floorFx; const slot = (m.material as THREE.Material).name.replace(/\.\d+$/, '');
      m.layers.enable(1); m.userData.wall = wall;
      if (kind === 'glass') { m.material = new THREE.MeshBasicMaterial({ color: '#dfeaf2', transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }); m.layers.set(0); this.glass.push({ m, wall }); this.shell.add(m); continue; }
      const baked = kind === 'floor' || kind === 'ceiling' || kind === 'wall'; const mat = shellMaterial(kind === 'wall' ? 'wall' : slot === 'floor' || slot === 'ceiling' ? slot : slot, M.floorFinishId, kind === 'wall' ? M.walls[wall].color : undefined);
      if (baked) { mat.lightMap = this.mixer.rt.texture; mat.lightMapIntensity = 1; }
      patchMaterial(mat, fx, kind === 'floor' ? 'floor' : baked ? 'shell' : 'item', kind === 'floor' ? this.floorRefl.uniforms : undefined); mat.side = THREE.FrontSide; mat.shadowSide = THREE.DoubleSide;
      m.material = mat; m.customDepthMaterial = makeDepthMaterial(makeFx()); m.castShadow = true; m.receiveShadow = true; this.shellProbe.mats.push(mat); if (kind === 'floor') { this.floorMesh = m; this.noReflect.push(m); } this.shell.add(m);
    }
    const [x0, z0, x1, z1] = M.bounds; this.skyU.uRoom.value.set(x0, z0, x1, z1);
    // The skirting would show as white stubs between the slats of a feature panel, so cover it with a dark plinth.
    for (const m of meshes.filter((q) => /^slatback/.test(q.name || q.parent?.name || ''))) { const b = new THREE.Box3().setFromObject(m), c = b.getCenter(new THREE.Vector3()), e = b.getSize(new THREE.Vector3()), n = M.walls[m.userData.wall].n; const p = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(n[0]) > 0.5 ? 0.034 : e.x, 0.093, Math.abs(n[2]) > 0.5 ? 0.034 : e.z), m.material); p.position.set(c.x - n[0] * 0.005, 0.0465, c.z - n[2] * 0.005); p.layers.enable(1); p.receiveShadow = true; this.shell.add(p); }
    const slab = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.34, 0.16, z1 - z0 + 0.34), new THREE.MeshStandardMaterial({ color: '#3a332d', roughness: 0.8 })); slab.position.set((x0 + x1) / 2, -0.085, (z0 + z1) / 2); this.shell.add(slab); this.noReflect.push(slab); this.shellProbe.mats.push(slab.material as THREE.MeshStandardMaterial);
  }
  private glass: Array<{ m: THREE.Mesh; wall: number }> = [];

  private bias: THREE.PointLight[] = [];
  private buildLights() {
    const M = this.room; const s = this.sun; s.castShadow = true; s.shadow.mapSize.set(3072, 3072); s.shadow.bias = -0.0004; s.shadow.normalBias = 0.018; s.shadow.radius = 2.6; s.layers.enable(1); const [x0, z0, x1, z1] = M.bounds, R = Math.hypot(x1 - x0, z1 - z0, M.height) / 2 + 0.4;
    Object.assign(s.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.5, far: R * 4 + 4 }); s.target.position.set((x0 + x1) / 2, M.height / 2, (z0 + z1) / 2); this.scene.add(s, s.target); let shadows = 0;
    for (const [g, ls] of Object.entries(M.lights)) for (const l of ls) {
      if (l.type !== 'spot') { // bias light grazing the wall behind a television
        for (const sx of [-1, 1]) { const b = new THREE.PointLight(0xffffff, 0, 2.6, 2), w = (l.w ?? 1) * 0.42 * sx; b.position.set(l.p[0] - l.dir[0] * 0.02 + l.dir[2] * w, l.p[1] + (l.h ?? 0.6) * 0.62, l.p[2] - l.dir[2] * 0.02 - l.dir[0] * w); this.scene.add(b); this.bias.push(b); }
        continue;
      }
      const L = new THREE.SpotLight(0xffffff, 0, 0, THREE.MathUtils.degToRad(l.angle ?? 60), l.penumbra ?? 0.6, 2); L.position.set(...l.p); L.target.position.set(l.p[0] + l.dir[0], l.p[1] + l.dir[1], l.p[2] + l.dir[2]); L.layers.enable(1);
      if (l.shadow && shadows < 4) { shadows++; L.castShadow = true; L.shadow.mapSize.set(1024, 1024); L.shadow.bias = -0.0008; L.shadow.normalBias = 0.02; L.shadow.radius = 5; L.shadow.camera.near = 0.12; }
      this.scene.add(L, L.target); this.spots.push({ l: L, k: l.k, group: g });
    }
    if (M.windows.length) this.buildShafts();
  }

  private buildSky() {
    const load = (n: string) => { const t = this.texLoader.load(`/tour/tex/sky_${n}.webp`); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; return t; };
    this.skyU = { a: { value: load('morning') }, b: { value: load('noon') }, c: { value: load('sunset') }, d: { value: load('night') }, w: { value: new THREE.Vector4() }, uI: { value: 1 }, uRot: { value: 0 }, uOut: { value: 1 }, uBg: { value: new THREE.Color() }, uBg2: { value: new THREE.Color() }, uRoom: { value: new THREE.Vector4() } };
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false, uniforms: this.skyU, vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);}', fragmentShader: /* glsl */ `
      varying vec3 vD;uniform sampler2D a,b,c,d;uniform vec4 w;uniform float uI,uRot,uOut;uniform vec3 uBg,uBg2;uniform vec4 uRoom;
      vec3 s(sampler2D t,vec2 u){vec3 e=textureLod(t,u,0.).rgb;return e*e*6.;}
      void main(){vec3 n=normalize(vD);vec2 u=vec2(fract(atan(n.z,n.x)/6.2831853+uRot),asin(clamp(n.y,-1.,1.))/3.14159265+.5);vec3 k=vec3(0.);
      if(w.x>.0)k+=s(a,u)*w.x;if(w.y>.0)k+=s(b,u)*w.y;if(w.z>.0)k+=s(c,u)*w.z;if(w.w>.0)k+=s(d,u)*w.w;
      vec3 g=mix(uBg2,uBg,smoothstep(-.75,.35,n.y));
      // Seen from the mirrored floor camera, rays that leave below the walls would show sky along the skirting: use a neutral shade there.
      if(cameraPosition.y<0.&&uOut<.5){vec2 q=cameraPosition.xz+n.xz*(-cameraPosition.y/max(n.y,1e-4));if(q.x<uRoom.x+.02||q.y<uRoom.y+.02||q.x>uRoom.z-.02||q.y>uRoom.w-.02)k=vec3(.16,.14,.12)/max(uI,1e-4);}
      gl_FragColor=vec4(mix(k*uI,g,uOut),1.);}` });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), m); this.sky.frustumCulled = false; this.sky.renderOrder = -100; this.sky.layers.enable(1); this.scene.add(this.sky);
  }

  /** Sun shafts: closed-form intersection of each view ray with the sheared window volume. */
  private buildShafts() {
    const M = this.room, [x0, z0, x1, z1] = M.bounds, ws = M.windows.slice(0, 4); const g = new THREE.BoxGeometry(x1 - x0, M.height, z1 - z0);
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false, uniforms: { uS: { value: new THREE.Vector3(0, -1, 0) }, uC: { value: new THREE.Color(0, 0, 0) }, uT: { value: 0 }, c: { value: ws.map((w) => new THREE.Vector3(...w.c)) }, n: { value: ws.map((w) => new THREE.Vector3(...w.n)) }, d: { value: ws.map((w) => new THREE.Vector3(...w.d)) }, s: { value: ws.map((w) => new THREE.Vector2(w.w / 2 - 0.05, w.h / 2 - 0.05)) }, b0: { value: new THREE.Vector3(x0, 0, z0) }, b1: { value: new THREE.Vector3(x1, M.height, z1) } },
      vertexShader: 'varying vec3 vP;void main(){vec4 w=modelMatrix*vec4(position,1.);vP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}', fragmentShader: /* glsl */ `
      #define N ${ws.length}
      varying vec3 vP;uniform vec3 uS,uC,c[N],n[N],d[N],b0,b1;uniform vec2 s[N];uniform float uT;
      void cl(float o,float v,float h,inout float t0,inout float t1){if(abs(v)<1e-5){if(abs(o)>h)t1=-1.;return;}float a=(-h-o)/v,b=(h-o)/v;t0=max(t0,min(a,b));t1=min(t1,max(a,b));}
      float hs(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){vec3 ro=cameraPosition,rd=normalize(vP-ro);vec3 iv=1./rd,A=(b0-ro)*iv,B=(b1-ro)*iv,mi=min(A,B),ma=max(A,B);float e0=max(max(mi.x,mi.y),max(mi.z,0.)),e1=min(ma.x,min(ma.y,ma.z)),acc=0.;
      for(int i=0;i<N;i++){float k=dot(uS,n[i]);if(k<.06)continue;vec3 q=ro-c[i];float oh=dot(q,n[i]),vh=dot(rd,n[i]);float sx=dot(uS,d[i])/k,sy=uS.y/k;
        float ox=dot(q,d[i])-oh*sx,vx=dot(rd,d[i])-vh*sx,oy=q.y-oh*sy,vy=rd.y-vh*sy;float t0=e0,t1=e1;cl(ox,vx,s[i].x,t0,t1);cl(oy,vy,s[i].y,t0,t1);
        if(t1>t0){float tm=(t0+t1)*.5;float L=t1-t0;float dep=max(0.,oh+vh*tm);acc+=L*exp(-dep*.42)*smoothstep(0.,.5,L);}}
      float g=1.+.10*(hs(gl_FragCoord.xy+fract(uT))-.5);gl_FragColor=vec4(uC*acc*g*(.55+1.1*pow(max(0.,dot(rd,-uS)),5.)),1.);}` });
    this.shafts = new THREE.Mesh(g, m); this.shafts.position.set((x0 + x1) / 2, M.height / 2, (z0 + z1) / 2); this.shafts.renderOrder = 50; this.shafts.frustumCulled = false; this.scene.add(this.shafts); this.noReflect.push(this.shafts);
  }

  private buildParticles() {
    const mk = (n: number, size: number, frag: string) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-50), 3)); g.setAttribute('a', new THREE.BufferAttribute(new Float32Array(n), 1)); const p = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, uniforms: { uC: { value: new THREE.Color() }, uS: { value: size }, uH: { value: 800 } }, vertexShader: 'attribute float a;varying float vA;uniform float uS,uH;void main(){vA=a;vec4 v=modelViewMatrix*vec4(position,1.);gl_PointSize=clamp(uS*uH/-v.z,1.,14.);gl_Position=projectionMatrix*v;}', fragmentShader: `varying float vA;uniform vec3 uC;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(uC*vA*${frag},1.);}` })); p.frustumCulled = false; p.renderOrder = 60; this.scene.add(p); this.noReflect.push(p); return p; };
    this.dust = mk(260, 0.0032, 'smoothstep(1.,0.,d)'); this.sparks = mk(320, 0.008, 'pow(max(0.,1.-d),2.)'); (this.sparks.material as THREE.ShaderMaterial).uniforms.uC.value.setRGB(5, 2.1, 0.6); for (let i = 0; i < 320; i++) this.sparkData.push({ v: new THREE.Vector3(), life: 0 });
  }

  /* ------------------------------------------------ furniture */
  private build(kit: string, source: THREE.Group, item: { w: number; d: number; h: number; finish: string; art?: number }, fx: FxUniforms) {
    const g = new THREE.Group(), mats: THREE.MeshStandardMaterial[] = [], emissive: Piece['emissive'] = []; const ao = this.kitTex.get(`${kit}.ao`) ?? null; if (ao) ao.channel = 1; const local = new Map<string, THREE.MeshStandardMaterial>(); const inner = source.clone(true);
    const bb = new THREE.Box3().setFromObject(inner), size = bb.getSize(new THREE.Vector3()); const nominal = NOMINAL[kit]; inner.scale.set(item.w / (nominal?.[0] ?? size.x), item.h / (nominal?.[2] ?? size.y), item.d / (nominal?.[1] ?? size.z)); g.add(inner);
    inner.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return; const src = m.material as THREE.MeshStandardMaterial, slot = src.name.replace(/\.\d+$/, ''); let mat = local.get(slot);
      if (!mat) {
        if (src.map) { mat = src.clone(); mat.name = slot; if (/leaves/.test(slot)) { mat.side = THREE.DoubleSide; mat.alphaTest = 0.5; mat.transparent = false; } } else mat = slotMaterial(slot, item.finish, { art: item.art });
        if (ao && slot !== 'screen' && slot !== 'bulb') { mat.aoMap = ao; mat.aoMapIntensity = 1; } patchMaterial(mat, fx, slot === 'mirror' ? 'mirror' : 'item', slot === 'mirror' ? this.mirrorRefl.uniforms : undefined); local.set(slot, mat); mats.push(mat); if (['shade', 'shade_inner', 'bulb', 'screen'].includes(slot)) emissive.push({ m: mat, slot });
      }
      m.material = mat; m.castShadow = !['shade', 'bulb', 'shade_inner'].includes(slot); m.receiveShadow = !['bulb', 'screen'].includes(slot); m.customDepthMaterial = makeDepthMaterial(fx, /leaves/.test(slot) ? mat.map : null); m.userData.slot = slot;
    });
    return { g, mats, emissive };
  }
  private makePiece(item: RoomItem): Piece | null {
    const kit = kitIdFor(item); const src = kit ? this.kitSync(kit) : null; if (!kit || !src) return null; const fx = makeFx(); const { g, mats, emissive } = this.build(kit, src, { w: item.width, d: item.depth, h: item.height, finish: item.finishId }, fx);
    g.position.set(item.x, item.elevation, item.z); g.rotation.y = item.rotation; if (item.kind === 'rug') g.position.y = 0.001; g.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(g); fx.uRange.value.set(bb.min.y, bb.max.y);
    let wall = -1; if (item.kind === 'tv') wall = this.nearestWall(item.x, item.z);
    const lampGroup = item.kind === 'tv' ? 'tv' : item.kind === 'nightstand' ? 'bedside' : /table-nightstand|nightstand/.test(kit) ? 'bedside' : this.room.lights.floor ? 'floor' : 'ceiling';
    const [x0, z0, x1, z1] = this.room.bounds; const pos = new THREE.Vector3(clamp(item.x + Math.sin(item.rotation) * (item.depth * 0.5 + 0.12) * (item.elevation > 0.3 || item.height > 1.4 ? 1 : 0), x0 + 0.2, x1 - 0.2), clamp(item.height > 1.4 ? 1.3 : item.elevation + item.height + 0.12, 0.7, this.room.height - 0.4), clamp(item.z + Math.cos(item.rotation) * (item.depth * 0.5 + 0.12) * (item.elevation > 0.3 || item.height > 1.4 ? 1 : 0), z0 + 0.2, z1 - 0.2));
    return { item, kit, group: g, fx, mats, emissive, lampGroup, wall, decal: this.makeDecal(kit, item.width, item.depth, item.x, item.z, item.rotation), probe: { pos, rt: null, exposure: 1, mats } };
  }
  private kitSync(id: string) { return this.kitReady.get(id) ?? null; }
  private makeDecal(kit: string, w: number, d: number, x: number, z: number, rot: number) {
    const t = this.kitTex.get(`${kit}.floor`); if (!t) return null;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w + 1, d + 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, uniforms: { t: { value: t }, o: { value: 1 }, b: { value: new THREE.Vector4(...this.room.bounds) } }, vertexShader: 'varying vec2 vUv;varying vec3 vW;void main(){vUv=vec2(uv.x,1.-uv.y);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}', fragmentShader: 'varying vec2 vUv;varying vec3 vW;uniform sampler2D t;uniform float o;uniform vec4 b;void main(){if(vW.x<b.x||vW.z<b.y||vW.x>b.z||vW.z>b.w)discard;float e=smoothstep(0.,.12,min(min(vUv.x,1.-vUv.x),min(vUv.y,1.-vUv.y)));float a=mix(1.,min(1.,texture2D(t,vUv).r*1.06),o*e*.82);gl_FragColor=vec4(vec3(a),1.);}' }));
    m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(x, 0.0175, z); m.renderOrder = 5; return m;
  }
  private addPiece(p: Piece) {
    this.setEmissive(p); this.scene.add(p.group); if (p.decal) { this.scene.add(p.decal); this.noReflect.push(p.decal); } this.pieces.set(p.item.id, p); if (p.wall >= 0) p.fx.uCut = this.wallFx[p.wall].uCut; p.mats.forEach((m) => { m.needsUpdate = true; }); this.captureProbe(p.probe); this.shadowDirty = 3; this.rebuildHits(); this.findMirror();
  }
  private removePiece(p: Piece) {
    this.scene.remove(p.group); if (p.decal) { this.scene.remove(p.decal); this.noReflect = this.noReflect.filter((o) => o !== p.decal); p.decal.geometry.dispose(); (p.decal.material as THREE.Material).dispose(); }
    p.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.customDepthMaterial?.dispose(); }); p.mats.forEach((m) => m.dispose()); p.probe.dead = true; p.probe.rt?.dispose(); if (this.pieces.get(p.item.id) === p) this.pieces.delete(p.item.id); this.shadowDirty = 3; this.rebuildHits(); this.findMirror();
  }
  private dress(d: PropDef) {
    const src = this.kitSync(d.model); if (!src) return; const fx = makeFx(), n = NOMINAL[d.model]; const { g, mats, emissive } = this.build(d.model, src, { w: d.w ?? n[0], d: d.d ?? n[1], h: d.h ?? n[2], finish: d.model === 'decor-art' ? 'wood-oak' : 'wood-walnut', art: d.art }, fx); g.position.set(d.x, d.y, d.z); g.rotation.y = d.rot ?? 0;
    if (d.cord) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, d.cord, 8), new THREE.MeshStandardMaterial({ color: '#15130f' })); c.position.y = 0.22 + d.cord / 2; g.add(c); patchMaterial(c.material as THREE.MeshStandardMaterial, fx, 'item'); mats.push(c.material as THREE.MeshStandardMaterial); }
    const wall = d.wall ?? -1; if (wall >= 0) fx.uCut = this.wallFx[wall].uCut; this.scene.add(g); if (d.model === 'decor-curtain') g.traverse((o) => { o.layers.enable(1); }); const decal = d.y < 0.1 && d.model !== 'decor-curtain' ? this.makeDecal(d.model, n[0], n[1], d.x, d.z, d.rot ?? 0) : null; if (decal) { this.scene.add(decal); this.noReflect.push(decal); }
    this.shellProbe.mats.push(...mats); this.dressing.push({ item: null as unknown as RoomItem, kit: d.model, group: g, fx, mats, emissive, lampGroup: d.group ?? null, wall, decal, probe: this.shellProbe });
  }
  private nearestWall(x: number, z: number) { let b = -1, m = 9; for (const w of this.room.walls) { const k = Math.abs((x - w.p[0]) * w.n[0] + (z - w.p[2]) * w.n[2]); if (k < m) { m = k; b = w.i; } } return b; }
  private findMirror() {
    this.mirror = null; for (const p of this.pieces.values()) p.group.traverse((o) => { if (o.userData.slot === 'mirror' && !this.mirror) { const m = o as THREE.Mesh, n = new THREE.Vector3(Math.sin(p.item.rotation), 0, Math.cos(p.item.rotation)); const b = new THREE.Box3().setFromObject(m), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()); this.mirror = { mesh: m, n, p: c.add(n.clone().multiplyScalar((Math.abs(n.x) * s.x + Math.abs(n.z) * s.z) / 2 + 0.001)) }; } });
    if (!this.mirror) this.mirrorRefl.uniforms.uReflOn.value = 0;
  }
  private rebuildHits() {
    this.hitboxes.forEach((h) => h.geometry.dispose()); this.hitboxes = [...this.pieces.values()].map((p) => { const i = p.item, m = new THREE.Mesh(new THREE.BoxGeometry(i.width, Math.max(0.03, i.height), i.depth)); m.position.set(i.x, i.elevation + i.height / 2, i.z); m.rotation.y = i.rotation; m.updateMatrixWorld(true); m.userData = { id: i.id, rug: i.kind === 'rug' }; return m; });
  }

  has(id: string) { return this.pieces.has(id); }
  itemTop(id: string) { const p = this.pieces.get(id); return p ? new THREE.Vector3(p.item.x, p.item.elevation + p.item.height + 0.16, p.item.z) : null; }
  project(v: THREE.Vector3) { const q = v.clone().project(this.camera); return { x: (q.x * 0.5 + 0.5) * this.host.clientWidth, y: (-q.y * 0.5 + 0.5) * this.host.clientHeight, visible: q.z < 1 && Math.abs(q.x) < 0.96 && Math.abs(q.y) < 0.94 }; }

  /** Dissolves the current piece away and materialises its replacement in the same spot. */
  async swap(item: RoomItem): Promise<number> {
    const old = this.pieces.get(item.id), kit = kitIdFor(item); if (!kit || this.busy) return 0; const t0 = performance.now(); this.busy = true; this.ev.onSwap?.(true);
    try {
      this.kitReady.set(kit, await this.kit(kit)); if (this.disposed) return 0; const next = this.makePiece(item)!; const sameModel = old?.kit === kit;
      if (old && !sameModel) { old.fx.uFlip.value = 0; await this.anim(0.85, (t) => { old.fx.uReveal.value = 1 - t; this.setDecal(old, 1 - t); this.emitSparks(old, 1 - t, 5); }); }
      next.fx.uReveal.value = 0.0001; this.setDecal(next, 0);
      if (old && sameModel) { // finish change: the new material wipes upward over the old one
        old.fx.uFlip.value = 1; this.addPiece(next); await this.anim(0.95, (t) => { next.fx.uReveal.value = t; old.fx.uReveal.value = 1 - t; }); this.setDecal(next, 1); this.removePiece(old);
      } else { if (old) this.removePiece(old); this.addPiece(next); await this.anim(1.15, (t) => { next.fx.uReveal.value = t; this.setDecal(next, smoothstep(t, 0, 0.6)); this.emitSparks(next, t, 4); }); }
      next.fx.uReveal.value = 1; this.setDecal(next, 1); this.pieces.set(item.id, next); this.rebuildHits(); this.shadowDirty = 3;
    } finally { this.busy = false; this.ev.onSwap?.(false); }
    return performance.now() - t0;
  }
  private setDecal(p: Piece, o: number) { if (p.decal) (p.decal.material as THREE.ShaderMaterial).uniforms.o.value = o; }
  private anims: Array<{ t: number; d: number; fn: (t: number) => void; ok: () => void }> = [];
  private anim(d: number, fn: (t: number) => void) { return new Promise<void>((ok) => { fn(0.0001); this.anims.push({ t: 0, d, fn, ok }); }); }
  private emitSparks(p: Piece, reveal: number, n: number) {
    const i = p.item, y = lerp(p.fx.uRange.value.x, p.fx.uRange.value.y, clamp(reveal * 1.36 - 0.18, 0, 1)), pos = this.sparks.geometry.attributes.position as THREE.BufferAttribute; const c = Math.cos(i.rotation), s = Math.sin(i.rotation);
    for (let k = 0; k < n; k++) { const e = Math.random() < 0.5, a = (e ? Math.sign(Math.random() - 0.5) : Math.random() * 2 - 1) * i.width * 0.5, b = (e ? Math.random() * 2 - 1 : Math.sign(Math.random() - 0.5)) * i.depth * 0.5, q = this.sparkNext++ % 320; pos.setXYZ(q, i.x + a * c + b * s, y, i.z - a * s + b * c); this.sparkData[q].life = 0.6 + Math.random() * 0.7; this.sparkData[q].v.set((Math.random() - 0.5) * 0.25, 0.18 + Math.random() * 0.4, (Math.random() - 0.5) * 0.25); }
  }

  /* ------------------------------------------------ light */
  setHour(h: number) { this.hour = ((h % 24) + 24) % 24; }
  setLamp(g: string, s: Partial<LampState>) { if (this.lamps[g]) Object.assign(this.lamps[g], s); }
  private sampleDay(h: number): DayKey { let i = 0; while (i < DAY.length - 2 && h >= DAY[i + 1].h) i++; const a = DAY[i], b = DAY[i + 1], t = smoothstep(h, a.h, b.h), v = <T extends number[]>(x: T, y: T) => x.map((n, k) => lerp(n, y[k], t)) as T; return { h, sky: v(a.sky, b.sky), skyI: lerp(a.skyI, b.skyI, t), am: lerp(a.am, b.am, t), pm: lerp(a.pm, b.pm, t), sunC: v(a.sunC, b.sunC), view: v(a.view, b.view), viewI: lerp(a.viewI, b.viewI, t), key: lerp(a.key, b.key, t), bg: v(a.bg, b.bg), bg2: v(a.bg2, b.bg2) }; }
  private probesStale = false; // the light changed since the current round of probes began
  private settled = false; // the first frame places walls and ceiling without animating them
  private hourNow = 17.6;
  private skyFill = 1; // window brightness that matches the baked sky, as seen by the probes
  private applyDay(dt: number) {
    let dh = this.hour - this.hourNow; if (dh > 12) dh -= 24; if (dh < -12) dh += 24; this.hourNow = Math.abs(dh) < 0.004 || dt > 9 ? this.hour : (this.hourNow + dh * Math.min(1, dt * 2.6) + 24) % 24; const D = this.sampleDay(this.hourNow), M = this.room, mean = this.mixer.mean; let moving = Math.abs(dh) > 0.004;
    for (const g of Object.keys(this.lamps)) { const want = this.lamps[g].on ? this.lamps[g].level : 0, d = want - this.lampNow[g]; if (Math.abs(d) > 0.002) { this.lampNow[g] += d * Math.min(1, dt * 7); moving = true; } else this.lampNow[g] = want; }
    const usePm = D.pm > D.am && M.suns.sunPm, sunDir = (usePm ? M.suns.sunPm : M.suns.sunAm) ?? null, sunI = sunDir ? (usePm ? D.pm : D.am) : 0; const [x0, z0, x1, z1] = M.bounds, area = 2 * ((x1 - x0) * (z1 - z0) + (x1 - x0 + z1 - z0) * M.height); const winA = M.windows.reduce((s, w) => s + w.w * w.h * Math.max(0, sunDir ? sunDir[0] * w.n[0] + sunDir[2] * w.n[2] : 0), 0);
    let E = D.skyI * (mean.sky ?? 0) + sunI * ((mean[usePm ? 'sunPm' : 'sunAm'] ?? 0) + (winA / area) * 0.8) + 0.004; for (const g of Object.keys(this.lamps)) { const p = this.lampNow[g] * (LAMP_POWER[g] ?? 5); E += p * (mean[g] ?? 0); for (const l of M.lights[g]) if (l.type === 'spot') E += (p * l.k * 2 * Math.PI * (1 - Math.cos(((l.angle ?? 60) * Math.PI) / 180)) * 0.55) / area; }
    const want = (D.key * 2.5) / Math.pow(E, 0.9), ex = (this.exposure = dt > 9 ? want : this.exposure + (want - this.exposure) * Math.min(1, dt * 3)); if (Math.abs(want - ex) / want > 0.004) moving = true;
    const key = [this.hourNow.toFixed(3), ex.toFixed(4), ...Object.values(this.lampNow).map((v) => v.toFixed(3))].join(); if (key !== this.lightKey) {
      this.lightKey = key; const u = this.mixer.mat.uniforms; this.mixer.names.forEach((n, i) => { const w = u[`w${i}`].value as THREE.Color, mx = M.lightmaps[n].max * ex; if (n === 'sky') w.setRGB(...D.sky).multiplyScalar(D.skyI * mx); else if (n === 'sunAm') w.setRGB(...D.sunC).multiplyScalar(usePm ? 0 : sunI * mx); else if (n === 'sunPm') w.setRGB(...D.sunC).multiplyScalar(usePm ? sunI * mx : 0); else w.setRGB(...(LAMP_COLOR[n] ?? [1, 0.8, 0.6])).multiplyScalar(this.lampNow[n] * (LAMP_POWER[n] ?? 5) * mx); });
      const old = this.renderer.getRenderTarget(); this.renderer.setRenderTarget(this.mixer.rt); this.renderer.render(this.mixer.scene, this.mixer.cam); this.renderer.setRenderTarget(old);
      this.sun.intensity = sunI * ex; this.sun.visible = sunI > 0.01; this.sun.color.setRGB(...D.sunC); if (sunDir) { const p = this.sun.target.position; const R = Math.hypot(x1 - x0, z1 - z0, M.height) + 1; this.sun.position.set(p.x - sunDir[0] * R, p.y - sunDir[1] * R, p.z - sunDir[2] * R); this.skyU.uRot.value = 0.6 - Math.atan2(-sunDir[2], -sunDir[0]) / 6.2831853; if (moving) this.shadowDirty = Math.max(1, this.shadowDirty); }
      for (const s of this.spots) { s.l.intensity = this.lampNow[s.group] * (LAMP_POWER[s.group] ?? 5) * s.k * ex; s.l.color.setRGB(...(LAMP_COLOR[s.group] ?? [1, 0.8, 0.6])); }
      for (const b of this.bias) { b.intensity = (this.lampNow.tv ?? 0) * 0.3 * ex; b.color.setRGB(1, 0.62, 0.32); }
      this.skyU.w.value.set(...D.view); this.skyU.uI.value = Math.min(D.viewI * Math.pow(ex, 0.55), 3.4); this.skyFill = D.skyI * ex * 0.72; this.skyU.uBg.value.setRGB(...D.bg); this.skyU.uBg2.value.setRGB(...D.bg2);
      if (this.shafts && sunDir) { const m = (this.shafts.material as THREE.ShaderMaterial).uniforms; m.uS.value.set(...sunDir); m.uC.value.setRGB(...D.sunC).multiplyScalar(0.003 * sunI * ex); } (this.dust.material as THREE.ShaderMaterial).uniforms.uC.value.setRGB(...D.sunC).multiplyScalar(0.25 + Math.min(1.2, sunI * ex * 0.12));
      for (const p of [...this.pieces.values(), ...this.dressing]) this.setEmissive(p); this.probesStale = true;
      for (const p of [this.shellProbe, ...[...this.pieces.values()].map((q) => q.probe)]) this.syncProbe(p);
    }
  }
  private setEmissive(p: Piece) {
    const v = p.lampGroup ? this.lampNow[p.lampGroup] ?? 0 : 0, c = LAMP_COLOR[p.lampGroup ?? 'ceiling'] ?? LAMP_COLOR.ceiling;
    for (const { m, slot } of p.emissive) { if (slot === 'screen') { if (p.lampGroup === 'tv') { m.emissiveMap = this.tv(); m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = v * 0.95; } else { m.emissive.setRGB(0.35, 0.5, 0.75); m.emissiveIntensity = 0.25; } } else { m.emissive.setRGB(c[0], c[1] * 1.04, c[2] * 1.12); m.emissiveIntensity = v * (slot === 'bulb' ? 7 : slot === 'shade' ? 1.25 : 0.75); } }
  }
  private tv() {
    if (!this.tvTex) { const c = document.createElement('canvas'); c.width = 768; c.height = 432; this.tvTex = new THREE.CanvasTexture(c); this.tvTex.colorSpace = THREE.SRGBColorSpace; this.tvTex.flipY = false; this.tvTex.wrapS = THREE.ClampToEdgeWrapping; const g = c.getContext('2d')!; const im = new Image(); im.onload = () => { g.fillStyle = '#0b0d12'; g.fillRect(0, 0, 768, 432); g.filter = 'brightness(1.5) saturate(1.7) contrast(1.05)'; g.drawImage(im, im.width * 0.44, im.height * 0.3, im.width * 0.34, im.width * 0.34 * 0.5625, 0, 0, 768, 432); this.tvTex!.needsUpdate = true; }; im.src = '/tour/tex/sky_sunset.webp'; }
    return this.tvTex;
  }
  private captureProbe(p: Probe) {
    if (p.dead) return; const cuts = this.wallFx.map((f) => f.uCut.value), cf = this.ceilFx.uFade.value, out = this.skyU.uOut.value, view = this.skyU.uI.value; this.skyU.uI.value = this.skyFill; this.wallFx.forEach((f) => { f.uCut.value = 99; }); this.ceilFx.uFade.value = 1; this.skyU.uOut.value = 0; const refl = this.floorRefl.uniforms.uReflOn.value; this.floorRefl.uniforms.uReflOn.value = 0;
    this.sky.position.copy(p.pos); this.cube.position.copy(p.pos); this.cube.updateMatrixWorld(true); this.cube.update(this.renderer, this.scene); const rt = this.pmrem.fromCubemap(this.cube.renderTarget.texture, p.rt); const first = !p.rt; p.rt = rt; p.exposure = this.exposure;
    this.wallFx.forEach((f, i) => { f.uCut.value = cuts[i]; }); this.ceilFx.uFade.value = cf; this.skyU.uOut.value = out; this.skyU.uI.value = view; this.floorRefl.uniforms.uReflOn.value = refl; p.mats.forEach((m) => { m.envMap = rt.texture; if (first) m.needsUpdate = true; }); this.syncProbe(p);
  }
  private syncProbe(p: Probe) { const k = this.exposure / p.exposure; p.mats.forEach((m) => { m.envMapIntensity = k * ((m.userData.env as number | undefined) ?? 1); }); }
  private updateProbes(all = false) { let n = all ? 99 : 1; if (all) { this.renderer.shadowMap.needsUpdate = true; this.probeQueue = [this.shellProbe, ...[...this.pieces.values()].map((p) => p.probe)]; } while (n-- && this.probeQueue.length) this.captureProbe(this.probeQueue.shift()!); }

  /* ------------------------------------------------ camera direction */
  private obb(i: RoomItem, x: number, z: number, pad: number) { const dx = x - i.x, dz = z - i.z, c = Math.cos(i.rotation), s = Math.sin(i.rotation); return Math.abs(dx * c - dz * s) < i.width / 2 + pad && Math.abs(dx * s + dz * c) < i.depth / 2 + pad; }
  private blocked(x: number, z: number, pad = 0.24, skip?: string) { const [x0, z0, x1, z1] = this.room.bounds; if (x < x0 + 0.28 || x > x1 - 0.28 || z < z0 + 0.28 || z > z1 - 0.28) return true; for (const p of this.pieces.values()) { const i = p.item; if (i.id === skip || i.kind === 'rug' || i.elevation > 0.5) continue; if (this.obb(i, x, z, pad)) return true; } return false; }
  private clearView(from: THREE.Vector3, to: THREE.Vector3, skip: string) { let cost = 0; for (let k = 1; k < 16; k++) { const t = k / 16, x = lerp(from.x, to.x, t), y = lerp(from.y, to.y, t), z = lerp(from.z, to.z, t); for (const p of this.pieces.values()) { const i = p.item; if (i.id !== skip && i.kind !== 'rug' && y < i.elevation + i.height && y > i.elevation && this.obb(i, x, z, 0.05)) cost++; } } return cost; }
  /** Finds a flattering three-quarter view of a piece from a spot a person could stand in. */
  private shotFor(id: string) {
    const i = this.pieces.get(id)!.item, look = new THREE.Vector3(i.x, i.elevation + Math.min(i.height * 0.48, 1.15), i.z), span = Math.max(Math.hypot(i.width, i.depth) * 0.92, i.height * 1.25), want = clamp(span * 1.02 + 0.55, 1.35, 4.2); let best = { s: 1e9, p: new THREE.Vector3(i.x + Math.sin(i.rotation) * want, 1.5, i.z + Math.cos(i.rotation) * want) };
    for (let a = -80; a <= 80; a += 10) for (let d = want * 0.62; d <= want * 1.6; d += 0.2) for (const y of [1.25, 1.5]) { const t = i.rotation + THREE.MathUtils.degToRad(a), p = new THREE.Vector3(i.x + Math.sin(t) * d, y, i.z + Math.cos(t) * d); if (this.blocked(p.x, p.z, 0.16)) continue; const s = Math.abs(d - want) * 1.5 + Math.abs(Math.abs(a) - 32) * 0.012 + this.clearView(p, look, id) * 0.9 + (y > 1.4 && i.height < 0.9 ? 0 : 0.1); if (s < best.s) best = { s, p }; }
    return { p: best.p, look, fov: clamp(2 * THREE.MathUtils.radToDeg(Math.atan((span * 0.62) / best.p.distanceTo(look))), 38, 62) };
  }
  private wideShot() { const [x0, z0, x1, z1] = this.room.bounds, c = new THREE.Vector3((x0 + x1) / 2, 0.95, (z0 + z1) / 2); let best = { s: -1e9, p: c.clone().setY(1.5) }; for (const [x, z] of [[x0 + 0.42, z0 + 0.42], [x1 - 0.42, z0 + 0.42], [x0 + 0.42, z1 - 0.42], [x1 - 0.42, z1 - 0.42]]) for (let k = 0; k < 10; k++) { const px = lerp(x, c.x, k * 0.07), pz = lerp(z, c.z, k * 0.07); if (this.blocked(px, pz, 0.12)) continue; const p = new THREE.Vector3(px, 1.52, pz); let s = p.distanceTo(c) - this.clearView(p, c, '') * 0.35; for (const w of this.room.windows) s += ((w.c[0] - px) * (c.x - px) + (w.c[2] - pz) * (c.z - pz) > 0 ? 0.5 : 0); s -= this.crowding(p, c); if (s > best.s) best = { s, p }; } c.y = best.p.y - Math.min(0.57, Math.hypot(c.x - best.p.x, c.z - best.p.z) * 0.2); return { p: best.p, look: c, fov: 66 }; }
  /** How much of a view is taken up by tall pieces (lamps, wardrobes) right in front of the camera. */
  private crowding(p: THREE.Vector3, look: THREE.Vector3) { const yaw = Math.atan2(look.x - p.x, look.z - p.z); let sum = 0; for (let a = -45; a <= 45; a += 7.5) for (let d = 0.2; d <= 2; d += 0.15) { const t = yaw + THREE.MathUtils.degToRad(a), x = p.x + Math.sin(t) * d, z = p.z + Math.cos(t) * d; let hit = false; for (const q of this.pieces.values()) if (q.item.elevation < 0.5 && q.item.height > 1.15 && this.obb(q.item, x, z, 0.04)) { hit = true; break; } if (hit) { sum += (2.1 - d) * 0.28; break; } } return sum; }
  private quatFor(p: THREE.Vector3, look: THREE.Vector3) { return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(p, look, new THREE.Vector3(0, 1, 0))); }
  private fly(p: THREE.Vector3, look: THREE.Vector3, fov: number, d: number, done?: () => void) { const a = this.camera.position; this.flight = { t: 0, d, p0: a.clone(), q0: this.camera.quaternion.clone(), f0: this.camera.fov, p1: p.clone(), q1: this.quatFor(p, look), f1: fov, lift: 0, done }; const y = new THREE.Euler().setFromQuaternion(this.flight.q1, 'YXZ'); this.eye.p.copy(p); this.eye.yaw = this.eye.gy = y.y; this.eye.pit = this.eye.gp = y.x; this.eye.fov = fov; this.eye.to = null; }
  private setMode(m: TourMode) { if (this.mode !== m) { this.mode = m; this.ev.onMode?.(m); } }
  private startDolly(p: THREE.Vector3, look: THREE.Vector3) { const f = look.clone().sub(p).setY(0).normalize(); this.dolly = { p: p.clone(), look: look.clone(), side: new THREE.Vector3(-f.z, 0, f.x), t: 0 }; }
  goOrbit() { this.stopTour(); this.dolly = null; this.setMode('orbit'); const o = this.orb; o.az = o.gaz; o.el = o.gel; o.r = o.gr; const p = this.orbPos(); this.fly(p, o.t, 34, 1.7); }
  goWalk() { this.stopTour(); this.dolly = null; const s = this.mode === 'focus' ? null : this.wideShot(); this.setMode('walk'); if (s) this.fly(s.p, s.look, s.fov, 1.9); else { this.eye.p.copy(this.camera.position); const y = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ'); this.eye.yaw = this.eye.gy = y.y; this.eye.pit = this.eye.gp = y.x; this.eye.fov = 60; } }
  focus(id: string, d = 1.5) { if (!this.pieces.has(id)) return; this.dolly = null; const s = this.shotFor(id); this.setMode('focus'); this.fly(s.p, s.look, s.fov, d, () => this.startDolly(s.p, s.look)); }
  /** Slides the picture up while the swap panel covers the bottom of the screen, so the piece stays in view. */
  private lift = 0;
  private liftView(dt: number) {
    const want = this.selected ? 0.14 : 0; if (this.lift === want) return;
    this.lift += (want - this.lift) * (1 - Math.exp(-dt * 5)); if (Math.abs(want - this.lift) < 0.0005) this.lift = want;
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1; // setViewOffset also sets the aspect ratio
    if (this.lift === 0) this.camera.clearViewOffset(); else this.camera.setViewOffset(w, h, 0, this.lift * h, w, h);
  }
  select(id: string | null) { this.selected = id; if (this.hovered) this.setHover(null); }
  startTour() {
    const c = this.orb.t, list = [...this.pieces.values()].filter((p) => p.item.kind !== 'rug' && !/decor-/.test(p.kit)); const seen = new Map<string, number>(); const picked = list.filter((p) => { const n = seen.get(p.kit) ?? 0; seen.set(p.kit, n + 1); return n === 0; }).sort((a, b) => Math.atan2(a.item.x - c.x, a.item.z - c.z) - Math.atan2(b.item.x - c.x, b.item.z - c.z)); this.tour = { stops: [null, ...picked.map((p) => p.item.id)], i: -1, t: 0, hold: 0, paused: false }; this.setMode('tour'); this.tourGo(0);
  }
  tourGo(i: number) { const T = this.tour; if (!T) return; T.i = (i + T.stops.length) % T.stops.length; T.t = 0; this.dolly = null; const id = T.stops[T.i]; if (id && !this.pieces.has(id)) { this.tourGo(T.i + 1); return; } const s = id ? this.shotFor(id) : this.wideShot(); T.hold = id ? 5.2 : 4.2; this.ev.onStop?.({ itemId: id, index: T.i, total: T.stops.length }); this.fly(s.p, s.look, s.fov, id ? 2.6 : 3, () => this.startDolly(s.p, s.look)); }
  tourStep(d: number) { if (this.tour) this.tourGo(this.tour.i + d); }
  pauseTour(p: boolean) { if (this.tour) this.tour.paused = p; }
  stopTour() { this.tour = null; }
  private orbPos() { const o = this.orb; return new THREE.Vector3(o.t.x + o.r * Math.cos(o.el) * Math.sin(o.az), o.t.y + o.r * Math.sin(o.el), o.t.z + o.r * Math.cos(o.el) * Math.cos(o.az)); }

  private moveCamera(dt: number) {
    const c = this.camera, F = this.flight;
    if (F) { F.t = Math.min(1, F.t + dt / F.d); const e = ease(F.t); c.position.lerpVectors(F.p0, F.p1, e); c.quaternion.slerpQuaternions(F.q0, F.q1, e); c.fov = lerp(F.f0, F.f1, e); if (F.t >= 1) { this.flight = null; F.done?.(); } }
    else if (this.mode === 'orbit') { const o = this.orb, k = 1 - Math.exp(-dt * 6); if (!this.ptr.down) o.gaz += dt * 0.028; o.az += (o.gaz - o.az) * k; o.el += (o.gel - o.el) * k; o.r += (o.gr - o.r) * k; c.position.copy(this.orbPos()); c.lookAt(o.t); c.fov += (34 - c.fov) * k; }
    else if (this.dolly && (this.mode === 'tour' || this.mode === 'focus')) { const D = this.dolly; D.t += dt; const a = Math.sin(D.t * 0.32) * 0.16 * Math.min(1, D.t * 0.5), p = D.p.clone().addScaledVector(D.side, a).lerp(D.look, 0.045 * (1 - Math.exp(-D.t * 0.25))); c.position.copy(p); c.quaternion.slerp(this.quatFor(p, D.look), 1 - Math.exp(-dt * 8)); }
    else { this.walk(dt); }
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }
  private walk(dt: number) {
    const e = this.eye, k = 1 - Math.exp(-dt * 12), K = this.keys; e.yaw += (e.gy - e.yaw) * k; e.pit += (e.gp - e.pit) * k; let f = 0, s = 0; if (K.has('KeyW') || K.has('ArrowUp')) f++; if (K.has('KeyS') || K.has('ArrowDown')) f--; if (K.has('KeyD')) s++; if (K.has('KeyA')) s--; if (K.has('ArrowLeft')) e.gy += dt * 1.5; if (K.has('ArrowRight')) e.gy -= dt * 1.5;
    let wx = -Math.sin(e.yaw) * f + Math.cos(e.yaw) * s, wz = -Math.cos(e.yaw) * f - Math.sin(e.yaw) * s; const l = Math.hypot(wx, wz); const sp = K.has('ShiftLeft') ? 3.2 : 1.9; if (l) { wx *= sp / l; wz *= sp / l; e.to = null; } else if (e.to) { const dx = e.to.x - e.p.x, dz = e.to.z - e.p.z, d = Math.hypot(dx, dz); if (d < 0.06) e.to = null; else { const v = Math.min(2.1, d * 3); wx = (dx / d) * v; wz = (dz / d) * v; } }
    const a = 1 - Math.exp(-dt * 9); e.vx += (wx - e.vx) * a; e.vz += (wz - e.vz) * a; const nx = e.p.x + e.vx * dt, nz = e.p.z + e.vz * dt, stuck = this.blocked(e.p.x, e.p.z, 0.2); if (stuck || !this.blocked(nx, e.p.z, 0.2)) e.p.x = nx; else e.vx = 0; if (stuck || !this.blocked(e.p.x, nz, 0.2)) e.p.z = nz; else { e.vz = 0; } if (e.to && Math.hypot(e.vx, e.vz) < 0.02) e.to = null;
    const [x0, z0, x1, z1] = this.room.bounds; e.p.x = clamp(e.p.x, x0 + 0.25, x1 - 0.25); e.p.z = clamp(e.p.z, z0 + 0.25, z1 - 0.25); e.p.y += (1.58 - e.p.y) * (1 - Math.exp(-dt * 4)); const v = Math.hypot(e.vx, e.vz); this.camera.position.set(e.p.x, e.p.y + Math.sin(this.time * 8.2) * 0.011 * Math.min(1, v / 1.6), e.p.z); this.camera.quaternion.setFromEuler(new THREE.Euler(e.pit, e.yaw, 0, 'YXZ')); this.camera.fov += (e.fov - this.camera.fov) * k;
  }

  /* ------------------------------------------------ input */
  private ray = new THREE.Raycaster();
  private pick(x: number, y: number) { const b = this.renderer.domElement.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, -((y - b.top) / b.height) * 2 + 1), this.camera); const hits = this.ray.intersectObjects(this.hitboxes, false), solid = hits.filter((h) => !h.object.userData.rug);
    // Boxes include empty air (above a sofa seat, between table legs), so let the real shapes decide between overlapping ones.
    if (solid.length > 1) { let best: THREE.Intersection | null = null, near = Infinity; for (const h of solid) { if (h.distance > near) break; const g = this.pieces.get(h.object.userData.id as string)?.group; const m = g && this.ray.intersectObject(g, true)[0]; if (m && m.distance < near) { near = m.distance; best = h; } } if (best) return best; }
    return solid[0] ?? hits[0] ?? null;
  }
  private setHover(id: string | null) { if (id === this.hovered) return; const o = this.hovered && this.pieces.get(this.hovered); if (o) o.mats.forEach((m) => { m.userData.h = 0; }); this.hovered = id; this.ev.onHover?.(id); this.renderer.domElement.style.cursor = id ? 'pointer' : this.mode === 'walk' ? 'crosshair' : 'grab'; }
  private leaveScripted() { if (this.mode === 'tour' || this.mode === 'focus') { this.flight = null; this.goWalkHere(); } }
  private goWalkHere() { this.stopTour(); this.dolly = null; this.eye.p.copy(this.camera.position); const y = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ'); this.eye.yaw = this.eye.gy = y.y; this.eye.pit = this.eye.gp = y.x; this.eye.fov = Math.max(52, this.camera.fov); this.setMode('walk'); }
  private bindInput() {
    const el = this.renderer.domElement; const on = <T extends Event>(t: EventTarget, n: string, f: (e: T) => void, o?: AddEventListenerOptions) => { t.addEventListener(n, f as EventListener, o); this.cleanup.push(() => t.removeEventListener(n, f as EventListener, o)); };
    on<PointerEvent>(el, 'pointerdown', (e) => { el.setPointerCapture(e.pointerId); this.touches.set(e.pointerId, [e.clientX, e.clientY]); this.ptr = { down: true, x: e.clientX, y: e.clientY, moved: 0, id: e.pointerId }; this.pinch = 0; });
    on<PointerEvent>(el, 'pointermove', (e) => {
      if (!this.ptr.down) { if (this.mode !== 'tour' && !this.flight && e.pointerType === 'mouse') { const h = this.pick(e.clientX, e.clientY); this.setHover(h && !h.object.userData.rug ? (h.object.userData.id as string) : null); } return; }
      const o = this.touches.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; this.touches.set(e.pointerId, [e.clientX, e.clientY]); this.ptr.moved += Math.abs(dx) + Math.abs(dy);
      if (this.touches.size === 2) { const [a, b] = [...this.touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (this.pinch) this.zoom(this.pinch / d); this.pinch = d; return; } if (this.ptr.moved < 5) return; if (this.mode === 'tour' || this.mode === 'focus') this.leaveScripted();
      if (this.mode === 'orbit') { this.orb.gaz -= dx * 0.005; this.orb.gel = clamp(this.orb.gel + dy * 0.004, 0.12, 1.42); } else { this.eye.gy += dx * 0.0034; this.eye.gp = clamp(this.eye.gp + dy * 0.0034, -1.15, 1.1); }
    });
    const up = (e: PointerEvent) => { this.touches.delete(e.pointerId); if (!this.ptr.down || e.pointerId !== this.ptr.id) return; this.ptr.down = false; if (this.ptr.moved > 6 || this.flight || e.type === 'pointercancel') return; const h = this.pick(e.clientX, e.clientY); if (h && !h.object.userData.rug) { this.ev.onSelect?.(h.object.userData.id as string); return; } if (this.mode === 'tour') { this.leaveScripted(); return; } if (this.floorMesh) { const f = this.ray.intersectObject(this.floorMesh, false)[0]; if (f) { if (this.mode === 'orbit') { this.setMode('walk'); const p = this.freeNear(f.point); const c = this.orb.t; this.fly(p, new THREE.Vector3(p.x + (c.x - p.x || 0.01), 1.3, p.z + (c.z - p.z || 0.01)), 62, 1.8); } else { if (this.mode === 'focus') this.goWalkHere(); this.eye.to = this.freeNear(f.point); } this.ev.onSelect?.(null); } } }; on<PointerEvent>(el, 'pointerup', up); on<PointerEvent>(el, 'pointercancel', up);
    on<WheelEvent>(el, 'wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0011)); }, { passive: false }); const typing = (e: KeyboardEvent) => (e.target as HTMLElement)?.closest?.('input,textarea,select,[role=slider]');
    on<KeyboardEvent>(window, 'keydown', (e) => { if (typing(e) || e.metaKey || e.ctrlKey) return; if (/^(Key[WASD]|Arrow)/.test(e.code)) { if (this.mode === 'orbit' && !this.flight && /^Key/.test(e.code)) this.goWalk(); else if (/^Key/.test(e.code)) this.leaveScripted(); this.keys.add(e.code); } if (e.code === 'ShiftLeft') this.keys.add(e.code); }); on<KeyboardEvent>(window, 'keyup', (e) => { this.keys.delete(e.code); }); on(window, 'blur', () => this.keys.clear());
  }
  private freeNear(p: THREE.Vector3) { for (let r = 0; r < 2.4; r += 0.12) for (let a = 0; a < 16; a++) { const x = p.x + Math.cos((a / 16) * 6.283) * r, z = p.z + Math.sin((a / 16) * 6.283) * r; if (!this.blocked(x, z)) return new THREE.Vector3(x, 1.58, z); } return this.wideShot().p; }
  private zoom(f: number) { if (this.mode === 'orbit') this.orb.gr = clamp(this.orb.gr * f, 4, 40); else { this.leaveScripted(); this.eye.fov = clamp(this.eye.fov * f, 32, 78); } }

  /* ------------------------------------------------ frame */
  setQuality(q: 'high' | 'fast') { this.quality = q; this.ao.configuration.halfRes = true; this.ao.configuration.aoSamples = q === 'high' ? 16 : 8; this.composer.multisampling = q === 'high' ? 4 : 0; this.resize(); this.ev.onQuality?.(q); }
  private resize() { const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1, dpr = Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 1.75 : 1); this.renderer.setPixelRatio(dpr); this.composer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); const k = this.quality === 'high' ? 0.5 : 0.33; this.floorRefl.rt.setSize(Math.round(w * dpr * k), Math.round(h * dpr * k)); this.mirrorRefl.rt.setSize(Math.round(w * dpr * 0.75), Math.round(h * dpr * 0.75)); for (const p of [this.dust, this.sparks]) (p.material as THREE.ShaderMaterial).uniforms.uH.value = h * dpr; }
  private frame = (now: number) => {
    if (this.disposed) return; this.raf = requestAnimationFrame(this.frame); const raw = (now - this.last) / 1000, dt = Math.min(0.05, Math.max(0.001, raw)); this.last = now; this.time += dt; this.frames++; this.fpsT += raw;
    if (this.fpsT > 2) { const fps = this.frames / this.fpsT; this.frames = 0; this.fpsT = 0; if (fps < 34 && !document.hidden) { if (++this.slow >= 3 && this.quality === 'high') this.setQuality('fast'); } else this.slow = 0; }
    for (const a of [...this.anims]) { a.t = Math.min(1, a.t + dt / a.d); a.fn(a.t); this.shadowDirty = Math.max(1, this.shadowDirty); if (a.t >= 1) { this.anims.splice(this.anims.indexOf(a), 1); a.ok(); } }
    const T = this.tour; if (T && !T.paused && !this.flight && !this.busy && !this.selected) { T.t += dt; if (T.t > T.hold) this.tourGo(T.i + 1); }
    this.moveCamera(dt); this.liftView(dt); this.applyDay(dt); const c = this.camera.position, M = this.room, [x0, z0, x1, z1] = M.bounds; const outside = c.x < x0 || c.x > x1 || c.z < z0 || c.z > z1 || c.y > M.height; const k = this.settled ? 1 - Math.exp(-dt * 7) : 1;
    M.walls.forEach((w, i) => { const behind = (c.x - w.p[0]) * w.n[0] + (c.z - w.p[2]) * w.n[2] < 0.02, u = this.wallFx[i].uCut; const want = behind ? -0.05 : M.height + 0.1; u.value += (want - u.value) * k; if (Math.abs(u.value - want) < 0.01) u.value = want; }); this.glass.forEach((g) => { g.m.visible = this.wallFx[g.wall].uCut.value > M.height * 0.9; });
    const cf = this.ceilFx.uFade; cf.value = clamp(cf.value + (c.y > M.height - 0.05 ? -1 : 1) * (this.settled ? dt * 3 : 1), 0, 1); const so = this.skyU.uOut; so.value += ((outside ? 1 : 0) - so.value) * (this.settled ? 1 - Math.exp(-dt * 5) : 1); this.settled = true; if (this.shafts) this.shafts.visible = this.sun.visible;
    this.stepParticles(dt); this.sky.position.copy(c); if (this.shadowDirty > 0) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty--; } if (!this.probeQueue.length && this.probesStale) { this.probesStale = false; this.probeQueue = [this.shellProbe, ...[...this.pieces.values()].map((p) => p.probe)]; } if (this.probeQueue.length) this.updateProbes(); this.sky.position.copy(c);
    if (this.floorMesh) { const f = new THREE.Vector3(0, 0.001, 0); this.floorRefl.render(this.renderer, this.scene, this.camera, f, new THREE.Vector3(0, 1, 0), this.noReflect); }
    if (this.mirror) { const d = this.camera.position.clone().sub(this.mirror.p); if (d.dot(this.mirror.n) > 0 && this.quality === 'high') this.mirrorRefl.render(this.renderer, this.scene, this.camera, this.mirror.p, this.mirror.n, [this.mirror.mesh, ...this.noReflect.filter((o) => o !== this.floorMesh)]); }
    this.composer.render(dt); this.ev.onTick?.();
  };
  private stepParticles(dt: number) {
    const [x0, z0, x1, z1] = this.room.bounds, p = this.dust.geometry.attributes.position as THREE.BufferAttribute, a = this.dust.geometry.attributes.a as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { if (p.getY(i) < -10) { p.setXYZ(i, lerp(x0, x1, Math.random()), Math.random() * this.room.height, lerp(z0, z1, Math.random())); } p.setXYZ(i, p.getX(i) + Math.sin(this.time * 0.23 + i) * 0.028 * dt, ((p.getY(i) + (Math.sin(i * 7.1) * 0.02 - 0.004) * dt + this.room.height) % this.room.height), p.getZ(i) + Math.cos(this.time * 0.19 + i * 1.7) * 0.028 * dt); a.setX(i, (0.3 + 0.7 * Math.max(0, Math.sin(this.time * 0.7 + i * 2.3))) * 0.5 * (1 - this.skyU.uOut.value)); } p.needsUpdate = a.needsUpdate = true;
    const q = this.sparks.geometry.attributes.position as THREE.BufferAttribute, b = this.sparks.geometry.attributes.a as THREE.BufferAttribute; let live = false; this.sparkData.forEach((s, i) => { if (s.life <= 0) { b.setX(i, 0); return; } live = true; s.life -= dt; s.v.y += 0.12 * dt; q.setXYZ(i, q.getX(i) + s.v.x * dt, q.getY(i) + s.v.y * dt, q.getZ(i) + s.v.z * dt); b.setX(i, clamp(s.life * 1.6, 0, 1)); }); this.sparks.visible = live; q.needsUpdate = b.needsUpdate = true;
  }
  stats() { return { calls: this.renderer.info.render.calls, tris: this.renderer.info.render.triangles, exposure: this.exposure, quality: this.quality, mode: this.mode, pieces: this.pieces.size, programs: this.renderer.info.programs?.length }; }
  dispose() { this.disposed = true; cancelAnimationFrame(this.raf); this.resizeObs.disconnect(); this.cleanup.forEach((f) => f()); [...this.pieces.values()].forEach((p) => this.removePiece(p)); this.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); ([] as THREE.Material[]).concat(m.material).forEach((x) => x.dispose()); } }); this.kitTex.forEach((t) => t.dispose()); this.mixer?.rt.dispose(); this.floorRefl.rt.dispose(); this.mirrorRefl.rt.dispose(); this.shellProbe.rt?.dispose(); this.pmrem.dispose(); this.composer.dispose(); disposeTextures(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}

/** Authored size (width, depth, height) of each kit model; items scale from this. */
const NOMINAL: Record<string, V3> = {
  'bed-queen-linen': [1.68, 2.12, 1], 'bed-king-suite': [1.98, 2.18, 1.08], 'bed-single-compact': [1.06, 2, 0.92], 'bed-platform-charcoal': [1.62, 2.08, 0.88], 'sofa-slate-3seat': [2.2, 0.92, 0.82], 'sofa-boucle-lounge': [2.65, 1, 0.84], 'sofa-loveseat-2seat': [1.65, 0.88, 0.8],
  'table-coffee-walnut': [1.2, 0.6, 0.4], 'table-dining-oak': [1.9, 0.96, 0.76], 'table-study-desk': [1.4, 0.65, 0.75], 'table-nightstand': [0.5, 0.42, 0.54], 'wardrobe-hinged-4d': [1.8, 0.6, 2.2], 'wardrobe-sliding-mirror': [2.2, 0.62, 2.25], 'wardrobe-corner-l': [1.2, 1.2, 2.2],
  'chair-modern-armchair': [0.74, 0.68, 0.84], 'chair-accent-olive': [0.56, 0.56, 0.82], 'chair-lounge-rust': [0.76, 0.74, 0.78], 'chair-midcentury-leather': [0.8, 0.94, 0.93], 'chair-tufted-dining': [0.36, 0.47, 0.8], 'media-tv-55': [1.24, 0.08, 0.72], 'media-tv-65': [1.46, 0.08, 0.84], 'media-console-walnut': [1.8, 0.42, 0.52], 'storage-sideboard-3d': [1.6, 0.44, 0.78], 'storage-bookshelf-3d': [1, 0.34, 1.85],
  'decor-floor-lamp': [0.42, 0.42, 1.62], 'decor-pendant': [0.52, 0.52, 0.3], 'decor-curtain': [0.62, 0.15, 2.7], 'decor-rug': [2.4, 1.6, 0.012], 'decor-art': [0.7, 0.035, 0.95], 'decor-plant': [0.54, 0.58, 1.24],
  'table-coffee-travertine': [1.1, 0.7, 0.36], 'table-coffee-round': [0.9, 0.9, 0.38], 'table-nightstand-drum': [0.46, 0.46, 0.52],
};
