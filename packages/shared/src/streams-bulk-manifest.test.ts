import { describe, expect, test } from "bun:test";
import { generateEd25519KeyPair } from "./crypto/ed25519.ts";
import {
	signStreamsBulkManifest,
	verifyStreamsBulkManifestSignature,
} from "./streams-bulk-manifest.ts";

const { privateKeyPem, publicKeyPem } = generateEd25519KeyPair();
const manifest = { network: "mainnet", files: [{ path: "a", sha256: "b" }] };

describe("streams bulk manifest signatures", () => {
	test("signs and verifies without emitting signature_algorithm", () => {
		const signed = signStreamsBulkManifest(manifest, privateKeyPem);
		expect(Object.keys(signed).sort()).toEqual([
			"files",
			"key_id",
			"network",
			"signature",
		]);
		expect(verifyStreamsBulkManifestSignature(signed, publicKeyPem)).toBe(true);
	});

	test("accepts an explicit ed25519 signature_algorithm", () => {
		const signed = signStreamsBulkManifest(manifest, privateKeyPem);
		expect(
			verifyStreamsBulkManifestSignature(
				{ ...signed, signature_algorithm: "ed25519" },
				publicKeyPem,
			),
		).toBe(true);
	});

	test("rejects an unsupported signature_algorithm", () => {
		const signed = signStreamsBulkManifest(manifest, privateKeyPem);
		expect(
			verifyStreamsBulkManifestSignature(
				{ ...signed, signature_algorithm: "ml-dsa-44" },
				publicKeyPem,
			),
		).toBe(false);
	});

	test("re-signing strips signature_algorithm and stays valid", () => {
		const first = signStreamsBulkManifest(manifest, privateKeyPem);
		const resigned = signStreamsBulkManifest(
			{ ...first, signature_algorithm: "ed25519" },
			privateKeyPem,
		);
		expect("signature_algorithm" in resigned).toBe(false);
		expect(resigned.signature).toBe(first.signature);
		expect(verifyStreamsBulkManifestSignature(resigned, publicKeyPem)).toBe(
			true,
		);
	});
});
