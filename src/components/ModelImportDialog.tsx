import { Link2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { computeRoomMetrics } from '../scene/geometry';
import { BUNDLED_3D_MODELS } from '../scene/modelSources';
import { formatDimensions3D } from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';
import { measureGlbBounds } from './GlbModelMesh';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

export function ModelImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const scene = useRoomStore((s) => s.scene);
  const applyOp = useRoomStore((s) => s.applyOp);
  const showToast = useRoomStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('Imported Model');
  const [width, setWidth] = useState(0.9);
  const [depth, setDepth] = useState(0.7);
  const [height, setHeight] = useState(0.85);
  const [measuring, setMeasuring] = useState(false);

  const handleFile = async (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    setLabel(file.name.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' '));
    setMeasuring(true);
    const bounds = await measureGlbBounds(objectUrl);
    if (bounds) {
      setWidth(bounds.width);
      setDepth(bounds.depth);
      setHeight(bounds.height);
    }
    setMeasuring(false);
  };

  const addModel = (targetUrl: string, targetLabel: string, w: number, d: number, h: number, elevation = 0, wallSnap = false) => {
    const m = computeRoomMetrics(scene);
    applyOp(
      {
        type: 'add_item',
        kind: 'custom_model',
        label: targetLabel,
        modelUrl: targetUrl,
        x: m.centerX,
        z: m.centerZ,
        width: w,
        depth: d,
        height: h,
        elevation,
        snapToWall: wallSnap,
      },
      { selectCreated: true }
    );
    showToast(`Added ${targetLabel}`);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import 3D furniture model</DialogTitle>
          <DialogDescription>
            Upload a local .glb / .gltf file, paste a model URL, or add a built-in 3D asset.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="library" className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="library">Built-in 3D Models</TabsTrigger>
            <TabsTrigger value="import">Upload / URL</TabsTrigger>
          </TabsList>

          <TabsContent value="library" className="max-h-72 space-y-1.5 overflow-y-auto pt-2">
            {BUNDLED_3D_MODELS.map((model) => (
              <div
                key={model.id}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{model.name}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {formatDimensions3D(model.width, model.depth, model.height, scene.units)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    addModel(model.url, model.name.replace(/\s*\(3D\)$/, ''), model.width, model.depth, model.height, model.elevation, model.wallSnap)
                  }
                >
                  Add
                </Button>
              </div>
            ))}
          </TabsContent>

          <TabsContent value="import" className="space-y-4 pt-3">
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-center">
              <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              <p className="text-xs text-muted-foreground">Select a binary .glb or .gltf file (auto-measured in meters)</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".glb,.gltf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                }}
              />
              <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                Choose file
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="model-url">Model URL (or external source link)</Label>
              <div className="flex gap-2">
                <Input
                  id="model-url"
                  placeholder="https://example.com/chair.glb"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Measure URL model"
                  onClick={async () => {
                    if (!url.trim()) return;
                    setMeasuring(true);
                    const b = await measureGlbBounds(url.trim());
                    if (b) {
                      setWidth(b.width);
                      setDepth(b.depth);
                      setHeight(b.height);
                    }
                    setMeasuring(false);
                  }}
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="model-label">Name</Label>
              <Input id="model-label" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label htmlFor="model-w" className="text-xs">Width (m)</Label>
                <Input id="model-w" type="number" step="0.05" value={width} onChange={(e) => setWidth(Number(e.target.value) || 0.5)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="model-d" className="text-xs">Depth (m)</Label>
                <Input id="model-d" type="number" step="0.05" value={depth} onChange={(e) => setDepth(Number(e.target.value) || 0.5)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="model-h" className="text-xs">Height (m)</Label>
                <Input id="model-h" type="number" step="0.05" value={height} onChange={(e) => setHeight(Number(e.target.value) || 0.5)} />
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                disabled={!url.trim() || measuring}
                onClick={() => addModel(url.trim(), label.trim() || 'Imported Model', width, depth, height)}
              >
                {measuring ? 'Measuring…' : 'Add to room'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
