import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FloorplanThumbnail } from '../components/FloorplanThumbnail';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import { computeRoomMetrics } from '../scene/geometry';
import { ROOM_PRESETS } from '../scene/presets';
import {
  formatArea,
  formatCompactLength,
  formatDimensions2D,
  fromUnitNumber,
  toUnitNumber,
  unitStep,
  unitSuffix,
} from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';

export function RoomsPage() {
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const applyOp = useRoomStore((s) => s.applyOp);

  const [category, setCategory] = useState('all');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('Custom Room');
  const [widthM, setWidthM] = useState(4.5);
  const [depthM, setDepthM] = useState(3.8);
  const [heightM, setHeightM] = useState(2.7);

  const unit = scene.units;

  const list = useMemo(
    () =>
      ROOM_PRESETS.map((preset) => {
        const built = preset.build();
        return { preset, built, metrics: computeRoomMetrics(built) };
      }).filter(({ preset }) => category === 'all' || preset.category === category),
    [category]
  );

  const handleCreate = () => {
    loadPreset('blank');
    applyOp({ type: 'set_meta', name: name.trim() || 'Custom Room', ceilingHeight: heightM });
    applyOp({ type: 'set_rect_room', width: widthM, depth: depthM, height: heightM });
    setOpen(false);
    navigate('/studio');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Rooms</h1>
          <p className="mt-1 text-sm text-muted-foreground">Pick a starting layout with real dimensions or create your own.</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Custom room
        </Button>
      </div>

      <Tabs value={category} onValueChange={setCategory}>
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="hall">Halls</TabsTrigger>
          <TabsTrigger value="living">Living</TabsTrigger>
          <TabsTrigger value="bedroom">Bedrooms</TabsTrigger>
          <TabsTrigger value="dining">Dining</TabsTrigger>
          <TabsTrigger value="office">Office</TabsTrigger>
          <TabsTrigger value="studio">Studio</TabsTrigger>
          <TabsTrigger value="wardrobe">Wardrobe</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {list.map(({ preset, built, metrics }) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => {
              loadPreset(preset.id);
              if (preset.id === 'blank') {
                navigate('/studio');
              } else {
                const slug = preset.id === 'living-dining-hall' ? 'grand-hall' : preset.id;
                navigate(`/rooms/${slug}`);
              }
            }}
            className="group rounded-xl border bg-card p-3 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FloorplanThumbnail scene={built} height={175} />
            <div className="px-1 pt-3 pb-1">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-medium text-foreground">{preset.name}</h2>
                <span className="font-mono text-xs text-muted-foreground">
                  {preset.id === 'blank' ? 'Empty' : formatArea(metrics.areaSqM, unit)}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                {preset.id === 'blank'
                  ? 'Draw any size'
                  : `${formatDimensions2D(metrics.widthM, metrics.depthM, unit)} · H ${formatCompactLength(metrics.heightM, unit)}`}
              </p>
            </div>
          </button>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New custom room</DialogTitle>
            <DialogDescription>Set the interior dimensions in {unitSuffix(unit)}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="custom-room-name">Name</Label>
              <Input id="custom-room-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="custom-w">Width ({unitSuffix(unit)})</Label>
                <Input
                  id="custom-w"
                  type="number"
                  step={unitStep(unit)}
                  value={toUnitNumber(widthM, unit)}
                  onChange={(e) => setWidthM(Math.max(1.2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="custom-d">Depth ({unitSuffix(unit)})</Label>
                <Input
                  id="custom-d"
                  type="number"
                  step={unitStep(unit)}
                  value={toUnitNumber(depthM, unit)}
                  onChange={(e) => setDepthM(Math.max(1.2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="custom-h">Height ({unitSuffix(unit)})</Label>
                <Input
                  id="custom-h"
                  type="number"
                  step={unitStep(unit)}
                  value={toUnitNumber(heightM, unit)}
                  onChange={(e) => setHeightM(Math.max(2, fromUnitNumber(Number(e.target.value) || 0, unit)))}
                />
              </div>
            </div>
            <p className="font-mono text-xs text-muted-foreground">
              Floor area: {formatArea(widthM * depthM, unit)}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate}>Create room</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
