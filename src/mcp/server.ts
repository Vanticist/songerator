/**
 * The MCP server (FR-15, spec §9) on stdio. Each tool call goes to the running app over the
 * live link when it is up, so changes appear in the app at once; otherwise to the project
 * file directly. Never exposes export, Apple Music import or deleting files.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { connectToApp, type RemoteOps } from './link.js';
import type { ProjectOps } from './service.js';
import { TOOLS } from './toolDefs.js';

export { TOOLS } from './toolDefs.js';

function clientName(name: string | undefined): string {
  if (!name) return 'The AI';
  if (/claude/i.test(name)) return 'Claude';
  return name;
}

export interface McpOptions {
  /** The app's user data folder, where the link lock file lives. */
  userDataDir: string;
  /** Used when the app is not running. */
  local: () => ProjectOps;
  version: string;
}

export function createMcpServer(opts: McpOptions): Server {
  const server = new Server(
    { name: 'songerator', version: opts.version },
    {
      capabilities: { tools: {} },
      instructions:
        'Songerator turns one long recording into a gapless album. You cannot hear the audio: use get_analysis (silences, applause, loudness) ' +
        'together with a setlist you look up, then propose_markers with titles for the user to review in the app. You cannot export; the user does that.',
    },
  );

  let remote: RemoteOps | null = null;
  let localOps: ProjectOps | null = null;
  const ops = async (): Promise<ProjectOps> => {
    if (remote && !remote.closed) return remote;
    remote = await connectToApp(opts.userDataDir);
    if (remote) return remote;
    return (localOps ??= opts.local());
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: { readOnlyHint: 'readOnly' in t && t.readOnly, destructiveHint: false, openWorldHint: false },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = TOOLS.find((t) => t.name === req.params.name);
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${req.params.name}` }] };
    const args = { ...(req.params.arguments ?? {}), client: clientName(server.getClientVersion()?.name) };
    try {
      const o = await ops();
      // Called with o as `this` just below.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const fn = o[tool.op] as (a: unknown) => Promise<unknown>;
      const result = await fn.call(o, args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] };
    }
  });

  return server;
}

/** Serve on stdin/stdout until the client disconnects. */
export async function runStdioServer(opts: McpOptions): Promise<void> {
  const server = createMcpServer(opts);
  const transport = new StdioServerTransport();
  const done = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
    process.stdin.on('end', () => resolve());
  });
  await server.connect(transport);
  await done;
}
