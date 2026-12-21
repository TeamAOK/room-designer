import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import type { PlayerSnapshot } from '../scene/avatar';

interface PlayerAvatarProps {
  playerRef: React.MutableRefObject<PlayerSnapshot>;
  visible: boolean;
}

/**
 * Stylized voxel/Minecraft-inspired articulated character (~1.72m tall).
 * Local forward is +Z (matches our room/furniture rotation convention).
 */
export function PlayerAvatar({ playerRef, visible }: PlayerAvatarProps) {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const walkPhaseRef = useRef(0);

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const p = playerRef.current;
    const root = rootRef.current;
    const body = bodyRef.current;
    const head = headRef.current;
    const lArm = leftArmRef.current;
    const rArm = rightArmRef.current;
    const lLeg = leftLegRef.current;
    const rLeg = rightLegRef.current;
    if (!root || !body || !head || !lArm || !rArm || !lLeg || !rLeg) return;

    root.visible = visible;
    if (!visible) return;

    root.position.set(p.x, p.y, p.z);
    root.rotation.set(0, p.yaw, 0);

    // Smooth walk phase
    if (p.pose === 'walk' && p.speed > 0.1) {
      walkPhaseRef.current += dt * (p.speed * 3.1);
    } else {
      walkPhaseRef.current += dt * 1.4;
    }
    const phase = walkPhaseRef.current;

    // Reset defaults cleanly
    body.position.set(0, 0, 0);
    body.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    lArm.rotation.set(0, 0, 0);
    rArm.rotation.set(0, 0, 0);
    lLeg.rotation.set(0, 0, 0);
    rLeg.rotation.set(0, 0, 0);

    if (p.pose === 'lie') {
      // Rotate -90 deg around X so head (+Y) rests on pillows (-Z) and face (+Z) looks UP at the ceiling!
      body.position.set(0, 0.18, 0.78);
      body.rotation.set(-Math.PI / 2, 0, 0);
      head.rotation.set(0.12, 0, 0);
      lArm.rotation.set(0, 0, 0.12);
      rArm.rotation.set(0, 0, -0.12);
      return;
    }

    if (p.pose === 'sit') {
      // Seated on cushion (root.y is seat height!)
      body.position.set(0, -0.58, 0);
      lLeg.rotation.set(-Math.PI / 2 + 0.05, 0, 0);
      rLeg.rotation.set(-Math.PI / 2 + 0.05, 0, 0);
      lArm.rotation.set(-0.42, 0, 0.08);
      rArm.rotation.set(-0.42, 0, -0.08);
      head.rotation.set(THREE.MathUtils.clamp(-p.pitch * 0.65, -0.5, 0.5), 0, 0);
      return;
    }

    if (p.pose === 'crouch') {
      body.position.set(0, -0.26, 0);
      body.rotation.set(0.24, 0, 0);
      lLeg.rotation.set(-0.35, 0, 0);
      rLeg.rotation.set(-0.35, 0, 0);
      lArm.rotation.set(-0.25, 0, 0.1);
      rArm.rotation.set(-0.25, 0, -0.1);
      head.rotation.set(THREE.MathUtils.clamp(-p.pitch * 0.6 - 0.18, -0.6, 0.5), 0, 0);
      return;
    }

    if (p.pose === 'jump') {
      lLeg.rotation.set(0.32, 0, 0);
      rLeg.rotation.set(-0.32, 0, 0);
      lArm.rotation.set(-0.45, 0, 0.25);
      rArm.rotation.set(-0.45, 0, -0.25);
      head.rotation.set(THREE.MathUtils.clamp(-p.pitch * 0.6, -0.6, 0.6), 0, 0);
      return;
    }

    if (p.pose === 'walk') {
      const swing = Math.sin(phase) * Math.min(0.85, 0.22 + p.speed * 0.14);
      lLeg.rotation.x = swing;
      rLeg.rotation.x = -swing;
      lArm.rotation.x = -swing * 0.85;
      rArm.rotation.x = swing * 0.85;
      body.position.y = Math.abs(Math.cos(phase)) * 0.03;
      head.rotation.x = THREE.MathUtils.clamp(-p.pitch * 0.65, -0.6, 0.6);
      return;
    }

    // Idle gentle breathing
    const breath = Math.sin(phase) * 0.015;
    lArm.rotation.z = 0.05 + breath;
    rArm.rotation.z = -0.05 - breath;
    head.rotation.x = THREE.MathUtils.clamp(-p.pitch * 0.65, -0.6, 0.6);
  });

  return (
    <group ref={rootRef} visible={visible}>
      <group ref={bodyRef}>
        {/* Legs (pivot at hip y = 0.72) */}
        <group ref={leftLegRef} position={[-0.105, 0.72, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.17, 0.56, 0.17]} />
            <meshStandardMaterial color="#334155" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.64, 0.03]} castShadow>
            <boxGeometry args={[0.18, 0.11, 0.23]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.7} />
          </mesh>
        </group>

        <group ref={rightLegRef} position={[0.105, 0.72, 0]}>
          <mesh position={[0, -0.32, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.17, 0.56, 0.17]} />
            <meshStandardMaterial color="#334155" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.64, 0.03]} castShadow>
            <boxGeometry args={[0.18, 0.11, 0.23]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.7} />
          </mesh>
        </group>

        {/* Torso (sweater) */}
        <mesh position={[0, 1.03, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.42, 0.6, 0.22]} />
          <meshStandardMaterial color="#3b82f6" roughness={0.78} />
        </mesh>

        {/* Arms (pivot at shoulder y = 1.28) */}
        <group ref={leftArmRef} position={[-0.295, 1.28, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow>
            <boxGeometry args={[0.14, 0.44, 0.15]} />
            <meshStandardMaterial color="#3b82f6" roughness={0.78} />
          </mesh>
          <mesh position={[0, -0.49, 0]} castShadow>
            <boxGeometry args={[0.13, 0.12, 0.13]} />
            <meshStandardMaterial color="#e8c3a5" roughness={0.85} />
          </mesh>
        </group>

        <group ref={rightArmRef} position={[0.295, 1.28, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow>
            <boxGeometry args={[0.14, 0.44, 0.15]} />
            <meshStandardMaterial color="#3b82f6" roughness={0.78} />
          </mesh>
          <mesh position={[0, -0.49, 0]} castShadow>
            <boxGeometry args={[0.13, 0.12, 0.13]} />
            <meshStandardMaterial color="#e8c3a5" roughness={0.85} />
          </mesh>
        </group>

        {/* Head (pivot at neck y = 1.35) */}
        <group ref={headRef} position={[0, 1.35, 0]}>
          <mesh position={[0, 0.19, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.36, 0.36, 0.36]} />
            <meshStandardMaterial color="#e8c3a5" roughness={0.85} />
          </mesh>
          {/* Hair cap */}
          <mesh position={[0, 0.34, -0.015]} castShadow>
            <boxGeometry args={[0.38, 0.1, 0.38]} />
            <meshStandardMaterial color="#2c221b" roughness={0.9} />
          </mesh>
          {/* Back hair */}
          <mesh position={[0, 0.22, -0.175]}>
            <boxGeometry args={[0.37, 0.22, 0.04]} />
            <meshStandardMaterial color="#2c221b" roughness={0.9} />
          </mesh>
          {/* Eyes on +Z front face */}
          <mesh position={[-0.08, 0.19, 0.184]}>
            <boxGeometry args={[0.048, 0.048, 0.01]} />
            <meshStandardMaterial color="#18181b" roughness={0.3} />
          </mesh>
          <mesh position={[0.08, 0.19, 0.184]}>
            <boxGeometry args={[0.048, 0.048, 0.01]} />
            <meshStandardMaterial color="#18181b" roughness={0.3} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
