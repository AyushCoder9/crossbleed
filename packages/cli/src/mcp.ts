import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Flags } from "./commands.ts";
import { VERSION } from "./version.ts";

const TOOLS = [
  {
    name: "check_access",
    description:
      "Runs the Crossbleed check on this project and returns every new path between customers, owners who lost access, and what could not be tested.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    args: () => ["run", "--json"],
  },
  {
    name: "replay_finding",
    description:
      "Repeats one finding after a fix. Passes only when the stranger is shut out and the owner still gets in.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", pattern: "^r[0-9a-z]{3}$" } },
      required: ["id"],
      additionalProperties: false,
    },
    args: (a: { id?: string }) => ["replay", String(a.id)],
  },
  {
    name: "regression_test",
    description: "Returns a regression test for one finding.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", pattern: "^r[0-9a-z]{3}$" },
        kind: { type: "string", enum: ["vitest", "pytest"] },
      },
      required: ["id"],
      additionalProperties: false,
    },
    args: (a: { id?: string; kind?: string }) => [
      "test",
      String(a.id),
      "--kind",
      a.kind === "pytest" ? "pytest" : "vitest",
    ],
  },
] as const;

/** A coding agent can check its own fix. There is deliberately no tool that approves access: only people do that. */
export async function serve(flags: Flags): Promise<number> {
  const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let m: {
      id?: number | string;
      method?: string;
      params?: { name?: string; arguments?: Record<string, string>; protocolVersion?: string };
    };
    try {
      m = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } });
      continue;
    }
    if (m.id === undefined) continue; // notifications need no answer
    const ok = (result: unknown) => send({ jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize")
      ok({
        protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "crossbleed", version: VERSION },
      });
    else if (m.method === "ping") ok({});
    else if (m.method === "tools/list") ok({ tools: TOOLS.map(({ args: _, ...t }) => t) });
    else if (m.method === "tools/call") {
      const tool = TOOLS.find((t) => t.name === m.params?.name);
      const id = m.params?.arguments?.id;
      if (!tool || (id !== undefined && !/^r[0-9a-z]{3}$/.test(id))) {
        send({
          jsonrpc: "2.0",
          id: m.id,
          error: { code: -32602, message: "unknown tool or a finding id that is not valid" },
        });
        continue;
      }
      const child = spawn(
        process.execPath,
        [
          process.argv[1],
          ...tool.args(m.params?.arguments ?? {}),
          "--quiet",
          ...(flags.config ? ["--config", flags.config] : []),
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let text = "";
      child.stdout.on("data", (d) => {
        text += d;
      });
      child.stderr.on("data", (d) => {
        text += d;
      });
      const code = await new Promise<number>((r) => child.on("close", (c) => r(c ?? 2)));
      ok({ content: [{ type: "text", text: text.trim().slice(0, 60_000) }], isError: code === 2 });
    } else send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } });
  }
  return 0;
}
