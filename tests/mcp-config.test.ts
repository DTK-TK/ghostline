/**
 * .kiro/settings/mcp.json: the Supabase MCP server, read-only, token from an
 * environment variable. Nothing secret is ever written into the file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { scanLine, scanText } from "../scripts/hooks/secret-scan.mjs";

const root = join(__dirname, "..");
const path = join(root, ".kiro", "settings", "mcp.json");
const raw = readFileSync(path, "utf8");
const config = JSON.parse(raw) as {
  mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string>; disabled?: boolean; autoApprove?: string[] }>;
};
const server = config.mcpServers.supabase!;

describe("the Supabase MCP server entry", () => {
  it("exists and is enabled", () => {
    expect(existsSync(path)).toBe(true);
    expect(Object.keys(config.mcpServers)).toEqual(["supabase"]);
    expect(server.disabled).toBe(false);
  });

  it("is read-only and limited to the database tools", () => {
    expect(server.args).toContain("--read-only");
    expect(server.args).toContain("--features=database");
  });

  it("is scoped to one project, and the reference is not a secret key", () => {
    const ref = server.args.find((a) => a.startsWith("--project-ref="));
    expect(ref).toMatch(/^--project-ref=[a-z0-9]{20}$/);
  });

  it("takes the token from the environment: ${SUPABASE_ACCESS_TOKEN}, never a value", () => {
    expect(server.env).toEqual({ SUPABASE_ACCESS_TOKEN: "${SUPABASE_ACCESS_TOKEN}" });
    expect(server.args.some((a) => a.startsWith("--access-token"))).toBe(false);
    expect(raw).not.toMatch(/sbp_[A-Za-z0-9]{10,}/);
  });

  it("pins the server version and names its peer dependency, because `npx` alone does not start it", () => {
    expect(server.command).toBe("npx");
    expect(server.args).toContain("@supabase/mcp-server-supabase@0.21.0");
    expect(server.args).toContain("@modelcontextprotocol/server@2");
    expect(server.args).toContain("mcp-server-supabase");
    // not @latest: a new release must not change what judges' sessions run
    expect(raw).not.toContain("@latest");
  });

  it("auto-approves nothing: every query is shown to the user first", () => {
    expect(server.autoApprove).toEqual([]);
  });

  it("the secret scanner finds nothing in it", () => {
    expect(scanText(raw)).toEqual([]);
  });

  it("the scanner would catch a token if someone pasted one", () => {
    const pat = ["sbp", "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xYzC".slice(0, 30)].join("_");
    const pasted = raw.replace("${SUPABASE_ACCESS_TOKEN}", pat);
    expect(scanLine(pasted.split("\n").find((l) => l.includes(pat))!)).toContain("Supabase access token (sbp_)");
  });
});
