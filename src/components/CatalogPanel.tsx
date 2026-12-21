import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CATALOG, FINISH_MAP } from '../scene/catalog';
import { computeRoomMetrics } from '../scene/geometry';
import { ROOM_PRESETS } from '../scene/presets';
import type { ItemKind } from '../scene/schema';
import {
  formatArea,
  formatDimensions2D,
  formatDimensions3D,
  fromUnitNumber,
  toUnitNumber,
  unitStep,
  unitSuffix,
} from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

const CATEGORIES = [
  { id: 'wardrobes', label: 'Wardrobes' },
  { id: 'media', label: 'TV & Media' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'living', label: 'Living' },
  { id: 'workspace', label: 'Workspace' },
] as const;

export function CatalogPanel() {
  const scene = useRoomStore((s) => s.scene);
  const tool = useRoomStore((s) => s.tool);
  const pendingItemKind = useRoomStore((s) => s.pendingItemKind);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const setTool = useRoomStore((s) => s.setTool);
  const applyOp = useRoomStore((s) => s.applyOp);

  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);
  const [rectW, setRectW] = useState(4.2);
  const [rectD, setRectD] = useState(3.6);
  const [rectH, setRectH] = useState(2.7);

  useEffect(() => {
    if (metrics.widthM > 0 && metrics.depthM > 0) {
      setRectW(metrics.widthM);
      setRectD(metrics.depthM);
      setRectH(metrics.heightM);
    }
  }, [scene.id, metrics.widthM, metrics.depthM, metrics.heightM]);

  const presetSummaries = useMemo(
    () =>
      ROOM_PRESETS.map((preset) => {
        const built = preset.build();
        return { preset, m: computeRoomMetrics(built) };
      }),
    []
  );

  const addItem = (kind: ItemKind) => {
    const m = computeRoomMetrics(scene);
    applyOp({ type: 'add_item', kind, x: m.centerX, z: m.centerZ, snapToWall: false }, { selectCreated: true });
    setTool('select');
  };

  const applyRect = () => {
    applyOp({ type: 'set_rect_room', width: rectW, depth: rectD, height: rectH });
    useRoomStore.getState().triggerFit2D();
    setTool('select');
  };

  const unit = scene.units;

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r bg-background">
      <Tabs defaultValue="items" className="flex min-h-0 flex-1 flex-col">
        <div className="px-3 pt-3">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="items">Items</TabsTrigger>
            <TabsTrigger value="rooms">Rooms</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="items" className="mt-0 min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="space-y-5">
            {CATEGORIES.map((cat) => (
              <div key={cat.id} className="space-y-1">
                <h3 className="px-1.5 text-[11px] font-medium text-muted-foreground">{cat.label}</h3>
                {CATALOG.filter((i) => i.category === cat.id).map((item) => {
                  const active = tool === 'place-item' && pendingItemKind === item.kind;
                  const swatch = FINISH_MAP.get(item.defaultFinishId);
                  return (
                    <div
                      key={item.kind}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('application/x-room-item', item.kind)}
                      onClick={() => setTool(active ? 'select' : 'place-item', active ? null : item.kind)}
                      className={`group flex cursor-grab items-center justify-between gap-2 rounded-md px-2 py-1.5 transition-colors active:cursor-grabbing ${
                        active ? 'bg-secondary text-foreground' : 'hover:bg-accent'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 rounded-full border"
                          style={{ backgroundColor: swatch?.color ?? item.color2D }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">{item.name}</p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {formatDimensions3D(item.width, item.depth, item.height, unit)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Add ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          addItem(item.kind);
                        }}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-70 transition hover:bg-background hover:text-foreground group-hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="rooms" className="mt-0 min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="space-y-5">
            {/* Quick resize */}
            <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
              <p className="text-xs font-medium text-foreground">Room size ({unitSuffix(unit)})</p>
              <div className="grid grid-cols-3 gap-1.5">
                <div className="space-y-1">
                  <Label htmlFor="box-w" className="text-[10px] text-muted-foreground">
                    W
                  </Label>
                  <Input
                    id="box-w"
                    type="number"
                    className="h-7 px-2 font-mono text-xs"
                    step={unitStep(unit)}
                    value={toUnitNumber(rectW, unit)}
                    onChange={(e) => setRectW(Math.max(1.2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="box-d" className="text-[10px] text-muted-foreground">
                    D
                  </Label>
                  <Input
                    id="box-d"
                    type="number"
                    className="h-7 px-2 font-mono text-xs"
                    step={unitStep(unit)}
                    value={toUnitNumber(rectD, unit)}
                    onChange={(e) => setRectD(Math.max(1.2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="box-h" className="text-[10px] text-muted-foreground">
                    H
                  </Label>
                  <Input
                    id="box-h"
                    type="number"
                    className="h-7 px-2 font-mono text-xs"
                    step={unitStep(unit)}
                    value={toUnitNumber(rectH, unit)}
                    onChange={(e) => setRectH(Math.max(2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-0.5">
                <span className="font-mono text-[11px] text-muted-foreground">{formatArea(rectW * rectD, unit)}</span>
                <Button size="sm" className="h-7 px-2.5 text-xs" onClick={applyRect}>
                  Apply
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <h3 className="px-1.5 text-[11px] font-medium text-muted-foreground">Templates</h3>
              {presetSummaries.map(({ preset, m }) => {
                const active = scene.id === `room-${preset.id}`;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => loadPreset(preset.id)}
                    className={`w-full rounded-md px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active ? 'bg-secondary text-foreground' : 'hover:bg-accent'
                    }`}
                  >
                    <p className="text-xs font-medium">{preset.name}</p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {preset.id === 'blank'
                        ? 'Empty canvas'
                        : `${formatDimensions2D(m.widthM, m.depthM, unit)} · ${formatArea(m.areaSqM, unit)}`}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </aside>
  );
}
