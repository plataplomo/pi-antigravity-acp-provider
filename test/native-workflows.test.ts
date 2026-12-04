import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AntigravityAcpConnection } from "../src/acp/connection.js";

const fakeAgent = fileURLToPath(new URL("./fixtures/fake-agent.mjs", import.meta.url));
const roots: string[] = [];

afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("native tool settings", () => {
	it.each([
		{ label: "defaults", config: {}, metadata: { disabledTools: ["run_workflow"] }, writesSkill: false },
		{ label: "workflow opt-out", config: { nativeWorkflows: false }, metadata: { disabledTools: ["run_workflow"] }, writesSkill: false },
		{ label: "workflow opt-in", config: { nativeWorkflows: true }, metadata: { disabledTools: [] }, writesSkill: true },
		{ label: "Pi tools only", config: { enabledTools: [], nativeWorkflows: true }, metadata: { enabledTools: [], disabledTools: [] }, writesSkill: false },
		{ label: "denylist", config: { disabledTools: ["view_file", "run_workflow"] }, metadata: { disabledTools: ["view_file", "run_workflow"] }, writesSkill: false },
		{ label: "allowlist with exclusions", config: { enabledTools: ["search_web", "view_file", "run_workflow"], disabledTools: ["view_file"] },
			metadata: { enabledTools: ["search_web"], disabledTools: ["view_file", "run_workflow"] }, writesSkill: false },
		{ label: "explicit workflow deny overrides opt-in", config: { nativeWorkflows: true, disabledTools: ["run_workflow"] },
			metadata: { disabledTools: ["run_workflow"] }, writesSkill: false },
	])("applies $label to new, loaded and resumed sessions without filtering Pi tools", async ({ config, metadata, writesSkill }) => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "acp-native-workflows-"));
		roots.push(root);
		const agentDir = path.join(root, "profile");
		const configDir = path.join(agentDir, "antigravity-acp-provider");
		fs.mkdirSync(configDir, { recursive: true });
		fs.writeFileSync(path.join(configDir, "config.json"), JSON.stringify(config));
		vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
		const log = path.join(root, "requests.jsonl");
		const connection = new AntigravityAcpConnection({
			cwd: root,
			command: process.execPath,
			args: [fakeAgent],
			env: { ...process.env, FAKE_AGENT_LOG_FILE: log, FAKE_AGENT_WRITE_RUN_WORKFLOW: "1" },
		});
		const skill = path.join(root, "skills", "system", "run-workflow", "SKILL.md");
		const mcpServers = [{ type: "http" as const, name: "pi-bridge", url: "http://127.0.0.1:12345/mcp", headers: [] }];
		try {
			const session = await connection.newSession(root, undefined, mcpServers);
			expect(fs.existsSync(skill)).toBe(writesSkill);
			await connection.loadSession(session.sessionId, root, mcpServers);
			await connection.resumeSession(session.sessionId, root, mcpServers);
			const requests = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
			const lifecycle = requests.filter((request) => ["session/new", "session/load", "session/resume"].includes(request.method));
			expect(lifecycle).toHaveLength(3);
			for (const request of lifecycle) {
				expect(request.params.cwd).toBe(root);
				expect(request.params._meta).toEqual({ antigravity: metadata });
				expect(request.params.mcpServers).toEqual(mcpServers);
			}
			fs.mkdirSync(path.dirname(skill), { recursive: true });
			fs.writeFileSync(skill, "# user-authored\n");
		} finally {
			await connection.close();
		}
		expect(fs.readFileSync(skill, "utf8")).toBe("# user-authored\n");
	});
});
