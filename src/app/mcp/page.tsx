import type { Metadata } from 'next';
import { toolCatalog, TOOLS, SERVER_VERSION } from '@/lib/mcp/registry';
import { SERVER_INSTRUCTIONS, SUPPORTED_PROTOCOL_VERSIONS } from '@/lib/mcp/server';
import McpConsole from './McpConsole';

export const metadata: Metadata = { title: 'MCP Console' };
export const dynamic = 'force-dynamic';

export default function McpPage() {
  return (
    <McpConsole
      catalog={toolCatalog() as any}
      toolCount={TOOLS.length}
      instructions={SERVER_INSTRUCTIONS}
      version={SERVER_VERSION}
      protocols={SUPPORTED_PROTOCOL_VERSIONS}
    />
  );
}
