import type { InferredTopicSchema } from "@secondlayer/subgraphs";

export const ACTION_PRINT_TOPIC = "print";

export interface PrintSourceSelector {
	topic?: string;
	where?: Readonly<Record<string, string | readonly string[]>>;
}

export function isActionGroup(topic: InferredTopicSchema): boolean {
	return topic.discriminant === "action";
}

export function topicsForPrintSource(
	topics: InferredTopicSchema[],
	selector: PrintSourceSelector,
): InferredTopicSchema[] {
	if (selector.topic) {
		return topics.filter(
			(t) => !isActionGroup(t) && t.topic === selector.topic,
		);
	}
	const action = selector.where?.action;
	if (action !== undefined) {
		const wanted = typeof action === "string" ? [action] : action;
		return topics.filter((t) => isActionGroup(t) && wanted.includes(t.topic));
	}
	return topics;
}
