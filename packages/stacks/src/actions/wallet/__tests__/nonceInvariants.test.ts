import { describe, expect, it } from "bun:test";
import { privateKeyToAccount } from "../../../accounts/privateKeyToAccount.ts";
import { mainnet } from "../../../chains/definitions.ts";
import { createWalletClient } from "../../../clients/createWalletClient.ts";
import type { Client } from "../../../clients/types.ts";
import { buildTokenTransfer } from "../../../transactions/build.ts";
import { custom } from "../../../transports/custom.ts";
import {
	type NonceManagerSource,
	createNonceManager,
	reconcileNonce,
	startNonceReconciler,
} from "../nonceManager.ts";
import { hiroNonceSource } from "../nonceSources.ts";
import { sponsorTransaction } from "../sponsorTransaction.ts";

const client = { chain: { id: 1 } } as unknown as Client;
const ADDRESS = "SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR";

describe("reconcileNonce", () => {
	it("keeps a nonce allocated while the source read was in flight", async () => {
		const manager = createNonceManager({
			source: { get: async () => 5n },
		});
		await manager.consume({ client, address: ADDRESS });

		const release: { resolve: (value: bigint) => void } = {
			resolve: () => undefined,
		};
		const slowSource: NonceManagerSource = {
			get: () =>
				new Promise<bigint>((resolve) => {
					release.resolve = resolve;
				}),
		};
		const pending = reconcileNonce(manager, {
			client,
			address: ADDRESS,
			source: slowSource,
		});
		await new Promise((r) => setTimeout(r, 0));
		expect(await manager.consume({ client, address: ADDRESS })).toBe(6n);
		release.resolve(9n);

		const result = await pending;
		expect(result.reset).toBe(false);
		expect(await manager.peek({ client, address: ADDRESS })).toBe(7n);
		expect(await manager.consume({ client, address: ADDRESS })).toBe(7n);
	});

	it("still heals drift when the counter did not move", async () => {
		const manager = createNonceManager({ source: { get: async () => 5n } });
		await manager.consume({ client, address: ADDRESS });
		await manager.consume({ client, address: ADDRESS });
		const result = await reconcileNonce(manager, {
			client,
			address: ADDRESS,
			source: { get: async () => 5n },
		});
		expect(result.reset).toBe(true);
		expect(await manager.peek({ client, address: ADDRESS })).toBeUndefined();
	});
});

describe("startNonceReconciler", () => {
	it("stops reconciling remaining addresses once stopped", async () => {
		const manager = createNonceManager({ source: { get: async () => 1n } });
		const seen: string[] = [];
		let handle: { stop: () => void } = { stop: () => undefined };
		handle = startNonceReconciler(manager, {
			client,
			addresses: ["SPA", "SPB", "SPC"],
			intervalMs: 5,
			source: {
				get: async ({ address }) => {
					seen.push(address);
					handle.stop();
					return 1n;
				},
			},
		});
		await new Promise((r) => setTimeout(r, 30));
		expect(seen).toEqual(["SPA"]);
	});

	it("does not start a second sweep while one is in flight", async () => {
		const manager = createNonceManager({ source: { get: async () => 1n } });
		let active = 0;
		let maxActive = 0;
		const handle = startNonceReconciler(manager, {
			client,
			addresses: ["SPA"],
			intervalMs: 2,
			source: {
				get: async () => {
					active++;
					maxActive = Math.max(maxActive, active);
					await new Promise((r) => setTimeout(r, 15));
					active--;
					return 1n;
				},
			},
		});
		await new Promise((r) => setTimeout(r, 40));
		handle.stop();
		expect(maxActive).toBe(1);
	});
});

describe("hiroNonceSource", () => {
	const sourceFor = (body: unknown, urls: string[] = []) =>
		hiroNonceSource({
			baseUrl: "https://hiro.test",
			fetchImpl: (async (input: string | URL) => {
				urls.push(input.toString());
				return new Response(JSON.stringify(body), { status: 200 });
			}) as typeof fetch,
		});

	it("ignores detected gaps at or below the last executed nonce", async () => {
		const source = sourceFor({
			last_executed_tx_nonce: 10,
			possible_next_nonce: 14,
			detected_missing_nonces: [3, 12],
		});
		expect(await source.get({ client, address: ADDRESS })).toBe(12n);
	});

	it("falls back to possible_next_nonce when every gap is already confirmed", async () => {
		const source = sourceFor({
			last_executed_tx_nonce: 10,
			possible_next_nonce: 14,
			detected_missing_nonces: [3],
		});
		expect(await source.get({ client, address: ADDRESS })).toBe(14n);
	});

	it("rejects a possible_next_nonce that is not a non-negative integer", async () => {
		for (const bad of [-1, 1.5]) {
			const source = sourceFor({ possible_next_nonce: bad });
			await expect(source.get({ client, address: ADDRESS })).rejects.toThrow(
				"possible_next_nonce",
			);
		}
	});

	it("percent-encodes the address path segment", async () => {
		const urls: string[] = [];
		const source = sourceFor({ possible_next_nonce: 1 }, urls);
		await source.get({ client, address: "SP/../x?y" });
		expect(urls[0]).toBe(
			"https://hiro.test/extended/v1/address/SP%2F..%2Fx%3Fy/nonces",
		);
	});
});

describe("sponsorTransaction", () => {
	it("hands the managed nonce back when signing fails", async () => {
		const real = privateKeyToAccount(
			"753b7cc01a1a2e86221266a154af739463fce51219d97e4f856cd7200c3bd2a601",
		);
		const failing = {
			...real,
			sign: async () => {
				throw new Error("signer offline");
			},
		};
		const manager = createNonceManager();
		const sponsorClient = createWalletClient({
			chain: mainnet,
			account: failing as unknown as typeof real,
			transport: custom({
				request: async (path: string) => {
					if (path.includes("/v2/accounts/")) {
						return { nonce: 4, balance: "0x0" };
					}
					throw new Error(`unexpected path ${path}`);
				},
			}),
			nonceManager: manager,
		});
		const transaction = buildTokenTransfer({
			recipient: ADDRESS,
			amount: 1000n,
			fee: 200n,
			nonce: 0n,
			publicKey: real.publicKey,
			sponsored: true,
		});

		await expect(
			sponsorTransaction(sponsorClient, { transaction, fee: 100n }),
		).rejects.toThrow("signer offline");
		expect(
			await manager.peek({ client: sponsorClient, address: real.address }),
		).toBe(4n);
	});
});
