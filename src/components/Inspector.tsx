import { ArrowLeftRight, Copy, DoorOpen, ExternalLink, Magnet, RotateCw, Square, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CATALOG_MAP, FINISHES } from '../scene/catalog';
import { computeRoomMetrics, findNearestWall, getNodeMap, getWallGeometry } from '../scene/geometry';
import type { DoorSwing } from '../scene/schema';
import {
  formatArea,
  formatLength,
  fromUnitNumber,
  toUnitNumber,
  unitStep,
  unitSuffix,
} from '../scene/units';
import { buildSwapOp, detectVariantGroup, getVariantsForGroup } from '../scene/variants';
import { useRoomStore } from '../state/useRoomStore';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Separator } from './ui/separator';
import { Slider } from './ui/slider';

function Swatches({
  label,
  category,
  value,
  onChange,
}: {
  label: string;
  category: 'wall' | 'floor' | 'wood' | 'fabric' | 'metal' | 'opening';
  value: string;
  onChange: (id: string) => void;
}) {
  const options = useMemo(
    () => FINISHES.filter((f) => f.category === category || (category === 'wood' && f.category === 'metal')),
    [category]
  );

  return (
    <div className="space-y-2">
      <Label className="text-muted-foreground">{label}</Label>
      <div className="flex flex-wrap gap-1.5">
        {options.map((swatch) => {
          const active = swatch.id === value;
          return (
            <button
              key={swatch.id}
              type="button"
              title={swatch.name}
              aria-label={swatch.name}
              aria-pressed={active}
              onClick={() => onChange(swatch.id)}
              className={`h-5 w-5 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : 'hover:scale-105'
              }`}
              style={{ backgroundColor: swatch.color }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function Inspector() {
  const scene = useRoomStore((s) => s.scene);
  const selected = useRoomStore((s) => s.selected);
  const applyOp = useRoomStore((s) => s.applyOp);
  const setSelected = useRoomStore((s) => s.setSelected);

  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const nodeMap = useMemo(() => getNodeMap(scene), [scene]);
  const unit = scene.units;
  const suffix = unitSuffix(unit);
  const step = unitStep(unit);

  const selectedWall = selected?.kind === 'wall' ? scene.walls.find((w) => w.id === selected.id) : null;
  const selectedOpening = selected?.kind === 'opening' ? scene.openings.find((o) => o.id === selected.id) : null;
  const selectedItem = selected?.kind === 'item' ? scene.items.find((i) => i.id === selected.id) : null;

  const title = selectedWall
    ? 'Wall'
    : selectedOpening
      ? selectedOpening.type === 'door'
        ? 'Door'
        : 'Window'
      : selectedItem
        ? selectedItem.label
        : 'Room';

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-l bg-background">
      <div className="border-b px-4 py-3">
        <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {!selectedWall && !selectedOpening && !selectedItem && (
          <>
            <div className="space-y-1">
              <p className="font-mono text-2xl font-semibold tracking-tight text-foreground">
                {metrics.areaSqM > 0 ? formatArea(metrics.areaSqM, unit) : '—'}
              </p>
              <p className="font-mono text-xs text-muted-foreground">
                {metrics.widthM > 0
                  ? `${formatLength(metrics.widthM, unit, 1)} × ${formatLength(metrics.depthM, unit, 1)}`
                  : 'Empty canvas'}
              </p>
            </div>

            <Separator />

            <div className="space-y-1.5">
              <Label htmlFor="insp-room-name">Name</Label>
              <Input
                id="insp-room-name"
                className="h-8 text-xs"
                value={scene.name}
                onChange={(e) => applyOp({ type: 'set_meta', name: e.target.value }, { recordHistory: false })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="insp-ceiling-h">Ceiling height ({suffix})</Label>
              <Input
                id="insp-ceiling-h"
                type="number"
                className="h-8 font-mono text-xs"
                step={step}
                value={toUnitNumber(scene.ceilingHeight, unit)}
                onChange={(e) => {
                  const m = fromUnitNumber(Number(e.target.value), unit);
                  if (m >= 2 && m <= 6) applyOp({ type: 'set_meta', ceilingHeight: m });
                }}
              />
            </div>

            <Separator />

            <Swatches
              label="Wall color"
              category="wall"
              value={scene.wallFinishId}
              onChange={(id) => applyOp({ type: 'set_meta', wallFinishId: id, applyWallFinishToAll: true })}
            />

            <Swatches
              label="Floor"
              category="floor"
              value={scene.floorFinishId}
              onChange={(id) => applyOp({ type: 'set_meta', floorFinishId: id })}
            />

            <Separator />

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-muted-foreground">Lighting</Label>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  onClick={() =>
                    applyOp({
                      type: 'add_light',
                      kind: 'ceiling_pendant',
                      label: `Pendant ${(scene.lights?.length ?? 0) + 1}`,
                      x: metrics.centerX,
                      z: metrics.centerZ,
                    })
                  }
                >
                  + Light
                </Button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(['day', 'evening', 'night'] as const).map((m) => (
                  <Button
                    key={m}
                    size="sm"
                    variant={(scene.lightingMood ?? 'day') === m ? 'default' : 'outline'}
                    className="h-7 px-1 text-[11px] capitalize"
                    onClick={() => applyOp({ type: 'set_meta', lightingMood: m }, { recordHistory: false })}
                  >
                    {m === 'evening' ? 'Eve' : m}
                  </Button>
                ))}
              </div>
              {(scene.lights ?? []).length > 0 && (
                <div className="space-y-1 pt-1">
                  {(scene.lights ?? []).map((light) => (
                    <div key={light.id} className="flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          applyOp({ type: 'update_light', lightId: light.id, patch: { enabled: !light.enabled } })
                        }
                        className={`truncate text-left transition ${
                          light.enabled ? 'font-medium text-foreground' : 'text-muted-foreground line-through'
                        }`}
                        title="Toggle light on/off"
                      >
                        {light.label}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${light.label}`}
                        onClick={() => applyOp({ type: 'delete_light', lightId: light.id })}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {selectedWall && (() => {
          const geom = getWallGeometry(selectedWall, nodeMap);
          return (
            <>
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Length</p>
                <p className="font-mono text-xl font-semibold">{geom ? formatLength(geom.length, unit) : '—'}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="wall-h">Height ({suffix})</Label>
                  <Input
                    id="wall-h"
                    type="number"
                    className="h-8 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedWall.height, unit)}
                    onChange={(e) => {
                      const m = fromUnitNumber(Number(e.target.value), unit);
                      if (m >= 1.8 && m <= 6) applyOp({ type: 'update_wall', wallId: selectedWall.id, height: m });
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wall-t">Thick ({suffix})</Label>
                  <Input
                    id="wall-t"
                    type="number"
                    className="h-8 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedWall.thickness, unit)}
                    onChange={(e) => {
                      const m = fromUnitNumber(Number(e.target.value), unit);
                      if (m >= 0.06 && m <= 0.5) applyOp({ type: 'update_wall', wallId: selectedWall.id, thickness: m });
                    }}
                  />
                </div>
              </div>
              <Swatches
                label="Finish"
                category="wall"
                value={selectedWall.finishId}
                onChange={(finishId) => applyOp({ type: 'update_wall', wallId: selectedWall.id, finishId })}
              />
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyOp({ type: 'add_opening', wallId: selectedWall.id, openingType: 'door' }, { selectCreated: true })
                  }
                >
                  <DoorOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Door
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyOp({ type: 'add_opening', wallId: selectedWall.id, openingType: 'window' }, { selectCreated: true })
                  }
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Window
                </Button>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                onClick={() => applyOp({ type: 'delete_wall', wallId: selectedWall.id })}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete wall
              </Button>
            </>
          );
        })()}

        {selectedOpening && (() => {
          const wall = scene.walls.find((w) => w.id === selectedOpening.wallId);
          const geom = wall ? getWallGeometry(wall, nodeMap) : null;
          return (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="op-w">Width ({suffix})</Label>
                  <Input
                    id="op-w"
                    type="number"
                    className="h-8 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedOpening.width, unit)}
                    onChange={(e) => {
                      const m = fromUnitNumber(Number(e.target.value), unit);
                      if (m >= 0.35) applyOp({ type: 'update_opening', openingId: selectedOpening.id, width: m });
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="op-h">Height ({suffix})</Label>
                  <Input
                    id="op-h"
                    type="number"
                    className="h-8 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedOpening.height, unit)}
                    onChange={(e) => {
                      const m = fromUnitNumber(Number(e.target.value), unit);
                      if (m >= 0.35) applyOp({ type: 'update_opening', openingId: selectedOpening.id, height: m });
                    }}
                  />
                </div>
              </div>

              {selectedOpening.type === 'window' && (
                <div className="space-y-1">
                  <Label htmlFor="op-sill">Sill ({suffix})</Label>
                  <Input
                    id="op-sill"
                    type="number"
                    className="h-8 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedOpening.sillHeight, unit)}
                    onChange={(e) => {
                      const m = fromUnitNumber(Number(e.target.value), unit);
                      if (m >= 0) applyOp({ type: 'update_opening', openingId: selectedOpening.id, sillHeight: m });
                    }}
                  />
                </div>
              )}

              {geom && (
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Position</span>
                    <span className="font-mono">{formatLength(selectedOpening.offset, unit)}</span>
                  </div>
                  <Slider
                    min={selectedOpening.width / 2 + 0.08}
                    max={Math.max(selectedOpening.width / 2 + 0.08, geom.length - selectedOpening.width / 2 - 0.08)}
                    step={0.02}
                    value={[selectedOpening.offset]}
                    onValueChange={([val]) =>
                      applyOp({ type: 'update_opening', openingId: selectedOpening.id, offset: val }, { recordHistory: false })
                    }
                  />
                </div>
              )}

              {selectedOpening.type === 'door' && (
                <div className="space-y-1.5">
                  <Label className="text-muted-foreground">Swing</Label>
                  <div className="grid grid-cols-3 gap-1">
                    {(['left-in', 'right-in', 'sliding'] as DoorSwing[]).map((sw) => (
                      <Button
                        key={sw}
                        size="sm"
                        variant={selectedOpening.swing === sw ? 'default' : 'outline'}
                        className="h-7 px-1 text-[11px]"
                        onClick={() => applyOp({ type: 'update_opening', openingId: selectedOpening.id, swing: sw })}
                      >
                        {sw === 'left-in' ? 'Left' : sw === 'right-in' ? 'Right' : 'Slide'}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <Swatches
                label="Frame finish"
                category="opening"
                value={selectedOpening.finishId ?? 'opening-white'}
                onChange={(finishId) => applyOp({ type: 'update_opening', openingId: selectedOpening.id, finishId })}
              />

              <Button
                size="sm"
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                onClick={() => applyOp({ type: 'delete_opening', openingId: selectedOpening.id })}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete
              </Button>
            </>
          );
        })()}

        {selectedItem && (() => {
          const def = CATALOG_MAP.get(selectedItem.kind);
          const group = detectVariantGroup(selectedItem);
          const swapOptions = group ? getVariantsForGroup(group) : [];
          const deg = Math.round(((selectedItem.rotation * 180) / Math.PI) % 360);
          const normDeg = deg < 0 ? deg + 360 : deg;
          return (
            <>
              {swapOptions.length > 0 && (
                <div className="space-y-2 rounded-lg border bg-muted/40 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                      Swap option
                    </span>
                    <Link
                      to={`/catalog?category=${group}`}
                      className="flex items-center gap-0.5 text-[10px] text-primary hover:underline"
                    >
                      Catalog
                      <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </Link>
                  </div>
                  <div className="space-y-1">
                    {swapOptions.map((opt) => {
                      const active = selectedItem.label === opt.name.replace(/\s*\(3D\)$/, '');
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => applyOp(buildSwapOp(selectedItem, opt))}
                          className={`flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-left text-[11px] transition ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-background text-foreground hover:border-foreground/40'
                          }`}
                        >
                          <span className="truncate font-medium">{opt.name}</span>
                          <span className={`ml-1.5 shrink-0 font-mono text-[9px] ${active ? 'opacity-80' : 'text-muted-foreground'}`}>
                            {opt.sku}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="item-label">Label</Label>
                <Input
                  id="item-label"
                  className="h-8 text-xs"
                  value={selectedItem.label}
                  onChange={(e) =>
                    applyOp({ type: 'update_item', itemId: selectedItem.id, patch: { label: e.target.value } })
                  }
                />
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div className="space-y-1">
                  <Label htmlFor="item-w" className="text-[10px] text-muted-foreground">W</Label>
                  <Input
                    id="item-w"
                    type="number"
                    className="h-8 px-2 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedItem.width, unit)}
                    onChange={(e) =>
                      applyOp({
                        type: 'update_item',
                        itemId: selectedItem.id,
                        patch: { width: Math.max(0.2, fromUnitNumber(Number(e.target.value) || 0, unit)) },
                      })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="item-d" className="text-[10px] text-muted-foreground">D</Label>
                  <Input
                    id="item-d"
                    type="number"
                    className="h-8 px-2 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedItem.depth, unit)}
                    onChange={(e) =>
                      applyOp({
                        type: 'update_item',
                        itemId: selectedItem.id,
                        patch: { depth: Math.max(0.03, fromUnitNumber(Number(e.target.value) || 0, unit)) },
                      })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="item-h" className="text-[10px] text-muted-foreground">H</Label>
                  <Input
                    id="item-h"
                    type="number"
                    className="h-8 px-2 font-mono text-xs"
                    step={step}
                    value={toUnitNumber(selectedItem.height, unit)}
                    onChange={(e) =>
                      applyOp({
                        type: 'update_item',
                        itemId: selectedItem.id,
                        patch: { height: Math.max(0.01, fromUnitNumber(Number(e.target.value) || 0, unit)) },
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Rotation</span>
                  <span className="font-mono">{normDeg}°</span>
                </div>
                <Slider
                  min={0}
                  max={360}
                  step={5}
                  value={[normDeg]}
                  onValueChange={([val]) =>
                    applyOp(
                      { type: 'update_item', itemId: selectedItem.id, patch: { rotation: (val * Math.PI) / 180 } },
                      { recordHistory: false }
                    )
                  }
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() =>
                    applyOp({
                      type: 'update_item',
                      itemId: selectedItem.id,
                      patch: { rotation: selectedItem.rotation + Math.PI / 2 },
                    })
                  }
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Rotate 90°
                </Button>
              </div>

              <Swatches
                label="Finish"
                category={def?.finishCategory ?? 'wood'}
                value={selectedItem.finishId}
                onChange={(finishId) =>
                  applyOp({ type: 'update_item', itemId: selectedItem.id, patch: { finishId } })
                }
              />

              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const hit = findNearestWall(scene, selectedItem.x, selectedItem.z, 4);
                    if (!hit) return;
                    const d = hit.geom.wall.thickness / 2 + selectedItem.depth / 2 + 0.005;
                    applyOp({
                      type: 'update_item',
                      itemId: selectedItem.id,
                      patch: {
                        x: hit.projection.projX + hit.geom.normalX * d,
                        z: hit.projection.projZ + hit.geom.normalZ * d,
                        rotation: Math.atan2(hit.geom.normalX, hit.geom.normalZ),
                        wallId: hit.geom.wall.id,
                      },
                    });
                  }}
                >
                  <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
                  Snap
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const res = applyOp(
                      {
                        type: 'add_item',
                        kind: selectedItem.kind,
                        label: `${selectedItem.label} Copy`,
                        x: selectedItem.x + 0.35,
                        z: selectedItem.z + 0.35,
                        rotation: selectedItem.rotation,
                        width: selectedItem.width,
                        depth: selectedItem.depth,
                        height: selectedItem.height,
                        elevation: selectedItem.elevation,
                        finishId: selectedItem.finishId,
                      },
                      { selectCreated: true }
                    );
                    if (res.createdId) setSelected({ kind: 'item', id: res.createdId });
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy
                </Button>
              </div>

              <Button
                size="sm"
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                onClick={() => applyOp({ type: 'delete_item', itemId: selectedItem.id })}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete item
              </Button>
            </>
          );
        })()}
      </div>
    </aside>
  );
}
