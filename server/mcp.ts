import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { DoorSwingSchema, ItemKindSchema, LightKindSchema, UnitSystemSchema } from '../src/scene/schema';

const BRIDGE_URL = process.env.ROOM_DESIGNER_BRIDGE_URL ?? 'http://127.0.0.1:4177';

async function bridgeFetch<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BRIDGE_URL}${endpoint}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Bridge error (${res.status}) on ${endpoint}`);
  }
  return data;
}

function textResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const hint =
    msg.includes('fetch failed') || msg.includes('ECONNREFUSED')
      ? ' Start the live bridge + web app first with `npm run dev:all` in room-designer.'
      : '';
  return {
    content: [{ type: 'text' as const, text: `Error: ${msg}${hint}` }],
    isError: true,
  };
}

const server = new McpServer({
  name: 'room-designer',
  version: '0.1.0',
});

server.tool('list_room_presets', 'List all standard demo room presets with exact dimensions in meters and feet.', {}, async () => {
  try {
    return textResult(await bridgeFetch('/api/presets'));
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'list_catalog_items',
  'List all placeable wardrobes, beds, TVs, sofas, desks, rugs, door/window defaults, and finish swatch IDs.',
  {},
  async () => {
    try {
      return textResult(await bridgeFetch('/api/catalog'));
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool('get_room_state', 'Get the active room JSON, exact dimensions (m and ft), area, and validation issues.', {}, async () => {
  try {
    return textResult(await bridgeFetch('/api/room'));
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'create_blank_room',
  'Reset the live canvas to a blank slate room ready to add custom walls.',
  { name: z.string().optional() },
  async ({ name }) => {
    try {
      await bridgeFetch('/api/preset', { method: 'POST', body: JSON.stringify({ presetId: 'blank' }) });
      if (name) {
        return textResult(
          await bridgeFetch('/api/op', {
            method: 'POST',
            body: JSON.stringify({ op: { type: 'set_meta', name }, fit: true, label: `Created ${name}` }),
          })
        );
      }
      return textResult(await bridgeFetch('/api/room'));
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'create_room_from_preset',
  'Load a standard demo room (blank, bedroom-compact, bedroom-standard, bedroom-master, living-compact, living-spacious, studio, walk-in-wardrobe) live in the browser.',
  { presetId: z.string() },
  async ({ presetId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/preset', { method: 'POST', body: JSON.stringify({ presetId }) })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'set_room_dimensions',
  'Create or resize the active room as a clean rectangle with exact physical dimensions in meters (w-north, w-east, w-south, w-west walls).',
  {
    widthM: z.number().min(1.2).max(20),
    depthM: z.number().min(1.2).max(20),
    heightM: z.number().min(2).max(6).optional(),
    wallThicknessM: z.number().min(0.08).max(0.45).optional(),
    name: z.string().optional(),
    clearItems: z.boolean().optional(),
  },
  async ({ widthM, depthM, heightM, wallThicknessM, name, clearItems }) => {
    try {
      if (name) {
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({ op: { type: 'set_meta', name }, label: `Renamed room to ${name}` }),
        });
      }
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'set_rect_room', width: widthM, depth: depthM, height: heightM, wallThickness: wallThicknessM, clearItems },
            fit: true,
            label: `Set room ${widthM}m × ${depthM}m`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'set_room_finishes',
  'Update room finishes, display units (m/cm/mm/ft), ceiling height, or room name.',
  {
    name: z.string().optional(),
    units: UnitSystemSchema.optional(),
    ceilingHeightM: z.number().min(2).max(6).optional(),
    floorFinishId: z.string().optional(),
    wallFinishId: z.string().optional(),
    applyWallFinishToAll: z.boolean().optional(),
  },
  async ({ name, units, ceilingHeightM, floorFinishId, wallFinishId, applyWallFinishToAll }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: {
              type: 'set_meta',
              name,
              units,
              ceilingHeight: ceilingHeightM,
              floorFinishId,
              wallFinishId,
              applyWallFinishToAll: applyWallFinishToAll ?? Boolean(wallFinishId),
            },
            label: 'Updated room finishes',
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'add_wall',
  'Add a custom wall segment between (startX, startZ) and (endX, endZ) in meters. Close endpoints auto-merge.',
  {
    startX: z.number(),
    startZ: z.number(),
    endX: z.number(),
    endZ: z.number(),
    thicknessM: z.number().optional(),
    heightM: z.number().optional(),
    finishId: z.string().optional(),
  },
  async ({ startX, startZ, endX, endZ, thicknessM, heightM, finishId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'add_wall', startX, startZ, endX, endZ, thickness: thicknessM, height: heightM, finishId },
            fit: true,
            label: 'Added wall',
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'update_wall',
  'Update wall thickness, height, or finish.',
  {
    wallId: z.string(),
    thicknessM: z.number().optional(),
    heightM: z.number().optional(),
    finishId: z.string().optional(),
  },
  async ({ wallId, thicknessM, heightM, finishId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'update_wall', wallId, thickness: thicknessM, height: heightM, finishId },
            label: `Updated wall ${wallId}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool('delete_wall', 'Delete a wall and its openings.', { wallId: z.string() }, async ({ wallId }) => {
  try {
    return textResult(
      await bridgeFetch('/api/op', {
        method: 'POST',
        body: JSON.stringify({ op: { type: 'delete_wall', wallId }, label: `Deleted wall ${wallId}` }),
      })
    );
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'place_door',
  'Cut a door into a wall by wallId (e.g., w-north, w-south, w-east, w-west). Offset is distance in meters from wall start to door center.',
  {
    wallId: z.string(),
    offsetM: z.number().optional(),
    widthM: z.number().optional(),
    heightM: z.number().optional(),
    swing: DoorSwingSchema.optional(),
    finishId: z.string().optional(),
  },
  async ({ wallId, offsetM, widthM, heightM, swing, finishId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'add_opening', wallId, openingType: 'door', offset: offsetM, width: widthM, height: heightM, swing, finishId },
            label: `Placed door on ${wallId}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'place_window',
  'Cut a glazed window into a wall by wallId. Offset is distance in meters from wall start to window center.',
  {
    wallId: z.string(),
    offsetM: z.number().optional(),
    widthM: z.number().optional(),
    heightM: z.number().optional(),
    sillHeightM: z.number().optional(),
    finishId: z.string().optional(),
  },
  async ({ wallId, offsetM, widthM, heightM, sillHeightM, finishId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'add_opening', wallId, openingType: 'window', offset: offsetM, width: widthM, height: heightM, sillHeight: sillHeightM, finishId },
            label: `Placed window on ${wallId}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool('delete_opening', 'Remove a door or window by openingId.', { openingId: z.string() }, async ({ openingId }) => {
  try {
    return textResult(
      await bridgeFetch('/api/op', {
        method: 'POST',
        body: JSON.stringify({ op: { type: 'delete_opening', openingId }, label: `Deleted ${openingId}` }),
      })
    );
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'place_item',
  'Place a wardrobe, bed, nightstand, sofa, coffee_table, rug, desk, chair, tv, or tv_console in meters. Set snapToWall=true to align flush against the nearest wall.',
  {
    kind: ItemKindSchema,
    label: z.string().optional(),
    x: z.number(),
    z: z.number(),
    rotationDeg: z.number().optional(),
    widthM: z.number().optional(),
    depthM: z.number().optional(),
    heightM: z.number().optional(),
    elevationM: z.number().optional(),
    finishId: z.string().optional(),
    snapToWall: z.boolean().optional(),
  },
  async ({ kind, label, x, z, rotationDeg, widthM, depthM, heightM, elevationM, finishId, snapToWall }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: {
              type: 'add_item',
              kind,
              label,
              x,
              z,
              rotation: rotationDeg !== undefined ? (rotationDeg * Math.PI) / 180 : undefined,
              width: widthM,
              depth: depthM,
              height: heightM,
              elevation: elevationM,
              finishId,
              snapToWall,
            },
            label: `Placed ${label ?? kind}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'update_item',
  'Move, rotate, resize, elevate, or restyle an existing furniture item.',
  {
    itemId: z.string(),
    label: z.string().optional(),
    x: z.number().optional(),
    z: z.number().optional(),
    rotationDeg: z.number().optional(),
    widthM: z.number().optional(),
    depthM: z.number().optional(),
    heightM: z.number().optional(),
    elevationM: z.number().optional(),
    finishId: z.string().optional(),
  },
  async ({ itemId, label, x, z, rotationDeg, widthM, depthM, heightM, elevationM, finishId }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: {
              type: 'update_item',
              itemId,
              patch: {
                ...(label !== undefined ? { label } : {}),
                ...(x !== undefined ? { x } : {}),
                ...(z !== undefined ? { z } : {}),
                ...(rotationDeg !== undefined ? { rotation: (rotationDeg * Math.PI) / 180 } : {}),
                ...(widthM !== undefined ? { width: widthM } : {}),
                ...(depthM !== undefined ? { depth: depthM } : {}),
                ...(heightM !== undefined ? { height: heightM } : {}),
                ...(elevationM !== undefined ? { elevation: elevationM } : {}),
                ...(finishId !== undefined ? { finishId } : {}),
              },
            },
            label: `Updated ${itemId}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool('delete_item', 'Remove a furniture item by itemId.', { itemId: z.string() }, async ({ itemId }) => {
  try {
    return textResult(
      await bridgeFetch('/api/op', {
        method: 'POST',
        body: JSON.stringify({ op: { type: 'delete_item', itemId }, label: `Deleted ${itemId}` }),
      })
    );
  } catch (err) {
    return errorResult(err);
  }
});

server.tool('validate_room', 'Check closed walls, exact area, door swing clearances, opening overlaps, and furniture collisions.', {}, async () => {
  try {
    const data = await bridgeFetch<{ validation: unknown; metrics: unknown }>('/api/room');
    return textResult({ metrics: data.metrics, validation: data.validation });
  } catch (err) {
    return errorResult(err);
  }
});

server.tool('save_room', 'Persist the active room JSON snapshot under data/rooms/.', { id: z.string().optional() }, async ({ id }) => {
  try {
    return textResult(await bridgeFetch('/api/save', { method: 'POST', body: JSON.stringify({ id }) }));
  } catch (err) {
    return errorResult(err);
  }
});

server.tool('list_saved_rooms', 'List saved room JSON snapshots with actual dimensions.', {}, async () => {
  try {
    return textResult(await bridgeFetch('/api/rooms'));
  } catch (err) {
    return errorResult(err);
  }
});

server.tool('load_room', 'Load a saved room snapshot live in the browser.', { id: z.string() }, async ({ id }) => {
  try {
    return textResult(await bridgeFetch('/api/load', { method: 'POST', body: JSON.stringify({ id }) }));
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'focus_view',
  'Switch the live browser UI view mode (2d, split, 3d-orbit, 3d-walk) and optionally frame the 3D camera or toggle the ceiling.',
  {
    viewMode: z.enum(['2d', 'split', '3d-orbit', '3d-walk']).optional(),
    showCeiling: z.boolean().optional(),
    fit: z.boolean().optional(),
    cameraPosition: z.tuple([z.number(), z.number(), z.number()]).optional(),
    lookAt: z.tuple([z.number(), z.number(), z.number()]).optional(),
  },
  async ({ viewMode, showCeiling, fit, cameraPosition, lookAt }) => {
    try {
      return textResult(
        await bridgeFetch('/api/view', {
          method: 'POST',
          body: JSON.stringify({
            viewMode,
            showCeiling,
            fit,
            cameraTarget: cameraPosition || lookAt ? { position: cameraPosition, lookAt } : undefined,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'capture_preview',
  'Capture a live PNG screenshot of the open 3D browser viewport so you can visually verify your room design.',
  {},
  async () => {
    try {
      const data = await bridgeFetch<{ ok: boolean; savedPath: string; dataUrl: string }>('/api/preview', {
        method: 'POST',
        body: '{}',
      });
      const base64 = data.dataUrl.replace(/^data:image\/png;base64,/, '');
      return {
        content: [
          { type: 'text' as const, text: `Captured live preview saved to ${data.savedPath}` },
          { type: 'image' as const, data: base64, mimeType: 'image/png' },
        ],
      };
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'get_room_yaml',
  'Export the active room as declarative Room YAML (includes walls, openings, lights, furniture, and 3D .glb models).',
  {},
  async () => {
    try {
      const res = await fetch(`${BRIDGE_URL}/api/yaml`);
      const text = await res.text();
      return { content: [{ type: 'text' as const, text }] };
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'apply_room_yaml',
  'Create or replace the entire live room from declarative Room YAML (supports room.size, finishes, openings, lights, furniture, and .glb model paths). Ideal for AI-generated rooms.',
  { yaml: z.string() },
  async ({ yaml }) => {
    try {
      return textResult(
        await bridgeFetch('/api/yaml', {
          method: 'POST',
          body: JSON.stringify({ yaml }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'list_3d_models',
  'List all bundled real glTF (.glb) 3D furniture models with real-world meter dimensions.',
  {},
  async () => {
    try {
      return textResult(await bridgeFetch('/api/models'));
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool(
  'add_light',
  'Add a ceiling pendant, floor lamp, wall sconce, spotlight, or window daylight light source to the active room.',
  {
    kind: LightKindSchema,
    label: z.string().optional(),
    x: z.number(),
    z: z.number(),
    heightM: z.number().optional(),
    color: z.string().optional(),
    intensity: z.number().optional(),
    distance: z.number().optional(),
  },
  async ({ kind, label, x, z, heightM, color, intensity, distance }) => {
    try {
      return textResult(
        await bridgeFetch('/api/op', {
          method: 'POST',
          body: JSON.stringify({
            op: { type: 'add_light', kind, label, x, z, height: heightM, color, intensity, distance },
            label: `Added light ${label ?? kind}`,
          }),
        })
      );
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.tool('delete_light', 'Remove a light from the active room by lightId.', { lightId: z.string() }, async ({ lightId }) => {
  try {
    return textResult(
      await bridgeFetch('/api/op', {
        method: 'POST',
        body: JSON.stringify({ op: { type: 'delete_light', lightId }, label: `Deleted ${lightId}` }),
      })
    );
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'get_vr_manifest',
  'Return VR handoff metadata for the active room: meter-scale bounds, spawn point, teleport bounds, lights, and sit/lie anchors.',
  {},
  async () => {
    try {
      return textResult(await bridgeFetch('/api/vr-manifest'));
    } catch (err) {
      return errorResult(err);
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
