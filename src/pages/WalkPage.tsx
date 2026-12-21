import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Viewport3D } from '../components/Viewport3D';
import { Button } from '../components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import type { CameraPerspective } from '../scene/avatar';
import { useRoomStore } from '../state/useRoomStore';

type WalkTab = 'first' | 'third-back' | 'third-front' | 'orbit';

export function WalkPage() {
  const sceneName = useRoomStore((s) => s.scene.name);
  const [tab, setTab] = useState<WalkTab>('first');

  const isOrbit = tab === 'orbit';
  const perspective: CameraPerspective = isOrbit ? 'first' : tab;

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center justify-between border-b bg-background px-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/studio">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Studio
            </Link>
          </Button>
          <h1 className="truncate text-sm font-medium">{sceneName}</h1>
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as WalkTab)}>
          <TabsList className="h-8">
            <TabsTrigger value="first" className="px-2.5 text-xs">1st Person</TabsTrigger>
            <TabsTrigger value="third-back" className="px-2.5 text-xs">3rd Person</TabsTrigger>
            <TabsTrigger value="third-front" className="px-2.5 text-xs">Front</TabsTrigger>
            <TabsTrigger value="orbit" className="px-2.5 text-xs">Orbit</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="min-h-0 flex-1">
        <Viewport3D
          mode={isOrbit ? 'orbit' : 'walk'}
          perspective={perspective}
          onPerspectiveChange={(next) => setTab(next)}
        />
      </div>
    </div>
  );
}
