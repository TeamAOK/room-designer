import { ArrowLeft, Box, ChevronDown, ChevronLeft, ChevronRight, Footprints, Lightbulb, Pause, Play, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FINISHES, getFinish } from '../scene/catalog';
import { checkVariantFitsInRoom } from '../scene/fitCheck';
import { createSceneFromPreset, ROOM_PRESETS } from '../scene/presets';
import type { RoomItem, RoomScene } from '../scene/schema';
import { formatDimensions3D } from '../scene/units';
import { buildSwapOp, detectVariantGroup, FURNITURE_VARIANTS, variantThumb, type FurnitureVariant } from '../scene/variants';
import { useRoomStore } from '../state/useRoomStore';
import { LAMP_LABEL, TourEngine, type LampState, type TourMode, type TourStop } from './engine';
import { kitIdFor, slugForPreset, slugForScene } from './kit';
import './tour.css';

const TIMES = [
  { id: 'Morning', hour: 8.4, lamps: false },
  { id: 'Golden hour', hour: 17.6, lamps: true },
  { id: 'Dusk', hour: 20.2, lamps: true },
  { id: 'Night', hour: 22.8, lamps: true },
];
const clock = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

/** Pieces that make sense in the same spot: a TV is never offered as a replacement for a bookshelf. */
function alternatives(item: RoomItem): FurnitureVariant[] {
  const group = detectVariantGroup(item);
  const kit = kitIdFor(item) ?? '';
  const family = (id: string) => (id.startsWith('media-tv') ? 'tv' : /^(media-console|storage)/.test(id) ? 'storage' : /coffee/.test(id) ? 'coffee' : /nightstand/.test(id) ? 'nightstand' : /dining-oak|study-desk/.test(id) ? 'table' : id.split('-')[0]);
  const f = family(kit);
  return FURNITURE_VARIANTS.filter((v) => v.group === group && family(v.id) === f);
}

/** Where a variant would stand: wall pieces keep their back flush, televisions keep the height they were hung at. */
function placement(item: RoomItem, v: FurnitureVariant): Partial<RoomItem> {
  const patch: Partial<RoomItem> = {};
  if (item.wallId || v.wallSnap) {
    const shift = (v.depth - item.depth) / 2;
    patch.x = item.x + Math.sin(item.rotation) * shift;
    patch.z = item.z + Math.cos(item.rotation) * shift;
  }
  if (v.kind === 'tv') patch.elevation = Math.max(0.3, item.elevation + (item.height - v.height) / 2);
  return patch;
}

function fitsHere(scene: RoomScene, item: RoomItem, v: FurnitureVariant): { fits: boolean; reason?: string } {
  const at = { ...item, ...placement(item, v) };
  const fit = checkVariantFitsInRoom({ ...scene, items: scene.items.map((i) => (i.id === item.id ? at : i)) }, v, item.id);
  if (!fit.fits || v.kind === 'tv') return fit;
  // The shared check ignores wall-mounted pieces, so a tall bookcase could end up in front of a television.
  const span = (rot: number, w: number, d: number) => [(Math.abs(Math.cos(rot)) * w + Math.abs(Math.sin(rot)) * d) / 2, (Math.abs(Math.sin(rot)) * w + Math.abs(Math.cos(rot)) * d) / 2];
  const [ax, az] = span(at.rotation, v.width, v.depth);
  const hit = scene.items.find((o) => {
    if (o.kind !== 'tv' || o.id === item.id || v.height <= o.elevation + 0.02) return false;
    const [bx, bz] = span(o.rotation, o.width, o.depth);
    return Math.abs(at.x - o.x) < ax + bx && Math.abs(at.z - o.z) < az + bz;
  });
  return hit ? { fits: false, reason: `Would cover ${hit.label}` } : fit;
}

export function TourPage() {
  const { roomSlug = 'living-spacious' } = useParams();
  const [, setParams] = useSearchParams();
  const navigate = useNavigate();
  const scene = useRoomStore((s) => s.scene);
  const units = useRoomStore((s) => s.scene.units);
  const host = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const engine = useRef<TourEngine | null>(null);
  const hoverRef = useRef<string | null>(null);

  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<'not-prepared' | 'failed' | null>(null);
  const [mode, setMode] = useState<TourMode>('orbit');
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [stop, setStop] = useState<TourStop | null>(null);
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hour, setHour] = useState(17.6);
  const [lamps, setLamps] = useState<Record<string, LampState>>({});
  const [menu, setMenu] = useState<'rooms' | 'lights' | null>(null);

  const preset = useMemo(() => ROOM_PRESETS.find((p) => slugForPreset(p.id) === roomSlug), [roomSlug]);
  const roomName = preset?.name ?? (slugForScene(scene.id) === roomSlug ? scene.name : roomSlug);
  const items = scene.items;
  const item = items.find((i) => i.id === selected) ?? null;
  const stopItem = stop?.itemId ? items.find((i) => i.id === stop.itemId) ?? null : null;
  const hoverItem = items.find((i) => i.id === hover) ?? null;
  const variantOf = useCallback((i: RoomItem | null) => (i ? FURNITURE_VARIANTS.find((v) => v.id === kitIdFor(i)) ?? null : null), []);

  const applyLamps = useCallback((next: Record<string, LampState>) => {
    setLamps(next);
    Object.entries(next).forEach(([k, v]) => engine.current?.setLamp(k, v));
  }, []);

  const select = useCallback((id: string | null) => {
    const e = engine.current;
    const it = id ? useRoomStore.getState().scene.items.find((i) => i.id === id) : null;
    const opts = it ? alternatives(it) : [];
    if (!e || !id || opts.length === 0) {
      setSelected(null);
      e?.select(null);
      return;
    }
    e.preload(opts.map((o) => o.id));
    e.stopTour();
    setStop(null);
    e.select(id);
    e.focus(id, 1.35);
    setSelected(id);
    setMenu(null);
  }, []);

  useEffect(() => {
    if (!host.current) return;
    let live = true;
    setReady(false); setError(null); setProgress(0); setSelected(null); setStop(null); setHour(17.6);
    let start: RoomScene = useRoomStore.getState().scene;
    if (slugForScene(start.id) !== roomSlug && preset) {
      start = { ...createSceneFromPreset(preset.id), units: start.units };
      useRoomStore.setState({ scene: start, past: [], future: [], selected: null });
    }
    const e = new TourEngine(host.current, {
      onProgress: (p) => live && setProgress(p),
      onMode: (m) => { if (!live) return; setMode(m); if (m !== 'tour') setStop(null); if (m === 'orbit' || m === 'walk') { setSelected(null); e.select(null); } },
      onHover: (id) => { hoverRef.current = id; if (id) setHover(id); else if (tag.current) tag.current.style.opacity = '0'; },
      onSelect: (id) => live && select(id),
      onStop: (s) => { if (live) { setStop(s); setPaused(false); } },
      onSwap: (b) => live && setBusy(b),
      onTick: () => {
        const el = tag.current, id = hoverRef.current;
        if (!el || !id) return;
        const top = e.itemTop(id); if (!top) return;
        const p = e.project(top);
        el.style.opacity = p.visible ? '1' : '0';
        el.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-100%)`;
      },
    });
    engine.current = e;
    if ((import.meta as unknown as { env: { DEV: boolean } }).env.DEV) (window as unknown as { __tour: TourEngine }).__tour = e;
    e.load(roomSlug, start).then(() => {
      if (!live) return;
      setLamps({ ...e.lamps }); setReady(true);
      const id = new URLSearchParams(window.location.search).get('swapId');
      if (id && e.has(id)) { setTimeout(() => live && select(id), 900); setParams({}, { replace: true }); }
    }).catch((err: unknown) => {
      if (!live) return;
      console.error(err);
      setError(err instanceof Error && err.message === 'not-prepared' ? 'not-prepared' : 'failed');
    });
    return () => { live = false; engine.current = null; hoverRef.current = null; e.dispose(); };
    // The engine is rebuilt only when the room changes; edits flow through swap().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomSlug]);

  const commit = useCallback(async (target: RoomItem, patch: Partial<RoomItem>) => {
    const e = engine.current;
    if (!e || e.busy) return;
    const res = useRoomStore.getState().applyOp({ type: 'update_item', itemId: target.id, patch });
    const next = useRoomStore.getState().scene.items.find((i) => i.id === target.id);
    if (!res.ok || !next) return;
    await e.swap(next);
  }, []);

  const swapTo = useCallback((v: FurnitureVariant) => {
    if (!item || kitIdFor(item) === v.id) return;
    const op = buildSwapOp(item, v);
    if (op.type !== 'update_item') return;
    void commit(item, { ...op.patch, ...placement(item, v) });
  }, [item, commit]);

  const options = useMemo(() => (item ? alternatives(item).map((v) => ({ v, fit: fitsHere(scene, item, v) })) : []), [item, scene]);
  const activeKit = item ? kitIdFor(item) : null;
  const finishCat = variantOf(item)?.finishCategory ?? 'wood';
  const keepsOwnFinish = /leather|tufted|travertine|media-tv/.test(activeKit ?? '');
  const finishes = keepsOwnFinish ? [] : FINISHES.filter((f) => f.category === finishCat);

  const stepVariant = useCallback((d: number) => {
    const usable = options.filter((o) => o.fit.fits || o.v.id === activeKit);
    const i = usable.findIndex((o) => o.v.id === activeKit);
    if (usable.length > 1) swapTo(usable[(i + d + usable.length) % usable.length].v);
  }, [options, activeKit, swapTo]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.closest?.('input,textarea')) return;
      if (ev.key === 'Escape') { if (menu) setMenu(null); else if (selected) { setSelected(null); engine.current?.select(null); engine.current?.goWalk(); } else engine.current?.goOrbit(); }
      if (selected && ev.key === 'ArrowRight') stepVariant(1);
      if (selected && ev.key === 'ArrowLeft') stepVariant(-1);
      if (stop && ev.key === 'ArrowRight') engine.current?.tourStep(1);
      if (stop && ev.key === 'ArrowLeft') engine.current?.tourStep(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, stop, menu, stepVariant]);

  const chooseTime = (h: number, on?: boolean) => {
    setHour(h); engine.current?.setHour(h);
    if (on !== undefined) applyLamps(Object.fromEntries(Object.entries(lamps).map(([k, v]) => [k, { ...v, on: on && k !== 'accent' ? true : k === 'accent' ? v.on && on : false }])));
  };
  const closeSwap = () => { setSelected(null); engine.current?.select(null); engine.current?.goWalk(); };
  const rooms = ROOM_PRESETS.filter((p) => p.id !== 'blank');
  const caption = stopItem ? variantOf(stopItem) : null;

  return (
    <div className="tour">
      <div ref={host} className="tour-view" aria-label={`3D view of ${roomName}`} role="application" />
      <div className={`tour-scrim ${stop ? 'on' : ''}`} />

      <div ref={tag} className="tour-tag glass" style={{ opacity: 0 }}>
        {hoverItem?.label}
        <small>{hoverItem && alternatives(hoverItem).length > 1 ? 'Click to swap' : ''}</small>
      </div>

      <div className="tour-top">
        <div className="tour-room">
          <Link to="/rooms" className="tour-icon glass" aria-label="All rooms"><ArrowLeft size={18} /></Link>
          <button type="button" className="tour-name glass" aria-expanded={menu === 'rooms'} onClick={() => setMenu(menu === 'rooms' ? null : 'rooms')}>{roomName}<ChevronDown size={15} /></button>
          {menu === 'rooms' && (
            <div className="tour-menu glass">
              {rooms.map((p) => <button key={p.id} type="button" aria-current={slugForPreset(p.id) === roomSlug} onClick={() => { setMenu(null); navigate(`/rooms/${slugForPreset(p.id)}`); }}>{p.name}</button>)}
            </div>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <div className="tour-seg glass">
            <button type="button" aria-pressed={mode === 'tour'} onClick={() => (mode === 'tour' ? engine.current?.goWalk() : (setSelected(null), engine.current?.select(null), engine.current?.startTour()))}><Play size={15} /><span>Tour</span></button>
            <button type="button" aria-pressed={mode === 'walk' || mode === 'focus'} onClick={() => engine.current?.goWalk()}><Footprints size={15} /><span>Walk</span></button>
            <button type="button" aria-pressed={mode === 'orbit'} onClick={() => engine.current?.goOrbit()}><Box size={15} /><span>Overview</span></button>
            <button type="button" aria-expanded={menu === 'lights'} onClick={() => setMenu(menu === 'lights' ? null : 'lights')}><Lightbulb size={15} /><span>Lights</span></button>
          </div>
          {menu === 'lights' && (
            <div className="tour-lights glass">
              {Object.entries(lamps).map(([k, v]) => <label key={k}><span>{LAMP_LABEL[k] ?? k}</span><input type="checkbox" checked={v.on} onChange={(ev) => applyLamps({ ...lamps, [k]: { ...v, on: ev.target.checked } })} /></label>)}
            </div>
          )}
        </div>
      </div>

      {ready && mode === 'orbit' && !stop && <p className="tour-hint">Drag to turn. Click the floor to step inside, or a piece to swap it.</p>}

      {stop && (
        <>
          <div className="tour-cap" key={`${stop.index}-${stopItem?.label ?? ''}`}>
            <h2>{stopItem ? stopItem.label : roomName}</h2>
            <p>{caption?.description ?? (stopItem ? '' : scene.description ?? '')}</p>
            {stopItem && <p className="meta">{formatDimensions3D(stopItem.width, stopItem.depth, stopItem.height, units)}{keepsFinish(stopItem) ? '' : `, ${getFinish(stopItem.finishId).name}`}</p>}
            {stopItem && alternatives(stopItem).length > 1 && <div className="act"><button type="button" className="tour-cta" onClick={() => select(stopItem.id)}>Try another</button></div>}
          </div>
          <div className="tour-nav glass">
            <button type="button" className="tour-icon" aria-label="Previous stop" onClick={() => engine.current?.tourStep(-1)}><ChevronLeft size={18} /></button>
            <button type="button" className="tour-icon" aria-label={paused ? 'Resume tour' : 'Pause tour'} onClick={() => { engine.current?.pauseTour(!paused); setPaused(!paused); }}>{paused ? <Play size={16} /> : <Pause size={16} />}</button>
            <button type="button" className="tour-icon" aria-label="Next stop" onClick={() => engine.current?.tourStep(1)}><ChevronRight size={18} /></button>
            <span>{stop.index + 1} of {stop.total}</span>
          </div>
        </>
      )}

      {item && (
        <section className="tour-swap glass" aria-label={`Replace ${item.label}`} key={item.id}>
          <header>
            <div><h3>{item.label}</h3><p>{formatDimensions3D(item.width, item.depth, item.height, units)}</p></div>
            {finishes.length > 0 && <div className="tour-fin" role="group" aria-label="Finish">{finishes.map((f) => <button key={f.id} type="button" title={f.name} aria-label={f.name} aria-pressed={item.finishId === f.id} disabled={busy} onClick={() => item.finishId !== f.id && void commit(item, { finishId: f.id })}><i style={{ background: f.color }} /></button>)}</div>}
            <button type="button" className="tour-icon" style={finishes.length ? undefined : { marginLeft: 'auto' }} aria-label="Close" onClick={closeSwap}><X size={18} /></button>
          </header>
          <div className="tour-cards">
            {options.map(({ v, fit }) => (
              <button key={v.id} type="button" className="tour-card" aria-pressed={v.id === activeKit} disabled={busy || (!fit.fits && v.id !== activeKit)} onClick={() => swapTo(v)}>
                <img src={variantThumb(v.id)} alt="" loading="lazy" />
                <b>{v.name.replace(/\s*\(3D\)$/, '')}</b>
                <small>{fit.fits || v.id === activeKit ? formatDimensions3D(v.width, v.depth, v.height, units) : fit.reason}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className={`tour-day glass ${item || stop || !ready ? 'away' : ''}`}>
        {TIMES.map((t) => <button key={t.id} type="button" aria-pressed={Math.abs(hour - t.hour) < 0.05} onClick={() => chooseTime(t.hour, t.lamps)}>{t.id}</button>)}
        <input type="range" min={0} max={23.9} step={0.1} value={hour} aria-label="Time of day" onChange={(ev) => chooseTime(Number(ev.target.value))} />
        <time>{clock(hour)}</time>
      </div>

      <div className={`tour-load ${ready ? 'off' : ''}`} aria-hidden={ready}>
        <div>
          <h1>{roomName}</h1>
          {error === 'not-prepared' ? <p>This room has no baked lighting for the tour yet. You can still <Link to={`/immersive/${roomSlug}`}>open the classic view</Link>.</p> : error ? <p>The room could not be loaded. Reload the page, or <Link to="/rooms">choose another room</Link>.</p> : <><p>Setting out the furniture</p><i><b style={{ transform: `scaleX(${progress})` }} /></i></>}
        </div>
      </div>
    </div>
  );
}

function keepsFinish(i: RoomItem) {
  return /leather|tufted|travertine|media-tv/.test(kitIdFor(i) ?? '');
}
