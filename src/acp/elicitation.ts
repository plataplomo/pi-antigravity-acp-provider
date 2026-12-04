import type { CreateElicitationRequest, CreateElicitationResponse, ElicitationSchema } from "@agentclientprotocol/sdk/unstable";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Value } from "typebox/value";

export interface QuestionForm {
	message: string;
	schema: ElicitationSchema;
}

export const QUESTION_HISTORY_LIMIT = 8_192;

export function questionChoices(field: Record<string, unknown>): Array<{ value: string | boolean; label: string }> | undefined {
	if (field.type === "boolean") return [{ value: true, label: "Yes" }, { value: false, label: "No" }];
	if (Array.isArray(field.enum) && field.enum.every((value) => typeof value === "string")) {
		return field.enum.map((value) => ({ value, label: value }));
	}
	const variants = field.oneOf ?? field.anyOf;
	if (!Array.isArray(variants) || !variants.every((item) => item && typeof item.const === "string")) return undefined;
	return variants.map((item) => ({ value: String(item.const), label: String(item.title ?? item.const) }));
}

export function questionHistory(form: QuestionForm): string {
	// Record the prompts and choice labels for reconstructed sessions, not the full schema.
	let summary = form.message.slice(0, 1024);
	for (const [name, schema] of Object.entries(form.schema.properties ?? {}).slice(0, 32)) {
		if (!schema || typeof schema !== "object") continue;
		const field = schema as Record<string, unknown>;
		const options = field.type === "array" ? field.items as Record<string, unknown> | undefined : field;
		const choices = options && questionChoices(options);
		summary += `\n${name.slice(0, 128)}: ${String(field.title ?? name).slice(0, 256)}`;
		if (typeof field.description === "string") summary += ` — ${field.description.slice(0, 512)}`;
		if (choices) {
			for (const { value, label } of choices.slice(0, 32)) {
				summary += `\n  ${JSON.stringify(typeof value === "string" ? value.slice(0, 128) : value)}: ${label.slice(0, 256)}`;
				if (summary.length >= QUESTION_HISTORY_LIMIT) break;
			}
		}
		if (summary.length >= QUESTION_HISTORY_LIMIT) break;
	}
	return summary.slice(0, QUESTION_HISTORY_LIMIT);
}

export function elicitationForm(request: CreateElicitationRequest): QuestionForm | undefined {
	if (request.mode !== "form" || !("requestedSchema" in request)) return undefined;
	const schema = request.requestedSchema as ElicitationSchema;
	if (!schema || typeof schema !== "object" || !schema.properties || typeof request.message !== "string") return undefined;
	return { message: request.message, schema: { ...schema, type: "object" } };
}

export function elicitationResult(form: QuestionForm, result: CallToolResult): CreateElicitationResponse {
	if (result.isError) return { action: "cancel" };
	try {
		const text = result.content.find((block) => block.type === "text");
		if (text?.type !== "text") return { action: "cancel" };
		const response = JSON.parse(text.text) as CreateElicitationResponse;
		if (response.action === "decline" || response.action === "cancel") return { action: response.action };
		if (response.action === "accept" && Value.Check(form.schema, response.content)) {
			return { action: "accept", content: response.content };
		}
	} catch {
		// A blocked, malformed or stale Pi result must release the pending question.
	}
	return { action: "cancel" };
}
