import { Box, Download, FileCode2, FileJson, Glasses, Smartphone } from 'lucide-react';
import { useMemo, useState } from 'react';
import { exportRoom, type VrExportFormat } from '../lib/vrExport';
import { computeRoomMetrics } from '../scene/geometry';
import { formatArea, formatDimensions3D } from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

const EXPORT_TARGETS: Array<{
  format: VrExportFormat;
  title: string;
  ext: string;
  desc: string;
  icon: typeof Box;
  primary?: boolean;
}> = [
  {
    format: 'glb',
    title: 'Binary glTF',
    ext: '.glb',
    desc: 'Best for Meta Quest, Unity, Godot, Blender & WebXR. Includes 3D models & lights.',
    icon: Box,
    primary: true,
  },
  {
    format: 'vr-html',
    title: 'Standalone VR Viewer',
    ext: '.html',
    desc: 'Single-file WebXR experience with Enter VR button, WASD walk & drag look.',
    icon: Glasses,
  },
  {
    format: 'usdz',
    title: 'Vision Pro / Quick Look',
    ext: '.usdz',
    desc: 'Native iOS, iPadOS, macOS & visionOS scale-accurate 3D package.',
    icon: Smartphone,
  },
  {
    format: 'gltf',
    title: 'glTF JSON',
    ext: '.gltf',
    desc: 'Human-readable glTF 2.0 scene with embedded buffers & extensions.',
    icon: FileCode2,
  },
  {
    format: 'obj',
    title: 'Wavefront OBJ',
    ext: '.obj',
    desc: 'Universal geometry fallback for legacy 3D editors.',
    icon: Download,
  },
  {
    format: 'manifest',
    title: 'VR Manifest',
    ext: '.json',
    desc: 'Spawn point, teleport bounds, lights & sit/lie anchors for VR apps.',
    icon: FileJson,
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ExportVrDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const scene = useRoomStore((s) => s.scene);
  const showToast = useRoomStore((s) => s.showToast);

  const [includeCeiling, setIncludeCeiling] = useState(true);
  const [includeLights, setIncludeLights] = useState(true);
  const [includeModels, setIncludeModels] = useState(true);
  const [busyFormat, setBusyFormat] = useState<VrExportFormat | null>(null);

  const metrics = useMemo(() => computeRoomMetrics(scene), [scene]);

  const handleExport = async (format: VrExportFormat) => {
    setBusyFormat(format);
    try {
      const res = await exportRoom(scene, format, {
        includeCeiling,
        includeLights,
        includeExternalModels: includeModels,
      });
      showToast(`Exported ${res.filename} (${formatBytes(res.byteLength)})`);
    } catch (err) {
      showToast(`Export error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Export for VR</DialogTitle>
          <DialogDescription>
            Real-world scale (1 unit = 1 meter, Y-up, floor at y = 0) with walls, openings, furniture, 3D models & lights.
          </DialogDescription>
        </DialogHeader>

        {/* Room summary */}
        <div className="rounded-lg border bg-muted/40 px-3.5 py-2.5 text-xs">
          <p className="font-medium text-foreground">{scene.name}</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            {formatDimensions3D(metrics.widthM, metrics.depthM, metrics.heightM, scene.units)} · {formatArea(metrics.areaSqM, scene.units)} · {scene.items.length} items · {(scene.lights ?? []).length} lights
          </p>
        </div>

        {/* Clean include toggles */}
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={includeCeiling}
              onChange={(e) => setIncludeCeiling(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Ceiling</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={includeLights}
              onChange={(e) => setIncludeLights(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Lights</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={includeModels}
              onChange={(e) => setIncludeModels(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>3D .glb models</span>
          </label>
        </div>

        {/* Format grid */}
        <div className="grid gap-2 sm:grid-cols-2">
          {EXPORT_TARGETS.map((target) => {
            const Icon = target.icon;
            const busy = busyFormat === target.format;
            return (
              <button
                key={target.format}
                type="button"
                disabled={busyFormat !== null}
                onClick={() => void handleExport(target.format)}
                className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition hover:border-foreground/40 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  target.primary ? 'border-foreground/25 bg-secondary/60' : 'bg-card'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
                    <span className="text-xs font-semibold text-foreground">{target.title}</span>
                  </div>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {busy ? '…' : target.ext}
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">{target.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end pt-1">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
