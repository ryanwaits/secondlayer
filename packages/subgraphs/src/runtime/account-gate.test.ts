import { describe, expect, test } from "bun:test";
import { AccountGate } from "./account-gate.ts";

function gateAt(start = 0) {
	let now = start;
	const gate = new AccountGate(() => now);
	return {
		gate,
		advance: (ms: number) => {
			now += ms;
		},
	};
}

describe("AccountGate", () => {
	test("an account at its in-flight cap waits while another account still goes", () => {
		const { gate } = gateAt();
		gate.setLimits({
			a: { held: false, inFlight: 2, perSecond: 100 },
			b: { held: false, inFlight: 2, perSecond: 100 },
		});
		expect(gate.admit("a").kind).toBe("go");
		expect(gate.admit("a").kind).toBe("go");
		expect(gate.admit("a").kind).toBe("full");
		expect(gate.admit("b").kind).toBe("go");

		gate.release("a");
		expect(gate.admit("a").kind).toBe("go");
	});

	test("an account past its per-second rate waits for the bucket, another does not", () => {
		const { gate, advance } = gateAt();
		gate.setLimits({
			a: { held: false, inFlight: 100, perSecond: 2 },
			b: { held: false, inFlight: 100, perSecond: 2 },
		});
		expect(gate.admit("a").kind).toBe("go");
		expect(gate.admit("a").kind).toBe("go");
		const waiting = gate.admit("a");
		expect(waiting).toEqual({ kind: "wait", ms: 500 });
		expect(gate.admit("b").kind).toBe("go");

		advance(500);
		expect(gate.admit("a").kind).toBe("go");
	});

	test("a held account is never admitted and an unknown one always is", () => {
		const { gate } = gateAt();
		gate.setLimits({ held: { held: true, inFlight: 10, perSecond: 50 } });
		expect(gate.isHeld("held")).toBe(true);
		expect(gate.admit("held").kind).toBe("held");
		expect(gate.isHeld("unknown")).toBe(false);
		expect(gate.admit("unknown").kind).toBe("go");
		expect(gate.inFlightFor("unknown")).toBe(1);
	});

	test("new limits replace the old ones, so a topped-up account is released", () => {
		const { gate } = gateAt();
		gate.setLimits({ a: { held: true, inFlight: 10, perSecond: 50 } });
		gate.setLimits({ a: { held: false, inFlight: 10, perSecond: 50 } });
		expect(gate.admit("a").kind).toBe("go");
	});
});
