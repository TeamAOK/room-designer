import type { LightingMood, RoomLight } from '../scene/schema';

export function RoomLights3D({
  lights,
  ceilingHeight,
  mood,
}: {
  lights: RoomLight[];
  ceilingHeight: number;
  mood: LightingMood;
}) {
  const moodBoost = mood === 'night' ? 3.2 : mood === 'evening' ? 2.1 : 0.7;

  return (
    <group>
      {lights.map((light) => {
        const isDaylight = light.kind === 'window_daylight';
        const effectiveIntensity = !light.enabled
          ? 0
          : isDaylight
            ? mood === 'night'
              ? light.intensity * 0.15
              : mood === 'evening'
                ? light.intensity * 0.75
                : light.intensity * 1.15
            : light.intensity * moodBoost;

        const cordLen = Math.max(0.15, ceilingHeight - light.height);

        return (
          <group key={light.id} position={[light.x, light.height, light.z]}>
            {/* Real Three.js point light */}
            {effectiveIntensity > 0 && (
              <pointLight
                color={light.color}
                intensity={effectiveIntensity}
                distance={light.distance}
                decay={1.4}
              />
            )}

            {/* Physical fixture geometry */}
            {light.kind === 'ceiling_pendant' && (
              <group>
                {/* Ceiling canopy */}
                <mesh position={[0, cordLen, 0]}>
                  <cylinderGeometry args={[0.07, 0.07, 0.03, 18]} />
                  <meshStandardMaterial color="#1f2937" roughness={0.4} metalness={0.65} />
                </mesh>
                {/* Suspension cord */}
                <mesh position={[0, cordLen / 2, 0]}>
                  <cylinderGeometry args={[0.008, 0.008, cordLen, 10]} />
                  <meshStandardMaterial color="#1f2937" roughness={0.5} />
                </mesh>
                {/* Brass dome shade */}
                <mesh position={[0, 0.08, 0]} castShadow>
                  <cylinderGeometry args={[0.08, 0.25, 0.17, 24]} />
                  <meshStandardMaterial color="#c8a65a" roughness={0.28} metalness={0.82} />
                </mesh>
                {/* Glowing warm bulb */}
                <mesh position={[0, -0.01, 0]}>
                  <sphereGeometry args={[0.055, 14, 14]} />
                  <meshStandardMaterial
                    color={light.enabled ? light.color : '#cbd5e1'}
                    emissive={light.enabled ? light.color : '#000000'}
                    emissiveIntensity={light.enabled ? (mood === 'night' ? 2.8 : 1.6) : 0}
                  />
                </mesh>
              </group>
            )}

            {light.kind === 'wall_sconce' && (
              <group>
                <mesh>
                  <cylinderGeometry args={[0.055, 0.055, 0.22, 16]} />
                  <meshStandardMaterial
                    color={light.enabled ? light.color : '#94a3b8'}
                    emissive={light.enabled ? light.color : '#000000'}
                    emissiveIntensity={light.enabled ? (mood === 'night' ? 2.5 : 1.2) : 0}
                    roughness={0.35}
                  />
                </mesh>
              </group>
            )}

            {light.kind === 'spotlight' && (
              <mesh position={[0, cordLen - 0.02, 0]}>
                <cylinderGeometry args={[0.08, 0.08, 0.03, 18]} />
                <meshStandardMaterial
                  color="#1e293b"
                  emissive={light.enabled ? light.color : '#000000'}
                  emissiveIntensity={light.enabled ? 1.5 : 0}
                />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}
