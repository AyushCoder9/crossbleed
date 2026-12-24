import type { Reply, Route, Table } from "@crossbleed/core";
import { build } from "./routes.ts";

export interface McpTool {
  name: string;
  inputSchema?: { properties?: Record<string, Record<string, unknown>> };
  annotations?: { readOnlyHint?: boolean };
}
type Headers = Record<string, string>;

/** Speaks MCP over HTTP as different customers, one session each. */
export class McpClient {
  private readonly sessions = new Map<string, string | null>();
  private id = 0;
  constructor(private readonly url: URL) {}

  private async send(
    headers: Headers,
    session: string | null | undefined,
    method: string,
    params: unknown,
    notify = false,
  ) {
    const r = await fetch(this.url, {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++this.id }), method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await r.text();
    const last = r.headers.get("content-type")?.includes("event-stream")
      ? text
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .at(-1)
      : text;
    let json: { result?: unknown; error?: { message: string } } = {};
    try {
      json = JSON.parse(last || "{}");
    } catch {}
    return { status: r.status, session: r.headers.get("mcp-session-id"), json, text };
  }
  private async session(who: string, headers: Headers) {
    if (!this.sessions.has(who)) {
      const r = await this.send(headers, null, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "crossbleed", version: "0.1.0" },
      });
      this.sessions.set(who, r.session);
      if (r.status < 400) await this.send(headers, r.session, "notifications/initialized", {}, true);
    }
    return this.sessions.get(who);
  }
  async tools(who: string, headers: Headers): Promise<McpTool[]> {
    const r = await this.send(headers, await this.session(who, headers), "tools/list", {});
    const tools = (r.json.result as { tools?: McpTool[] } | undefined)?.tools;
    if (!tools) throw new Error(`The MCP server did not list its tools (${r.status}): ${r.text.slice(0, 200)}`);
    return tools;
  }
  async call(who: string, headers: Headers, name: string, args: unknown): Promise<Reply> {
    const r = await this.send(headers, await this.session(who, headers), "tools/call", { name, arguments: args ?? {} });
    const failed = r.json.error || (r.json.result as { isError?: boolean } | undefined)?.isError;
    return {
      status: r.status >= 400 ? r.status : failed ? 400 : 200,
      body: JSON.stringify(r.json.result ?? r.json.error ?? r.text),
    };
  }
}

export function toolRoute(t: McpTool, tables: Table[], body?: Record<string, string>): Route {
  const route = build("TOOL", `/${t.name}`, t.inputSchema?.properties, tables, {}, body);
  // unless a tool promises it only reads, watch the database while calling it as well
  return { ...route, reads: true, writes: t.annotations?.readOnlyHint !== true };
}
