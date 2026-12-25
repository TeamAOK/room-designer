import { ArrowLeftRight, Plus, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ModelImportDialog } from '../components/ModelImportDialog';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import { getFinish } from '../scene/catalog';
import { checkVariantFitsInRoom, findBestOpenSpot } from '../scene/fitCheck';
import { createSceneFromPreset, ROOM_PRESETS } from '../scene/presets';
import { formatDimensions3D } from '../scene/units';
import {
  buildSwapOp,
  detectVariantGroup,
  FURNITURE_VARIANTS,
  VARIANT_GROUPS,
  variantThumb,
  type FurnitureVariant,
} from '../scene/variants';
import { useRoomStore } from '../state/useRoomStore';

function slugForPreset(id: string): string {
  return id === 'living-dining-hall' ? 'grand-hall' : id;
}

export function CatalogPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const scene = useRoomStore((s) => s.scene);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const applyOp = useRoomStore((s) => s.applyOp);
  const showToast = useRoomStore((s) => s.showToast);

  const initialCat = searchParams.get('category') ?? 'all';
  const replaceItemId = searchParams.get('replaceItem');
  const replaceTarget = useMemo(
    () => (replaceItemId ? scene.items.find((i) => i.id === replaceItemId) ?? null : null),
    [replaceItemId, scene.items]
  );

  const [category, setCategory] = useState(initialCat);
  const [importOpen, setImportOpen] = useState(false);
  const [pickingVariant, setPickingVariant] = useState<FurnitureVariant | null>(null);

  const changeCategory = (next: string) => {
    setCategory(next);
    const params: Record<string, string> = {};
    if (next !== 'all') params.category = next;
    if (replaceItemId) params.replaceItem = replaceItemId;
    setSearchParams(params);
  };

  const variants = useMemo(
    () => FURNITURE_VARIANTS.filter((v) => category === 'all' || v.group === category),
    [category]
  );

  const selectableRooms = useMemo(
    () =>
      ROOM_PRESETS.filter((p) => p.id !== 'blank').map((p) => ({
        preset: p,
        slug: slugForPreset(p.id),
        built: p.build(),
      })),
    []
  );

  const rawSlug = scene.id.replace(/^room-/, '');
  const activeSlug = rawSlug === 'living-dining-hall' ? 'grand-hall' : rawSlug;

  // Direct replace when arriving from a room via "From Catalog"
  const handleDirectReplace = (v: FurnitureVariant) => {
    if (!replaceTarget) return;
    applyOp(buildSwapOp(replaceTarget, v), { selectCreated: false });
    showToast(`Replaced ${replaceTarget.label} → ${v.name}`);
    navigate(`/rooms/${activeSlug}?swapId=${replaceTarget.id}`);
  };

  // Pick a room for ANY catalog SKU and jump straight inside that 3D room (instant 0ms swap!)
  const handleEnterRoomWithVariant = (presetId: string, v: FurnitureVariant) => {
    const targetScene = createSceneFromPreset(presetId);
    loadPreset(presetId);
    const matching = targetScene.items.find((it) => detectVariantGroup(it) === v.group);
    let swapParam = '';
    if (matching) {
      applyOp(buildSwapOp(matching, v), { selectCreated: false });
      showToast(`Placed ${v.name} in ${targetScene.name}`);
      swapParam = `?swapId=${matching.id}`;
    } else {
      const spot = findBestOpenSpot(targetScene, v);
      const res = applyOp(
        {
          type: 'add_item',
          kind: v.kind,
          label: v.name.replace(/\s*\(3D\)$/, ''),
          modelUrl: v.modelUrl,
          x: spot.x,
          z: spot.z,
          rotation: spot.rotation,
          width: v.width,
          depth: v.depth,
          height: v.height,
          elevation: v.elevation,
          finishId: v.defaultFinishId,
          snapToWall: v.wallSnap,
        },
        { selectCreated: false }
      );
      showToast(`Added ${v.name} to ${targetScene.name}`);
      if (res.createdId) swapParam = `?swapId=${res.createdId}`;
    }
    setPickingVariant(null);
    navigate(`/rooms/${slugForPreset(presetId)}${swapParam}`);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Catalog</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose any piece of furniture, pick a room, and switch options live inside.
          </p>
        </div>
        <Button variant="outline" onClick={() => setImportOpen(true)}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          Import .glb
        </Button>
      </div>

      {replaceTarget && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">Replacing in {scene.name}</p>
            <p className="truncate text-sm font-semibold text-foreground">
              Choose a replacement for &ldquo;{replaceTarget.label}&rdquo;
            </p>
          </div>
          <Button size="sm" variant="outline" asChild>
            <Link to={`/rooms/${activeSlug}`}>Cancel</Link>
          </Button>
        </div>
      )}

      <Tabs value={category} onValueChange={changeCategory}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="all">All</TabsTrigger>
          {VARIANT_GROUPS.map((g) => (
            <TabsTrigger key={g.id} value={g.id}>
              {g.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {variants.map((v) => {
          const finish = getFinish(v.defaultFinishId);
          const fit = replaceTarget ? checkVariantFitsInRoom(scene, v, replaceTarget.id) : { fits: true };
          return (
            <Card key={v.id} className={`flex flex-col justify-between overflow-hidden ${!fit.fits ? 'opacity-60' : ''}`}>
              <div className="aspect-[4/3] w-full overflow-hidden bg-[#f2efe9]">
                <img
                  src={variantThumb(v.id)}
                  alt={v.name}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
                />
              </div>
              <div className="flex flex-1 flex-col justify-between p-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-full border"
                      style={{ backgroundColor: finish.color }}
                    />
                    <h2 className="text-sm font-medium text-foreground">{v.name}</h2>
                  </div>
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {v.sku}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{v.description}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatDimensions3D(v.width, v.depth, v.height, scene.units)}
                </p>
                {!fit.fits && fit.reason && (
                  <p className="text-xs font-medium text-destructive">{fit.reason}</p>
                )}
              </div>

              <div className="mt-4">
                {replaceTarget ? (
                  <Button
                    size="sm"
                    className="w-full"
                    disabled={!fit.fits}
                    onClick={() => handleDirectReplace(v)}
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                    {fit.fits ? `Replace "${replaceTarget.label}"` : fit.reason ?? "Doesn't fit"}
                  </Button>
                ) : (
                  <Button size="sm" className="w-full" onClick={() => setPickingVariant(v)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Choose a room
                  </Button>
                )}
              </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Choose a Room modal */}
      <Dialog open={Boolean(pickingVariant)} onOpenChange={(open) => !open && setPickingVariant(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Try {pickingVariant?.name}</DialogTitle>
            <DialogDescription>
              Pick a room to enter. If the room already has a similar piece, we&apos;ll swap it right in place.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {pickingVariant &&
              selectableRooms.map(({ preset, built }) => {
                const match = built.items.find((it) => detectVariantGroup(it) === pickingVariant.group);
                const fit = checkVariantFitsInRoom(built, pickingVariant, match?.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!fit.fits}
                    onClick={() => fit.fits && handleEnterRoomWithVariant(preset.id, pickingVariant)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition ${
                      fit.fits
                        ? 'hover:border-foreground/40 hover:bg-accent'
                        : 'cursor-not-allowed opacity-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{preset.name}</p>
                      <p className={`text-xs ${fit.fits ? 'text-muted-foreground' : 'font-medium text-destructive'}`}>
                        {fit.fits
                          ? match
                            ? `Replaces ${match.label}`
                            : 'Adds to room'
                          : fit.reason ?? "Doesn't fit"}
                      </p>
                    </div>
                    <span className={`ml-3 shrink-0 text-xs font-medium ${fit.fits ? 'text-primary' : 'text-muted-foreground'}`}>
                      {fit.fits ? (match ? 'Swap & enter' : 'Add & enter') : "Won't fit"}
                    </span>
                  </button>
                );
              })}
          </div>
        </DialogContent>
      </Dialog>

      <ModelImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
