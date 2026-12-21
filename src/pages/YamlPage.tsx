import { Check, Copy, Download, Play, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FloorplanThumbnail } from '../components/FloorplanThumbnail';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { computeRoomMetrics } from '../scene/geometry';
import { formatArea, formatDimensions3D } from '../scene/units';
import { roomToYaml, SAMPLE_YAML_TEMPLATE, yamlToRoom } from '../scene/yaml';
import { useRoomStore } from '../state/useRoomStore';

export function YamlPage() {
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const applyOp = useRoomStore((s) => s.applyOp);
  const showToast = useRoomStore((s) => s.showToast);

  const [text, setText] = useState(() => roomToYaml(scene));
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => yamlToRoom(text), [text]);
  const previewMetrics = useMemo(
    () => (parsed.scene ? computeRoomMetrics(parsed.scene) : null),
    [parsed.scene]
  );

  const applyYaml = (dest?: '/studio' | '/walk') => {
    if (!parsed.ok || !parsed.scene) {
      showToast(parsed.error ?? 'Invalid YAML');
      return;
    }
    applyOp({ type: 'set_scene', scene: parsed.scene });
    useRoomStore.getState().triggerFit2D();
    showToast(`Applied "${parsed.scene.name}" from YAML`);
    if (dest) navigate(dest);
  };

  const downloadYaml = () => {
    const blob = new Blob([text], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(parsed.scene?.name ?? scene.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Room YAML</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Declarative room language for humans and AI agents — includes walls, openings, lights, and 3D models.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setText(roomToYaml(scene))}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync current
          </Button>
          <Button variant="outline" size="sm" onClick={() => setText(SAMPLE_YAML_TEMPLATE)}>
            Load sample
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(text).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="outline" size="sm" onClick={downloadYaml}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </Button>
          <Button size="sm" disabled={!parsed.ok} onClick={() => applyYaml()}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Apply
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-7">
          <textarea
            aria-label="Room YAML definition"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="h-[540px] w-full resize-none rounded-xl border bg-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {!parsed.ok && (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {parsed.error}
            </p>
          )}
        </div>

        <div className="space-y-4 lg:col-span-5">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-medium">Live preview</h2>
            {parsed.scene ? (
              <>
                <FloorplanThumbnail scene={parsed.scene} height={260} />
                <div className="mt-4 space-y-1">
                  <p className="text-sm font-semibold">{parsed.scene.name}</p>
                  {previewMetrics && (
                    <p className="font-mono text-xs text-muted-foreground">
                      {formatDimensions3D(previewMetrics.widthM, previewMetrics.depthM, previewMetrics.heightM, parsed.scene.units)} · {formatArea(previewMetrics.areaSqM, parsed.scene.units)}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {parsed.scene.openings.length} openings · {parsed.scene.items.length} items · {parsed.scene.lights.length} lights · mood: {parsed.scene.lightingMood}
                  </p>
                </div>
                <div className="mt-4 flex gap-2">
                  <Button size="sm" className="flex-1" onClick={() => applyYaml('/studio')}>
                    Open in Studio
                  </Button>
                  <Button size="sm" variant="outline" className="flex-1" onClick={() => applyYaml('/walk')}>
                    Walk in 3D
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex h-64 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
                Fix YAML error to preview room
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
