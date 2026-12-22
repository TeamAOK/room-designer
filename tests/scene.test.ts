import { describe, expect, it } from 'vitest';
import { findNearestInteractable, getInteractionAnchor } from '../src/scene/avatar';
import { applyRoomOp, validateRoom } from '../src/scene/commands';
import { computeRoomMetrics } from '../src/scene/geometry';
import { BUNDLED_3D_MODELS } from '../src/scene/modelSources';
import { createSceneFromPreset, ROOM_PRESETS } from '../src/scene/presets';
import { formatArea, formatDimensions2D, formatLength } from '../src/scene/units';
import { roomToYaml, SAMPLE_YAML_TEMPLATE, yamlToRoom } from '../src/scene/yaml';
import { buildVrManifest } from '../src/lib/vrExport';

describe('room-designer scene core', () => {
  it('computes accurate metrics for all demo room presets', () => {
    for (const preset of ROOM_PRESETS) {
      const scene = preset.build();
      const metrics = computeRoomMetrics(scene);
      if (preset.id === 'blank') {
        expect(metrics.wallCount).toBe(0);
        expect(metrics.areaSqM).toBe(0);
        expect(metrics.isClosed).toBe(false);
      } else {
        expect(metrics.isClosed).toBe(true);
        expect(metrics.widthM).toBeGreaterThan(2);
        expect(metrics.depthM).toBeGreaterThan(2);
        expect(metrics.areaSqM).toBeCloseTo(metrics.widthM * metrics.depthM, 1);
      }
    }
  });

  it('validates all demo presets without hard errors', () => {
    for (const preset of ROOM_PRESETS) {
      const result = validateRoom(preset.build());
      const errors = result.issues.filter((i) => i.severity === 'error');
      expect(errors, `Preset ${preset.id} had errors: ${JSON.stringify(errors)}`).toEqual([]);
    }
  });

  it('resizes a rectangular room and clamps openings safely', () => {
    const start = createSceneFromPreset('bedroom-standard');
    const resized = applyRoomOp(start, { type: 'set_rect_room', width: 3.0, depth: 2.8, height: 2.6 });
    expect(resized.error).toBeUndefined();
    const metrics = computeRoomMetrics(resized.scene);
    expect(metrics.widthM).toBeCloseTo(3.0, 2);
    expect(metrics.depthM).toBeCloseTo(2.8, 2);
    expect(metrics.areaSqM).toBeCloseTo(8.4, 2);
    expect(metrics.heightM).toBeCloseTo(2.6, 2);
  });

  it('places doors, windows, and wardrobes with wall snapping', () => {
    let scene = createSceneFromPreset('blank');
    scene = applyRoomOp(scene, { type: 'set_rect_room', width: 4.5, depth: 3.8 }).scene;
    const doorRes = applyRoomOp(scene, {
      type: 'add_opening',
      wallId: 'w-south',
      openingType: 'door',
      offset: 1.0,
      width: 0.9,
      height: 2.1,
    });
    expect(doorRes.error).toBeUndefined();
    expect(doorRes.scene.openings).toHaveLength(1);

    const wardRes = applyRoomOp(doorRes.scene, {
      type: 'add_item',
      kind: 'wardrobe_sliding',
      x: 0,
      z: -1.5,
      snapToWall: true,
    });
    expect(wardRes.error).toBeUndefined();
    expect(wardRes.scene.items).toHaveLength(1);
    expect(wardRes.scene.items[0].wallId).toBe('w-north');
  });

  it('formats dimensions and area in metric and imperial units', () => {
    expect(formatLength(4.2, 'm')).toBe('4.20 m');
    expect(formatLength(4.2, 'cm')).toBe('420 cm');
    expect(formatLength(4.2, 'mm')).toBe('4200 mm');
    expect(formatLength(3.048, 'ft')).toBe("10'");
    expect(formatArea(15.12, 'm')).toBe('15.1 m²');
    expect(formatArea(15.12, 'ft')).toBe('163 sq ft');
    expect(formatDimensions2D(4.2, 3.6, 'm')).toBe('4.2m × 3.6m');
  });

  it('detects sit and lie-down anchors on beds, sofas, and chairs', () => {
    const bedroom = createSceneFromPreset('bedroom-standard');
    const bed = bedroom.items.find((i) => i.kind === 'bed')!;
    const anchor = getInteractionAnchor(bed);
    expect(anchor?.action).toBe('lie');
    const near = findNearestInteractable(bedroom, bed.x, bed.z + 1.0, 2.0);
    expect(near?.item.id).toBe(bed.id);
    expect(near?.action).toBe('lie');

    const living = createSceneFromPreset('living-spacious');
    const sofa = living.items.find((i) => i.kind === 'sofa')!;
    const sofaNear = findNearestInteractable(living, sofa.x, sofa.z + 0.6, 2.0);
    expect(sofaNear?.action).toBe('sit');
  });

  it('round-trips rooms through declarative YAML including lights and GLB models', () => {
    const hall = createSceneFromPreset('living-dining-hall');
    const yaml = roomToYaml(hall);
    expect(yaml).toContain('Grand Living & Dining Hall');
    expect(yaml).toContain('ceiling_pendant');
    expect(yaml).toContain('/models/dining_table.glb');

    const parsed = yamlToRoom(yaml);
    expect(parsed.ok, parsed.error).toBe(true);
    expect(parsed.scene?.items.length).toBe(hall.items.length);
    expect(parsed.scene?.lights.length).toBe(hall.lights.length);
    expect(parsed.scene?.openings.length).toBe(hall.openings.length);

    const sample = yamlToRoom(SAMPLE_YAML_TEMPLATE);
    expect(sample.ok, sample.error).toBe(true);
    expect(sample.scene?.lights.length).toBe(3);
    expect(BUNDLED_3D_MODELS.length).toBeGreaterThanOrEqual(7);
  });

  it('generates a VR manifest with meter bounds, spawn point, lights, and sit/lie anchors', () => {
    const hall = createSceneFromPreset('living-dining-hall');
    const manifest = buildVrManifest(hall);
    expect(manifest.format).toBe('room-designer-vr-v1');
    expect(manifest.coordinateSystem.units).toBe('meters');
    expect(manifest.coordinateSystem.floorY).toBe(0);
    expect(manifest.room.widthM).toBeCloseTo(9.0, 2);
    expect(manifest.lights.length).toBe(hall.lights.length);
    expect(manifest.interactables.length).toBeGreaterThanOrEqual(4);
    expect(manifest.spawnPoint.position[0]).toBeGreaterThan(manifest.teleportBounds.minX);
    expect(manifest.spawnPoint.position[0]).toBeLessThan(manifest.teleportBounds.maxX);
  });
});
