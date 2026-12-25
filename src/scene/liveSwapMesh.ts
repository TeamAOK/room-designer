import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getFinish } from './catalog';
import type { RoomItem } from './schema';

const gltfCache = new Map<string, THREE.Group>();
const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

let cachedWalnutTex: THREE.Texture | null = null;
let cachedShadowTex: THREE.CanvasTexture | null = null;

function getWalnutTexture(): THREE.Texture {
  if (!cachedWalnutTex) {
    cachedWalnutTex = texLoader.load('/textures/walnut/diffuse.jpg');
    cachedWalnutTex.wrapS = THREE.RepeatWrapping;
    cachedWalnutTex.wrapT = THREE.RepeatWrapping;
    cachedWalnutTex.colorSpace = THREE.SRGBColorSpace;
  }
  return cachedWalnutTex;
}

function getSoftShadowTexture(): THREE.CanvasTexture {
  if (!cachedShadowTex) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
    g.addColorStop(0, 'rgba(18, 12, 8, 0.42)');
    g.addColorStop(0.55, 'rgba(18, 12, 8, 0.22)');
    g.addColorStop(1, 'rgba(18, 12, 8, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    cachedShadowTex = new THREE.CanvasTexture(c);
  }
  return cachedShadowTex;
}

function loadGlbClone(url: string): Promise<THREE.Group | null> {
  const cached = gltfCache.get(url);
  if (cached) return Promise.resolve(cached.clone(true));
  return new Promise((resolve) => {
    gltfLoader.load(
      url,
      (gltf) => {
        gltfCache.set(url, gltf.scene);
        resolve(gltf.scene.clone(true));
      },
      undefined,
      () => resolve(null)
    );
  });
}

function makeRoundedBox(w: number, h: number, d: number, color: string, rough = 0.9, metal = 0.0, useWood = false) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({
      color,
      roughness: rough,
      metalness: metal,
      map: useWood ? getWalnutTexture() : undefined,
    })
  );
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Builds an instant (<1ms!) live-rendered luxury PBR furniture mesh matching our Cycles showroom style
 * so operators & customers can swap beds, sofas, tables, wardrobes, chairs, TVs & finishes with ZERO wait!
 */
export function buildInstantFurnitureGroup(item: RoomItem): THREE.Group {
  const group = new THREE.Group();
  group.name = `LiveSwap_${item.id}`;
  group.position.set(item.x, item.elevation, item.z);
  group.rotation.y = item.rotation;

  const { width: w, depth: d, height: h } = item;
  const finish = getFinish(item.finishId);
  const col = finish.color;

  // Soft radial contact shadow decal right under every live-swapped item (above rug height 0.0155m so it blends cleanly on BOTH wood & carpets!)
  if (item.elevation < 0.08 && item.kind !== 'tv') {
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.42, d + 0.42),
      new THREE.MeshBasicMaterial({
        map: getSoftShadowTexture(),
        transparent: true,
        depthWrite: false,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.019;
    group.add(shadow);
  }

  // Real local .glb 3D model swap!
  if (item.kind === 'custom_model' && item.modelUrl) {
    const placeholder = makeRoundedBox(w * 0.9, Math.max(0.25, h * 0.8), d * 0.9, col, 0.75);
    placeholder.position.y = h * 0.4;
    group.add(placeholder);
    loadGlbClone(item.modelUrl).then((loaded) => {
      if (!loaded) return;
      group.remove(placeholder);
      const box = new THREE.Box3().setFromObject(loaded);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const sx = size.x > 0.001 ? w / size.x : 1;
      const sy = size.y > 0.001 ? h / size.y : 1;
      const sz = size.z > 0.001 ? d / size.z : 1;
      loaded.scale.set(sx, sy, sz);
      loaded.position.set(-center.x * sx, -box.min.y * sy, -center.z * sz);
      group.add(loaded);
    });
    return group;
  }

  if (item.kind === 'bed') {
    const throwHex = item.finishId.includes('rust') ? '#586d80' : '#b5694e';
    const plinth = makeRoundedBox(w - 0.16, 0.08, d - 0.18, '#1e2228', 0.45, 0.5);
    plinth.position.y = 0.04;
    const base = makeRoundedBox(w - 0.02, 0.22, d - 0.02, '#a38268', 0.55, 0.02, true);
    base.position.y = 0.19;
    const matt = makeRoundedBox(w - 0.06, 0.2, d - 0.1, '#f5f2ec', 0.92);
    matt.position.y = 0.36;
    const duvet = makeRoundedBox(w - 0.02, 0.13, d * 0.62, col, 0.94);
    duvet.position.set(0, 0.43, d * 0.14);
    const runner = makeRoundedBox(w, 0.14, d * 0.22, throwHex, 0.94);
    runner.position.set(0, 0.44, d * 0.34);

    // Fluted upholstered headboard with brushed brass side trims
    const hh = Math.max(1.05, h + 0.1);
    const nFlutes = 7;
    const fw = w / nFlutes;
    for (let i = 0; i < nFlutes; i++) {
      const flute = makeRoundedBox(fw - 0.012, hh, 0.1, col, 0.88);
      flute.position.set(-w / 2 + fw * (i + 0.5), hh / 2 + 0.06, -d / 2 + 0.065);
      group.add(flute);
    }
    for (const sgn of [-1, 1]) {
      const trim = makeRoundedBox(0.018, hh - 0.05, 0.12, '#c8a35a', 0.26, 0.88);
      trim.position.set(sgn * (w / 2), hh / 2 + 0.06, -d / 2 + 0.07);
      group.add(trim);
    }
    // Smooth rounded layered pillows
    const pGeo = new THREE.SphereGeometry(1, 18, 12);
    const pMatB = new THREE.MeshStandardMaterial({ color: '#f8f6f2', roughness: 0.94 });
    const pMatF = new THREE.MeshStandardMaterial({ color: throwHex, roughness: 0.94 });
    for (const sgn of [-1, 1]) {
      const p1 = new THREE.Mesh(pGeo, pMatB);
      p1.scale.set(w * 0.21, 0.095, 0.2);
      p1.position.set(sgn * w * 0.23, 0.54, -d * 0.31);
      p1.rotation.x = 0.28;
      group.add(p1);
      const p2 = new THREE.Mesh(pGeo, pMatF);
      p2.scale.set(w * 0.15, 0.08, 0.13);
      p2.position.set(sgn * w * 0.21, 0.52, -d * 0.21);
      p2.rotation.x = 0.42;
      group.add(p2);
    }
    group.add(plinth, base, matt, duvet, runner);
    return group;
  }

  if (item.kind.startsWith('wardrobe')) {
    const bd = Math.max(0.32, d - 0.04);
    const isWoodW = item.finishId.includes('oak') || item.finishId.includes('walnut');
    const body = makeRoundedBox(w - 0.02, h - 0.08, bd, col, 0.55, 0.02, isWoodW);
    body.position.y = 0.08 + (h - 0.08) / 2;
    const plinth = makeRoundedBox(w - 0.04, 0.08, bd - 0.04, '#1e2228', 0.4, 0.6);
    plinth.position.y = 0.04;
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.1, 0.015, 0.015),
      new THREE.MeshBasicMaterial({ color: '#ffdfa4' })
    );
    led.position.set(0, 0.078, bd / 2 - 0.01);
    group.add(body, plinth, led);

    const doors = Math.max(2, Math.min(4, Math.round(w / 0.52)));
    const dw = (w - 0.06) / doors;
    for (let i = 0; i < doors; i++) {
      const lx = -(w - 0.06) / 2 + dw * (i + 0.5);
      const isMir = item.kind === 'wardrobe_sliding' && i === Math.floor(doors / 2);
      const door = makeRoundedBox(dw - 0.016, h - 0.12, 0.022, isMir ? '#aebac4' : col, isMir ? 0.1 : 0.46, isMir ? 0.8 : 0.02);
      door.position.set(lx, 0.09 + (h - 0.12) / 2, bd / 2 + 0.012);
      const pull = makeRoundedBox(0.016, 0.4, 0.02, '#c8a35a', 0.25, 0.88);
      pull.position.set(lx + (i % 2 === 1 ? -dw * 0.34 : dw * 0.34), 1.08, bd / 2 + 0.028);
      group.add(door, pull);
    }
    return group;
  }

  if (item.kind === 'sofa') {
    const base = makeRoundedBox(w, h * 0.38, d, col, 0.92);
    base.position.y = h * 0.25;
    const back = makeRoundedBox(w, h * 0.58, d * 0.22, col, 0.92);
    back.position.set(0, h * 0.62, -d * 0.39);
    const armL = makeRoundedBox(w * 0.09, h * 0.5, d * 0.92, col, 0.92);
    armL.position.set(-w / 2 + w * 0.045, h * 0.44, 0);
    const armR = armL.clone();
    armR.position.x = w / 2 - w * 0.045;
    group.add(base, back, armL, armR);
    return group;
  }

  if (item.kind === 'coffee_table' || item.kind === 'desk') {
    const top = makeRoundedBox(w, 0.045, d, col, 0.48, 0.02, item.finishId.includes('wood'));
    top.position.y = h - 0.022;
    group.add(top);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = makeRoundedBox(0.035, h - 0.04, 0.035, '#1f2329', 0.35, 0.72);
        leg.position.set(sx * (w / 2 - 0.06), (h - 0.04) / 2, sz * (d / 2 - 0.06));
        group.add(leg);
      }
    }
    return group;
  }

  if (item.kind === 'nightstand') {
    const body = makeRoundedBox(w, h * 0.7, d, col, 0.55, 0.02, item.finishId.includes('wood'));
    body.position.y = h * 0.62;
    const pull = makeRoundedBox(w * 0.28, 0.016, 0.02, '#c8a35a', 0.26, 0.88);
    pull.position.set(0, h * 0.72, d / 2 + 0.015);
    const lampBase = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 16, 12),
      new THREE.MeshStandardMaterial({ color: '#e2dbd0', roughness: 0.38 })
    );
    lampBase.scale.set(1, 1.25, 1);
    lampBase.position.y = h + 0.09;
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.115, 0.17, 22),
      new THREE.MeshBasicMaterial({ color: '#ffdfa4' })
    );
    shade.position.y = h + 0.25;
    group.add(body, pull, lampBase, shade);
    return group;
  }

  if (item.kind === 'tv') {
    const bd = Math.max(0.042, Math.min(0.07, d));
    const bezel = makeRoundedBox(w, h, bd, '#14171d', 0.24, 0.72);
    bezel.position.y = h / 2;
    // Sleek cinema artwork screen texture instead of flat blue rectangle
    const sc = document.createElement('canvas');
    sc.width = 512;
    sc.height = 288;
    const ctx = sc.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 512, 288);
      grad.addColorStop(0, '#0b1224');
      grad.addColorStop(0.42, '#1f4f88');
      grad.addColorStop(0.75, '#4778b3');
      grad.addColorStop(1, '#101828');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 288);
      const glow = ctx.createRadialGradient(310, 130, 12, 310, 130, 180);
      glow.addColorStop(0, 'rgba(255, 224, 178, 0.55)');
      glow.addColorStop(0.5, 'rgba(130, 180, 255, 0.22)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 512, 288);
    }
    const scrTex = new THREE.CanvasTexture(sc);
    scrTex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(0.2, w - 0.045), Math.max(0.12, h - 0.045)),
      new THREE.MeshBasicMaterial({ map: scrTex })
    );
    scr.position.set(0, h / 2, bd / 2 + 0.004);
    // Soft feathered warm bias LED glow (radial gradient, sits flush behind bezel so zero clipping into slatted walls!)
    const hc = document.createElement('canvas');
    hc.width = 256;
    hc.height = 160;
    const hctx = hc.getContext('2d');
    if (hctx) {
      const rg = hctx.createRadialGradient(128, 80, 30, 128, 80, 128);
      rg.addColorStop(0, 'rgba(255, 214, 140, 0.52)');
      rg.addColorStop(0.55, 'rgba(255, 200, 120, 0.22)');
      rg.addColorStop(1, 'rgba(255, 190, 100, 0.0)');
      hctx.fillStyle = rg;
      hctx.fillRect(0, 0, 256, 160);
    }
    const haloTex = new THREE.CanvasTexture(hc);
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.55, h + 0.45),
      new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, side: THREE.DoubleSide })
    );
    halo.position.set(0, h / 2, -bd / 2 + 0.012);
    group.add(bezel, scr, halo);
    return group;
  }

  if (item.kind === 'chair') {
    const seat = makeRoundedBox(w, 0.08, d, col, 0.88);
    seat.position.y = h * 0.52;
    const back = makeRoundedBox(w, h * 0.45, 0.08, col, 0.88);
    back.position.set(0, h * 0.76, -d / 2 + 0.04);
    group.add(seat, back);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = makeRoundedBox(0.032, h * 0.5, 0.032, '#5c402c', 0.45);
        leg.position.set(sx * (w / 2 - 0.05), h * 0.25, sz * (d / 2 - 0.05));
        group.add(leg);
      }
    }
    return group;
  }

  // Fallback crisp cabinet/console
  const fallback = makeRoundedBox(w, h, d, col, finish.roughness, finish.metalness);
  fallback.position.y = h / 2;
  group.add(fallback);
  return group;
}
