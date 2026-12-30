// Shared by the browser and the server. Never import secrets here.

export const LOG_TYPES = ["single", "daily", "weekly", "monthly"] as const;
export type LogType = (typeof LOG_TYPES)[number];

export const LOG_TYPE_LABELS: Record<LogType, string> = {
	single: "Single",
	daily: "Daily",
	weekly: "Weekly recap",
	monthly: "Monthly recap",
};

export const RECAP_TYPES: LogType[] = ["weekly", "monthly"];

// The 5 takeaways, in order. Every entry has exactly one answer per label.
export const TAKEAWAY_LABELS = [
	"Core Concept",
	"Real-World Example",
	"Key Difference vs. Similar Topic",
	"How It Works / Evaluation",
	"Trade-offs / Production Priorities",
] as const;

// "Today" is decided in this timezone, so an entry written late at night
// in India is not rejected as a future date by a server running in UTC.
export const SITE_TIMEZONE = "Asia/Kolkata";

export const LIMITS = {
	title: 200,
	source: 2000,
	takeaway: 600,
	term: 80,
	meaning: 400,
	notes: 4000,
	tags: 8,
	tag: 30,
	terms: 10,
	imageBytes: 4 * 1024 * 1024, // Vercel functions accept ~4.5 MB per request
};

export const IMAGE_TYPES = ["image/webp", "image/jpeg", "image/png"];

export interface TechTerm {
	term: string;
	meaning: string;
}

export interface LearningLog {
	id: number;
	log_date: string; // YYYY-MM-DD
	log_type: LogType;
	title: string;
	source: string | null;
	image_url: string | null;
	tags: string[];
	takeaways: string[];
	tech_terms: TechTerm[];
	notes: string | null;
	created_at: string;
	article_slug?: string | null; // public API only: its published article (article agent)
}

export function todayInSiteTimezone(): string {
	// en-CA formats as YYYY-MM-DD
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: SITE_TIMEZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date());
}

export function isHttpUrl(value: string | null | undefined): boolean {
	if (!value) return false;
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}
