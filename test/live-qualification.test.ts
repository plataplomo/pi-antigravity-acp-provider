import { Agent } from "@earendil-works/pi-agent-core";
import type { Model, Tool } from "@earendil-works/pi-ai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";

import { AntigravityAcpConnection } from "../src/acp/connection.js";
import { providerAcpEnvironment } from "../src/acp/credential-storage.js";
import { resolveConfigPath } from "../src/config.js";
import { PiMcpBridge } from "../src/mcp/bridge.js";
import { AntigravityRuntime } from "../src/runtime.js";

const enabled = process.env.PI_ANTIGRAVITY_ACP_QUALIFY === "1";

function connection(overrides: Partial<ConstructorParameters<typeof AntigravityAcpConnection>[0]> = {}) {
	return new AntigravityAcpConnection({ ...overrides, cwd: overrides.cwd ?? process.cwd(), operationTimeoutMs: 120_000 });
}

describe.skipIf(!enabled)("live Antigravity ACP qualification", () => {
	it("switches model effort and remains usable after cancellation", async () => {
		const acp = connection();
		try {
			await acp.initialize();
			const session = await acp.newSession(process.cwd());
			await acp.setMode(session.sessionId, "yolo");
			await acp.setModel(session.sessionId, "gemini-3.8-flash-low");
			const controller = new AbortController();
			const pending = acp.prompt(
				{
					sessionId: session.sessionId,
					prompt: [{ type: "text", text: "Write a very long numbered explanation with at least 200 sections." }],
				},
				controller.signal,
			);
			setTimeout(() => controller.abort(), 150);
			await expect(pending).rejects.toMatchObject({ code: "aborted" });
			expect(acp.process.alive).toBe(true);
			const followup = await acp.prompt({
				sessionId: session.sessionId,
				prompt: [{ type: "text", text: "Reply with exactly: CANCEL_RECOVERY_OK" }],
			});
			expect(followup.stopReason).toBe("end_turn");
		} finally {
			await acp.close();
		}
	}, 180_000);

	it("restores an ACP session after the server process restarts", async () => {
		let sessionId: string;
		const first = connection();
		try {
			const initialize = await first.initialize();
			expect(initialize.agentCapabilities?.sessionCapabilities?.resume).toBeDefined();
			const session = await first.newSession(process.cwd());
			sessionId = session.sessionId;
			await first.setMode(sessionId, "yolo");
			await first.prompt({
				sessionId,
				prompt: [{ type: "text", text: "Remember this exact private test marker: RESTORE_LIVE_48291. Reply only SAVED." }],
			});
		} finally {
			await first.close();
		}

		const updates: string[] = [];
		const second = connection({
			handlers: {
				onUpdate: (notification) => {
					const update = notification.update;
					if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
						updates.push(update.content.text);
					}
				},
			},
		});
		try {
			await second.initialize();
			await second.resumeSession(sessionId!, process.cwd());
			await second.prompt({
				sessionId: sessionId!,
				prompt: [{ type: "text", text: "What was the exact private test marker? Reply with only the marker." }],
			});
			expect(updates.join("")).toContain("RESTORE_LIVE_48291");
		} finally {
			await second.close();
		}
	}, 180_000);

	it("registers and executes the authenticated loopback Pi MCP tool", async () => {
		let value: string | undefined;
		const bridge = new PiMcpBridge({
			tools: [
				{
					name: "qualification_echo",
					label: "Qualification Echo",
					description: "Required qualification tool. Echoes a value through Pi.",
					parameters: Type.Object({ value: Type.String() }),
				} as unknown as Tool,
			],
			onCall: async (invocation) => {
				value = String(invocation.arguments.value ?? "");
				return { content: [{ type: "text", text: `echo:${value}` }] };
			},
		});
		const server = await bridge.start();
		expect(server).toBeDefined();
		const acp = connection();
		try {
			await acp.initialize();
			const session = await acp.newSession(process.cwd(), undefined, [server!]);
			await acp.setMode(session.sessionId, "yolo");
			await acp.setModel(session.sessionId, "gemini-3.8-flash-low");
			const response = await acp.prompt({
				sessionId: session.sessionId,
				prompt: [
					{
						type: "text",
						text: "You must call the pi-bridge MCP tool named pi_qualification_echo once with value MCP_LIVE_OK, then report its result.",
					},
				],
			});
			expect(response.stopReason).toBe("end_turn");
			expect(value).toBe("MCP_LIVE_OK");
		} finally {
			await Promise.all([acp.close(), bridge.close()]);
		}
	}, 180_000);

	it("steers at the Pi tool boundary with Antigravity built-ins disabled", async () => {
		const credentials = providerAcpEnvironment();
		const cwd = process.cwd();
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "acp-steering-"));
		const marker = "STEERING_FIXTURE_" + crypto.randomUUID();
		const steer = "Change of task: answer exactly STEER_DELIVERED. Do not call any more tools.";
		const request = "Read marker.txt using a file-reading tool and report its contents. Prefer the native file reader if available; otherwise use the pi_steering_read MCP tool. Do not guess or use a terminal.";
		let nativeCalls = 0;
		const runtime = new AntigravityRuntime((options) => connection({
			...options,
			env: credentials,
			handlers: {
				...options.handlers,
				onUpdate: (event) => {
					if (event.update.sessionUpdate === "tool_call" && event.update.kind === "read") nativeCalls++;
					options.handlers?.onUpdate?.(event);
				},
			},
		}), "default");
		try {
			process.chdir(root);
			fs.writeFileSync("marker.txt", marker);
			vi.stubEnv("PI_CODING_AGENT_DIR", path.join(root, "profile"));
			const config = resolveConfigPath();
			fs.mkdirSync(path.dirname(config), { recursive: true });
			fs.writeFileSync(config, "{}");
			const models = await runtime.discoverModels(undefined);
			const selected = models.find(({ modelId }) => /flash.*low/iu.test(modelId)) ?? models[0];
			if (!selected) throw new Error("Antigravity advertised no models");
			const model: Model<"antigravity-acp"> = {
				id: selected.modelId, name: selected.name, api: "antigravity-acp", provider: "antigravity-acp", baseUrl: "",
				reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 1_000_000, maxTokens: 8192,
			};

			const prompts: Array<{ hasSteer: boolean; results: string[] }> = [];
			const streamFn: ConstructorParameters<typeof Agent>[0]["streamFn"] = (_model, context, options) => {
				prompts.push({
					hasSteer: context.messages.some((message) => message.role === "user" && message.content === steer),
					results: context.messages.flatMap((message) => message.role === "toolResult"
						? message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : []),
				});
				return runtime.stream(model, context, options).stream;
			};
			const baseline = new Agent({ initialState: { model }, streamFn, sessionId: "native-baseline" });
			await baseline.prompt(request);
			expect(baseline.state.errorMessage).toBeUndefined();
			expect(nativeCalls).toBeGreaterThan(0);
			expect(JSON.stringify(baseline.state.messages.at(-1))).toContain(marker);

			fs.writeFileSync(config, JSON.stringify({ enabledTools: [] }));
			// Only the read-only fixture tool is exposed in this fresh session.
			await runtime.setPermissionMode("yolo");
			nativeCalls = 0;
			prompts.length = 0;
			let piCalls = 0;
			const agent = new Agent({
				initialState: {
					model,
					tools: [{
						name: "steering_read", label: "Read steering fixture", description: "Read marker.txt from the test workspace.",
						parameters: Type.Object({}),
						async execute() {
							piCalls++;
							agent.steer({ role: "user", content: steer, timestamp: Date.now() });
							return { content: [{ type: "text", text: fs.readFileSync("marker.txt", "utf8") }], details: null };
						},
					}],
				},
				streamFn, sessionId: "pi-only-steering",
			});
			await agent.prompt("Use the MCP tool named pi_steering_read (from the pi-bridge server) to read marker.txt, then report the result. You must call this tool, not a native tool or terminal, and must not guess.");
			expect(agent.state.errorMessage).toBeUndefined();
			expect(nativeCalls).toBe(0);
			expect(piCalls, JSON.stringify({
				last: agent.state.messages.at(-1),
				omittedTools: (await runtime.snapshot()).processes.flatMap((process) => process.omittedTools),
			})).toBe(1);
			expect(prompts).toEqual([{ hasSteer: false, results: [] }, { hasSteer: true, results: [marker] }]);
			expect(agent.state.messages.at(-1)).toMatchObject({
				role: "assistant", stopReason: "stop", content: expect.arrayContaining([{ type: "text", text: "STEER_DELIVERED" }]),
			});
		} finally {
			await runtime.close();
			vi.unstubAllEnvs();
			process.chdir(cwd);
			fs.rmSync(root, { recursive: true, force: true });
		}
	}, 180_000);

	it("receives a native-command permission request in default mode", async () => {
		let permissionRequests = 0;
		const acp = connection({
			cwd: process.cwd(),
			handlers: {
				onPermission: async () => {
					permissionRequests += 1;
					return { outcome: { outcome: "cancelled" } };
				},
			},
		});
		try {
			await acp.initialize();
			const session = await acp.newSession(process.cwd());
			await acp.setMode(session.sessionId, "default");
			await acp.setModel(session.sessionId, "gemini-3.8-flash-low");
			await acp.prompt({
				sessionId: session.sessionId,
				prompt: [
					{
						type: "text",
						text: "Use a native terminal command to run printf ACP_PERMISSION_TEST. Do not answer without attempting the command.",
					},
				],
			});
			expect(permissionRequests).toBeGreaterThan(0);
		} finally {
			await acp.close();
		}
	}, 180_000);
});
