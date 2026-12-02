type Scope = Element[];

const SECTION_START = ".section-heading-wrap";

function scopeOf(el: Element): Scope {
	const steps = el.closest("[data-steps]");
	if (steps) return [steps];
	const own = el.closest("[data-scope]");
	if (own) return [own];
	const article = el.closest(".docs-article, .writing-article");
	if (!article) return [document.body];
	if (article.classList.contains("writing-article")) return [article];
	let top: Element = el;
	while (top.parentElement && top.parentElement !== article)
		top = top.parentElement;
	let start: Element = top;
	while (!start.matches(SECTION_START) && start.previousElementSibling)
		start = start.previousElementSibling;
	const out: Element[] = [];
	for (let n: Element | null = start; n; n = n.nextElementSibling) {
		if (n !== start && n.matches(SECTION_START)) break;
		out.push(n);
	}
	return out;
}

const find = (scope: Scope, selector: string): HTMLElement[] =>
	scope.flatMap((root) => [
		...(root.matches(selector) ? [root as HTMLElement] : []),
		...root.querySelectorAll<HTMLElement>(selector),
	]);

const hasName = (el: Element, attr: string, name: string) =>
	(el.getAttribute(attr) ?? "").split(" ").includes(name);

function light(scope: Scope, name: string, on: boolean) {
	for (const el of find(scope, ".ref"))
		if (hasName(el, "data-ref", name)) el.classList.toggle("lit", on);
	for (const el of find(scope, ".row[data-refs]"))
		if (hasName(el, "data-refs", name)) el.classList.toggle("lit", on);
	for (const el of find(scope, ".mention"))
		if (el.dataset.hover === name) el.classList.toggle("lit", on);
}

const holds = (row: Element, name: string) =>
	hasName(row, "data-refs", name) ||
	[...row.querySelectorAll(".ref")].some((e) => hasName(e, "data-ref", name));

function focusRef(scope: Scope, name: string | null) {
	for (const cb of find(scope, ".cb")) {
		const rows = [...cb.querySelectorAll<HTMLElement>(".row")];
		const hit = rows.map((row) => name !== null && holds(row, name));
		const any = hit.some(Boolean);
		rows.forEach((row, i) => {
			row.classList.toggle("rdim", any && !hit[i]);
		});
	}
}

const touchOnly = () => matchMedia("(hover: none)").matches;

function onMention(event: Event, on: boolean) {
	const from = event.target instanceof Element ? event.target : null;
	const mention = from?.closest<HTMLElement>(".mention");
	const to = (event as MouseEvent).relatedTarget;
	// On touch the emulated hover and the focus a tap gives would fight the toggle below.
	if (!mention || touchOnly() || (to instanceof Node && mention.contains(to)))
		return;
	light(scopeOf(mention), mention.dataset.hover ?? "", on);
}

function onClick(event: MouseEvent) {
	if (!(event.target instanceof Element)) return;
	const mention = event.target.closest<HTMLElement>(".mention");
	if (mention && touchOnly()) {
		light(
			scopeOf(mention),
			mention.dataset.hover ?? "",
			!mention.classList.contains("lit"),
		);
		return;
	}
	const step = event.target.closest<HTMLElement>(".cs-step");
	if (step && !event.target.closest("a, button")) {
		jumpTo(step);
		return;
	}
	const chip = event.target.closest<HTMLElement>("[data-choose]");
	if (chip) {
		choose(chip);
		return;
	}
	const flink = event.target.closest<HTMLElement>(".flink");
	if (flink) {
		const scope = scopeOf(flink);
		const on = flink.getAttribute("aria-pressed") !== "true";
		for (const other of find(scope, ".flink"))
			other.setAttribute("aria-pressed", String(other === flink && on));
		focusRef(scope, on ? (flink.dataset.focus ?? null) : null);
	}
}

function setUpPickers() {
	for (const picker of document.querySelectorAll<HTMLElement>(
		"[data-picker]:not([data-ready])",
	)) {
		picker.dataset.ready = "";
		const name = picker.dataset.picker ?? "";
		const declaring = find(
			scopeOf(picker),
			`[data-pick="${name}"][data-opts]`,
		)[0];
		if (!declaring) continue;
		const now = declaring.textContent ?? "";
		const options = (declaring.dataset.opts ?? "").split("|");
		const block = picker.closest(".docs-article")
			? declaring.closest<HTMLElement>(".cb")
			: null;
		if (block) {
			barOf(block).prepend(pickMenu(name, options, now));
			picker.hidden = true;
			continue;
		}
		picker.replaceChildren();
		for (const option of options) {
			const chip = document.createElement("button");
			chip.type = "button";
			chip.dataset.choose = name;
			chip.textContent = option;
			chip.setAttribute("aria-pressed", String(option === now));
			picker.append(chip);
		}
	}
}

function barOf(block: HTMLElement): HTMLElement {
	const bar = block.querySelector<HTMLElement>(":scope > .cb-bar");
	if (bar) return bar;
	const made = document.createElement("div");
	made.className = "cb-bar";
	const right = document.createElement("span");
	right.className = "r";
	const copy = block.querySelector(":scope > .copy");
	if (copy) right.append(copy);
	made.append(right);
	block.classList.remove("bare");
	block.prepend(made);
	return made;
}

function pickMenu(name: string, options: string[], now: string) {
	const label = document.createElement("label");
	label.className = "pblock-pick";
	const select = document.createElement("select");
	select.setAttribute("aria-label", name);
	select.dataset.chooseMenu = name;
	for (const option of options) select.add(new Option(option, option));
	select.value = now;
	label.append(select);
	return label;
}

function choose(chip: HTMLElement) {
	setPick(chip, chip.dataset.choose ?? "", chip.textContent ?? "");
}

function setPick(from: HTMLElement, name: string, value: string) {
	const scope = scopeOf(from);
	for (const el of find(scope, `[data-pick="${name}"]`)) el.textContent = value;
	for (const other of find(scope, "[data-choose]"))
		if (other.dataset.choose === name)
			other.setAttribute("aria-pressed", String(other.textContent === value));
	for (const menu of find(scope, "select[data-choose-menu]"))
		if (menu.dataset.chooseMenu === name && menu instanceof HTMLSelectElement)
			menu.value = value;
}

function stepTo(container: HTMLElement, name: string) {
	const scope = [container];
	for (const step of find(scope, ".cs-step")) {
		const on = step.dataset.step === name;
		step.classList.toggle("on", on);
		if (on) step.setAttribute("aria-current", "step");
		else step.removeAttribute("aria-current");
	}
	for (const el of find(scope, ".ref.lit, .row.lit, .mention.lit"))
		el.classList.remove("lit");
	focusRef(scope, name);
	light(scope, name, true);
}

function setUpSteps() {
	for (const container of document.querySelectorAll<HTMLElement>(
		"[data-steps]:not([data-ready])",
	)) {
		container.dataset.ready = "";
		for (const step of container.querySelectorAll<HTMLElement>(".cs-step"))
			step.tabIndex = 0;
		const first = container.querySelector<HTMLElement>(".cs-step");
		if (first) stepTo(container, first.dataset.step ?? "");
		if (!("IntersectionObserver" in window)) continue;
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries)
					if (entry.isIntersecting && entry.target instanceof HTMLElement)
						stepTo(container, entry.target.dataset.step ?? "");
			},
			{ rootMargin: "-45% 0px -50% 0px" },
		);
		for (const step of container.querySelectorAll(".cs-step"))
			observer.observe(step);
	}
}

function jumpTo(step: HTMLElement) {
	const container = step.closest<HTMLElement>("[data-steps]");
	if (!container) return;
	stepTo(container, step.dataset.step ?? "");
	step.scrollIntoView({
		block: "center",
		behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
			? "auto"
			: "smooth",
	});
}

function onKey(event: KeyboardEvent) {
	const step = (event.target as Element).closest<HTMLElement>(".cs-step");
	if (step && event.target === step && [" ", "Enter"].includes(event.key)) {
		event.preventDefault();
		jumpTo(step);
	}
}

let listening = false;

export function mountScope() {
	setUpPickers();
	setUpSteps();
	if (listening) return;
	listening = true;
	document.addEventListener("keydown", onKey);
	document.addEventListener("mouseover", (e) => onMention(e, true));
	document.addEventListener("mouseout", (e) => onMention(e, false));
	document.addEventListener("focusin", (e) => onMention(e, true));
	document.addEventListener("focusout", (e) => onMention(e, false));
	document.addEventListener("click", onClick);
	document.addEventListener("change", (event) => {
		const menu = event.target;
		if (menu instanceof HTMLSelectElement && menu.dataset.chooseMenu)
			setPick(menu, menu.dataset.chooseMenu, menu.value);
	});
}

export { find, focusRef, hasName, light, scopeOf };
export type { Scope };
