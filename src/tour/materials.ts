import * as THREE from 'three';
import { getFinish } from '../scene/catalog';

/** Per-object uniforms that drive dissolve, wall cut-away and dithered fades. */
export interface FxUniforms {
  uReveal: { value: number }; // 0 = gone, 1 = solid
  uFlip: { value: number }; // 0 = solid part is the bottom, 1 = solid part is the top
  uRange: { value: THREE.Vector2 };
  uCut: { value: number };
  uFade: { value: number };
}
export const makeFx = (): FxUniforms => ({
  uReveal: { value: 1 },
  uFlip: { value: 0 },
  uRange: { value: new THREE.Vector2(0, 1) },
  uCut: { value: 99 },
  uFade: { value: 1 },
});

const FX_PARS = /* glsl */ `
varying vec3 vFxW;
uniform float uReveal,uFlip,uCut,uFade; uniform vec2 uRange;
float fxH(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float fxN(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(fxH(i),fxH(i+vec3(1,0,0)),f.x),mix(fxH(i+vec3(0,1,0)),fxH(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(fxH(i+vec3(0,0,1)),fxH(i+vec3(1,0,1)),f.x),mix(fxH(i+vec3(0,1,1)),fxH(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fxEdge(){ if(uReveal>=1.) return 1.; if(uReveal<=0.) return -1.;
 float h=(vFxW.y-uRange.x)/max(.05,uRange.y-uRange.x); h=mix(h,1.-h,uFlip);
 float n=fxN(vFxW*9.)*.65+fxN(vFxW*31.)*.35; return uReveal*1.36-.18-h-(n-.5)*.34; }
`;
const FX_CLIP = /* glsl */ `
float fxE=fxEdge(); if(fxE<0.) discard; if(vFxW.y>uCut) discard;
if(uFade<.999 && fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>=uFade) discard;
`;

type Patch = 'item' | 'shell' | 'floor' | 'mirror';
export interface ReflectionUniforms {
  tRefl: { value: THREE.Texture | null };
  uReflM: { value: THREE.Matrix4 };
  uReflOn: { value: number };
}

/** Adds the FX hooks, and for baked surfaces swaps the probe's diffuse term for the lightmap. */
export function patchMaterial<T extends THREE.MeshStandardMaterial>(m: T, fx: FxUniforms, kind: Patch, refl?: ReflectionUniforms): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, fx, refl ?? {});
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFxW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFxW=(modelMatrix*vec4(transformed,1.)).xyz;');
    let f = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FX_PARS}${refl ? 'uniform sampler2D tRefl; uniform mat4 uReflM; uniform float uReflOn;' : ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FX_CLIP}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if(uReveal<1.) totalEmissiveRadiance += vec3(3.6,1.5,.42)*smoothstep(.075,.0,fxE)*2.2;`);
    let maps = THREE.ShaderChunk.lights_fragment_maps;
    if (kind === 'shell' || kind === 'floor') maps = maps.replace(/iblIrradiance \+= getIBLIrradiance\([^;]*;/, '');
    if (refl) {
      maps += /* glsl */ `
        if(uReflOn>.5){ vec4 rq=uReflM*vec4(vFxW,1.); vec2 ruv=rq.xy/rq.w; vec3 rn=(vec4(geometryNormal,0.)*viewMatrix).xyz;
          ruv+=${kind === 'mirror' ? 'vec2(0.)' : 'rn.xz*vec2(.05,.09)'}; float lod=${kind === 'mirror' ? '0.' : '.8+material.roughness*5.'}; float rr=.0035*lod; vec3 rc=vec3(0.);
          float ja=6.283*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
          for(int i=0;i<4;i++){ float a=ja+float(i)*1.5708; rc+=textureLod(tRefl,ruv+vec2(cos(a),sin(a)*1.7)*rr,lod).rgb; }
          radiance=rc*.25; }`;
    }
    f = f.replace('#include <lights_fragment_maps>', maps);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `tour-${kind}-${refl ? 1 : 0}`;
  return m;
}

export function makeDepthMaterial(fx: FxUniforms, alphaMap?: THREE.Texture | null) {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  if (alphaMap) { d.map = alphaMap; d.alphaTest = 0.5; }
  d.onBeforeCompile = (s) => {
    s.uniforms.uReveal = fx.uReveal; s.uniforms.uFlip = fx.uFlip; s.uniforms.uRange = fx.uRange;
    s.uniforms.uCut = { value: 99 }; s.uniforms.uFade = { value: 1 }; // hidden walls still block light
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFxW;').replace('#include <project_vertex>', '#include <project_vertex>\nvFxW=(modelMatrix*vec4(transformed,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FX_PARS}`).replace('#include <clipping_planes_fragment>', 'if(fxEdge()<0.) discard;');
  };
  d.customProgramCacheKey = () => 'tour-depth';
  return d;
}

const DETAIL_MEAN = 0.5; // tintable textures are normalised to this linear mean
const loader = new THREE.TextureLoader();
const cache = new Map<string, THREE.Texture>();
let aniso = 8;
export const setAnisotropy = (n: number) => { aniso = Math.min(8, n); };

export function tex(name: string, repeat: number, srgb = false): THREE.Texture {
  const key = `${name}|${repeat}|${srgb}`;
  let t = cache.get(key);
  if (!t) {
    t = loader.load(`/tour/tex/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = aniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    cache.set(key, t);
  }
  return t;
}
export function disposeTextures() { cache.forEach((t) => t.dispose()); cache.clear(); }

const detail = (hex: string) => new THREE.Color(hex).multiplyScalar(1 / DETAIL_MEAN);
type Std = THREE.MeshStandardMaterial;

function cloth(set: string, hex: string, repeat: number, normal = 1, sheen = 0.35): Std {
  const c = new THREE.Color(hex);
  return new THREE.MeshPhysicalMaterial({
    color: detail(hex), map: tex(`${set}_diff`, repeat, true), normalMap: tex(`${set}_nor`, repeat), normalScale: new THREE.Vector2(normal, normal),
    roughness: 0.94, sheen, sheenRoughness: 0.55, sheenColor: c.clone().lerp(new THREE.Color('#ffffff'), 0.35),
  });
}
function wood(finishId: string): Std {
  const f = getFinish(finishId);
  if (finishId === 'wood-walnut' || finishId === 'wood-oak') {
    const set = finishId === 'wood-oak' ? 'oak_veneer_01' : 'american_walnut_veneer';
    return new THREE.MeshStandardMaterial({
      color: finishId === 'wood-oak' ? new THREE.Color(1.1, 1.08, 1.04) : new THREE.Color(0.92, 0.5, 0.28), map: tex(`${set}_diff`, 1.1, true), normalMap: tex(`${set}_nor`, 1.1),
      normalScale: new THREE.Vector2(0.5, 0.5), roughnessMap: tex(`${set}_rough`, 1.1), roughness: 0.85,
    });
  }
  return new THREE.MeshStandardMaterial({ color: f.color, roughness: f.category === 'metal' ? 0.42 : 0.5, metalness: f.category === 'metal' ? 0.6 : 0 });
}
const BOOKS = ['#7d3b2a', '#d9cdb8', '#2e4450', '#a9814a', '#4c5a48'];
const ART_BG = ['#efe7d8', '#e9dcc8', '#dfe0d6', '#f0e4d6', '#e6ddd0'];

/** Abstract prints, drawn once per index so walls never repeat the same picture. */
function artTexture(i: number): THREE.Texture {
  const key = `art${i}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = 560; c.height = 760;
  const g = c.getContext('2d')!; let s = i * 97 + 13;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const pal = [['#b8532f', '#2f3b3f', '#d6a15c'], ['#4f5f4d', '#c98f5e', '#26302f'], ['#8d3f2c', '#d9b48a', '#5a6d73'], ['#2d3f4d', '#c56b43', '#d8c3a0']][i % 4];
  g.fillStyle = ART_BG[i % ART_BG.length]; g.fillRect(0, 0, 560, 760);
  if (i % 3 === 0) { // sun over hills
    g.fillStyle = pal[0]; g.beginPath(); g.arc(280 + (r() - 0.5) * 120, 270, 96, 0, 7); g.fill();
    for (let k = 0; k < 4; k++) { g.fillStyle = k % 2 ? pal[1] : pal[2]; g.globalAlpha = 0.88; g.beginPath(); g.moveTo(60, 700); const a = r() * 6; for (let x = 60; x <= 500; x += 8) g.lineTo(x, 390 + k * 68 + Math.sin(x / (70 + k * 18) + a) * 34); g.lineTo(500, 700); g.fill(); }
  } else if (i % 3 === 1) { // stacked forms
    let y = 650; for (let k = 0; k < 5; k++) { const w = 250 - k * 34 + r() * 50, h = 84 - k * 8; g.fillStyle = pal[k % 3]; g.beginPath(); g.ellipse(280 + (r() - 0.5) * 36, y - h / 2, w / 2, h / 2, (r() - 0.5) * 0.12, 0, 7); g.fill(); y -= h + 6; }
  } else { // arches
    for (let k = 0; k < 6; k++) { g.lineWidth = 24; g.strokeStyle = pal[k % 3]; g.beginPath(); g.moveTo(280 - 40 - k * 32, 660); g.lineTo(280 - 40 - k * 32, 380); g.arc(280, 380, 40 + k * 32, Math.PI, 0); g.lineTo(280 + 40 + k * 32, 660); g.stroke(); }
  }
  g.globalAlpha = 0.05; for (let k = 0; k < 9000; k++) { g.fillStyle = r() > 0.5 ? '#000' : '#fff'; g.fillRect(r() * 560, r() * 760, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.flipY = false; cache.set(key, t); return t;
}

/** Builds the material for a named slot of a kit model. */
export function slotMaterial(slot: string, finishId: string, extra: { art?: number } = {}): Std {
  const s = slot.replace(/\.\d+$/, '');
  const cat = getFinish(finishId).category;
  const fabricId = cat === 'fabric' ? finishId : 'fabric-linen';
  const hex = getFinish(fabricId).color;
  switch (s) {
    case 'fabric':
      if (fabricId === 'fabric-cream') return cloth('curly_teddy_natural', hex, 3.2, 1.3, 0.5);
      if (fabricId === 'fabric-charcoal') return cloth('poly_wool_herringbone', hex, 5, 0.9, 0.3);
      return cloth('rough_linen', hex, 3.4, 0.9, 0.35);
    case 'accent': return cloth('rough_linen', fabricId === 'fabric-rust' ? '#c9b48f' : '#ad5c3c', 3.4, 0.9);
    case 'linen': return cloth('rough_linen', '#d9d1c3', 2.4, 0.35, 0.2);
    case 'linen2': return cloth('poly_wool_herringbone', '#a2957f', 5, 0.8);
    case 'duvet': return cloth('rough_linen', '#d2c9b9', 2.2, 0.5, 0.25);
    case 'throw': return cloth('curly_teddy_natural', fabricId === 'fabric-rust' ? '#7c8a80' : '#a65a3e', 4, 1.2, 0.5);
    case 'curtain': { const m = cloth('rough_linen', '#d8cdb9', 2.6, 0.5, 0.15); m.side = THREE.DoubleSide; m.userData.env = 0.68; return m; }
    case 'fringe': return new THREE.MeshStandardMaterial({ color: '#d9cdb6', roughness: 1 });
    case 'rug': return new THREE.MeshStandardMaterial({ map: (() => { const t = tex('rug', 1, true); t.anisotropy = 8; return t; })(), normalMap: tex('curly_teddy_natural_nor', 9), normalScale: new THREE.Vector2(1.4, 1.4), roughness: 1, color: new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), 0.55) });
    case 'wood': return wood(cat === 'wood' || cat === 'metal' ? finishId : 'wood-walnut');
    case 'brass': return new THREE.MeshStandardMaterial({ color: '#c79a55', metalness: 1, roughness: 0.32 });
    case 'alu': return new THREE.MeshStandardMaterial({ color: '#a9adb0', metalness: 1, roughness: 0.4 });
    case 'black': return new THREE.MeshStandardMaterial({ color: '#17181a', metalness: 0.2, roughness: 0.48 });
    case 'marble': return new THREE.MeshStandardMaterial({ color: detail('#e9e5dd'), map: tex('smooth_concrete_floor_diff', 0.9, true), roughness: 0.22 });
    case 'stone': return new THREE.MeshStandardMaterial({ color: detail('#cbb89c'), map: tex('smooth_concrete_floor_diff', 1.6, true), normalMap: tex('white_stucco_nor', 1.5), normalScale: new THREE.Vector2(0.4, 0.4), roughness: 0.62 });
    case 'mirror': return new THREE.MeshStandardMaterial({ color: '#e6e9ea', metalness: 1, roughness: 0.02 });
    case 'screen': return new THREE.MeshStandardMaterial({ color: '#050608', roughness: 0.16, metalness: 0 });
    case 'shade': return new THREE.MeshStandardMaterial({ color: '#efe3cd', roughness: 0.95, side: THREE.DoubleSide });
    case 'shade_inner': return new THREE.MeshStandardMaterial({ color: '#efe6d6', roughness: 0.7, side: THREE.DoubleSide });
    case 'bulb': return new THREE.MeshStandardMaterial({ color: '#fff4e0', roughness: 0.4 });
    case 'ceramic': return new THREE.MeshStandardMaterial({ color: '#e5dccb', roughness: 0.5 });
    case 'ceramic_dark': return new THREE.MeshStandardMaterial({ color: '#4a4640', roughness: 0.42 });
    case 'paper': return new THREE.MeshStandardMaterial({ color: '#e8dfcc', roughness: 0.95 });
    case 'stem': return new THREE.MeshStandardMaterial({ color: '#6f5a3c', roughness: 0.9 });
    case 'dried': return new THREE.MeshStandardMaterial({ color: '#c79b6b', roughness: 0.95 });
    case 'canvas': return new THREE.MeshStandardMaterial({ map: artTexture(extra.art ?? 0), roughness: 0.92 });
    default: return new THREE.MeshStandardMaterial({ color: s.startsWith('book') ? BOOKS[(+s.slice(4) - 1) % 5] : '#b8b2a8', roughness: 0.8 });
  }
}

/** Materials for the baked shell, keyed by the slot name written by bake_shell.py. */
export function shellMaterial(name: string, floorFinishId: string, wallHex?: string): Std {
  if (name === 'floor') {
    if (floorFinishId === 'floor-concrete' || floorFinishId === 'floor-tile')
      return new THREE.MeshStandardMaterial({ color: detail(getFinish(floorFinishId).color), map: tex('smooth_concrete_floor_diff', 0.4, true), normalMap: tex('smooth_concrete_floor_nor', 0.4), normalScale: new THREE.Vector2(0.4, 0.4), roughnessMap: tex('smooth_concrete_floor_rough', 0.4), roughness: 0.7 });
    const set = floorFinishId === 'floor-walnut' ? 'rectangular_parquet' : 'herringbone_parquet';
    const tint = floorFinishId === 'floor-ash' ? new THREE.Color(1.7, 1.9, 2.4) : floorFinishId === 'floor-walnut' ? new THREE.Color(0.8, 0.76, 0.9) : new THREE.Color(1.0, 0.98, 1.0);
    return new THREE.MeshStandardMaterial({ color: tint, map: tex(`${set}_diff`, 0.55, true), normalMap: tex(`${set}_nor`, 0.55), normalScale: new THREE.Vector2(0.55, 0.55), roughnessMap: tex(`${set}_rough`, 0.55), roughness: 0.78 });
  }
  if (name === 'ceiling') return new THREE.MeshStandardMaterial({ color: '#f3efe7', roughness: 0.95 });
  if (wallHex) return new THREE.MeshStandardMaterial({ color: detail(wallHex), map: tex('white_stucco_diff', 0.7, true), normalMap: tex('white_stucco_nor', 0.7), normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.93 });
  switch (name) {
    case 'trim': { const m = new THREE.MeshStandardMaterial({ color: '#e3ddd1', roughness: 0.6 }); m.userData.env = 0.5; return m; } // the room probe sits mid-room and overstates light along the walls
    case 'frame': return new THREE.MeshStandardMaterial({ color: '#24272b', roughness: 0.42, metalness: 0.4 });
    case 'doorwood': return wood('wood-oak');
    case 'slat': return wood('wood-walnut');
    case 'slatback': return new THREE.MeshStandardMaterial({ color: '#14110f', roughness: 1 });
    default: return new THREE.MeshStandardMaterial({ color: '#8f8578', roughness: 0.9 });
  }
}
