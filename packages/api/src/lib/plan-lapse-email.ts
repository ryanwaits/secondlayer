import { renderEmail } from "@secondlayer/shared/email";
import { PRICING_URL } from "../billing/contract-state-plan.ts";

export interface PlanLapseEmailInput {
	paused: { id: string; name: string }[];
	stopped: string[];
}

function countOf(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

export function buildPlanLapseEmail({ paused, stopped }: PlanLapseEmailInput): {
	subject: string;
	html: string;
	text: string;
} {
	const parts = [
		...(paused.length > 0
			? [`paused ${countOf(paused.length, "webhook", "webhooks")}`]
			: []),
		...(stopped.length > 0
			? [`stopped ${countOf(stopped.length, "subgraph", "subgraphs")}`]
			: []),
	];
	const what = parts.join(" and ");
	const { html, text } = renderEmail({
		heading: "Your Contract state plan ended",
		preheader: `We ${what} that read contract state.`,
		paragraphs: [
			`Your Contract state plan ended, so we ${what} that read contract state. Everything else keeps running.`,
			"Nothing restarts on its own. Resubscribe, then resume each webhook and redeploy each subgraph.",
		],
		facts: [
			...paused.map((w) => ({ label: w.name, value: "Webhook · paused" })),
			...stopped.map((name) => ({ label: name, value: "Subgraph · stopped" })),
		],
		figure: "contract state",
		status: { tone: "neutral", text: "Plan ended" },
		cta: { label: "See plans", url: PRICING_URL },
		footnote: "One email each time the plan ends.",
	});
	return { subject: "Your Contract state plan ended", html, text };
}
