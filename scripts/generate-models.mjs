/**
 * Generates real, spec-compliant binary glTF 2.0 (.glb) furniture models into public/models/
 * using Three.js procedural geometry and zero DOM dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const OUT_DIR = path.resolve(process.cwd(), 'public', 'models');
fs.mkdirSync(OUT_DIR, { recursive: true });

function hexToRgba(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b, 1.0];
}

/**
 * Pure Node glTF 2.0 binary (.glb) writer for Three.js Groups containing Meshes
 * with MeshStandardMaterial.
 */
function exportGroupToGlb(group, outFile) {
  group.updateMatrixWorld(true);

  const chunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const materialMap = new Map();
  const meshes = [];
  const nodes = [];

  const pad4 = (buf) => {
    const rem = buf.length % 4;
    if (rem === 0) return buf;
    return Buffer.concat([buf, Buffer.alloc(4 - rem, 0)]);
  };

  const addBufferView = (rawBuf, target) => {
    const padded = pad4(rawBuf);
    const bvIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: rawBuf.length,
      ...(target ? { target } : {}),
    });
    chunks.push(padded);
    byteOffset += padded.length;
    return bvIndex;
  };

  const getMaterialIndex = (mat) => {
    const std = mat;
    const hex = std.color ? `#${std.color.getHexString()}` : '#cccccc';
    const r = Number((std.roughness ?? 0.6).toFixed(3));
    const m = Number((std.metalness ?? 0.0).toFixed(3));
    const em = std.emissive && std.emissive.getHex() !== 0 ? `#${std.emissive.getHexString()}` : null;
    const key = `${hex}|${r}|${m}|${em ?? ''}`;
    if (materialMap.has(key)) return materialMap.get(key);

    const idx = materials.length;
    const matDef = {
      name: `mat_${idx}`,
      pbrMetallicRoughness: {
        baseColorFactor: hexToRgba(hex),
        roughnessFactor: r,
        metallicFactor: m,
      },
    };
    if (em) {
      const ec = new THREE.Color(em);
      matDef.emissiveFactor = [ec.r, ec.g, ec.b];
    }
    materials.push(matDef);
    materialMap.set(key, idx);
    return idx;
  };

  group.traverse((obj) => {
    if (!obj.isMesh) return;
    const srcGeo = obj.geometry.clone();
    srcGeo.applyMatrix4(obj.matrixWorld);
    if (!srcGeo.attributes.normal) srcGeo.computeVertexNormals();

    const posAttr = srcGeo.attributes.position;
    const normAttr = srcGeo.attributes.normal;
    const posArr = new Float32Array(posAttr.array);
    const normArr = new Float32Array(normAttr.array);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      minX = Math.min(minX, posArr[i]);
      minY = Math.min(minY, posArr[i + 1]);
      minZ = Math.min(minZ, posArr[i + 2]);
      maxX = Math.max(maxX, posArr[i]);
      maxY = Math.max(maxY, posArr[i + 1]);
      maxZ = Math.max(maxZ, posArr[i + 2]);
    }

    const posBv = addBufferView(Buffer.from(posArr.buffer), 34962);
    const normBv = addBufferView(Buffer.from(normArr.buffer), 34962);

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126, // FLOAT
      count: posAttr.count,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: normAttr.count,
      type: 'VEC3',
    });

    const primitive = {
      attributes: { POSITION: posAcc, NORMAL: normAcc },
      material: getMaterialIndex(obj.material),
      mode: 4, // TRIANGLES
    };

    if (srcGeo.index) {
      const idxArr = new Uint32Array(srcGeo.index.array);
      const idxBv = addBufferView(Buffer.from(idxArr.buffer), 34963);
      const idxAcc = accessors.length;
      accessors.push({
        bufferView: idxBv,
        componentType: 5125, // UNSIGNED_INT
        count: idxArr.length,
        type: 'SCALAR',
      });
      primitive.indices = idxAcc;
    }

    const meshIdx = meshes.length;
    meshes.push({ name: obj.name || `mesh_${meshIdx}`, primitives: [primitive] });
    nodes.push({ mesh: meshIdx, name: obj.name || `part_${meshIdx}` });
    srcGeo.dispose();
  });

  const binBuf = pad4(Buffer.concat(chunks));
  const gltf = {
    asset: { version: '2.0', generator: 'room-designer-model-builder' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonRem = jsonBuf.length % 4;
  if (jsonRem !== 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(4 - jsonRem, 0x20)]); // space-pad JSON chunk
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  const glb = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
  fs.writeFileSync(outFile, glb);
  console.log(`Generated ${path.basename(outFile)} (${(glb.length / 1024).toFixed(1)} kB)`);
}

function addPart(group, geometry, material, pos, rot = [0, 0, 0], name = '') {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...pos);
  m.rotation.set(...rot);
  if (name) m.name = name;
  group.add(m);
  return m;
}

const oak = new THREE.MeshStandardMaterial({ color: '#b78d5e', roughness: 0.56, metalness: 0.03 });
const walnut = new THREE.MeshStandardMaterial({ color: '#583b27', roughness: 0.48, metalness: 0.04 });
const brass = new THREE.MeshStandardMaterial({ color: '#c8a65a', roughness: 0.28, metalness: 0.82 });
const matteBlack = new THREE.MeshStandardMaterial({ color: '#22262c', roughness: 0.38, metalness: 0.65 });
const marble = new THREE.MeshStandardMaterial({ color: '#edeae4', roughness: 0.35, metalness: 0.05 });
const sageFabric = new THREE.MeshStandardMaterial({ color: '#6b7e6b', roughness: 0.92, metalness: 0.0 });
const creamShade = new THREE.MeshStandardMaterial({ color: '#f5efe2', roughness: 0.88, metalness: 0.0 });
const warmBulb = new THREE.MeshStandardMaterial({ color: '#fff3cf', emissive: '#ffcf70', roughness: 0.2 });
const terracotta = new THREE.MeshStandardMaterial({ color: '#b87054', roughness: 0.82, metalness: 0.02 });
const soil = new THREE.MeshStandardMaterial({ color: '#3b2d22', roughness: 0.98 });
const leafDark = new THREE.MeshStandardMaterial({ color: '#355c3c', roughness: 0.72 });
const leafLight = new THREE.MeshStandardMaterial({ color: '#4d7c4f', roughness: 0.68 });

// 1. Modern Mid-Century Armchair
{
  const g = new THREE.Group();
  // Splayed legs
  addPart(g, new THREE.CylinderGeometry(0.024, 0.016, 0.36, 12), walnut, [-0.28, 0.17, 0.24], [0.12, 0, -0.08], 'leg_fl');
  addPart(g, new THREE.CylinderGeometry(0.024, 0.016, 0.36, 12), walnut, [0.28, 0.17, 0.24], [0.12, 0, 0.08], 'leg_fr');
  addPart(g, new THREE.CylinderGeometry(0.024, 0.016, 0.34, 12), walnut, [-0.28, 0.16, -0.25], [-0.14, 0, -0.08], 'leg_bl');
  addPart(g, new THREE.CylinderGeometry(0.024, 0.016, 0.34, 12), walnut, [0.28, 0.16, -0.25], [-0.14, 0, 0.08], 'leg_br');
  // Frame & arms
  addPart(g, new THREE.BoxGeometry(0.68, 0.05, 0.62), walnut, [0, 0.32, 0], [0, 0, 0], 'frame');
  addPart(g, new THREE.BoxGeometry(0.06, 0.045, 0.64), walnut, [-0.34, 0.56, 0.01], [0, 0, 0], 'arm_l');
  addPart(g, new THREE.BoxGeometry(0.06, 0.045, 0.64), walnut, [0.34, 0.56, 0.01], [0, 0, 0], 'arm_r');
  addPart(g, new THREE.BoxGeometry(0.045, 0.24, 0.05), walnut, [-0.34, 0.44, 0.25], [0, 0, 0], 'post_fl');
  addPart(g, new THREE.BoxGeometry(0.045, 0.24, 0.05), walnut, [0.34, 0.44, 0.25], [0, 0, 0], 'post_fr');
  addPart(g, new THREE.BoxGeometry(0.045, 0.28, 0.05), walnut, [-0.34, 0.46, -0.25], [-0.12, 0, 0], 'post_bl');
  addPart(g, new THREE.BoxGeometry(0.045, 0.28, 0.05), walnut, [0.34, 0.46, -0.25], [-0.12, 0, 0], 'post_br');
  // Cushions
  addPart(g, new THREE.BoxGeometry(0.62, 0.13, 0.6), sageFabric, [0, 0.41, 0.02], [-0.04, 0, 0], 'seat_cushion');
  addPart(g, new THREE.BoxGeometry(0.62, 0.44, 0.13), sageFabric, [0, 0.62, -0.24], [-0.22, 0, 0], 'back_cushion');
  exportGroupToGlb(g, path.join(OUT_DIR, 'modern_armchair.glb'));
}

// 2. Oak Dining Table
{
  const g = new THREE.Group();
  addPart(g, new THREE.BoxGeometry(1.9, 0.055, 0.96), oak, [0, 0.735, 0], [0, 0, 0], 'tabletop');
  addPart(g, new THREE.BoxGeometry(1.66, 0.06, 0.72), oak, [0, 0.68, 0], [0, 0, 0], 'apron');
  const legs = [
    [-0.8, -0.34],
    [0.8, -0.34],
    [-0.8, 0.34],
    [0.8, 0.34],
  ];
  legs.forEach(([lx, lz], i) => {
    addPart(g, new THREE.CylinderGeometry(0.036, 0.022, 0.71, 14), oak, [lx, 0.355, lz], [lz > 0 ? 0.03 : -0.03, 0, lx > 0 ? -0.03 : 0.03], `leg_${i}`);
  });
  exportGroupToGlb(g, path.join(OUT_DIR, 'dining_table.glb'));
}

// 3. Open Modern Bookshelf with Books
{
  const g = new THREE.Group();
  const w = 1.0, d = 0.34, h = 1.85;
  addPart(g, new THREE.BoxGeometry(0.03, h, d), walnut, [-w / 2 + 0.015, h / 2, 0], [0, 0, 0], 'side_l');
  addPart(g, new THREE.BoxGeometry(0.03, h, d), walnut, [w / 2 - 0.015, h / 2, 0], [0, 0, 0], 'side_r');
  addPart(g, new THREE.BoxGeometry(w, 0.03, d), walnut, [0, h - 0.015, 0], [0, 0, 0], 'top');
  const shelfYs = [0.08, 0.48, 0.88, 1.28, 1.6];
  const bookColors = ['#4f6d7a', '#c97b63', '#8ca082', '#d4b483', '#3b4252', '#a65e4e'];
  shelfYs.forEach((sy, sIdx) => {
    addPart(g, new THREE.BoxGeometry(w - 0.02, 0.026, d - 0.02), walnut, [0, sy, 0], [0, 0, 0], `shelf_${sIdx}`);
    // Populate neat book clusters
    if (sIdx < 4) {
      let bx = -0.38 + (sIdx % 2) * 0.08;
      for (let b = 0; b < 5; b++) {
        const bw = 0.035 + ((b + sIdx) % 3) * 0.012;
        const bh = 0.2 + ((b * 3 + sIdx) % 4) * 0.025;
        const mat = new THREE.MeshStandardMaterial({ color: bookColors[(b + sIdx * 2) % bookColors.length], roughness: 0.78 });
        addPart(g, new THREE.BoxGeometry(bw, bh, 0.21), mat, [bx + bw / 2, sy + 0.013 + bh / 2, 0.02], [0, 0, b === 4 ? -0.08 : 0], `book_${sIdx}_${b}`);
        bx += bw + 0.01;
      }
    }
  });
  exportGroupToGlb(g, path.join(OUT_DIR, 'bookshelf.glb'));
}

// 4. Potted Indoor Plant (Fiddle Leaf / Olive cluster)
{
  const g = new THREE.Group();
  addPart(g, new THREE.CylinderGeometry(0.19, 0.14, 0.34, 20), terracotta, [0, 0.17, 0], [0, 0, 0], 'pot');
  addPart(g, new THREE.CylinderGeometry(0.175, 0.175, 0.04, 18), soil, [0, 0.33, 0], [0, 0, 0], 'soil');
  addPart(g, new THREE.CylinderGeometry(0.024, 0.032, 0.62, 10), walnut, [0, 0.62, 0], [0.04, 0, -0.03], 'trunk');
  const clusters = [
    [0, 1.02, 0, 0.21, leafDark],
    [-0.14, 0.88, 0.1, 0.15, leafLight],
    [0.14, 0.92, -0.08, 0.16, leafLight],
    [0.08, 1.12, 0.12, 0.14, leafDark],
    [-0.1, 1.08, -0.11, 0.14, leafLight],
  ];
  clusters.forEach(([x, y, z, r, mat], i) => {
    addPart(g, new THREE.IcosahedronGeometry(r, 1), mat, [x, y, z], [i * 0.4, i * 0.7, 0], `foliage_${i}`);
  });
  exportGroupToGlb(g, path.join(OUT_DIR, 'potted_plant.glb'));
}

// 5. Modern Floor Lamp
{
  const g = new THREE.Group();
  addPart(g, new THREE.CylinderGeometry(0.17, 0.18, 0.045, 24), marble, [0, 0.0225, 0], [0, 0, 0], 'base');
  addPart(g, new THREE.CylinderGeometry(0.012, 0.015, 1.48, 14), brass, [0, 0.78, 0], [0, 0, 0], 'pole');
  addPart(g, new THREE.CylinderGeometry(0.16, 0.21, 0.28, 28), creamShade, [0, 1.48, 0], [0, 0, 0], 'shade');
  addPart(g, new THREE.SphereGeometry(0.048, 14, 14), warmBulb, [0, 1.44, 0], [0, 0, 0], 'bulb');
  exportGroupToGlb(g, path.join(OUT_DIR, 'floor_lamp.glb'));
}

// 6. Ceiling Pendant Dome Lamp
{
  const g = new THREE.Group();
  addPart(g, new THREE.CylinderGeometry(0.07, 0.07, 0.03, 18), matteBlack, [0, 0.68, 0], [0, 0, 0], 'canopy');
  addPart(g, new THREE.CylinderGeometry(0.008, 0.008, 0.56, 10), matteBlack, [0, 0.39, 0], [0, 0, 0], 'cord');
  addPart(g, new THREE.CylinderGeometry(0.08, 0.26, 0.19, 28), brass, [0, 0.11, 0], [0, 0, 0], 'dome');
  addPart(g, new THREE.SphereGeometry(0.055, 14, 14), warmBulb, [0, 0.02, 0], [0, 0, 0], 'bulb');
  exportGroupToGlb(g, path.join(OUT_DIR, 'pendant_lamp.glb'));
}

// 7. Fluted Accent Sideboard
{
  const g = new THREE.Group();
  const w = 1.6, d = 0.44, h = 0.78;
  addPart(g, new THREE.BoxGeometry(w, 0.52, d - 0.02), oak, [0, 0.48, 0], [0, 0, 0], 'cabinet');
  addPart(g, new THREE.BoxGeometry(w + 0.02, 0.035, d), marble, [0, h - 0.0175, 0], [0, 0, 0], 'marble_top');
  // Subtle door slats & brass pulls
  for (let i = -3; i <= 3; i++) {
    addPart(g, new THREE.BoxGeometry(0.02, 0.46, 0.018), walnut, [i * 0.22, 0.48, d / 2], [0, 0, 0], `slat_${i + 3}`);
  }
  addPart(g, new THREE.BoxGeometry(0.018, 0.14, 0.02), brass, [-0.08, 0.52, d / 2 + 0.018], [0, 0, 0], 'pull_l');
  addPart(g, new THREE.BoxGeometry(0.018, 0.14, 0.02), brass, [0.08, 0.52, d / 2 + 0.018], [0, 0, 0], 'pull_r');
  [
    [-0.68, -0.14],
    [0.68, -0.14],
    [-0.68, 0.14],
    [0.68, 0.14],
  ].forEach(([lx, lz], i) => {
    addPart(g, new THREE.CylinderGeometry(0.022, 0.014, 0.22, 12), matteBlack, [lx, 0.11, lz], [0, 0, 0], `leg_${i}`);
  });
  exportGroupToGlb(g, path.join(OUT_DIR, 'accent_sideboard.glb'));
}
