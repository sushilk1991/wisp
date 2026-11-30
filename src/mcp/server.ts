import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { callWispTool, WISP_TOOLS, type CliRunner } from "./tools.ts";

export function createWispMcpServer(rootDir: string, runCli: CliRunner, version: string): Server {
  const server = new Server(
    {
      name: "wisp-mcp",
      version,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: WISP_TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const res = await callWispTool(
      name,
      (rawArgs as Record<string, unknown> | undefined) ?? {},
      rootDir,
      runCli,
    );
    return {
      content: res.content,
      ...(res.structuredContent ? { structuredContent: res.structuredContent } : {}),
      ...(res.isError ? { isError: true } : {}),
    };
  });

  return server;
}

export async function startWispMcpStdio(rootDir: string, runCli: CliRunner, version: string): Promise<void> {
  const server = createWispMcpServer(rootDir, runCli, version);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
