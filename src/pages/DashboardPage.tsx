import { ArrowRight, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FloorplanThumbnail } from '../components/FloorplanThumbnail';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { computeRoomMetrics } from '../scene/geometry';
import { ROOM_PRESETS } from '../scene/presets';
import { formatArea, formatCompactLength, formatDimensions2D } from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';

export function DashboardPage() {
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);

  const featured = useMemo(
    () =>
      ['bedroom-standard', 'living-spacious', 'walk-in-wardrobe']
        .map((id) => ROOM_PRESETS.find((p) => p.id === id)!)
        .filter(Boolean)
        .map((preset) => {
          const built = preset.build();
          return { preset, built, m: computeRoomMetrics(built) };
        }),
    []
  );

  const openPreset = (id: string) => {
    loadPreset(id);
    navigate('/studio');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-14 px-4 py-12 sm:px-6 sm:py-16">
      {/* Calm, spacious Hero */}
      <section className="grid items-center gap-10 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-6">
          <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
            Plan your room to exact scale.
          </h1>
          <p className="max-w-md text-base leading-relaxed text-muted-foreground">
            Draw walls in real dimensions, place doors, windows, wardrobes, and TVs, then step inside in 3D.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button size="lg" onClick={() => openPreset('blank')}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Blank room
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link to="/immersive">Immersive view</Link>
            </Button>
            <Button size="lg" variant="ghost" asChild>
              <Link to="/rooms">Templates</Link>
            </Button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <Card className="overflow-hidden p-3">
            <FloorplanThumbnail scene={scene} height={260} />
            <div className="flex items-center justify-between px-2 pt-3 pb-1">
              <div>
                <p className="text-sm font-medium text-foreground">{scene.name}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {metrics.widthM > 0
                    ? `${formatDimensions2D(metrics.widthM, metrics.depthM, scene.units)} · ${formatArea(metrics.areaSqM, scene.units)}`
                    : 'Empty canvas'}
                </p>
              </div>
              <Button size="sm" variant="secondary" asChild>
                <Link to="/studio">Open studio</Link>
              </Button>
            </div>
          </Card>
        </div>
      </section>

      {/* Featured Templates */}
      <section className="space-y-6">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Standard rooms</h2>
            <p className="mt-1 text-sm text-muted-foreground">Start from a realistic layout and adjust the size.</p>
          </div>
          <Button variant="ghost" size="sm" asChild>
            <Link to="/rooms">
              All templates
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map(({ preset, built, m }) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => openPreset(preset.id)}
              className="group rounded-xl border bg-card p-3 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FloorplanThumbnail scene={built} height={170} />
              <div className="px-1 pt-3 pb-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">{preset.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{formatArea(m.areaSqM, scene.units)}</span>
                </div>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {formatDimensions2D(m.widthM, m.depthM, scene.units)} · H {formatCompactLength(m.heightM, scene.units)}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
