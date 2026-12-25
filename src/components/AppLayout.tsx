import { Home, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { cn } from '../lib/utils';
import { useRoomStore } from '../state/useRoomStore';
import { Button } from './ui/button';

const PRIMARY_NAV = [
  { to: '/rooms', label: 'Rooms' },
  { to: '/catalog', label: 'Catalog' },
];

export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [dark, setDark] = useState(false);

  const sceneUnits = useRoomStore((s) => s.scene.units);
  const pendingRoute = useRoomStore((s) => s.pendingRoute);
  const toastMessage = useRoomStore((s) => s.toast);
  const setUnits = useRoomStore((s) => s.setUnits);
  const showToast = useRoomStore((s) => s.showToast);
  const clearPendingRoute = useRoomStore((s) => s.clearPendingRoute);
  const connectBridge = useRoomStore((s) => s.connectBridge);
  const disconnectBridge = useRoomStore((s) => s.disconnectBridge);

  const isWorkspace =
    location.pathname.startsWith('/studio') ||
    location.pathname.startsWith('/walk') ||
    location.pathname.startsWith('/immersive') ||
    /^\/rooms\/.+/.test(location.pathname);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    connectBridge();
    return () => disconnectBridge();
  }, [connectBridge, disconnectBridge]);

  useEffect(() => {
    if (toastMessage) {
      if (toastMessage.toLowerCase().includes('error') || toastMessage.toLowerCase().includes('must')) {
        toast.error(toastMessage);
      } else {
        toast(toastMessage);
      }
      showToast(null);
    }
  }, [toastMessage, showToast]);

  useEffect(() => {
    if (pendingRoute) {
      navigate(pendingRoute);
      clearPendingRoute();
    }
  }, [pendingRoute, navigate, clearPendingRoute]);

  const isActive = (to: string) =>
    to === '/rooms'
      ? location.pathname === '/' || location.pathname.startsWith('/rooms') || location.pathname.startsWith('/immersive')
      : location.pathname.startsWith(to);

  return (
    <div className={cn('flex min-h-screen flex-col bg-background text-foreground', isWorkspace && 'h-screen overflow-hidden')}>
      <header className="sticky top-0 z-30 h-14 shrink-0 border-b bg-background/95 backdrop-blur">
        <div className={cn('mx-auto flex h-full items-center justify-between px-4 sm:px-6', !isWorkspace && 'max-w-6xl')}>
          <div className="flex items-center gap-8">
            <Link to="/rooms" className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Home className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>Room Designer</span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden items-center gap-1 sm:flex">
              {PRIMARY_NAV.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive(item.to)
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Measurement units"
              className="flex items-center rounded-md border bg-muted/60 p-0.5 text-xs font-medium"
            >
              {(['m', 'ft'] as const).map((u) => {
                const selected = u === 'ft' ? sceneUnits === 'ft' : sceneUnits !== 'ft';
                return (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setUnits(u)}
                    className={cn(
                      'rounded-sm px-2 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {u}
                  </button>
                );
              })}
            </div>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDark((d) => !d)}
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </header>

      <main className={cn('flex-1', isWorkspace && 'min-h-0 overflow-hidden')}>
        <Outlet />
      </main>

      {!isWorkspace && (
        <footer className="border-t">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 text-xs text-muted-foreground sm:px-6">
            <span>Room Designer · TeamAOK</span>
            <div className="flex items-center gap-5">
              <Link to="/studio" className="hover:text-foreground">
                Floorplan Editor
              </Link>
              <Link to="/yaml" className="hover:text-foreground">
                YAML
              </Link>
              <Link to="/saved" className="hover:text-foreground">
                Saved
              </Link>
              <Link to="/agent" className="hover:text-foreground">
                Agent Tools
              </Link>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
