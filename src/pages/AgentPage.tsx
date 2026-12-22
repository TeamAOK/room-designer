import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { useRoomStore } from '../state/useRoomStore';

const MCP_CONFIG = `{
  "mcpServers": {
    "room-designer": {
      "command": "/home/sahilarora/.nvm/versions/node/v22.22.0/bin/node",
      "args": [
        "/home/sahilarora/Desktop/TeamAOK/room-designer/node_modules/tsx/dist/cli.mjs",
        "/home/sahilarora/Desktop/TeamAOK/room-designer/server/mcp.ts"
      ],
      "env": {
        "ROOM_DESIGNER_BRIDGE_URL": "http://127.0.0.1:4177"
      }
    }
  }
}`;

const TOOL_GROUPS = [
  { group: 'Room YAML (AI-native)', tools: 'get_room_yaml, apply_room_yaml' },
  { group: 'Rooms & presets', tools: 'list_room_presets, create_blank_room, create_room_from_preset, get_room_state, save_room, list_saved_rooms, load_room' },
  { group: 'Walls & finishes', tools: 'set_room_dimensions, set_room_finishes, add_wall, update_wall, delete_wall' },
  { group: 'Openings & lights', tools: 'place_door, place_window, delete_opening, add_light, delete_light' },
  { group: 'Furniture & 3D models', tools: 'list_catalog_items, list_3d_models, place_item, update_item, delete_item' },
  { group: 'Checks & view', tools: 'validate_room, focus_view, capture_preview, get_vr_manifest' },
];

export function AgentPage() {
  const bridgeConnected = useRoomStore((s) => s.bridgeConnected);
  const [copied, setCopied] = useState(false);

  const copyConfig = () => {
    navigator.clipboard.writeText(MCP_CONFIG).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agent Tools</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect an <code className="rounded bg-muted px-1 py-0.5 text-xs">agy</code> CLI agent over MCP to build rooms directly in this app.
          </p>
        </div>
        <Badge variant={bridgeConnected ? 'secondary' : 'outline'}>
          {bridgeConnected ? 'Bridge ready' : 'Bridge offline'}
        </Badge>
      </div>

      <Card className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">MCP config</h2>
          <Button size="sm" variant="outline" onClick={copyConfig}>
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-lg bg-muted p-4 font-mono text-xs leading-relaxed text-foreground">
          {MCP_CONFIG}
        </pre>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b px-5 py-3">
          <h2 className="text-sm font-semibold">Available MCP tools (28)</h2>
        </div>
        <div className="divide-y">
          {TOOL_GROUPS.map((row) => (
            <div key={row.group} className="grid gap-1 px-5 py-3.5 sm:grid-cols-3 sm:gap-4">
              <span className="text-sm font-medium">{row.group}</span>
              <span className="font-mono text-xs text-muted-foreground sm:col-span-2">{row.tools}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
