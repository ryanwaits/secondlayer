import { GITHUB_URL } from "./site";

const SITE_URL = "https://www.secondlayer.tools";

export const ORGANIZATION = {
	"@context": "https://schema.org",
	"@type": "Organization",
	name: "secondlayer",
	url: SITE_URL,
	logo: `${SITE_URL}/logo-light.svg`,
	description:
		"secondlayer: a Stacks indexer. Decoded Stacks and Bitcoin Runes data from genesis, hosted webhooks, and tools to index your own app (Index API, Streams, Subgraphs, Webhooks), checkable against Bitcoin. Hosted or self-hosted.",
	sameAs: [GITHUB_URL, "https://www.npmjs.com/org/secondlayer"],
	contactPoint: {
		"@type": "ContactPoint",
		contactType: "customer support",
		url: `${SITE_URL}/contact`,
		availableLanguage: "en",
	},
};

export const WEBSITE = {
	"@context": "https://schema.org",
	"@type": "WebSite",
	name: "secondlayer",
	url: SITE_URL,
};
