import { renderEmail, sendEmail } from "@secondlayer/shared/email";
import { isDevMode } from "../lib/dev-mode.ts";

export async function sendMagicLink(
	email: string,
	token: string,
	code: string,
): Promise<void> {
	if (isDevMode()) {
		console.log(`\n[DEV] Magic link token for ${email}: ${token}`);
		console.log(`[DEV] Code: ${code}\n`);
		return;
	}

	const webUrl = process.env.WEB_URL ?? "https://secondlayer.tools";
	const verifyUrl = `${webUrl}/auth/verify?token=${token}`;

	const { html, text } = renderEmail({
		heading: "Your sign-in code",
		preheader: "Expires in 15 minutes.",
		paragraphs: [
			"Enter this code where you started signing in, or use the button.",
		],
		code,
		status: { tone: "neutral", text: "Expires in 15 minutes" },
		cta: { label: "Sign in to secondlayer", url: verifyUrl },
		footnote:
			"Didn't ask to sign in? Ignore this email. Nobody gets in without this code or link.",
	});

	await sendEmail({
		to: email,
		subject: `${code} is your secondlayer sign-in code`,
		html,
		text,
	});
}

export function formatUtcMinute(date: Date): string {
	return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export async function sendSentinelConsentEmail(
	email: string,
	token: string,
	requestedAt: Date,
): Promise<void> {
	const webUrl = process.env.WEB_URL ?? "https://secondlayer.tools";
	const reviewUrl = `${webUrl}/sentinel/consent?token=${token}`;

	if (isDevMode()) {
		console.log(`\n[DEV] Sentinel consent link for ${email}: ${reviewUrl}\n`);
		return;
	}

	const heading = "Allow Sentinel to use your secondlayer account";
	const { html, text } = renderEmail({
		heading,
		preheader: "Expires in 1 hour.",
		paragraphs: [
			`Sentinel asked to use this account at ${formatUtcMinute(requestedAt)}.`,
			"If you allow it, Sentinel can create keys on this account and read with them, billed to your balance.",
		],
		status: { tone: "neutral", text: "Expires in 1 hour" },
		cta: { label: "Review the request", url: reviewUrl },
		footnote: "Didn't sign in to Sentinel? Ignore this email. Nothing changes.",
	});

	await sendEmail({ to: email, subject: heading, html, text });
}
