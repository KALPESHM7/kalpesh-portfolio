// Markdown → safe HTML for article pages (and the admin preview).
//
// The article text comes from an LLM, so treat it as untrusted: raw HTML in the
// markdown is shown as text (never rendered), and links/images may only point to
// http(s) addresses. Used by the browser too, so no Node-only imports here.

import { Marked, type Tokens } from "marked";

const escapeHtml = (text: string) =>
	text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const safeUrl = (href: string) => {
	try {
		const url = new URL(href);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
	} catch {
		return href.startsWith("/") && !href.startsWith("//") ? href : null; // same-site links
	}
};

const marked = new Marked({
	gfm: true,
	renderer: {
		html({ text }: Tokens.HTML | Tokens.Tag) {
			return escapeHtml(text);
		},
		link({ href, title, tokens }: Tokens.Link) {
			const text = this.parser.parseInline(tokens);
			const url = safeUrl(href);
			if (!url) return text;
			const external = /^https?:/.test(url);
			return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ""}${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${text}</a>`;
		},
		image({ href, title, text }: Tokens.Image) {
			const url = safeUrl(href);
			if (!url) return escapeHtml(text);
			return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy" />`;
		},
	},
});

export function renderMarkdown(markdown: string): string {
	return marked.parse(markdown, { async: false }) as string;
}

// "What is MCP? A Beginner's Guide" → "what-is-mcp-a-beginners-guide"
export function slugify(text: string): string {
	return (
		text
			.toLowerCase()
			.normalize("NFKD")
			.replace(/[\u0300-\u036f]/g, "")
			.replace(/['’]/g, "")
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 70)
			.replace(/-+$/, "") || "article"
	);
}

// Markdown with fenced code blocks removed (for heading checks).
export function withoutCode(markdown: string): string {
	return markdown.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");
}

export function wordCount(markdown: string): number {
	return (markdown.replace(/[#>*_`\-[\]()]/g, " ").match(/\S+/g) ?? []).length;
}

// First paragraph as plain text, for meta descriptions and cards.
export function excerpt(markdown: string, max = 180): string {
	const paragraph =
		markdown
			.split(/\n\s*\n/)
			.map((p) => p.trim())
			.find((p) => p && !p.startsWith("#") && !p.startsWith("```") && !p.startsWith("-") && !p.startsWith("!")) ?? "";
	const text = paragraph.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`>]/g, "").replace(/\s+/g, " ").trim();
	return text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : text;
}
