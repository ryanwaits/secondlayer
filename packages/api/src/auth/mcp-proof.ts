import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const MCP_PROOF_HEADER = "x-secondlayer-mcp-proof";
export const MCP_PROOF_TTL_SECONDS = 60;

const PROOF_PATTERN = /^(\d{1,12})\.([0-9a-f]{64})$/;

const proofKey = (env: NodeJS.ProcessEnv): string | null =>
	env.WORKLOAD_HOST_KEY?.trim() || null;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

function proofMac(key: string, token: string, timestamp: number): Buffer {
	const tokenHash = createHash("sha256").update(token).digest("hex");
	return createHmac("sha256", key)
		.update(`mcp-proof:v1:${tokenHash}:${timestamp}`)
		.digest();
}

export function signMcpProof(
	token: string,
	now: number = nowSeconds(),
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	const key = proofKey(env);
	if (!key) return null;
	return `${now}.${proofMac(key, token, now).toString("hex")}`;
}

export function verifyMcpProof(
	token: string,
	proof: unknown,
	now: number = nowSeconds(),
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const key = proofKey(env);
	if (!key || typeof proof !== "string") return false;
	const match = PROOF_PATTERN.exec(proof);
	if (!match) return false;
	const timestamp = Number(match[1]);
	const age = now - timestamp;
	if (age < 0 || age > MCP_PROOF_TTL_SECONDS) return false;
	return timingSafeEqual(
		Buffer.from(match[2] ?? "", "hex"),
		proofMac(key, token, timestamp),
	);
}
