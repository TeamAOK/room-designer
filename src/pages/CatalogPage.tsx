import { Plus, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ModelImportDialog } from '../components/ModelImportDialog';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import { CATALOG, getFinish } from '../scene/catalog';
import { computeRoomMetrics } from '../scene/geometry';
import { BUNDLED_3D_MODELS } from '../scene/modelSources';
import { formatDimensions3D } from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';

export function CatalogPage() {
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const applyOp = useRoomStore((s) => s.applyOp);
  const showToast = useRoomStore((s) => s.showToast);
  const [category, setCategory] = useState('all');
  const [importOpen, setImportOpen] = useState(false);

  const items = useMemo(
    () => CATALOG.filter((item) => item.kind !== 'custom_model' && (category === 'all' || item.category === category)),
    [category]
  );

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Catalog</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real 3D .glb furniture models, parametric wardrobes, TVs, and room essentials.
          </p>
        </div>
        <Button onClick={() => setImportOpen(true)}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          Import 3D model
        </Button>
      </div>

      {/* Real 3D .glb Models */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">3D Models (.glb)</h2>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {BUNDLED_3D_MODELS.map((model) => (
            <Card key={model.id} className="flex flex-col justify-between p-5">
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-foreground">{model.name}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{model.description}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatDimensions3D(model.width, model.depth, model.height, scene.units)}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 w-full"
                onClick={() => {
                  const m = computeRoomMetrics(scene);
                  applyOp(
                    {
                      type: 'add_item',
                      kind: 'custom_model',
                      label: model.name.replace(/\s*\(3D\)$/, ''),
                      modelUrl: model.url,
                      x: m.centerX,
                      z: m.centerZ,
                      width: model.width,
                      depth: model.depth,
                      height: model.height,
                      elevation: model.elevation,
                      snapToWall: model.wallSnap,
                    },
                    { selectCreated: true }
                  );
                  showToast(`Added ${model.name}`);
                  navigate('/studio');
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add to room
              </Button>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-lg font-semibold tracking-tight">Parametric essentials</h2>
        <Tabs value={category} onValueChange={setCategory}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="wardrobes">Wardrobes</TabsTrigger>
            <TabsTrigger value="media">TV & Media</TabsTrigger>
            <TabsTrigger value="bedroom">Bedroom</TabsTrigger>
            <TabsTrigger value="living">Living</TabsTrigger>
            <TabsTrigger value="workspace">Workspace</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const finish = getFinish(item.defaultFinishId);
            return (
              <Card key={item.kind} className="flex flex-col justify-between p-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 rounded-full border"
                      style={{ backgroundColor: finish.color }}
                    />
                    <h3 className="text-sm font-medium text-foreground">{item.name}</h3>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">{item.description}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {formatDimensions3D(item.width, item.depth, item.height, scene.units)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full"
                  onClick={() => {
                    const m = computeRoomMetrics(scene);
                    applyOp(
                      { type: 'add_item', kind: item.kind, x: m.centerX, z: m.centerZ, snapToWall: item.wallSnap },
                      { selectCreated: true }
                    );
                    showToast(`Added ${item.name}`);
                    navigate('/studio');
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add to room
                </Button>
              </Card>
            );
          })}
        </div>
      </section>

      <ModelImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
