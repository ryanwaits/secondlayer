import { describe, expect, test } from "bun:test";
import {
	evaluateBillingReconcile,
	evaluateContainers,
	evaluateDecoders,
	evaluateSupplyConservation,
	evaluateUnusedLargeIndexes,
	formatScorecard,
} from "./prod-smoke.ts";

describe("prod-smoke evaluators", () => {
	test("evaluateContainers expects 2 api replicas and Exited (0) migrate", () => {
		const ok = evaluateContainers([
			"secondlayer-api-94 Up 3 hours (healthy)",
			"secondlayer-api-95 Up 3 hours (healthy)",
			"secondlayer-migrate-1 Exited (0) 3 hours ago",
			"secondlayer-decoder-1 Up 3 hours (healthy)",
		]);
		expect(ok).toEqual({ ok: true, flags: [] });

		const bad = evaluateContainers([
			"secondlayer-api-94 Up 3 hours (healthy)",
			"secondlayer-migrate-1 Exited (1) 3 hours ago",
		]);
		expect(bad.ok).toBe(false);
		expect(bad.flags.length).toBe(2);
	});

	test("evaluateContainers accepts Exited (0) testnet migrate alongside core-server postgres and flags Exited (1)", () => {
		const ok = evaluateContainers([
			"secondlayer-api-94 Up 3 hours (healthy)",
			"secondlayer-api-95 Up 3 hours (healthy)",
			"core-server-postgres-1 Up 2 weeks (healthy)",
			"secondlayer-testnet-testnet-migrate-1 Exited (0) 13 days ago",
		]);
		expect(ok).toEqual({ ok: true, flags: [] });

		const bad = evaluateContainers([
			"secondlayer-api-94 Up 3 hours (healthy)",
			"secondlayer-api-95 Up 3 hours (healthy)",
			"core-server-postgres-1 Up 2 weeks (healthy)",
			"secondlayer-testnet-testnet-migrate-1 Exited (1) 13 days ago",
		]);
		expect(bad.ok).toBe(false);
		expect(bad.flags).toEqual([
			"secondlayer-testnet-testnet-migrate-1: Exited (1) 13 days ago",
		]);
	});

	test("evaluateDecoders distinguishes quiet chain from real stall and allows null settlement lag", () => {
		const quiet1 = [
			{
				decoder: "decode.ft_transfer.v1",
				status: "unhealthy",
				lag_seconds: 460,
				checkpoint_block_height: 100,
				tip_block_height: 102,
			},
			{ decoder: "settle.sbtc.v1", status: "healthy", lag_seconds: null },
		];
		const quiet2 = [
			{
				decoder: "decode.ft_transfer.v1",
				status: "unhealthy",
				lag_seconds: 505,
				checkpoint_block_height: 105,
				tip_block_height: 107,
			},
			{ decoder: "settle.sbtc.v1", status: "healthy", lag_seconds: null },
		];
		expect(evaluateDecoders(quiet1, quiet2)).toEqual({
			ok: true,
			flags: [],
			quietChain: true,
		});

		const stalled2 = [
			{
				decoder: "decode.ft_transfer.v1",
				status: "unhealthy",
				lag_seconds: 505,
				checkpoint_block_height: 100,
				tip_block_height: 110,
			},
		];
		expect(evaluateDecoders(quiet1, stalled2).ok).toBe(false);
	});

	test("evaluateSupplyConservation requires exact decoded_net == raw_net at pinned H", () => {
		expect(
			evaluateSupplyConservation({
				pinnedHeight: 9_000_000,
				chainAtTip: 1000n,
				decodedNetAtH: 950n,
				rawNetAtH: 950n,
			}),
		).toEqual({ ok: true, flags: [] });

		expect(
			evaluateSupplyConservation({
				pinnedHeight: 9_000_000,
				chainAtTip: 1000n,
				decodedNetAtH: 940n,
				rawNetAtH: 950n,
			}).ok,
		).toBe(false);
	});

	test("evaluateBillingReconcile accepts founder opening balance and flags unknown drift or gap rows", () => {
		expect(
			evaluateBillingReconcile({
				gapRows: 0,
				driftByAccountPrefix: { "005f2b11": 9_941_635 },
			}),
		).toEqual({ ok: true, flags: [] });

		expect(
			evaluateBillingReconcile({
				gapRows: 2,
				driftByAccountPrefix: { deadbeef: 100 },
			}).flags,
		).toHaveLength(2);
	});

	test("evaluateUnusedLargeIndexes ignores known baseline and sub-1GB indexes, flags new large unused indexes", () => {
		expect(
			evaluateUnusedLargeIndexes([
				{
					name: "events_recipient_height_idx",
					size: "6078 MB",
					bytes: 6_373_072_896,
				},
				{ name: "tiny_unused_idx", size: "128 MB", bytes: 134_217_728 },
			]),
		).toEqual({ ok: true, flags: [] });

		const bad = evaluateUnusedLargeIndexes([
			{ name: "events_dead_expr_idx", size: "4096 MB", bytes: 4_294_967_296 },
		]);
		expect(bad.ok).toBe(false);
		expect(bad.flags).toEqual([
			"unused large index: events_dead_expr_idx (4096 MB, 0 scans)",
		]);
	});

	test("formatScorecard prints explicit SKIP/N/A rows and flags", () => {
		const out = formatScorecard("2026-12-05", [
			{ phase: "Infra:", status: "pass", summary: "ok" },
			{ phase: "Conservation:", status: "na", summary: "no balance subgraphs" },
			{
				phase: "Billing:",
				status: "fail",
				summary: "gap_rows=1",
				flags: ["usage_ledger gap_rows=1"],
			},
		]);
		expect(out).toContain("Infra:         ✓ (ok)");
		expect(out).toContain("Conservation:  N/A (no balance subgraphs)");
		expect(out).toContain("usage_ledger gap_rows=1");
	});
});
