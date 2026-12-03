import { describe, expect, test } from "bun:test";
import {
	MCP_PROOF_TTL_SECONDS,
	signMcpProof,
	verifyMcpProof,
} from "./mcp-proof.ts";

const ENV = { WORKLOAD_HOST_KEY: "proof-test-host-key" } as NodeJS.ProcessEnv;
const TOKEN_A = "oat-sl_token-a";
const TOKEN_B = "oat-sl_token-b";
const NOW = 1_800_000_000;

const sign = (token: string, at: number): string => {
	const proof = signMcpProof(token, at, ENV);
	if (!proof) throw new Error("expected a proof");
	return proof;
};

describe("MCP proof", () => {
	test("a fresh proof for the same token verifies", () => {
		expect(verifyMcpProof(TOKEN_A, sign(TOKEN_A, NOW), NOW, ENV)).toBe(true);
		expect(
			verifyMcpProof(
				TOKEN_A,
				sign(TOKEN_A, NOW),
				NOW + MCP_PROOF_TTL_SECONDS,
				ENV,
			),
		).toBe(true);
	});

	test("a proof older than the TTL is refused", () => {
		expect(
			verifyMcpProof(
				TOKEN_A,
				sign(TOKEN_A, NOW),
				NOW + MCP_PROOF_TTL_SECONDS + 1,
				ENV,
			),
		).toBe(false);
	});

	test("a future-dated proof is refused", () => {
		expect(verifyMcpProof(TOKEN_A, sign(TOKEN_A, NOW + 1), NOW, ENV)).toBe(
			false,
		);
		expect(verifyMcpProof(TOKEN_A, sign(TOKEN_A, NOW + 3600), NOW, ENV)).toBe(
			false,
		);
	});

	test("a tampered MAC or timestamp is refused", () => {
		const proof = sign(TOKEN_A, NOW);
		const [ts, mac] = proof.split(".") as [string, string];
		const flipped = `${mac.slice(0, -1)}${mac.endsWith("0") ? "1" : "0"}`;
		expect(verifyMcpProof(TOKEN_A, `${ts}.${flipped}`, NOW, ENV)).toBe(false);
		expect(verifyMcpProof(TOKEN_A, `${Number(ts) - 1}.${mac}`, NOW, ENV)).toBe(
			false,
		);
		expect(
			verifyMcpProof(TOKEN_A, `${ts}.${mac.toUpperCase()}`, NOW, ENV),
		).toBe(false);
	});

	test("a proof for one token is refused with another", () => {
		expect(verifyMcpProof(TOKEN_B, sign(TOKEN_A, NOW), NOW, ENV)).toBe(false);
	});

	test("a proof signed with another host key is refused", () => {
		const other = signMcpProof(TOKEN_A, NOW, {
			WORKLOAD_HOST_KEY: "another-host-key",
		} as NodeJS.ProcessEnv);
		expect(verifyMcpProof(TOKEN_A, other, NOW, ENV)).toBe(false);
	});

	test("malformed or missing proofs are refused", () => {
		for (const proof of [
			undefined,
			null,
			42,
			"",
			"abc",
			`${NOW}.`,
			`${NOW}.zz`,
			`-1.${"0".repeat(64)}`,
			`${NOW}.${"0".repeat(63)}`,
		]) {
			expect(verifyMcpProof(TOKEN_A, proof, NOW, ENV), String(proof)).toBe(
				false,
			);
		}
	});

	test("without a host key nothing is signed or verified", () => {
		const unset = {} as NodeJS.ProcessEnv;
		expect(signMcpProof(TOKEN_A, NOW, unset)).toBeNull();
		expect(verifyMcpProof(TOKEN_A, sign(TOKEN_A, NOW), NOW, unset)).toBe(false);
	});

	test("the proof carries no part of the token", () => {
		const proof = sign(TOKEN_A, NOW);
		expect(proof).not.toContain("token-a");
		expect(proof).toMatch(/^\d+\.[0-9a-f]{64}$/);
	});
});
