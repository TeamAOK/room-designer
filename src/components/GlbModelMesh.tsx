import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RoomItem } from '../scene/schema';

const gltfCache = new Map<string, Promise<THREE.Group>>();

function loadGlb(url: string): Promise<THREE.Group> {
  if (!gltfCache.has(url)) {
    const loader = new GLTFLoader();
    gltfCache.set(
      url,
      new Promise<THREE.Group>((resolve, reject) => {
        loader.load(
          url,
          (gltf) => resolve(gltf.scene),
          undefined,
          (err) => reject(err)
        );
      })
    );
  }
  return gltfCache.get(url)!;
}

export async function measureGlbBounds(url: string): Promise<{ width: number; depth: number; height: number } | null> {
  try {
    const root = await loadGlb(url);
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      width: Number(Math.max(0.15, size.x).toFixed(3)),
      depth: Number(Math.max(0.05, size.z).toFixed(3)),
      height: Number(Math.max(0.05, size.y).toFixed(3)),
    };
  } catch {
    return null;
  }
}

export function GlbModelMesh({
  item,
  selected,
  onSelect,
}: {
  item: RoomItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const [sourceScene, setSourceScene] = useState<THREE.Group | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (!item.modelUrl) {
      setFailed(true);
      return;
    }
    loadGlb(item.modelUrl)
      .then((group) => {
        if (active) setSourceScene(group);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [item.modelUrl]);

  const normalized = useMemo(() => {
    if (!sourceScene) return null;
    const clone = sourceScene.clone(true);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const safeX = size.x > 0.001 ? size.x : 1;
    const safeY = size.y > 0.001 ? size.y : 1;
    const safeZ = size.z > 0.001 ? size.z : 1;

    const sx = item.width / safeX;
    const sy = item.height / safeY;
    const sz = item.depth / safeZ;

    clone.scale.set(sx, sy, sz);
    clone.position.set(-center.x * sx, -box.min.y * sy, -center.z * sz);

    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (selected && mesh.material && (mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
          mat.emissive = new THREE.Color('#2563eb');
          mat.emissiveIntensity = 0.2;
          mesh.material = mat;
        }
      }
    });

    return clone;
  }, [sourceScene, item.width, item.height, item.depth, selected]);

  if (failed || !normalized) {
    return (
      <mesh
        position={[item.x, item.elevation + item.height / 2, item.z]}
        rotation={[0, item.rotation, 0]}
        castShadow
        receiveShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <boxGeometry args={[item.width, item.height, item.depth]} />
        <meshStandardMaterial color={selected ? '#93c5fd' : '#cbd5e1'} roughness={0.65} wireframe={failed} />
      </mesh>
    );
  }

  return (
    <group
      position={[item.x, item.elevation, item.z]}
      rotation={[0, item.rotation, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <primitive object={normalized} />
    </group>
  );
}
