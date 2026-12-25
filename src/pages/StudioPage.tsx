import {
  Download,
  FileCode2,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CatalogPanel } from '../components/CatalogPanel';
import { Editor2D } from '../components/Editor2D';
import { ExportVrDialog } from '../components/ExportVrDialog';
import { Inspector } from '../components/Inspector';
import { ModelImportDialog } from '../components/ModelImportDialog';
import { Viewport3D } from '../components/Viewport3D';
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
import { saveRoomSnapshot } from '../lib/savedRooms';
import { useRoomStore } from '../state/useRoomStore';

export function StudioPage() {
  const { presetId } = useParams();
  const scene = useRoomStore((s) => s.scene);
  const viewMode = useRoomStore((s) => s.viewMode);
  const pastLen = useRoomStore((s) => s.past.length);
  const futureLen = useRoomStore((s) => s.future.length);
  const setViewMode = useRoomStore((s) => s.setViewMode);
  const loadPreset = useRoomStore((s) => s.loadPreset);
  const undo = useRoomStore((s) => s.undo);
  const redo = useRoomStore((s) => s.redo);
  const showToast = useRoomStore((s) => s.showToast);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [saveOpen, setSaveOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [saveName, setSaveName] = useState(scene.name);

  useEffect(() => {
    if (presetId) loadPreset(presetId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetId]);

  useEffect(() => {
    if (viewMode === '3d-walk') setViewMode('split');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const store = useRoomStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        store.redo();
      } else if (e.key === 'Escape') {
        store.setTool('select');
        store.setSelected(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const sel = store.selected;
        if (!sel) return;
        e.preventDefault();
        if (sel.kind === 'item') store.applyOp({ type: 'delete_item', itemId: sel.id });
        else if (sel.kind === 'opening') store.applyOp({ type: 'delete_opening', openingId: sel.id });
        else if (sel.kind === 'wall') store.applyOp({ type: 'delete_wall', wallId: sel.id });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSave = async () => {
    const res = await saveRoomSnapshot(scene, saveName);
    setSaveOpen(false);
    showToast(`Saved "${saveName.trim() || scene.name}" (${res.source})`);
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden">
      {/* Minimal Studio Sub-Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b bg-background px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setLeftOpen((v) => !v)}
            aria-label={leftOpen ? 'Hide items panel' : 'Show items panel'}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <h1 className="truncate text-sm font-medium">{scene.name}</h1>
        </div>

        <Tabs
          value={viewMode === '3d-walk' ? 'split' : viewMode}
          onValueChange={(v) => setViewMode(v as '2d' | 'split' | '3d-orbit')}
        >
          <TabsList className="h-8">
            <TabsTrigger value="2d" className="px-3 text-xs">2D</TabsTrigger>
            <TabsTrigger value="split" className="px-3 text-xs">Split</TabsTrigger>
            <TabsTrigger value="3d-orbit" className="px-3 text-xs">3D</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="icon" disabled={pastLen === 0} onClick={undo} aria-label="Undo">
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" disabled={futureLen === 0} onClick={redo} aria-label="Redo">
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} className="hidden md:inline-flex">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import
          </Button>
          <Button variant="outline" size="sm" asChild className="hidden md:inline-flex">
            <Link to="/yaml">
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              YAML
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild className="hidden sm:inline-flex">
            <Link to={`/immersive/${scene.id === 'room-living-dining-hall' ? 'grand-hall' : scene.id.replace(/^room-/, '')}`}>
              <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              Baked View
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export VR
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setSaveName(scene.name);
              setSaveOpen(true);
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setRightOpen((v) => !v)}
            aria-label={rightOpen ? 'Hide properties panel' : 'Show properties panel'}
          >
            <PanelRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Main Canvas Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {leftOpen && <CatalogPanel />}

        <div className="relative min-h-0 min-w-0 flex-1">
          {viewMode === '2d' && <Editor2D />}
          {viewMode === '3d-orbit' && <Viewport3D mode="orbit" />}
          {viewMode === 'split' && (
            <div className="grid h-full w-full grid-cols-1 lg:grid-cols-2">
              <div className="min-h-0 border-b lg:border-b-0 lg:border-r">
                <Editor2D />
              </div>
              <div className="min-h-0">
                <Viewport3D mode="orbit" />
              </div>
            </div>
          )}
        </div>

        {rightOpen && <Inspector />}
      </div>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save room</DialogTitle>
            <DialogDescription>Keep a snapshot of your layout to revisit later.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="save-room-name">Name</Label>
            <Input id="save-room-name" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ModelImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <ExportVrDialog open={exportOpen} onOpenChange={setExportOpen} />
    </div>
  );
}
