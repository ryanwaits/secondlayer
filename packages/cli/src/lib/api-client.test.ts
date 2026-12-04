import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ContractStatePlanRequiredError } from "@secondlayer/sdk";
import { handleApiError } from "./api-client.ts";

const UPGRADE_URL = "https://www.secondlayer.tools/pricing#plans";

describe("handleApiError on a Contract state plan refusal", () => {
	let stdout: string[];
	let stderr: string[];
	let exitCode: number | undefined;

	beforeEach(() => {
		stdout = [];
		stderr = [];
		exitCode = undefined;
		spyOn(process.stdout, "write").mockImplementation((chunk) => {
			stdout.push(String(chunk));
			return true;
		});
		spyOn(console, "error").mockImplementation((...args) => {
			stderr.push(args.join(" "));
		});
		spyOn(process, "exit").mockImplementation(((code?: number) => {
			exitCode = code;
			throw new Error("exit");
		}) as never);
	});

	afterEach(() => {
		spyOn(process, "exit").mockRestore();
		spyOn(console, "error").mockRestore();
		spyOn(process.stdout, "write").mockRestore();
	});

	const refusal = () =>
		new ContractStatePlanRequiredError(
			`Contract state webhooks and subgraphs need the Contract state plan: ${UPGRADE_URL}`,
			UPGRADE_URL,
		);

	test("names the plan, the upgrade url and what stays open", () => {
		expect(() => handleApiError(refusal(), "create webhook")).toThrow("exit");
		const output = stderr.join("\n");
		expect(output).toContain("need the Contract state plan");
		expect(output).toContain(UPGRADE_URL);
		expect(output).toContain("webhooks simulate");
		expect(exitCode).toBe(1);
	});

	test("--json prints the refusal body as is", () => {
		expect(() =>
			handleApiError(refusal(), "create webhook", { json: true }),
		).toThrow("exit");
		expect(JSON.parse(stdout.join(""))).toEqual({
			error: "contract_state_plan_required",
			message: `Contract state webhooks and subgraphs need the Contract state plan: ${UPGRADE_URL}`,
			upgrade_url: UPGRADE_URL,
		});
		expect(exitCode).toBe(1);
	});
});
