import { create } from 'zustand';
import { applyRoomOp, type RoomOp } from '../scene/commands';
import { createSceneFromPreset } from '../scene/presets';
import type { CameraTarget, ItemKind, RoomScene, UnitSystem, ViewMode } from '../scene/schema';

export type SelectionTarget =
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'item'; id: string }
  | { kind: 'node'; id: string }
  | null;

export type EditorTool = 'select' | 'draw-wall' | 'place-door' | 'place-window' | 'place-item';

type PreviewCapturer = () => Promise<string | null>;

let wsInstance: WebSocket | null = null;
let reconnectTimer: number | null = null;
let previewCapturer: PreviewCapturer | null = null;
let suppressBroadcast = false;

export function registerPreviewCapturer(fn: PreviewCapturer | null) {
  previewCapturer = fn;
}

function broadcastScene(scene: RoomScene) {
  if (suppressBroadcast) return;
  if (wsInstance && wsInstance.readyState === WebSocket.OPEN) {
    wsInstance.send(JSON.stringify({ type: 'scene_update', scene, source: 'browser' }));
  }
}

interface RoomStoreState {
  scene: RoomScene;
  past: RoomScene[];
  future: RoomScene[];
  selected: SelectionTarget;
  tool: EditorTool;
  pendingItemKind: ItemKind | null;
  viewMode: ViewMode;
  showCeiling: boolean;
  showDimensions3D: boolean;
  snapToGrid: boolean;
  bridgeConnected: boolean;
  lastAgentEvent: string | null;
  cameraTarget: CameraTarget | null;
  pendingRoute: string | null;
  fit2DTrigger: number;
  toast: string | null;

  applyOp: (op: RoomOp, opts?: { recordHistory?: boolean; selectCreated?: boolean; broadcast?: boolean }) => {
    ok: boolean;
    error?: string;
    createdId?: string;
  };
  commitHistorySnapshot: (snapshot: RoomScene) => void;
  loadPreset: (presetId: string) => void;
  setUnits: (units: UnitSystem) => void;
  undo: () => void;
  redo: () => void;
  setSelected: (target: SelectionTarget) => void;
  setTool: (tool: EditorTool, pendingItemKind?: ItemKind | null) => void;
  setViewMode: (mode: ViewMode) => void;
  setShowCeiling: (show: boolean) => void;
  setShowDimensions3D: (show: boolean) => void;
  setSnapToGrid: (snap: boolean) => void;
  setCameraTarget: (target: CameraTarget | null) => void;
  clearPendingRoute: () => void;
  triggerFit2D: () => void;
  showToast: (message: string | null) => void;
  connectBridge: () => void;
  disconnectBridge: () => void;
}

const MAX_HISTORY = 50;

export const useRoomStore = create<RoomStoreState>((set, get) => ({
  scene: createSceneFromPreset('bedroom-standard'),
  past: [],
  future: [],
  selected: null,
  tool: 'select',
  pendingItemKind: null,
  viewMode: 'split',
  showCeiling: false,
  showDimensions3D: true,
  snapToGrid: true,
  bridgeConnected: false,
  lastAgentEvent: null,
  cameraTarget: null,
  pendingRoute: null,
  fit2DTrigger: 0,
  toast: null,

  applyOp: (op, opts) => {
    const recordHistory = opts?.recordHistory ?? true;
    const shouldBroadcast = opts?.broadcast ?? true;
    const state = get();
    const res = applyRoomOp(state.scene, op);
    if (res.error) {
      set({ toast: res.error });
      return { ok: false, error: res.error };
    }
    const nextPast = recordHistory ? [...state.past.slice(-(MAX_HISTORY - 1)), state.scene] : state.past;
    let nextSelected = state.selected;
    if (opts?.selectCreated && res.createdId) {
      if (op.type === 'add_wall') nextSelected = { kind: 'wall', id: res.createdId };
      else if (op.type === 'add_opening') nextSelected = { kind: 'opening', id: res.createdId };
      else if (op.type === 'add_item') nextSelected = { kind: 'item', id: res.createdId };
    }
    if (
      (op.type === 'delete_item' && state.selected?.kind === 'item' && state.selected.id === op.itemId) ||
      (op.type === 'delete_opening' && state.selected?.kind === 'opening' && state.selected.id === op.openingId) ||
      (op.type === 'delete_wall' && state.selected?.kind === 'wall' && state.selected.id === op.wallId) ||
      op.type === 'clear_room'
    ) {
      nextSelected = null;
    }

    set({
      scene: res.scene,
      past: nextPast,
      future: recordHistory ? [] : state.future,
      selected: nextSelected,
    });
    if (shouldBroadcast) broadcastScene(res.scene);
    return { ok: true, createdId: res.createdId };
  },

  commitHistorySnapshot: (snapshot) => {
    set((state) => ({
      past: [...state.past.slice(-(MAX_HISTORY - 1)), snapshot],
      future: [],
    }));
  },

  loadPreset: (presetId) => {
    const state = get();
    const scene = {
      ...createSceneFromPreset(presetId),
      units: state.scene.units,
    };
    set({
      scene,
      past: [...state.past.slice(-(MAX_HISTORY - 1)), state.scene],
      future: [],
      selected: null,
      tool: 'select',
      pendingItemKind: null,
      fit2DTrigger: state.fit2DTrigger + 1,
      cameraTarget: null,
      toast: `Loaded ${scene.name}`,
    });
    broadcastScene(scene);
  },

  setUnits: (units) => {
    get().applyOp({ type: 'set_meta', units }, { recordHistory: false });
  },

  undo: () => {
    const state = get();
    if (state.past.length === 0) return;
    const previous = state.past[state.past.length - 1];
    set({
      scene: previous,
      past: state.past.slice(0, -1),
      future: [state.scene, ...state.future.slice(0, MAX_HISTORY - 1)],
      selected: null,
    });
    broadcastScene(previous);
  },

  redo: () => {
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    set({
      scene: next,
      past: [...state.past.slice(-(MAX_HISTORY - 1)), state.scene],
      future: state.future.slice(1),
      selected: null,
    });
    broadcastScene(next);
  },

  setSelected: (selected) => set({ selected }),
  setTool: (tool, pendingItemKind = null) => set({ tool, pendingItemKind }),
  setViewMode: (viewMode) => set({ viewMode }),
  setShowCeiling: (showCeiling) => set({ showCeiling }),
  setShowDimensions3D: (showDimensions3D) => set({ showDimensions3D }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setCameraTarget: (cameraTarget) => set({ cameraTarget }),
  clearPendingRoute: () => set({ pendingRoute: null }),
  triggerFit2D: () => set((s) => ({ fit2DTrigger: s.fit2DTrigger + 1 })),
  showToast: (toast) => set({ toast }),

  connectBridge: () => {
    if (typeof window === 'undefined') return;
    if (wsInstance && (wsInstance.readyState === WebSocket.OPEN || wsInstance.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      wsInstance = ws;

      ws.onopen = () => {
        set({ bridgeConnected: true });
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'scene_sync' && msg.scene) {
            suppressBroadcast = true;
            const currentUnits = get().scene.units;
            const incoming: RoomScene = {
              ...msg.scene,
              units: msg.source === 'agent' ? msg.scene.units ?? currentUnits : currentUnits,
            };
            set((state) => ({
              scene: incoming,
              fit2DTrigger: msg.fit ? state.fit2DTrigger + 1 : state.fit2DTrigger,
              lastAgentEvent: msg.label ?? (msg.source === 'agent' ? 'Updated by agent' : state.lastAgentEvent),
              toast: msg.label ? `Agent: ${msg.label}` : state.toast,
            }));
            suppressBroadcast = false;
          } else if (msg.type === 'focus_view') {
            const nextRoute = msg.viewMode === '3d-walk' ? '/walk' : msg.viewMode ? '/studio' : null;
            set((state) => ({
              viewMode: msg.viewMode ?? state.viewMode,
              cameraTarget: msg.cameraTarget ?? state.cameraTarget,
              showCeiling: typeof msg.showCeiling === 'boolean' ? msg.showCeiling : state.showCeiling,
              fit2DTrigger: msg.fit ? state.fit2DTrigger + 1 : state.fit2DTrigger,
              pendingRoute: nextRoute,
              lastAgentEvent: msg.label ?? `Switched view to ${msg.viewMode ?? get().viewMode}`,
            }));
          } else if (msg.type === 'capture_preview' && msg.requestId) {
            let dataUrl: string | null = null;
            if (previewCapturer) {
              dataUrl = await previewCapturer();
            }
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'preview_result',
                  requestId: msg.requestId,
                  dataUrl,
                })
              );
            }
          }
        } catch {
          suppressBroadcast = false;
        }
      };

      ws.onclose = () => {
        set({ bridgeConnected: false });
        wsInstance = null;
        if (reconnectTimer) window.clearTimeout(reconnectTimer);
        reconnectTimer = window.setTimeout(() => {
          get().connectBridge();
        }, 4000);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      set({ bridgeConnected: false });
    }
  },

  disconnectBridge: () => {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (wsInstance) {
      wsInstance.close();
      wsInstance = null;
    }
  },
}));
