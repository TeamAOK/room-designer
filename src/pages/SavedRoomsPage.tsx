import { FolderOpen, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FloorplanThumbnail } from '../components/FloorplanThumbnail';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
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
import {
  deleteLocalRoom,
  listSavedRooms,
  loadRoomSnapshot,
  saveRoomSnapshot,
  type SavedRoomSummary,
} from '../lib/savedRooms';
import { formatArea, formatDimensions2D } from '../scene/units';
import { useRoomStore } from '../state/useRoomStore';

export function SavedRoomsPage() {
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const applyOp = useRoomStore((s) => s.applyOp);
  const showToast = useRoomStore((s) => s.showToast);

  const [rooms, setRooms] = useState<SavedRoomSummary[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState(scene.name);

  const refresh = useCallback(() => {
    listSavedRooms().then(setRooms).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleSave = async () => {
    await saveRoomSnapshot(scene, name);
    setSaveOpen(false);
    showToast(`Saved "${name.trim() || scene.name}"`);
    refresh();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Saved rooms</h1>
          <p className="mt-1 text-sm text-muted-foreground">Snapshots stored in your browser and local folder.</p>
        </div>
        <Button
          onClick={() => {
            setName(scene.name);
            setSaveOpen(true);
          }}
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          Save current room
        </Button>
      </div>

      {rooms.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-12 text-center">
          <FolderOpen className="h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm font-medium">No saved rooms yet</p>
          <p className="max-w-xs text-xs text-muted-foreground">Save your current layout to keep versions around.</p>
        </Card>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {rooms.map((room) => (
            <Card key={`${room.source}-${room.id}`} className="p-3">
              {room.scene && <FloorplanThumbnail scene={room.scene} height={150} />}
              <div className="px-1 pt-3 pb-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="truncate text-sm font-medium">{room.name}</h2>
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatArea(room.areaSqM, scene.units)}
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {formatDimensions2D(room.widthM, room.depthM, scene.units)}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={async () => {
                      const loaded = await loadRoomSnapshot(room.id, room.source);
                      if (loaded) {
                        applyOp({ type: 'set_scene', scene: loaded });
                        navigate('/studio');
                      }
                    }}
                  >
                    Open
                  </Button>
                  {room.source === 'local' && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Delete ${room.name}`}
                      onClick={() => {
                        deleteLocalRoom(room.id);
                        refresh();
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save room</DialogTitle>
            <DialogDescription>Give this layout a name to save it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="saved-name">Name</Label>
            <Input id="saved-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
