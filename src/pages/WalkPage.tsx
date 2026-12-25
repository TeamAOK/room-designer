import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ExternalLink,
  LayoutGrid,
  Play,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Viewport3D } from '../components/Viewport3D';
import { cn } from '../lib/utils';
import type { CameraPerspective } from '../scene/avatar';
import { CATALOG_MAP, FINISHES, getFinish } from '../scene/catalog';
import { ROOM_PRESETS } from '../scene/presets';
import { formatDimensions3D } from '../scene/units';
import { buildSwapOp, detectVariantGroup, getVariantsForGroup } from '../scene/variants';
import { useRoomStore } from '../state/useRoomStore';

type WalkTab = 'orbit' | 'first' | 'third-back';

const TIME_PRESETS = [
  { id: 'morning', label: 'Morning', hour: 9.0 },
  { id: 'dinner', label: 'Dinner', hour: 18.0 },
  { id: 'night', label: 'Night', hour: 21.5 },
];

function formatClock(hourRaw: number) {
  const totalMin = Math.floor((((hourRaw % 24) + 24) % 24) * 60);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function WalkPage() {
  const [searchParams] = useSearchParams();
  const scene = useRoomStore((s) => s.scene);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const applyOp = useRoomStore((s) => s.applyOp);

  const [tab, setTab] = useState<WalkTab>('orbit');
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(searchParams.get('swap') === '1');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [hour, setHour] = useState(18.0);
  const [activePreset, setActivePreset] = useState('dinner');
  const [tourOn, setTourOn] = useState(false);

  const presets = ROOM_PRESETS.filter((p) => p.id !== 'blank');
  const swappableItems = useMemo(
    () =>
      scene.items
        .map((item) => ({ item, group: detectVariantGroup(item) }))
        .filter((entry): entry is { item: (typeof scene.items)[number]; group: NonNullable<ReturnType<typeof detectVariantGroup>> } => Boolean(entry.group)),
    [scene.items]
  );

  // Keep selected swappable item valid across room switches
  useEffect(() => {
    if (!swappableItems.some((e) => e.item.id === selectedItemId)) {
      setSelectedItemId(swappableItems[0]?.item.id ?? null);
    }
  }, [swappableItems, selectedItemId]);

  // Accelerated 24h Tour clock (~48s per full day/night cycle)
  useEffect(() => {
    if (!tourOn) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setHour((h) => (h + (dt * 24) / 48) % 24);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [tourOn]);

  const activeEntry = swappableItems.find((e) => e.item.id === selectedItemId) ?? swappableItems[0] ?? null;
  const activeVariants = activeEntry ? getVariantsForGroup(activeEntry.group) : [];
  const activeDef = activeEntry ? CATALOG_MAP.get(activeEntry.item.kind) : undefined;
  const activeFinishCategory = activeDef?.finishCategory ?? 'wood';
  const finishes = useMemo(
    () => FINISHES.filter((f) => f.category === activeFinishCategory || (activeFinishCategory === 'wood' && f.category === 'metal')),
    [activeFinishCategory]
  );

  const isOrbit = tab === 'orbit';
  const perspective: CameraPerspective = isOrbit ? 'first' : tab;
  const rawSlug = scene.id.replace(/^room-/, '');
  const roomSlug = rawSlug === 'living-dining-hall' ? 'grand-hall' : rawSlug;

  return (
    <div className="relative h-[calc(100vh-3.5rem)] w-full overflow-hidden bg-[#0c1322] select-none">
      <Viewport3D
        mode={isOrbit ? 'orbit' : 'walk'}
        perspective={perspective}
        onPerspectiveChange={(next) => setTab(next === 'third-front' ? 'third-back' : next)}
        hourOverride={hour}
        tourOn={tourOn}
        onTourStop={() => setTourOn(false)}
        showSkyline
        hideHud
        onItemClick={(itemId) => {
          setSelectedItemId(itemId);
          setSwapOpen(true);
          setTourOn(false);
        }}
      />

      {/* Top-left: Clock + Active Room Switcher */}
      <div className="absolute left-5 top-4 z-20 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]">
        <p className="pointer-events-none font-sans text-4xl font-light leading-none tracking-tight tabular-nums">
          {formatClock(hour)}
        </p>
        <div className="relative mt-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRoomMenuOpen((v) => !v)}
            className="flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-md transition hover:bg-black/80"
          >
            <span>{scene.name}</span>
            <ChevronDown className="h-3 w-3 opacity-75" aria-hidden="true" />
          </button>

          {roomMenuOpen && (
            <div className="absolute left-0 top-8 z-40 max-h-72 w-64 overflow-y-auto rounded-xl border border-white/15 bg-[#101218]/95 p-1.5 shadow-2xl backdrop-blur-xl">
              {presets.map((p) => {
                const isCurrent = scene.id === `room-${p.id}`;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      loadPreset(p.id);
                      setRoomMenuOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition',
                      isCurrent ? 'bg-white font-medium text-slate-950' : 'text-white/85 hover:bg-white/10'
                    )}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className={cn('ml-2 text-[10px] capitalize', isCurrent ? 'text-slate-600' : 'text-white/45')}>
                      {p.category}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {!tourOn && (
          <p className="pointer-events-none mt-1 text-[11px] text-white/65">
            Click any furniture item to swap or replace from Catalog
          </p>
        )}
      </div>

      {/* Top-right: Minimal, focused operator pill bar */}
      <div className="absolute right-5 top-4 z-20 flex items-center gap-1 rounded-full border border-white/15 bg-black/60 p-1 text-white shadow-xl backdrop-blur-md">
        <Link
          to="/catalog"
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/10 hover:text-white"
        >
          <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Catalog</span>
        </Link>

        <button
          type="button"
          onClick={() => {
            setSwapOpen((v) => !v);
            setTourOn(false);
          }}
          className={cn(
            'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition',
            swapOpen ? 'bg-white text-slate-950' : 'text-white/85 hover:bg-white/10 hover:text-white'
          )}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
          Swap
        </button>

        <button
          type="button"
          onClick={() => {
            const next = !tourOn;
            setTourOn(next);
            if (next) setSwapOpen(false);
          }}
          className={cn(
            'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition',
            tourOn ? 'bg-amber-300 text-slate-950' : 'text-white/85 hover:bg-white/10 hover:text-white'
          )}
        >
          {tourOn ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
          Tour
        </button>

        <Link
          to={`/immersive/${roomSlug}`}
          className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/10 hover:text-white md:flex"
          title="Open or bake this room in Blender Cycles"
        >
          <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
          Baked
        </Link>

        <Link
          to="/studio"
          className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/80 transition hover:bg-white/10 hover:text-white sm:flex"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Studio
        </Link>
      </div>

      {/* Live Showroom Swap Drawer */}
      {swapOpen && !tourOn && (
        <aside className="absolute right-5 top-16 z-30 flex max-h-[calc(100%-8.5rem)] w-72 flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#101218]/95 text-white shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-white/85">Live Furniture Swap</h2>
            <button
              type="button"
              onClick={() => setSwapOpen(false)}
              aria-label="Close swap drawer"
              className="rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {swappableItems.length === 0 ? (
              <div className="space-y-2 text-center text-xs text-white/60">
                <p>No swappable furniture in this room yet.</p>
                <Link to="/catalog" className="inline-flex items-center gap-1 text-amber-300 hover:underline">
                  Add from Catalog <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            ) : (
              <>
                {/* Choose which item in the room to swap */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">In this room</p>
                  <div className="flex flex-wrap gap-1.5">
                    {swappableItems.map(({ item }) => {
                      const active = activeEntry?.item.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedItemId(item.id)}
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                            active
                              ? 'border-white bg-white text-slate-950'
                              : 'border-white/15 bg-white/5 text-white/80 hover:bg-white/10'
                          )}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live swap options for selected furniture type */}
                {activeEntry && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">
                        Options
                      </p>
                      <Link
                        to={`/catalog?category=${activeEntry.group}&replaceItem=${activeEntry.item.id}`}
                        className="flex items-center gap-0.5 text-[10px] font-medium text-amber-300 hover:underline"
                      >
                        Replace from catalog <ExternalLink className="h-2.5 w-2.5" />
                      </Link>
                    </div>
                    <div className="space-y-1.5">
                      {activeVariants.map((opt) => {
                        const isCurrent = activeEntry.item.label === opt.name.replace(/\s*\(3D\)$/, '');
                        const sw = getFinish(opt.defaultFinishId);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => applyOp(buildSwapOp(activeEntry.item, opt))}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left transition',
                              isCurrent
                                ? 'border-amber-300/70 bg-amber-300/15 text-white'
                                : 'border-white/10 bg-white/5 text-white/85 hover:bg-white/10'
                            )}
                          >
                            <span
                              className="h-4 w-4 shrink-0 rounded-full border border-white/20"
                              style={{ backgroundColor: sw.color }}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium">{opt.name}</p>
                              <p className="font-mono text-[10px] text-white/55">
                                {opt.sku} · {formatDimensions3D(opt.width, opt.depth, opt.height, scene.units)}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Live finish color swatches */}
                {activeEntry && finishes.length > 0 && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Finish / Color</p>
                    <div className="flex flex-wrap gap-2">
                      {finishes.map((f) => {
                        const active = activeEntry.item.finishId === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            title={f.name}
                            onClick={() => applyOp({ type: 'update_item', itemId: activeEntry.item.id, patch: { finishId: f.id } })}
                            className={cn(
                              'h-6 w-6 rounded-full border border-white/20 transition',
                              active && 'ring-2 ring-white ring-offset-2 ring-offset-[#101218]'
                            )}
                            style={{ backgroundColor: f.color }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* Simplified Bottom Dock */}
      {!tourOn && (
        <div className="absolute bottom-5 left-1/2 z-20 flex w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 flex-col gap-2.5 rounded-2xl border border-white/15 bg-[#11131a]/85 px-4 py-3 text-white shadow-2xl backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'orbit', label: 'Orbit' },
                  { id: 'first', label: '1st Person' },
                  { id: 'third-back', label: '3rd Person' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium transition',
                    tab === t.id ? 'bg-white text-slate-950' : 'text-white/80 hover:bg-white/10 hover:text-white'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {TIME_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setActivePreset(p.id);
                    setHour(p.hour);
                  }}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] font-medium transition',
                    activePreset === p.id
                      ? 'bg-amber-300/25 text-amber-100 ring-1 ring-amber-200/45'
                      : 'text-white/75 hover:bg-white/10 hover:text-white'
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative flex items-center gap-3">
            <div className="relative flex-1">
              <div
                className="h-1.5 w-full rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, #0b1630 0%, #243b6b 18%, #e69d6e 28%, #8cc2eb 48%, #f0b06a 74%, #3c3a6e 86%, #0b1630 100%)',
                }}
              />
              <input
                type="range"
                aria-label="Time of day"
                min={0}
                max={24}
                step={0.05}
                value={hour}
                onChange={(e) => {
                  setHour(parseFloat(e.target.value));
                  setActivePreset('');
                }}
                className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-slate-950 [&::-webkit-slider-thumb]:shadow"
              />
            </div>
            <span className="w-10 text-right font-mono text-[11px] text-white/75 tabular-nums">{formatClock(hour)}</span>
          </div>
        </div>
      )}

      {tourOn && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-black/55 px-4 py-1.5 text-xs text-white/85 backdrop-blur-md">
          24h Tour running · Drag anywhere to take control
        </div>
      )}
    </div>
  );
}
