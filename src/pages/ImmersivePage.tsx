import {
  ArrowLeftRight,
  ChevronDown,
  CloudRain,
  ExternalLink,
  Footprints,
  LayoutGrid,
  Loader2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Tv,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Button } from '../components/ui/button';
import { Slider } from '../components/ui/slider';
import { cn } from '../lib/utils';
import { CATALOG_MAP, FINISHES, getFinish } from '../scene/catalog';
import { createSceneFromPreset, ROOM_PRESETS } from '../scene/presets';
import type { RoomScene } from '../scene/schema';
import { formatDimensions3D } from '../scene/units';
import { buildSwapOp, detectVariantGroup, getVariantsForGroup, variantThumb } from '../scene/variants';
import { checkVariantFitsInRoom } from '../scene/fitCheck';
import { buildInstantFurnitureGroup } from '../scene/liveSwapMesh';
import { useRoomStore } from '../state/useRoomStore';

interface LightmapEntry {
  url: string;
  max: number;
}

interface LampMeta {
  id: string;
  label: string;
  atlas: 'lampsA' | 'lampsB';
  channel: number;
  defaultColor: string;
  defaultPower: number;
  defaultOn: boolean;
  pos?: [number, number, number];
}

interface ZoneMeta {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  lowerWalls: boolean;
}

interface ImmersiveManifest {
  id: string;
  slug?: string;
  name: string;
  centerX?: number;
  centerZ?: number;
  widthM: number;
  depthM: number;
  ceilingHeight: number;
  model: string;
  skyline?: {
    day: string;
    dusk: string;
    night: string;
  };
  lightmaps: Record<'morning' | 'evening' | 'night' | 'cloudy' | 'fill' | 'lampsA' | 'lampsB', LightmapEntry>;
  lamps: LampMeta[];
  zones: ZoneMeta[];
}

interface LampState {
  on: boolean;
  power: number;
  color: string;
}

interface BakeJobStatus {
  slug: string;
  roomName?: string;
  status: 'queued' | 'running' | 'encoding' | 'done' | 'error' | 'missing';
  stage: string;
  percent: number;
  elapsedSec?: number;
  error?: string;
  manifestUrl?: string;
}

interface TimePreset {
  id: string;
  label: string;
  hour: number;
  mode: 'morning' | 'dinner' | 'movie' | 'night';
}

const TIME_PRESETS: TimePreset[] = [
  { id: 'morning', label: 'Morning', hour: 8.5, mode: 'morning' },
  { id: 'dinner', label: 'Dinner', hour: 18.5, mode: 'dinner' },
  { id: 'movie', label: 'Movie night', hour: 21.5, mode: 'movie' },
  { id: 'night', label: 'Good night', hour: 23.5, mode: 'night' },
];

const LAMP_COLORS = ['#ffe4be', '#ffd28a', '#ffffff', '#ffab70', '#8ab8ff', '#c9a6ff'];

function slugify(raw: string): string {
  return (
    raw
      .replace(/^room-/, '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'grand-hall'
  );
}

function computeDayWeights(hourRaw: number, rainOn: boolean) {
  const h = ((hourRaw % 24) + 24) % 24;
  let morning = 0;
  let evening = 0;
  let night = 0;
  let cloudy = 0;

  if (h < 5.0) night = 1;
  else if (h < 8.0) {
    const t = (h - 5.0) / 3.0;
    night = 1 - t;
    morning = t;
  } else if (h < 13.0) morning = 1;
  else if (h < 16.0) {
    const t = (h - 13.0) / 3.0;
    morning = 1 - t * 0.45;
    evening = t * 0.45;
  } else if (h < 19.0) {
    const t = (h - 16.0) / 3.0;
    morning = (1 - t) * 0.55;
    evening = 0.45 + t * 0.55;
  } else if (h < 21.5) {
    const t = (h - 19.0) / 2.5;
    evening = 1 - t;
    night = t;
  } else night = 1;

  if (rainOn) {
    const shift = (morning + evening * 0.5) * 0.65;
    cloudy = shift;
    morning *= 0.35;
    evening *= 0.65;
  }

  const sum = Math.max(0.0001, morning + evening + night + cloudy);
  morning /= sum;
  evening /= sum;
  night /= sum;
  cloudy /= sum;

  const skyDay = THREE.MathUtils.clamp(morning * 1.15 + cloudy * 0.9, 0, 1);
  const skyDusk = THREE.MathUtils.clamp(evening * 1.25, 0, 1);
  const skyNight = THREE.MathUtils.clamp(night * 1.2, 0, 1);

  const cNight = new THREE.Color('#090d16');
  const cDusk = new THREE.Color('#272238');
  const cDay = new THREE.Color('#202834');
  const cRain = new THREE.Color('#1a212c');
  const bg = new THREE.Color(
    cNight.r * night + cDusk.r * evening + cDay.r * morning + cRain.r * cloudy,
    cNight.g * night + cDusk.g * evening + cDay.g * morning + cRain.g * cloudy,
    cNight.b * night + cDusk.b * evening + cDay.b * morning + cRain.b * cloudy
  );

  return { morning, evening, night, cloudy, skyDay, skyDusk, skyNight, bg };
}

function formatClock(hourRaw: number) {
  const totalMin = Math.floor((((hourRaw % 24) + 24) % 24) * 60);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const LM_VERT = /* glsl */ `
  attribute vec2 uv1;
  uniform mat3 uUvTransform;
  varying vec2 vUv;
  varying vec2 vLmUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = (uUvTransform * vec3(uv, 1.0)).xy;
    vLmUv = uv1;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const LM_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform float uAlphaCutout;
  uniform float uRoughness;
  uniform float uMetalness;
  uniform float uClipY;
  uniform float uIsFurn;
  uniform int uHideCount;
  uniform vec3 uHideMin[12];
  uniform vec3 uHideMax[12];

  uniform sampler2D uLmMorning;
  uniform sampler2D uLmEvening;
  uniform sampler2D uLmNight;
  uniform sampler2D uLmCloudy;
  uniform sampler2D uLmFill;
  uniform sampler2D uLmLampsA;
  uniform sampler2D uLmLampsB;

  uniform float uMaxMorning;
  uniform float uMaxEvening;
  uniform float uMaxNight;
  uniform float uMaxCloudy;
  uniform float uMaxFill;
  uniform float uMaxLampsA;
  uniform float uMaxLampsB;

  uniform vec4 uDayWeights;
  uniform float uFillWeight;
  uniform vec3 uLamp0;
  uniform vec3 uLamp1;
  uniform vec3 uLamp2;
  uniform vec3 uLamp3;
  uniform vec3 uLamp4;
  uniform vec3 uAmbient;
  uniform float uExposure;

  varying vec2 vUv;
  varying vec2 vLmUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  vec3 decodeSqrt(vec3 enc, float maxRange) {
    return enc * enc * maxRange;
  }

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    if (vWorldPos.y > uClipY) discard;

    // Instant 0ms cutout for up to 12 simultaneously replaced baked furniture pieces!
    if (uIsFurn > 0.5 && uHideCount > 0) {
      for (int i = 0; i < 12; i++) {
        if (i >= uHideCount) break;
        vec3 bMin = uHideMin[i];
        vec3 bMax = uHideMax[i];
        if (vWorldPos.x > bMin.x && vWorldPos.x < bMax.x && vWorldPos.y > bMin.y && vWorldPos.y < bMax.y && vWorldPos.z > bMin.z && vWorldPos.z < bMax.z) discard;
      }
    }

    vec4 texSample = texture2D(uMap, vUv);
    if (uAlphaCutout > 0.5 && texSample.a < 0.45) discard;

    // Three.js WebGL2 uploads SRGBColorSpace maps as SRGB8_ALPHA8 (already linear!)
    vec3 albedo = mix(uBaseColor, texSample.rgb * uBaseColor, uHasMap);

    vec3 lmM = decodeSqrt(texture2D(uLmMorning, vLmUv).rgb, uMaxMorning);
    vec3 lmE = decodeSqrt(texture2D(uLmEvening, vLmUv).rgb, uMaxEvening);
    vec3 lmN = decodeSqrt(texture2D(uLmNight, vLmUv).rgb, uMaxNight);
    vec3 lmC = decodeSqrt(texture2D(uLmCloudy, vLmUv).rgb, uMaxCloudy);
    vec3 lmF = decodeSqrt(texture2D(uLmFill, vLmUv).rgb, uMaxFill);

    vec3 la = decodeSqrt(texture2D(uLmLampsA, vLmUv).rgb, uMaxLampsA);
    vec3 lb = decodeSqrt(texture2D(uLmLampsB, vLmUv).rgb, uMaxLampsB);

    vec3 day = lmM * uDayWeights.x + lmE * uDayWeights.y + lmN * uDayWeights.z + lmC * uDayWeights.w;
    vec3 lamps = la.r * uLamp0 + la.g * uLamp1 + la.b * uLamp2 + lb.r * uLamp3 + lb.g * uLamp4;

    vec3 totalLight = day + lmF * uFillWeight + lamps + uAmbient;

    vec3 N = normalize(vWorldNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(cameraPosition - vWorldPos);
    float gloss = clamp(1.0 - uRoughness, 0.0, 1.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 keyDir = normalize(vec3(-0.35, 0.85, -0.45));
    vec3 H = normalize(keyDir + V);
    float specPow = mix(12.0, 96.0, gloss);
    float spec = pow(max(dot(N, H), 0.0), specPow) * gloss * 0.24;
    vec3 specTint = mix(vec3(1.0), albedo, uMetalness);

    vec3 col = (albedo * (1.0 - uMetalness * 0.32) * totalLight + specTint * totalLight * (spec + fresnel * gloss * 0.16)) * uExposure;
    col = acesFilm(col);

    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(luma), col, 1.08);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const SKY_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSkyDay;
  uniform sampler2D uSkyDusk;
  uniform sampler2D uSkyNight;
  uniform vec3 uWeights;
  uniform float uDim;
  uniform float uOpacity;
  varying vec2 vUv;

  vec3 acesSky(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  void main() {
    // Gentle penthouse horizon shift so both eye-level Walk and elevated Overview see soaring skyline + sky
    vec2 suv = vec2(vUv.x, clamp(vUv.y + 0.04, 0.005, 0.995));
    vec3 d = texture2D(uSkyDay, suv).rgb;
    vec3 s = texture2D(uSkyDusk, suv).rgb;
    vec3 n = texture2D(uSkyNight, suv).rgb;
    float wSum = max(0.0001, uWeights.x + uWeights.y + uWeights.z);
    vec3 col = ((d * uWeights.x + s * uWeights.y + n * uWeights.z) / wSum) * uDim * 1.15;
    col = acesSky(col);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, uOpacity);
  }
`;

function getTopGroupName(obj: THREE.Object3D, root: THREE.Object3D): string {
  let cur: THREE.Object3D = obj;
  while (cur.parent && cur.parent !== root) cur = cur.parent;
  return cur.name || obj.name;
}

function buildTourKeys(manifest: ImmersiveManifest): Array<{ t: number; pos: [number, number, number]; target: [number, number, number] }> {
  const zones = manifest.zones;
  if (zones.length >= 2) {
    const pts = [...zones, zones[0]];
    return pts.map((z, i) => ({
      t: i / (pts.length - 1),
      pos: z.pos,
      target: z.target,
    }));
  }
  const cx = manifest.centerX ?? 0;
  const cz = manifest.centerZ ?? 0;
  const span = Math.max(4, Math.hypot(manifest.widthM, manifest.depthM));
  return [
    { t: 0, pos: [cx - span * 0.72, span * 0.72, cz + span * 0.85], target: [cx, 0.8, cz] },
    { t: 0.5, pos: [cx + span * 0.72, span * 0.65, cz - span * 0.85], target: [cx, 0.8, cz] },
    { t: 1, pos: [cx - span * 0.72, span * 0.72, cz + span * 0.85], target: [cx, 0.8, cz] },
  ];
}

function sampleTour(
  keys: Array<{ t: number; pos: [number, number, number]; target: [number, number, number] }>,
  phase: number,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
) {
  const p = ((phase % 1) + 1) % 1;
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1].t) i++;
  const k0 = keys[i];
  const k1 = keys[i + 1];
  const raw = Math.max(0, Math.min(1, (p - k0.t) / Math.max(0.0001, k1.t - k0.t)));
  const e = raw * raw * (3 - 2 * raw);
  outPos.set(
    THREE.MathUtils.lerp(k0.pos[0], k1.pos[0], e),
    THREE.MathUtils.lerp(k0.pos[1], k1.pos[1], e),
    THREE.MathUtils.lerp(k0.pos[2], k1.pos[2], e)
  );
  outTarget.set(
    THREE.MathUtils.lerp(k0.target[0], k1.target[0], e),
    THREE.MathUtils.lerp(k0.target[1], k1.target[1], e),
    THREE.MathUtils.lerp(k0.target[2], k1.target[2], e)
  );
}

export function ImmersivePage({ showCustomWalkLink = false }: { showCustomWalkLink?: boolean }) {
  const { roomSlug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const activeScene = useRoomStore((s) => s.scene);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const applyOp = useRoomStore((s) => s.applyOp);

  const slug = slugify(roomSlug ?? 'grand-hall');
  const containerRef = useRef<HTMLDivElement>(null);
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [manifest, setManifest] = useState<ImmersiveManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [bakeJob, setBakeJob] = useState<BakeJobStatus | null>(null);
  const [bakeQuality, setBakeQuality] = useState<'draft' | 'final'>('draft');
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [replacingItem, setReplacingItem] = useState<{
    id: string;
    label: string;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    rot: number;
  } | null>(null);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(0);
  const [swappedOverrides, setSwappedOverrides] = useState<Record<string, (typeof activeScene.items)[number]>>({});
  const [origHideBoxes, setOrigHideBoxes] = useState<Record<string, { min: [number, number, number]; max: [number, number, number] }>>({});
  const liveSwapGroupRef = useRef<THREE.Group | null>(null);
  const hideUniformsRef = useRef<{
    uHideCount: { value: number };
    uHideMin: { value: THREE.Vector3[] };
    uHideMax: { value: THREE.Vector3[] };
  } | null>(null);
  const tvReplacedRef = useRef(false);
  const replaceBadgeRef = useRef<HTMLDivElement>(null);
  const replacingRef = useRef(replacingItem);
  useEffect(() => {
    replacingRef.current = replacingItem;
  }, [replacingItem]);

  const [hour, setHour] = useState(18.5);
  const [activePreset, setActivePreset] = useState<string>('dinner');
  const [activeZone, setActiveZone] = useState<string>('overview');
  const [tourOn, setTourOn] = useState(false);
  const [walkMode, setWalkMode] = useState(false);
  const [rainOn, setRainOn] = useState(false);
  const [autoCutaway, setAutoCutaway] = useState(true);
  const [exposure, setExposure] = useState(0.72);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lamps, setLamps] = useState<Record<string, LampState>>({});
  const replayTriggerRef = useRef(0);
  const clockLabelRef = useRef<HTMLParagraphElement>(null);

  const allRoomOptions = useMemo(() => {
    const presetItems = ROOM_PRESETS.filter((p) => p.id !== 'blank').map((p) => ({
      slug: p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id),
      presetId: p.id,
      name: p.name,
      category: p.category,
    }));
    const activeSlug = slugify(activeScene.id);
    if (activeScene.id !== 'room-blank' && !presetItems.some((i) => i.slug === activeSlug)) {
      presetItems.unshift({
        slug: activeSlug,
        presetId: '',
        name: activeScene.name,
        category: activeScene.category,
      });
    }
    return presetItems;
  }, [activeScene]);

  const currentRoomOption = allRoomOptions.find((r) => r.slug === slug);
  const displayName = manifest?.name ?? currentRoomOption?.name ?? slug;

  // Always include live swapped/added items so newly added pieces from Catalog stay selected in the drawer!
  const fitScene = useMemo(() => {
    const activeSlug = activeScene.id === 'room-living-dining-hall' ? 'grand-hall' : slugify(activeScene.id);
    const base =
      activeSlug === slug && activeScene.items.length > 0
        ? activeScene
        : (ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug)?.build() ?? activeScene);
    const overrideIds = Object.keys(swappedOverrides);
    if (overrideIds.length === 0) return base;
    const merged = base.items.map((it) => swappedOverrides[it.id] ?? it);
    for (const [id, ov] of Object.entries(swappedOverrides)) {
      if (!merged.some((m) => m.id === id)) merged.push(ov);
    }
    return { ...base, items: merged };
  }, [activeScene, slug, swappedOverrides]);
  const roomItems = fitScene.items;

  const swappableItems = useMemo(
    () =>
      roomItems
        .map((item) => ({ item, group: detectVariantGroup(item) }))
        .filter((e): e is { item: (typeof roomItems)[number]; group: NonNullable<ReturnType<typeof detectVariantGroup>> } => Boolean(e.group)),
    [roomItems]
  );

  const roomItemsRef = useRef(roomItems);
  useEffect(() => {
    roomItemsRef.current = roomItems;
  }, [roomItems]);

  const activeEntry = swappableItems.find((e) => e.item.id === selectedItemId) ?? swappableItems[0] ?? null;
  const activeVariants = activeEntry ? getVariantsForGroup(activeEntry.group) : [];
  const activeDef = activeEntry ? CATALOG_MAP.get(activeEntry.item.kind) : undefined;
  const activeFinishCategory = activeDef?.finishCategory ?? 'wood';
  const swapFinishes = useMemo(
    () => FINISHES.filter((f) => f.category === activeFinishCategory || (activeFinishCategory === 'wood' && f.category === 'metal')),
    [activeFinishCategory]
  );

  const stateRef = useRef({
    hour: 18.5,
    rainOn: false,
    autoCutaway: true,
    exposure: 0.72,
    tourOn: false,
    walkMode: false,
    tourPhase: 0,
    lamps: {} as Record<string, LampState>,
    camGoalPos: new THREE.Vector3(-7.4, 7.2, 8.8),
    camGoalTarget: new THREE.Vector3(0.2, 0.75, -0.2),
    isLerpingCam: false,
  });

  useEffect(() => {
    stateRef.current.rainOn = rainOn;
    stateRef.current.autoCutaway = autoCutaway;
    stateRef.current.exposure = exposure;
    stateRef.current.tourOn = tourOn;
    stateRef.current.walkMode = walkMode;
    stateRef.current.lamps = lamps;
  }, [rainOn, autoCutaway, exposure, tourOn, walkMode, lamps]);

  useEffect(() => {
    stateRef.current.hour = hour;
    if (clockLabelRef.current) clockLabelRef.current.textContent = formatClock(hour);
  }, [hour]);

  const refreshBakedList = useCallback(async () => {
    try {
      await fetch('/api/bakes');
    } catch {
      // bridge offline
    }
  }, []);

  useEffect(() => {
    refreshBakedList();
  }, [refreshBakedList]);

  const camStateRef = useRef<{ pos: [number, number, number]; target: [number, number, number] } | null>(null);
  const loadedSlugRef = useRef<string | null>(null);

  const loadManifestForSlug = useCallback(async (targetSlug: string, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setManifest(null);
      setTourOn(false);
    }
    try {
      const res = await fetch(`/immersive/${targetSlug}/scene.json?t=${Date.now()}`);
      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok || !contentType.includes('application/json')) {
        if (!silent) {
          try {
            const jr = await fetch(`/api/bake/${targetSlug}`);
            if (jr.ok) {
              const jdata = (await jr.json()) as BakeJobStatus;
              setBakeJob(jdata);
            } else {
              setBakeJob({ slug: targetSlug, status: 'missing', stage: 'Ready to prepare room lighting', percent: 0 });
            }
          } catch {
            setBakeJob({ slug: targetSlug, status: 'missing', stage: 'Ready to prepare room lighting', percent: 0 });
          }
        }
        return false;
      }
      const data = (await res.json()) as ImmersiveManifest;
      if (!silent) {
        const initLamps: Record<string, LampState> = {};
        for (const l of data.lamps) {
          initLamps[l.id] = { on: l.defaultOn, power: l.defaultPower, color: l.defaultColor };
        }
        setLamps(initLamps);
        stateRef.current.lamps = initLamps;
        setActiveZone(data.zones[0]?.id ?? 'overview');
        if (data.zones[0]) {
          stateRef.current.camGoalPos.set(...data.zones[0].pos);
          stateRef.current.camGoalTarget.set(...data.zones[0].target);
        }
        camStateRef.current = null;
      }
      setManifest(data);
      setBakeJob(null);
      setCacheBust(Date.now());
      return true;
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setSwappedOverrides({});
    setOrigHideBoxes({});
    const activeSlug = activeScene.id === 'room-living-dining-hall' ? 'grand-hall' : slugify(activeScene.id);
    if (activeSlug !== slug) {
      const mp = ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug);
      if (mp) loadPreset(mp.id);
    }
    loadManifestForSlug(slug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, loadManifestForSlug]);

  // Trigger real Blender lighting update for any room (fast ~10s swap tier, draft ~40s, or final ~3m)
  const startBake = useCallback(
    async (targetSlug: string, quality: 'fast' | 'draft' | 'final', overrideScene?: RoomScene) => {
      let sceneToBake: RoomScene;
      const matchPreset = ROOM_PRESETS.find((p) => slugify(p.id) === targetSlug || (targetSlug === 'grand-hall' && p.id === 'living-dining-hall'));
      if (overrideScene) {
        sceneToBake = overrideScene;
      } else if (slugify(activeScene.id) === targetSlug && activeScene.walls.length > 0) {
        sceneToBake = activeScene;
      } else if (matchPreset) {
        sceneToBake = createSceneFromPreset(matchPreset.id);
      } else {
        sceneToBake = activeScene;
      }

      setBakeJob({
        slug: targetSlug,
        roomName: sceneToBake.name,
        status: 'queued',
        stage: 'Submitting job to Blender Cycles…',
        percent: 2,
        elapsedSec: 0,
      });
      try {
        const res = await fetch('/api/bake', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug: targetSlug, scene: sceneToBake, quality }),
        });
        const data = (await res.json()) as BakeJobStatus;
        setBakeJob(data);
      } catch (err) {
        setBakeJob({
          slug: targetSlug,
          status: 'error',
          stage: 'Bridge unreachable',
          percent: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [activeScene]
  );

  // Instant 0ms GPU cutout helper for any replaced item's baked bounding box
  // Strictly starts at y >= 0.022m so rugs/carpets underneath (top y ~0.0155m) are NEVER damaged!
  const computeItemBox = useCallback((it: (typeof roomItems)[number]) => {
    const c = Math.abs(Math.cos(it.rotation));
    const s = Math.abs(Math.sin(it.rotation));
    const pad = it.kind === 'bed' ? 0.09 : 0.05;
    const hwX = (it.width * c + it.depth * s) * 0.5 + pad;
    const hwZ = (it.width * s + it.depth * c) * 0.5 + pad;
    const topY = it.elevation + Math.max(0.5, it.height) + (it.kind === 'nightstand' ? 0.36 : it.kind === 'bed' ? 0.28 : 0.08);
    const minY = it.elevation < 0.04 ? 0.022 : Math.max(0.022, it.elevation - 0.01);
    return {
      min: [it.x - hwX, minY, it.z - hwZ] as [number, number, number],
      max: [it.x + hwX, topY, it.z + hwZ] as [number, number, number],
    };
  }, []);

  // Push live replacement meshes & hide-box uniforms instantly (0ms, zero re-bake!)
  useEffect(() => {
    const grp = liveSwapGroupRef.current;
    const hu = hideUniformsRef.current;
    if (!grp || !hu) return;
    while (grp.children.length > 0) grp.remove(grp.children[0]);
    const boxes = Object.values(origHideBoxes).slice(0, 12);
    hu.uHideCount.value = boxes.length;
    for (let i = 0; i < 12; i++) {
      if (boxes[i]) {
        hu.uHideMin.value[i].set(...boxes[i].min);
        hu.uHideMax.value[i].set(...boxes[i].max);
      }
    }
    const origIds = new Set(Object.keys(origHideBoxes));
    const hasTvSwap =
      Object.values(swappedOverrides).some((it) => it.kind === 'tv') ||
      ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug)
        ?.build()
        .items.some((it) => it.kind === 'tv' && origIds.has(it.id)) === true;
    tvReplacedRef.current = hasTvSwap;
    for (const item of Object.values(swappedOverrides)) {
      grp.add(buildInstantFurnitureGroup(item));
    }
  }, [swappedOverrides, origHideBoxes, manifest, slug]);

  // Swap any item INSTANTLY in <1ms (zero waiting, zero reload, zero re-bake!)
  const handleReplaceInBaked = useCallback(
    (item: (typeof roomItems)[number], variant: ReturnType<typeof getVariantsForGroup>[number]) => {
      const op = buildSwapOp(item, variant);
      if (op.type !== 'update_item') return;
      const curScene = useRoomStore.getState().scene;
      const curSlug = curScene.id === 'room-living-dining-hall' ? 'grand-hall' : slugify(curScene.id);
      if (curSlug !== slug || !curScene.items.some((i) => i.id === item.id)) {
        const mp = ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug);
        if (mp) loadPreset(mp.id);
      }
      if (useRoomStore.getState().scene.items.some((i) => i.id === item.id)) {
        applyOp(op);
      }
      setOrigHideBoxes((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: computeItemBox(item) }));
      const nextItem: (typeof roomItems)[number] = {
        ...item,
        ...op.patch,
        ...(op.patch.kind && op.patch.kind !== 'custom_model' ? { modelUrl: undefined } : {}),
      };
      setSwappedOverrides((prev) => ({ ...prev, [item.id]: nextItem }));
    },
    [applyOp, computeItemBox, loadPreset, slug]
  );

  const handleFinishInBaked = useCallback(
    (item: (typeof roomItems)[number], finishId: string) => {
      const curScene = useRoomStore.getState().scene;
      const curSlug = curScene.id === 'room-living-dining-hall' ? 'grand-hall' : slugify(curScene.id);
      if (curSlug !== slug || !curScene.items.some((i) => i.id === item.id)) {
        const mp = ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug);
        if (mp) loadPreset(mp.id);
      }
      if (useRoomStore.getState().scene.items.some((i) => i.id === item.id)) {
        applyOp({ type: 'update_item', itemId: item.id, patch: { finishId } });
      }
      setOrigHideBoxes((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: computeItemBox(item) }));
      const nextItem = { ...item, finishId };
      setSwappedOverrides((prev) => ({ ...prev, [item.id]: nextItem }));
    },
    [applyOp, computeItemBox, loadPreset, slug]
  );

  // When arriving from Catalog after placing/replacing an item (?swapId=...), apply it AND focus the camera cleanly on it!
  useEffect(() => {
    const swapId = searchParams.get('swapId');
    if (!swapId || !manifest) return;
    setSearchParams({}, { replace: true });
    const updated = activeScene.items.find((i) => i.id === swapId);
    const matchPreset = ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug);
    const orig = matchPreset?.build().items.find((i) => i.id === swapId);
    if (updated) {
      if (orig) setOrigHideBoxes((prev) => ({ ...prev, [swapId]: computeItemBox(orig) }));
      setSwappedOverrides((prev) => ({ ...prev, [swapId]: updated }));
      setSelectedItemId(swapId);
      setReplaceOpen(true);

      // Smoothly frame & focus the camera straight onto the newly placed/replaced item!
      const cx = manifest.centerX ?? 0;
      const cz = manifest.centerZ ?? 0;
      const tx = updated.x;
      const ty = updated.elevation + Math.max(0.35, updated.height * 0.45);
      const tz = updated.z;
      const dist = Math.max(2.6, Math.hypot(updated.width, updated.depth) * 1.45);
      // Stand toward the open interior side facing the item
      let dirX = cx - tx;
      let dirZ = cz - tz;
      const len = Math.hypot(dirX, dirZ);
      if (len < 0.2) {
        dirX = -0.65;
        dirZ = 0.76;
      } else {
        dirX /= len;
        dirZ /= len;
      }
      stateRef.current.tourOn = false;
      setTourOn(false);
      stateRef.current.camGoalTarget.set(tx, ty, tz);
      stateRef.current.camGoalPos.set(tx + dirX * dist, Math.min(manifest.ceilingHeight - 0.35, Math.max(1.85, ty + 1.2)), tz + dirZ * dist);
      stateRef.current.isLerpingCam = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, manifest]);

  // Poll bake progress rapidly (500ms) & hot-swap seamlessly the instant it completes!
  useEffect(() => {
    if (!bakeJob || !['queued', 'running', 'encoding'].includes(bakeJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/bake/${bakeJob.slug}`);
        if (!res.ok) return;
        const next = (await res.json()) as BakeJobStatus;
        setBakeJob(next);
        if (next.status === 'done') {
          await refreshBakedList();
          await loadManifestForSlug(next.slug, { silent: Boolean(manifest) });
          setReplacingItem(null);
        } else if (next.status === 'error') {
          setReplacingItem(null);
        }
      } catch {
        // retry next tick
      }
    }, 500);
    return () => clearInterval(timer);
  }, [bakeJob, refreshBakedList, loadManifestForSlug]);

  const lightsOnCount = useMemo(() => Object.values(lamps).filter((l) => l.on).length, [lamps]);

  // Mount Three.js custom PBR + Cycles lightmap viewer
  useEffect(() => {
    if (!manifest || !containerRef.current) return;
    const container = containerRef.current;

    const cx = manifest.centerX ?? 0;
    const cz = manifest.centerZ ?? 0;
    const hw = Math.max(1.5, manifest.widthM / 2);
    const hd = Math.max(1.5, manifest.depthM / 2);
    const ceilH = manifest.ceilingHeight;
    const tourKeys = buildTourKeys(manifest);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color('#272238');
    scene.background = bgColor;

    const camera = new THREE.PerspectiveCamera(46, container.clientWidth / Math.max(1, container.clientHeight), 0.08, 220);
    const isHotSwap = loadedSlugRef.current === manifest.slug && camStateRef.current !== null;
    loadedSlugRef.current = manifest.slug ?? null;
    const z0 = manifest.zones[0];
    if (isHotSwap && camStateRef.current) {
      camera.position.set(...camStateRef.current.pos);
    } else {
      camera.position.set(...(z0?.pos ?? [cx - hw * 1.8, 6.2, cz + hd * 2.2]));
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 0.55;
    controls.maxDistance = Math.max(20, Math.hypot(hw, hd) * 4);
    if (isHotSwap && camStateRef.current) {
      controls.target.set(...camStateRef.current.target);
    } else {
      controls.target.set(...(z0?.target ?? [cx, 0.8, cz]));
    }
    controls.update();

    controls.addEventListener('start', () => {
      stateRef.current.isLerpingCam = false;
      if (stateRef.current.tourOn) {
        stateRef.current.tourOn = false;
        setTourOn(false);
      }
    });

    // Sleek floor plinth underneath room (never covers the exterior city skyline!)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(manifest.widthM + 0.5, manifest.depthM + 0.5),
      new THREE.MeshBasicMaterial({ color: '#090c14', transparent: true, opacity: 0.55 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.075, cz);
    scene.add(ground);

    const texLoader = new THREE.TextureLoader();
    const loadLm = (url: string) => {
      const tex = texLoader.load(url);
      tex.flipY = false;
      tex.colorSpace = THREE.NoColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      return tex;
    };

    const lmMorning = loadLm(`${manifest.lightmaps.morning.url}?v=${cacheBust}`);
    const lmEvening = loadLm(`${manifest.lightmaps.evening.url}?v=${cacheBust}`);
    const lmNight = loadLm(`${manifest.lightmaps.night.url}?v=${cacheBust}`);
    const lmCloudy = loadLm(`${manifest.lightmaps.cloudy.url}?v=${cacheBust}`);
    const lmFill = loadLm(`${manifest.lightmaps.fill.url}?v=${cacheBust}`);
    const lmLampsA = loadLm(`${manifest.lightmaps.lampsA.url}?v=${cacheBust}`);
    const lmLampsB = loadLm(`${manifest.lightmaps.lampsB.url}?v=${cacheBust}`);

    const skyDayTex = texLoader.load(`${manifest.skyline?.day ?? '/immersive/grand-hall/city_skyline_day.jpg'}?v=4k3`);
    const skyDuskTex = texLoader.load(`${manifest.skyline?.dusk ?? '/immersive/grand-hall/city_skyline_dusk.jpg'}?v=4k3`);
    const skyNightTex = texLoader.load(`${manifest.skyline?.night ?? '/immersive/grand-hall/city_skyline_night.jpg'}?v=4k3`);
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    for (const st of [skyDayTex, skyDuskTex, skyNightTex]) {
      st.wrapS = THREE.RepeatWrapping;
      st.wrapT = THREE.ClampToEdgeWrapping;
      st.repeat.set(1, 1);
      st.anisotropy = maxAniso;
      st.colorSpace = THREE.SRGBColorSpace;
    }
    const skyUniforms = {
      uSkyDay: { value: skyDayTex },
      uSkyDusk: { value: skyDuskTex },
      uSkyNight: { value: skyNightTex },
      uWeights: { value: new THREE.Vector3(0.2, 0.8, 0.1) },
      uDim: { value: 1.0 },
      uOpacity: { value: 1.0 },
    };
    // Full seamless 360° equirectangular sky sphere (zero top edge cutoff, zero parallax!)
    const skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(95, 72, 40),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    // Align u = 0.50 (hero skyline) dead-center facing north (-Z) windows!
    skyMesh.rotation.y = Math.PI / 2;
    scene.add(skyMesh);

    const sharedUniforms = {
      uLmMorning: { value: lmMorning },
      uLmEvening: { value: lmEvening },
      uLmNight: { value: lmNight },
      uLmCloudy: { value: lmCloudy },
      uLmFill: { value: lmFill },
      uLmLampsA: { value: lmLampsA },
      uLmLampsB: { value: lmLampsB },
      uMaxMorning: { value: manifest.lightmaps.morning.max },
      uMaxEvening: { value: manifest.lightmaps.evening.max },
      uMaxNight: { value: manifest.lightmaps.night.max },
      uMaxCloudy: { value: manifest.lightmaps.cloudy.max },
      uMaxFill: { value: manifest.lightmaps.fill.max },
      uMaxLampsA: { value: manifest.lightmaps.lampsA.max },
      uMaxLampsB: { value: manifest.lightmaps.lampsB.max },
      uDayWeights: { value: new THREE.Vector4(0, 1, 0, 0) },
      uFillWeight: { value: 0.2 },
      uLamp0: { value: new THREE.Vector3() },
      uLamp1: { value: new THREE.Vector3() },
      uLamp2: { value: new THREE.Vector3() },
      uLamp3: { value: new THREE.Vector3() },
      uLamp4: { value: new THREE.Vector3() },
      uAmbient: { value: new THREE.Vector3(0.085, 0.078, 0.07) },
      uExposure: { value: 0.72 },
      uHideCount: { value: 0 },
      uHideMin: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) },
      uHideMax: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) },
    };
    hideUniformsRef.current = sharedUniforms;

    // Room-matched lights & live container for instant 0ms furniture replacements matched to Cycles ACES lighting!
    const liveHemi = new THREE.HemisphereLight('#fff2dd', '#8a735c', 0.85);
    const liveKey = new THREE.DirectionalLight('#ffdfb0', 0.75);
    liveKey.position.set(cx + 2.4, ceilH + 2.2, cz + 2.0);
    const mainLampMeta = manifest.lamps[0];
    const liveLamp = new THREE.PointLight(
      mainLampMeta?.defaultColor ?? '#ffdca8',
      1.6,
      Math.max(7, Math.hypot(hw, hd) * 2.8),
      1.4
    );
    if (mainLampMeta?.pos) liveLamp.position.set(...mainLampMeta.pos);
    else liveLamp.position.set(cx, ceilH - 0.5, cz);
    scene.add(liveHemi, liveKey, liveLamp);
    const liveSwapGroup = new THREE.Group();
    liveSwapGroupRef.current = liveSwapGroup;
    scene.add(liveSwapGroup);

    const whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    whiteTex.needsUpdate = true;

    const wallGroups: Record<'north' | 'east' | 'south' | 'west', { clipMeshes: THREE.ShaderMaterial[]; hideObjs: THREE.Object3D[]; clipVal: number }> = {
      north: { clipMeshes: [], hideObjs: [], clipVal: ceilH + 1.0 },
      east: { clipMeshes: [], hideObjs: [], clipVal: ceilH + 1.0 },
      south: { clipMeshes: [], hideObjs: [], clipVal: ceilH + 1.0 },
      west: { clipMeshes: [], hideObjs: [], clipVal: ceilH + 1.0 },
    };

    let ceilObj: THREE.Object3D | null = null;
    let furnObj: THREE.Object3D | null = null;
    let floorObj: THREE.Object3D | null = null;
    let tvScreenMesh: THREE.Mesh | null = null;
    const tvBakedObjs = new Set<THREE.Object3D>();
    const bulbMeshes: Array<{ id: string; mat: THREE.MeshBasicMaterial }> = [];

    const tvCanvas = document.createElement('canvas');
    tvCanvas.width = 256;
    tvCanvas.height = 144;
    const tvCtx = tvCanvas.getContext('2d');
    const tvTex = new THREE.CanvasTexture(tvCanvas);
    tvTex.colorSpace = THREE.SRGBColorSpace;

    const rainCount = 420;
    const rainGeo = new THREE.BufferGeometry();
    const rainPos = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const side = i % 4;
      let rx = cx;
      let rz = cz;
      if (side === 0) { rx = cx + (Math.random() - 0.5) * (manifest.widthM + 6); rz = cz - hd - 0.9 - Math.random() * 2.2; }
      else if (side === 1) { rx = cx + (Math.random() - 0.5) * (manifest.widthM + 6); rz = cz + hd + 0.9 + Math.random() * 2.2; }
      else if (side === 2) { rx = cx - hw - 0.9 - Math.random() * 2.2; rz = cz + (Math.random() - 0.5) * (manifest.depthM + 6); }
      else { rx = cx + hw + 0.9 + Math.random() * 2.2; rz = cz + (Math.random() - 0.5) * (manifest.depthM + 6); }
      const ry = Math.random() * 5.2;
      const idx = i * 6;
      rainPos[idx] = rx; rainPos[idx + 1] = ry; rainPos[idx + 2] = rz;
      rainPos[idx + 3] = rx; rainPos[idx + 4] = ry - 0.45; rainPos[idx + 5] = rz;
    }
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: '#b8d4f4', transparent: true, opacity: 0.46 })
    );
    rainLines.visible = false;
    scene.add(rainLines);

    let introTime = isHotSwap ? 3.0 : 0;
    let lastReplay = replayTriggerRef.current;

    const loader = new GLTFLoader();
    loader.load(`${manifest.model}?v=${cacheBust}`, (gltf) => {
      const root = gltf.scene;
      root.traverse((obj) => {
        const groupName = getTopGroupName(obj, root);
        if (obj.name === 'Room_Ceiling') ceilObj = obj;
        if (obj.name === 'Room_Furniture') furnObj = obj;
        if (obj.name === 'Room_Floor') floorObj = obj;

        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;

        let wallSide: 'north' | 'east' | 'south' | 'west' | null = null;
        if (groupName.startsWith('Wall_north') || groupName.startsWith('WallAttach_north') || groupName.startsWith('Curtain_n') || groupName === 'ArtFrame' || groupName === 'ArtCanvas') wallSide = 'north';
        else if (groupName.startsWith('Wall_east') || groupName.startsWith('WallAttach_east') || groupName.startsWith('Curtain_e')) wallSide = 'east';
        else if (groupName.startsWith('Wall_south') || groupName.startsWith('WallAttach_south') || groupName.startsWith('Curtain_s') || groupName === 'TvBezel') wallSide = 'south';
        else if (groupName.startsWith('Wall_west') || groupName.startsWith('WallAttach_west') || groupName.startsWith('Curtain_w')) wallSide = 'west';

        if (groupName.includes('Dynamic_TvScreen') || mesh.name.includes('Dynamic_TvScreen')) {
          tvScreenMesh = mesh;
          tvBakedObjs.add(mesh);
          mesh.material = new THREE.MeshBasicMaterial({ map: tvTex });
          if (wallSide) wallGroups[wallSide].hideObjs.push(mesh);
          else wallGroups.south.hideObjs.push(mesh);
          return;
        }

        if (groupName.includes('Dynamic_Bulb_') || mesh.name.includes('Dynamic_Bulb_')) {
          const full = groupName.includes('Dynamic_Bulb_') ? groupName : mesh.name;
          const bMat = new THREE.MeshBasicMaterial({ color: '#ffe4be' });
          mesh.material = bMat;
          const lampIdx = full.includes('dining') ? 1 : full.includes('lounge') ? 0 : parseInt(full.replace(/\D/g, ''), 10) || 0;
          const lampId = manifest.lamps[lampIdx]?.id ?? manifest.lamps[0]?.id ?? 'lounge';
          bulbMeshes.push({ id: lampId, mat: bMat });
          return;
        }

        if (groupName.includes('Dynamic_ArcShade') || mesh.name.includes('Dynamic_ArcShade')) {
          const bMat = new THREE.MeshBasicMaterial({ color: '#ffd28a', side: THREE.DoubleSide });
          mesh.material = bMat;
          bulbMeshes.push({ id: 'floor', mat: bMat });
          return;
        }

        // Architectural recessed LED backlighting strips (behind headboards, TVs, wardrobe toe-kicks & bedside lamps!)
        const origMatForCheck = mesh.material as THREE.MeshStandardMaterial;
        const matName = (origMatForCheck?.name ?? '');
        const isTvFeatureMesh = groupName.includes('TvFeature') || mesh.name.includes('TvFeature') || mesh.name.includes('tv_led');
        const isTvLedMesh = isTvFeatureMesh && (matName.includes('LedBacklightWarm') || matName.toLowerCase().includes('led'));
        if (matName.includes('LedBacklightWarm') || isTvLedMesh) {
          mesh.material = new THREE.MeshBasicMaterial({ color: '#ffdfa4', side: THREE.DoubleSide });
          if (isTvFeatureMesh) tvBakedObjs.add(mesh);
          if (wallSide) wallGroups[wallSide].hideObjs.push(mesh);
          return;
        }
        // Fallback: if a TV feature slat mesh contains the baked TV halo strip by bounding box (non-full-height primitive inside TvFeature), hide it on TV swap too!
        if (isTvFeatureMesh) {
          mesh.geometry.computeBoundingBox();
          const bb = mesh.geometry.boundingBox;
          const hSpan = bb ? bb.max.y - bb.min.y : 99;
          if (hSpan < 1.5) tvBakedObjs.add(mesh);
        }

        if (groupName.startsWith('Glass_') || mesh.name.startsWith('Glass_')) {
          const gName = groupName.startsWith('Glass_') ? groupName : mesh.name;
          const side: 'north' | 'east' | 'south' | 'west' = gName.includes('east') || gName.includes('balcony')
            ? 'east'
            : gName.includes('south')
              ? 'south'
              : gName.includes('west')
                ? 'west'
                : 'north';
          wallGroups[side].hideObjs.push(mesh);
          mesh.material = new THREE.MeshBasicMaterial({
            color: '#cfe7ff',
            transparent: true,
            opacity: 0.16,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          return;
        }

        const hasUv1 = Boolean(mesh.geometry.attributes.uv1);
        const origMat = mesh.material as THREE.MeshStandardMaterial;
        const baseColor = origMat?.color ? origMat.color.clone() : new THREE.Color('#ffffff');
        const diffMap = origMat?.map ?? null;
        if (diffMap) {
          diffMap.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          diffMap.updateMatrix();
        }
        const uvMatrix = diffMap ? diffMap.matrix.clone() : new THREE.Matrix3().identity();
        const isFoliage =
          origMat?.alphaTest > 0 ||
          origMat?.transparent ||
          (origMat?.name ?? '').toLowerCase().includes('leaf') ||
          (origMat?.name ?? '').toLowerCase().includes('plant') ||
          (origMat?.name ?? '').toLowerCase().includes('calathea');
        const roughness = typeof origMat?.roughness === 'number' ? origMat.roughness : 0.72;
        const metalness = typeof origMat?.metalness === 'number' ? origMat.metalness : 0.02;

        if (hasUv1) {
          const shMat = new THREE.ShaderMaterial({
            vertexShader: LM_VERT,
            fragmentShader: LM_FRAG,
            uniforms: {
              ...sharedUniforms,
              uBaseColor: { value: baseColor },
              uMap: { value: diffMap ?? whiteTex },
              uHasMap: { value: diffMap ? 1.0 : 0.0 },
              uUvTransform: { value: uvMatrix },
              uAlphaCutout: { value: isFoliage ? 1.0 : 0.0 },
              uRoughness: { value: roughness },
              uMetalness: { value: metalness },
              uClipY: { value: ceilH + 1.0 },
              uIsFurn: { value: groupName === 'Room_Furniture' ? 1.0 : 0.0 },
            },
            side: isFoliage || groupName === 'Room_Ceiling' || groupName.startsWith('Curtain_') ? THREE.DoubleSide : THREE.FrontSide,
          });
          mesh.material = shMat;
          if (wallSide) {
            if (
              groupName.startsWith('WallAttach_') ||
              groupName.startsWith('Curtain_') ||
              groupName === 'ArtFrame' ||
              groupName === 'ArtCanvas' ||
              groupName === 'TvBezel'
            ) {
              if (groupName.includes('TvBezel') || mesh.name.includes('TvBezel')) tvBakedObjs.add(mesh);
              wallGroups[wallSide].hideObjs.push(mesh);
            } else {
              wallGroups[wallSide].clipMeshes.push(shMat);
            }
          }
        } else {
          mesh.material = new THREE.MeshBasicMaterial({ color: baseColor, map: diffMap ?? undefined });
        }
      });

      scene.add(root);
    });

    // Invisible exact-bounds 3D furniture hitboxes so clicking ANY item in the baked room opens Replace!
    const hitGroup = new THREE.Group();
    const hitMeshes: THREE.Mesh[] = [];
    const hoverBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: '#fcd34d', transparent: true, opacity: 0.9 })
    );
    hoverBox.visible = false;
    scene.add(hoverBox);
    scene.add(hitGroup);

    // Animated holographic shimmer/scanline placeholder shown INSTANTLY (0ms!) on the item being replaced!
    const fxGroup = new THREE.Group();
    fxGroup.visible = false;
    const fxGlassMat = new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const fxGlass = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), fxGlassMat);
    const fxWireMat = new THREE.LineBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.95 });
    const fxWire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), fxWireMat);
    const fxScanMat = new THREE.MeshBasicMaterial({
      color: '#fffbeb',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fxScan = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 1.04), fxScanMat);
    fxScan.rotation.x = -Math.PI / 2;
    fxGroup.add(fxGlass, fxWire, fxScan);
    scene.add(fxGroup);

    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    for (const item of roomItemsRef.current) {
      if (!detectVariantGroup(item)) continue;
      const box = new THREE.Mesh(new THREE.BoxGeometry(item.width + 0.06, Math.max(0.25, item.height + 0.04), item.depth + 0.06), hitMat);
      box.position.set(item.x, item.elevation + Math.max(0.25, item.height) / 2, item.z);
      box.rotation.y = item.rotation;
      box.userData = { itemId: item.id, label: item.label, w: item.width + 0.08, h: Math.max(0.28, item.height + 0.06), d: item.depth + 0.08 };
      hitGroup.add(box);
      hitMeshes.push(box);
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerMove = (ev: PointerEvent) => {
      if (stateRef.current.tourOn || hitMeshes.length === 0) {
        hoverBox.visible = false;
        setHoveredLabel(null);
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0].object;
        hoverBox.visible = true;
        hoverBox.position.copy(hit.position);
        hoverBox.rotation.copy(hit.rotation);
        hoverBox.scale.set(hit.userData.w, hit.userData.h, hit.userData.d);
        renderer.domElement.style.cursor = 'pointer';
        setHoveredLabel(String(hit.userData.label));
      } else {
        hoverBox.visible = false;
        renderer.domElement.style.cursor = 'grab';
        setHoveredLabel(null);
      }
    };

    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerUp = (ev: PointerEvent) => {
      const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (moved > 5 || stateRef.current.tourOn || hitMeshes.length === 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const itemId = String(hits[0].object.userData.itemId);
        setSelectedItemId(itemId);
        setReplaceOpen(true);
        setDrawerOpen(false);
        setTourOn(false);
        stateRef.current.tourOn = false;
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onDblClick = (ev: MouseEvent) => {
      if (!floorObj) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(floorObj, true);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const clampedX = THREE.MathUtils.clamp(pt.x, cx - hw + 0.45, cx + hw - 0.45);
        const clampedZ = THREE.MathUtils.clamp(pt.z, cz - hd + 0.45, cz + hd - 0.45);
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        dir.y = 0;
        if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
        dir.normalize();
        stateRef.current.tourOn = false;
        setTourOn(false);
        setWalkMode(true);
        stateRef.current.camGoalPos.set(clampedX, 1.62, clampedZ);
        stateRef.current.camGoalTarget.set(clampedX + dir.x * 2.0, 1.5, clampedZ + dir.z * 2.0);
        stateRef.current.isLerpingCam = true;
      }
    };
    renderer.domElement.addEventListener('dblclick', onDblClick);

    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => keys.add(e.code);
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const onResize = () => {
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    const targetDayW = new THREE.Vector4(0, 1, 0, 0);
    const tmpColor = new THREE.Color();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const tourPos = new THREE.Vector3();
    const tourTgt = new THREE.Vector3();
    const projV = new THREE.Vector3();
    let rafId = 0;
    let hourUiTimer = 0;

    const lampUniforms = [
      sharedUniforms.uLamp0,
      sharedUniforms.uLamp1,
      sharedUniforms.uLamp2,
      sharedUniforms.uLamp3,
      sharedUniforms.uLamp4,
    ];

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const st = stateRef.current;

      if (replayTriggerRef.current !== lastReplay) {
        lastReplay = replayTriggerRef.current;
        introTime = 0;
      }
      introTime = Math.min(3.0, introTime + dt);

      if (st.tourOn) {
        const cycleDur = 54.0;
        st.tourPhase = (st.tourPhase + dt / cycleDur) % 1;
        st.hour = (st.hour + (dt * 24) / cycleDur) % 24;
        if (clockLabelRef.current) clockLabelRef.current.textContent = formatClock(st.hour);
        hourUiTimer += dt;
        if (hourUiTimer > 0.25) {
          hourUiTimer = 0;
          setHour(st.hour);
        }
        sampleTour(tourKeys, st.tourPhase, tourPos, tourTgt);
        camera.position.lerp(tourPos, Math.min(1, dt * 3.8));
        controls.target.lerp(tourTgt, Math.min(1, dt * 3.8));
        st.isLerpingCam = false;
      }

      const dw = computeDayWeights(st.hour, st.rainOn);
      targetDayW.set(dw.morning, dw.evening, dw.night, dw.cloudy);
      sharedUniforms.uDayWeights.value.lerp(targetDayW, Math.min(1, dt * 5.0));
      bgColor.lerp(dw.bg, Math.min(1, dt * 4.0));

      // Exact rectangular bounds check so orbiting past ANY flat wall cuts it cleanly (never blocks view!)
      const relX = Math.abs(camera.position.x - cx);
      const relZ = Math.abs(camera.position.z - cz);
      const isOutside = relX > hw + 0.1 || relZ > hd + 0.1 || camera.position.y > ceilH + 0.08;
      ground.visible = isOutside;
      skyUniforms.uWeights.value.set(dw.skyDay, dw.skyDusk, dw.skyNight);
      skyUniforms.uDim.value = st.rainOn ? 0.72 : 1.0;
      // Keep exterior city skyline ALWAYS visible & centered on camera (infinite distant skybox!)
      skyMesh.position.copy(camera.position);
      skyUniforms.uOpacity.value = 1.0;
      skyMesh.visible = true;

      manifest.lamps.slice(0, 5).forEach((lm, idx) => {
        const u = lampUniforms[idx];
        const l = st.lamps[lm.id];
        const scale = lm.id === 'floor' ? 1.65 : lm.id === 'tv' ? 1.45 : 1.25;
        if (!l || !l.on) {
          u.value.lerp(new THREE.Vector3(0, 0, 0), Math.min(1, dt * 9));
          return;
        }
        tmpColor.set(l.color);
        u.value.lerp(
          new THREE.Vector3(tmpColor.r * l.power * scale, tmpColor.g * l.power * scale, tmpColor.b * l.power * scale),
          Math.min(1, dt * 9)
        );
      });

      const anyLampOn = Object.values(st.lamps).some((l) => l.on);
      const expRatio = st.exposure / 0.72;
      renderer.toneMappingExposure = st.exposure * 1.05;
      liveHemi.intensity = (dw.night > 0.6 ? (anyLampOn ? 0.52 : 0.18) : dw.evening > 0.4 ? 0.72 : 0.95) * expRatio;
      liveHemi.color.set(dw.night > 0.6 ? '#c8d6f0' : dw.evening > 0.4 ? '#ffe4c4' : '#f8f5ef');
      liveKey.intensity = (dw.night > 0.6 ? (anyLampOn ? 0.45 : 0.12) : dw.evening > 0.4 ? 0.7 : 0.95) * expRatio;
      liveKey.color.set(dw.night > 0.6 ? '#9cb8e8' : dw.evening > 0.4 ? '#ffc88c' : '#fff5e4');
      const mainLState = mainLampMeta ? st.lamps[mainLampMeta.id] : null;
      if (mainLState?.on) {
        liveLamp.color.set(mainLState.color);
        liveLamp.intensity = mainLState.power * 3.8 * expRatio;
      } else {
        liveLamp.intensity = anyLampOn ? 1.2 * expRatio : 0.0;
      }
      const ambTarget =
        dw.night > 0.6
          ? anyLampOn
            ? new THREE.Vector3(0.052, 0.054, 0.068)
            : new THREE.Vector3(0.025, 0.032, 0.048)
          : anyLampOn
            ? new THREE.Vector3(0.095, 0.088, 0.078)
            : new THREE.Vector3(0.085, 0.085, 0.088);
      sharedUniforms.uAmbient.value.lerp(ambTarget, Math.min(1, dt * 4));
      sharedUniforms.uExposure.value = THREE.MathUtils.lerp(sharedUniforms.uExposure.value, st.exposure, Math.min(1, dt * 6));

      const fillTarget = !st.autoCutaway || !isOutside ? 0.0 : dw.night > 0.6 ? 0.08 : dw.evening > 0.4 ? 0.16 : 0.24;
      sharedUniforms.uFillWeight.value = THREE.MathUtils.lerp(sharedUniforms.uFillWeight.value, fillTarget, Math.min(1, dt * 4));

      const riseFrac = (delay: number, dur: number) => {
        const t = Math.max(0, Math.min(1, (introTime - delay) / dur));
        return 1 - Math.pow(1 - t, 3);
      };
      const wallDefs: Array<{ side: 'north' | 'east' | 'south' | 'west'; normal: [number, number]; delay: number }> = [
        { side: 'north', normal: [0, -1], delay: 0.04 },
        { side: 'east', normal: [1, 0], delay: 0.09 },
        { side: 'south', normal: [0, 1], delay: 0.14 },
        { side: 'west', normal: [-1, 0], delay: 0.19 },
      ];
      const viewX = camera.position.x - cx;
      const viewZ = camera.position.z - cz;
      const camDist = Math.max(0.01, Math.hypot(viewX, viewZ));
      for (const wd of wallDefs) {
        const wg = wallGroups[wd.side];
        const nDot = (viewX * wd.normal[0] + viewZ * wd.normal[1]) / camDist;
        const pastWall =
          (wd.side === 'north' && camera.position.z < cz - hd + 0.25) ||
          (wd.side === 'south' && camera.position.z > cz + hd - 0.25) ||
          (wd.side === 'west' && camera.position.x < cx - hw + 0.25) ||
          (wd.side === 'east' && camera.position.x > cx + hw - 0.25);
        // Also cut when camera backs right up against a wall while looking inward
        const backingClose = nDot > 0.3 && (isOutside || pastWall);
        const shouldCut = st.autoCutaway && (pastWall || backingClose);
        const targetClip = (shouldCut ? 0.14 : ceilH + 0.6) * Math.max(0.01, riseFrac(wd.delay, 0.55));
        wg.clipVal = THREE.MathUtils.lerp(wg.clipVal, targetClip, Math.min(1, dt * 12));
        for (const sm of wg.clipMeshes) sm.uniforms.uClipY.value = wg.clipVal;
        for (const ho of wg.hideObjs) {
          if (tvReplacedRef.current && tvBakedObjs.has(ho)) ho.visible = false;
          else ho.visible = !shouldCut && wg.clipVal > 1.1;
        }
      }

      if (furnObj) {
        const fRise = riseFrac(0.22, 0.6);
        furnObj.scale.y = Math.max(0.001, fRise);
        furnObj.visible = fRise > 0.02;
      }

      if (ceilObj) {
        const hideCeil = st.autoCutaway && (isOutside || camera.position.y > ceilH - 0.12);
        ceilObj.visible = !hideCeil && introTime > 0.78;
      }

      if (tvScreenMesh && tvCtx) {
        const tvLamp = st.lamps['tv'];
        if (!tvLamp?.on) {
          tvCtx.fillStyle = '#070b12';
          tvCtx.fillRect(0, 0, 256, 144);
        } else {
          const t = clock.elapsedTime;
          const grad = tvCtx.createLinearGradient(0, 0, 256, 144);
          grad.addColorStop(0, '#0c1830');
          grad.addColorStop(0.5, tvLamp.color || '#7fb3ff');
          grad.addColorStop(1, '#1a2b4a');
          tvCtx.fillStyle = grad;
          tvCtx.fillRect(0, 0, 256, 144);
          tvCtx.fillStyle = 'rgba(255,255,255,0.22)';
          tvCtx.beginPath();
          tvCtx.arc(128 + Math.sin(t * 0.65) * 58, 72 + Math.cos(t * 0.45) * 24, 34, 0, Math.PI * 2);
          tvCtx.fill();
        }
        tvTex.needsUpdate = true;
      }

      for (const b of bulbMeshes) {
        const l = st.lamps[b.id];
        if (l?.on) {
          if (b.id === 'floor') {
            b.mat.color.set('#fff3dc').lerp(new THREE.Color(l.color), 0.32).multiplyScalar(0.82 + Math.min(0.3, l.power * 0.18));
          } else {
            b.mat.color.set(l.color).multiplyScalar(0.9 + Math.min(0.5, l.power * 0.35));
          }
        } else {
          b.mat.color.set(b.id === 'floor' ? '#7b746a' : '#556070');
        }
      }

      rainLines.visible = st.rainOn && !isOutside;
      if (rainLines.visible) {
        const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < rainCount; i++) {
          const idx = i * 6;
          arr[idx + 1] -= dt * 11.8;
          arr[idx + 4] -= dt * 11.8;
          if (arr[idx + 1] < 0) {
            const ry = 4.8 + Math.random() * 1.4;
            arr[idx + 1] = ry;
            arr[idx + 4] = ry - 0.45;
          }
        }
        attr.needsUpdate = true;
      }

      if (st.isLerpingCam) {
        camera.position.lerp(st.camGoalPos, Math.min(1, dt * 4.0));
        controls.target.lerp(st.camGoalTarget, Math.min(1, dt * 4.0));
        if (camera.position.distanceTo(st.camGoalPos) < 0.04) st.isLerpingCam = false;
      }

      if (keys.size > 0) {
        const spd = (keys.has('ShiftLeft') ? 4.0 : 2.3) * dt;
        camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() > 0) fwd.normalize();
        right.crossVectors(fwd, THREE.Object3D.DEFAULT_UP).normalize();
        let dx = 0;
        let dz = 0;
        if (keys.has('KeyW') || keys.has('ArrowUp')) { dx += fwd.x * spd; dz += fwd.z * spd; }
        if (keys.has('KeyS') || keys.has('ArrowDown')) { dx -= fwd.x * spd; dz -= fwd.z * spd; }
        if (keys.has('KeyD') || keys.has('ArrowRight')) { dx += right.x * spd; dz += right.z * spd; }
        if (keys.has('KeyA') || keys.has('ArrowLeft')) { dx -= right.x * spd; dz -= right.z * spd; }
        if (dx !== 0 || dz !== 0) {
          camera.position.x = THREE.MathUtils.clamp(camera.position.x + dx, cx - hw + 0.35, cx + hw - 0.35);
          camera.position.z = THREE.MathUtils.clamp(camera.position.z + dz, cz - hd + 0.35, cz + hd - 0.35);
          controls.target.x += dx;
          controls.target.z += dz;
          st.isLerpingCam = false;
          if (st.tourOn) {
            st.tourOn = false;
            setTourOn(false);
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);

      const w = container.clientWidth;
      const h = container.clientHeight;

      // Animate holographic materializing shimmer + vertical scanline on the item being replaced!
      const rep = replacingRef.current;
      if (rep) {
        const tNow = clock.elapsedTime;
        fxGroup.visible = true;
        fxGroup.position.set(rep.x, rep.y + rep.h / 2, rep.z);
        fxGroup.rotation.set(0, rep.rot, 0);
        fxGlass.scale.set(rep.w + 0.04, rep.h + 0.04, rep.d + 0.04);
        fxWire.scale.set(rep.w + 0.06, rep.h + 0.06, rep.d + 0.06);
        fxGlassMat.opacity = 0.14 + Math.sin(tNow * 5.0) * 0.09;
        fxWireMat.opacity = 0.65 + Math.sin(tNow * 5.0) * 0.3;
        const scanWave = (Math.sin(tNow * 3.4) * 0.5) * (rep.h + 0.06);
        fxScan.position.y = scanWave;
        fxScan.scale.set(rep.w + 0.08, rep.d + 0.08, 1);

        if (replaceBadgeRef.current) {
          projV.set(rep.x, rep.y + rep.h + 0.28, rep.z).project(camera);
          const vis = projV.z < 1 && projV.x >= -0.95 && projV.x <= 0.95 && projV.y >= -0.9 && projV.y <= 0.92;
          if (vis) {
            const px = (projV.x * 0.5 + 0.5) * w;
            const py = (-projV.y * 0.5 + 0.5) * h;
            replaceBadgeRef.current.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -100%)`;
            replaceBadgeRef.current.style.opacity = '1';
          } else {
            replaceBadgeRef.current.style.opacity = '0';
          }
        }
      } else {
        fxGroup.visible = false;
        if (replaceBadgeRef.current) replaceBadgeRef.current.style.opacity = '0';
      }

      for (const lamp of manifest.lamps) {
        const btn = pinRefs.current[lamp.id];
        if (!btn) continue;
        if (st.tourOn || !lamp.pos) {
          btn.style.opacity = '0';
          btn.style.pointerEvents = 'none';
          continue;
        }
        projV.set(lamp.pos[0], lamp.pos[1], lamp.pos[2]).project(camera);
        const visible = projV.z < 1 && projV.x >= -0.95 && projV.x <= 0.95 && projV.y >= -0.9 && projV.y <= 0.92;
        if (!visible) {
          btn.style.opacity = '0';
          btn.style.pointerEvents = 'none';
        } else {
          const px = (projV.x * 0.5 + 0.5) * w;
          const py = (-projV.y * 0.5 + 0.5) * h;
          btn.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%)`;
          btn.style.opacity = '1';
          btn.style.pointerEvents = 'auto';
        }
      }
    };

    animate();

    return () => {
      camStateRef.current = {
        pos: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
      };
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
    };
  }, [manifest, cacheBust]);

  const goToZone = (zone: ZoneMeta) => {
    setActiveZone(zone.id);
    setWalkMode(false);
    setTourOn(false);
    stateRef.current.tourOn = false;
    stateRef.current.camGoalPos.set(...zone.pos);
    stateRef.current.camGoalTarget.set(...zone.target);
    stateRef.current.isLerpingCam = true;
  };

  const enterWalk = () => {
    if (!manifest) return;
    const cx = manifest.centerX ?? 0;
    const cz = manifest.centerZ ?? 0;
    const hd = Math.max(1.0, manifest.depthM / 2);
    setActiveZone('walk');
    setWalkMode(true);
    setTourOn(false);
    stateRef.current.tourOn = false;
    stateRef.current.camGoalPos.set(cx, 1.62, cz + Math.max(0.5, hd - 0.8));
    stateRef.current.camGoalTarget.set(cx, 1.25, cz - hd * 0.4);
    stateRef.current.isLerpingCam = true;
  };

  const applyTimePreset = (preset: TimePreset) => {
    setActivePreset(preset.id);
    setHour(preset.hour);
    setLamps((prev) => {
      const next: Record<string, LampState> = {};
      for (const [id, st] of Object.entries(prev)) {
        const isTv = id === 'tv';
        const isFloor = id === 'floor';
        if (preset.mode === 'morning') {
          next[id] = { ...st, on: false };
        } else if (preset.mode === 'dinner') {
          next[id] = { ...st, on: true, power: 1.0 };
        } else if (preset.mode === 'movie') {
          next[id] = { ...st, on: isTv || isFloor || id === 'accent', power: isTv ? 1.45 : isFloor ? 1.05 : 0.75 };
        } else {
          next[id] = { ...st, on: isFloor || id === 'accent', power: isFloor ? 0.65 : 0.35 };
        }
      }
      return next;
    });
  };

  const toggleLamp = (id: string) => {
    setLamps((prev) => ({ ...prev, [id]: { ...prev[id], on: !prev[id]?.on } }));
  };

  const setLampPower = (id: string, power: number) => {
    setLamps((prev) => ({ ...prev, [id]: { ...prev[id], power } }));
  };

  const setLampColor = (id: string, color: string) => {
    setLamps((prev) => ({ ...prev, [id]: { ...prev[id], color } }));
  };

  const selectRoom = (opt: { slug: string; presetId: string }) => {
    setRoomMenuOpen(false);
    if (opt.presetId) loadPreset(opt.presetId);
    navigate(`/rooms/${opt.slug}`);
  };

  const isBakingNow = bakeJob && ['queued', 'running', 'encoding'].includes(bakeJob.status);

  return (
    <div className="relative h-[calc(100vh-3.5rem)] w-full overflow-hidden bg-[#090d16] select-none">
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(ellipse at center, transparent 58%, rgba(5,8,15,0.48) 100%)' }}
      />

      {/* In-world floating light pins */}
      {manifest && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {manifest.lamps.map((lamp) => {
            const st = lamps[lamp.id];
            const isOn = st?.on ?? lamp.defaultOn;
            return (
              <button
                key={lamp.id}
                ref={(el) => { pinRefs.current[lamp.id] = el; }}
                type="button"
                onClick={() => toggleLamp(lamp.id)}
                title={`${lamp.label} (${isOn ? 'On' : 'Off'})`}
                className={cn(
                  'absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-md transition-opacity duration-200',
                  isOn
                    ? 'border-amber-200/80 bg-amber-300/25 text-amber-100 shadow-[0_0_16px_rgba(255,205,120,0.45)]'
                    : 'border-white/25 bg-black/55 text-white/60 hover:bg-black/75 hover:text-white'
                )}
                style={{ opacity: 0, pointerEvents: 'none' }}
              >
                {lamp.id === 'tv' ? <Tv className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Initial manifest loader */}
      {loading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-[#090d16]/95 text-white">
          <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
          <p className="text-sm font-medium tracking-wide">Loading {displayName}…</p>
        </div>
      )}

      {/* Sleek Auto-Bake Cinema Loader Overlay ONLY when no manifest exists yet */}
      {!loading && bakeJob && !manifest && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#090d16]/92 p-6 text-white backdrop-blur-xl">
          <div className="w-full max-w-md space-y-5 rounded-2xl border border-white/15 bg-[#121622]/90 p-7 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-amber-300/35 bg-amber-300/15">
              {isBakingNow ? (
                <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
              ) : (
                <Sparkles className="h-6 w-6 text-amber-300" />
              )}
            </div>

            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold tracking-tight">{displayName}</h1>
              <p className="text-xs text-white/65">
                {isBakingNow
                  ? bakeJob.stage
                  : bakeJob.status === 'error'
                    ? bakeJob.error || 'Could not load room lighting — please retry.'
                    : 'Prepare lighting for this room to explore it in 3D.'}
              </p>
            </div>

            {isBakingNow ? (
              <div className="space-y-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 to-orange-400 transition-all duration-500"
                    style={{ width: `${Math.max(4, bakeJob.percent)}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[11px] text-white/55">
                  <span>{bakeJob.percent}%</span>
                  <span>{bakeJob.elapsedSec ?? 0}s elapsed</span>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBakeQuality('draft')}
                    className={cn(
                      'rounded-full border px-3.5 py-1 text-xs font-medium transition',
                      bakeQuality === 'draft' ? 'border-amber-300/70 bg-amber-300/20 text-amber-100' : 'border-white/15 text-white/65 hover:bg-white/10'
                    )}
                  >
                    Draft (~40s)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBakeQuality('final')}
                    className={cn(
                      'rounded-full border px-3.5 py-1 text-xs font-medium transition',
                      bakeQuality === 'final' ? 'border-amber-300/70 bg-amber-300/20 text-amber-100' : 'border-white/15 text-white/65 hover:bg-white/10'
                    )}
                  >
                    Final HQ (~3m)
                  </button>
                </div>
                <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:justify-center">
                  <Button
                    onClick={() => startBake(slug, bakeQuality)}
                    className="bg-amber-300 text-slate-950 hover:bg-amber-200"
                  >
                    <Sparkles className="h-4 w-4" />
                    Prepare {displayName}
                  </Button>
                  <Button variant="outline" asChild className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white">
                    <Link to="/rooms">Back to Rooms</Link>
                  </Button>
                </div>
              </div>
            )}

            {isBakingNow && (
              <div className="pt-1">
                <Button variant="ghost" size="sm" asChild className="text-xs text-white/60 hover:bg-white/10 hover:text-white">
                  <Link to="/walk">Walk real-time preview while baking</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Compact non-blocking corner progress pill while hot-rebaking a swapped item! */}
      {manifest && bakeJob && isBakingNow && (
        <div className="absolute left-5 bottom-24 z-30 flex w-64 flex-col gap-1.5 rounded-xl border border-amber-300/35 bg-[#101218]/95 px-3.5 py-2.5 text-white shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
              Updating lighting…
            </span>
            <span className="font-mono text-[10px] text-amber-200">{bakeJob.percent}%</span>
          </div>
          <p className="truncate text-[10px] text-white/60">{bakeJob.stage}</p>
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amber-300 transition-all duration-300" style={{ width: `${Math.max(4, bakeJob.percent)}%` }} />
          </div>
        </div>
      )}

      {/* In-world floating replacement progress badge right above the shimmering item */}
      {replacingItem && isBakingNow && (
        <div
          ref={replaceBadgeRef}
          className="pointer-events-none absolute left-0 top-0 z-30 flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-300/60 bg-[#101218]/95 px-3 py-1 text-xs font-medium text-amber-100 shadow-[0_0_20px_rgba(251,191,36,0.35)] backdrop-blur-md transition-opacity"
          style={{ opacity: 0 }}
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
          <span>Updating {replacingItem.label}… {bakeJob?.percent ?? 5}%</span>
        </div>
      )}

      {/* Subtle hover pill when pointing at a replaceable furniture item in the baked room */}
      {hoveredLabel && !tourOn && !replaceOpen && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2 rounded-full border border-amber-300/45 bg-[#101218]/90 px-3.5 py-1 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-md">
          Click to replace · {hoveredLabel}
        </div>
      )}

      {/* Top-left: Calm clock + Baked Room Switcher */}
      <div className="absolute left-5 top-4 z-20 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]">
        <p ref={clockLabelRef} className="pointer-events-none font-sans text-4xl font-light tracking-tight tabular-nums leading-none">
          {formatClock(hour)}
        </p>
        <div className="relative mt-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRoomMenuOpen((v) => !v)}
            className="flex items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 text-xs font-medium text-white/95 backdrop-blur-md transition hover:bg-black/75"
          >
            <span>{displayName}</span>
            <ChevronDown className="h-3 w-3 opacity-75" aria-hidden="true" />
          </button>
          {manifest && (
            <span className="pointer-events-none text-xs font-medium text-white/80">
              {lightsOnCount} {lightsOnCount === 1 ? 'light' : 'lights'} on
              {rainOn ? ' · raining' : ''}
            </span>
          )}

          {roomMenuOpen && (
            <div className="absolute left-0 top-8 z-50 max-h-80 w-72 overflow-y-auto rounded-xl border border-white/20 bg-[#101218]/95 p-1.5 shadow-2xl backdrop-blur-xl">
              {allRoomOptions.map((opt) => {
                const isCurrent = opt.slug === slug;
                return (
                  <button
                    key={opt.slug}
                    type="button"
                    onClick={() => selectRoom(opt)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition',
                      isCurrent ? 'bg-white font-medium text-slate-950' : 'text-white/85 hover:bg-white/12'
                    )}
                  >
                    <span className="truncate">{opt.name}</span>
                    <span className={cn('ml-2 shrink-0 text-[10px] capitalize', isCurrent ? 'text-slate-600' : 'text-white/45')}>
                      {opt.category}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {!tourOn && manifest && (
          <p className="pointer-events-none mt-1 text-[11px] text-white/55">
            {walkMode
              ? 'WASD to walk · Double-click floor to move · Drag to look'
              : 'Drag to orbit · Scroll to zoom · Click a pin · Double-click floor'}
          </p>
        )}
      </div>

      {/* Top-right frosted pill bar */}
      <div className="absolute right-5 top-4 z-20 flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 p-1 text-white shadow-xl backdrop-blur-md">
        <Link
          to="/catalog"
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/10 hover:text-white"
        >
          <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Catalog</span>
        </Link>

        {manifest && (
          <>
            <button
              type="button"
              onClick={() => {
                const next = !replaceOpen;
                setReplaceOpen(next);
                if (next) {
                  setDrawerOpen(false);
                  setTourOn(false);
                }
              }}
              className={cn(
                'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition',
                replaceOpen ? 'bg-white text-slate-950' : 'text-white/85 hover:bg-white/10 hover:text-white'
              )}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
              Replace
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !tourOn;
                setTourOn(next);
                stateRef.current.tourOn = next;
                stateRef.current.isLerpingCam = false;
                if (next) {
                  setDrawerOpen(false);
                  setReplaceOpen(false);
                  setWalkMode(false);
                }
              }}
              className={cn(
                'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition',
                tourOn ? 'bg-amber-300 text-slate-950' : 'text-white/85 hover:bg-white/10 hover:text-white'
              )}
            >
              {tourOn ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
              Tour
            </button>

            <button
              type="button"
              onClick={() => setRainOn((v) => !v)}
              className={cn(
                'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition',
                rainOn ? 'bg-sky-400/25 text-sky-100 ring-1 ring-sky-300/40' : 'text-white/85 hover:bg-white/10 hover:text-white'
              )}
            >
              <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Rain</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label="Toggle lighting controls"
              className={cn(
                'flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition',
                drawerOpen ? 'bg-white text-slate-950' : 'text-white/85 hover:bg-white/10 hover:text-white'
              )}
            >
              {drawerOpen ? <X className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
            </button>
          </>
        )}
      </div>

      {/* Click-to-Replace Furniture Drawer right inside the Baked Room! */}
      {manifest && replaceOpen && !tourOn && (
        <aside className="absolute right-5 top-16 z-30 flex max-h-[calc(100%-8.5rem)] w-72 flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#101218]/95 text-white shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-white/85">
              Replace Furniture
              {Object.keys(swappedOverrides).length > 0 && (
                <span className="ml-1.5 rounded-full bg-amber-300/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                  {Object.keys(swappedOverrides).length}
                </span>
              )}
            </h2>
            <div className="flex items-center gap-1">
              {Object.keys(swappedOverrides).length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSwappedOverrides({});
                    setOrigHideBoxes({});
                    const mp = ROOM_PRESETS.find((p) => (p.id === 'living-dining-hall' ? 'grand-hall' : slugify(p.id)) === slug);
                    if (mp) loadPreset(mp.id);
                  }}
                  className="rounded px-1.5 py-0.5 text-[10px] text-white/60 hover:bg-white/10 hover:text-white"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setReplaceOpen(false)}
                aria-label="Close replace drawer"
                className="rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {swappableItems.length === 0 ? (
              <div className="space-y-2 text-center text-xs text-white/60">
                <p>No replaceable items in this room.</p>
                <Link to="/catalog" className="inline-flex items-center gap-1 text-amber-300 hover:underline">
                  Add from Catalog <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">In this room</p>
                  <div className="flex flex-wrap gap-1.5">
                    {swappableItems.map(({ item }) => {
                      const active = activeEntry?.item.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedItemId(item.id)}
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                            active
                              ? 'border-white bg-white text-slate-950'
                              : 'border-white/15 bg-white/5 text-white/80 hover:bg-white/10'
                          )}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeEntry && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Options</p>
                      <Link
                        to={`/catalog?category=${activeEntry.group}&replaceItem=${activeEntry.item.id}`}
                        className="flex items-center gap-0.5 text-[10px] font-medium text-amber-300 hover:underline"
                      >
                        From Catalog <ExternalLink className="h-2.5 w-2.5" />
                      </Link>
                    </div>
                    <div className="space-y-1.5">
                      {activeVariants.map((opt) => {
                        const isCurrent = activeEntry.item.label === opt.name.replace(/\s*\(3D\)$/, '');
                        const sw = getFinish(opt.defaultFinishId);
                        const fit = isCurrent ? { fits: true } : checkVariantFitsInRoom(fitScene, opt, activeEntry.item.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!fit.fits}
                            title={fit.reason ? `Does not fit: ${fit.reason}` : opt.name}
                            onClick={() => fit.fits && handleReplaceInBaked(activeEntry.item, opt)}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition',
                              !fit.fits
                                ? 'cursor-not-allowed border-white/5 bg-white/5 opacity-45'
                                : isCurrent
                                  ? 'border-amber-300/70 bg-amber-300/15 text-white'
                                  : 'border-white/10 bg-white/5 text-white/85 hover:bg-white/10'
                            )}
                          >
                            <img
                              src={variantThumb(opt.id)}
                              alt={opt.name}
                              className="h-12 w-12 shrink-0 rounded-lg border border-white/15 bg-[#f2efe9] object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium">{opt.name}</p>
                              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-white/55">
                                <span className="h-2 w-2 rounded-full border border-white/25" style={{ backgroundColor: sw.color }} />
                                {opt.sku} · {formatDimensions3D(opt.width, opt.depth, opt.height, activeScene.units)}
                              </p>
                              {!fit.fits && fit.reason && (
                                <p className="mt-0.5 text-[10px] font-medium text-rose-300">{fit.reason}</p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeEntry && swapFinishes.length > 0 && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Finish / Color</p>
                    <div className="flex flex-wrap gap-2">
                      {swapFinishes.map((f) => {
                        const active = activeEntry.item.finishId === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            title={f.name}
                            onClick={() => handleFinishInBaked(activeEntry.item, f.id)}
                            className={cn(
                              'h-6 w-6 rounded-full border border-white/20 transition',
                              active && 'ring-2 ring-white ring-offset-2 ring-offset-[#101218]'
                            )}
                            style={{ backgroundColor: f.color }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* Collapsible lighting controls drawer */}
      {manifest && drawerOpen && !tourOn && (
        <aside className="absolute right-5 top-16 z-20 max-h-[calc(100%-8.5rem)] w-72 overflow-y-auto rounded-2xl border border-white/15 bg-black/80 p-4 text-white shadow-2xl backdrop-blur-xl">
          <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">Atmosphere</p>
                <button
                  type="button"
                  onClick={() => { replayTriggerRef.current += 1; }}
                  className="flex items-center gap-1 text-[11px] text-white/65 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  Replay rise
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAutoCutaway((v) => !v)}
                  className={cn(
                    'flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition',
                    autoCutaway ? 'border-white/35 bg-white/15 text-white' : 'border-white/15 text-white/65 hover:bg-white/10'
                  )}
                >
                  Auto-walls
                </button>
                <button
                  type="button"
                  onClick={() => startBake(slug, 'draft')}
                  className="flex-1 rounded-lg border border-amber-300/35 bg-amber-300/12 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition hover:bg-amber-300/20"
                >
                  Refresh light
                </button>
              </div>
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-[11px] text-white/70">
                  <span>Exposure</span>
                  <span className="font-mono">{exposure.toFixed(2)}</span>
                </div>
                <Slider min={0.4} max={2.4} step={0.04} value={[exposure]} onValueChange={([v]) => setExposure(v)} />
              </div>
            </div>

            <div className="space-y-2.5 border-t border-white/10 pt-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">Path-Traced Lights</p>
              {manifest.lamps.map((lamp) => {
                const st = lamps[lamp.id] ?? { on: lamp.defaultOn, power: lamp.defaultPower, color: lamp.defaultColor };
                return (
                  <div key={lamp.id} className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-medium">
                        {lamp.id === 'tv' ? <Tv className="h-3.5 w-3.5 text-sky-300" /> : <Sun className="h-3.5 w-3.5 text-amber-300" />}
                        {lamp.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleLamp(lamp.id)}
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-semibold transition',
                          st.on ? 'bg-amber-300 text-slate-950' : 'bg-white/10 text-white/50'
                        )}
                      >
                        {st.on ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    {st.on && (
                      <>
                        <Slider min={0.1} max={2.0} step={0.05} value={[st.power]} onValueChange={([v]) => setLampPower(lamp.id, v)} />
                        <div className="flex gap-1.5 pt-0.5">
                          {LAMP_COLORS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Set ${lamp.label} color ${hex}`}
                              onClick={() => setLampColor(lamp.id, hex)}
                              className={cn(
                                'h-4 w-4 rounded-full border border-black/30 transition',
                                st.color === hex && 'ring-2 ring-white ring-offset-1 ring-offset-black'
                              )}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      )}

      {/* Bottom floating frosted dock */}
      {manifest && !tourOn && (
        <div className="absolute bottom-5 left-1/2 z-10 flex w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 flex-col gap-2.5 rounded-2xl border border-white/15 bg-[#11131a]/85 px-4 py-3 text-white shadow-2xl backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {manifest.zones.map((z) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => goToZone(z)}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium transition',
                    activeZone === z.id ? 'bg-white text-slate-950' : 'text-white/82 hover:bg-white/12 hover:text-white'
                  )}
                >
                  {z.label}
                </button>
              ))}
              <button
                type="button"
                onClick={enterWalk}
                className={cn(
                  'flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition',
                  activeZone === 'walk' ? 'bg-white text-slate-950' : 'text-white/82 hover:bg-white/12 hover:text-white'
                )}
              >
                <Footprints className="h-3 w-3" />
                Walk
              </button>
            </div>

            <div className="flex items-center gap-1">
              {TIME_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyTimePreset(p)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] font-medium transition',
                    activePreset === p.id ? 'bg-amber-300/25 text-amber-100 ring-1 ring-amber-200/45' : 'text-white/75 hover:bg-white/12 hover:text-white'
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative flex items-center gap-3">
            <div className="relative flex-1">
              <div
                className="h-1.5 w-full rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, #0b1630 0%, #243b6b 18%, #e69d6e 28%, #8cc2eb 48%, #f0b06a 74%, #3c3a6e 86%, #0b1630 100%)',
                }}
              />
              <input
                type="range"
                aria-label="Time of day"
                min={0}
                max={24}
                step={0.05}
                value={hour}
                onChange={(e) => {
                  setHour(parseFloat(e.target.value));
                  setActivePreset('');
                }}
                className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-slate-950 [&::-webkit-slider-thumb]:shadow"
              />
            </div>
            <span className="w-10 text-right font-mono text-[11px] text-white/75 tabular-nums">{formatClock(hour)}</span>
          </div>
        </div>
      )}

      {tourOn && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-10 -translate-x-1/2 rounded-full border border-white/15 bg-black/50 px-4 py-1.5 text-xs text-white/80 backdrop-blur-md">
          24h Tour running · Drag anywhere to take control
        </div>
      )}

      {showCustomWalkLink && !tourOn && !drawerOpen && manifest && (
        <div className="absolute right-5 bottom-5 z-10 hidden lg:block">
          <Button
            size="sm"
            variant="ghost"
            asChild
            className="rounded-full border border-white/10 bg-black/40 text-xs text-white/70 backdrop-blur hover:bg-black/65 hover:text-white"
          >
            <Link to="/walk">Real-time walk</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
