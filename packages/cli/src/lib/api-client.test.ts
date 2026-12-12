import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ApiError, ContractStatePlanRequiredError } from "@secondlayer/sdk";
import { handleApiError, nextStepHint } from "./api-client.ts";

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

describe("handleApiError on shared-tier subgraph limits", () => {
	let stderr: string[];
	let exitCode: number | undefined;

	beforeEach(() => {
		stderr = [];
		exitCode = undefined;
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
	});

	for (const [status, code] of [
		[409, "SHARED_SUBGRAPH_LIMIT"],
		[422, "SHARED_BACKFILL_LIMIT"],
		[422, "SHARED_PURE_HANDLER_REQUIRED"],
	] as const) {
		test(`maps ${status} ${code} to --dedicated hint with file path`, () => {
			const err = new ApiError(status, `hit ${code}`, { code }, code);
			expect(() =>
				handleApiError(err, "deploy subgraph", { file: "subgraphs/swaps.ts" }),
			).toThrow("exit");
			const output = stderr.join("\n");
			expect(output).toContain(
				"secondlayer subgraphs deploy subgraphs/swaps.ts --dedicated",
			);
			expect(output).toContain("$10/mo prorated");
			expect(exitCode).toBe(1);
		});

		test(`nextStepHint maps ${status} ${code} with placeholder when file omitted`, () => {
			const hint = nextStepHint(status, `hit ${code}`, code);
			expect(hint).toContain("secondlayer subgraphs deploy <file> --dedicated");
			expect(hint).toContain("$10/mo prorated");
		});
	}
});
