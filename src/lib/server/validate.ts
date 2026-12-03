import {
	IMAGE_TYPES,
	LIMITS,
	LOG_TYPES,
	TAKEAWAY_LABELS,
	todayInSiteTimezone,
	type LogType,
	type TechTerm,
} from "../learning-logs";

export interface LogInput {
	log_date: string;
	log_type: LogType;
	title: string;
	source: string | null;
	tags: string[];
	takeaways: string[];
	tech_terms: TechTerm[];
	notes: string | null;
}

export interface ParsedForm {
	input: LogInput;
	image: File | null;
	removeImage: boolean;
}

export class ValidationError extends Error {}

function text(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === "string" ? value.trim() : "";
}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new ValidationError(message);
}

function isRealDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function parseLogForm(form: FormData): ParsedForm {
	const log_date = text(form, "log_date");
	check(isRealDate(log_date), "Date is missing or invalid.");
	check(log_date <= todayInSiteTimezone(), "Date can't be in the future.");

	const log_type = text(form, "log_type") as LogType;
	check(LOG_TYPES.includes(log_type), "Type must be single, daily, weekly or monthly.");

	const title = text(form, "title");
	check(title, "Title is required.");
	check(title.length <= LIMITS.title, `Title must be at most ${LIMITS.title} characters.`);

	const source = text(form, "source");
	check(source.length <= LIMITS.source, `Source must be at most ${LIMITS.source} characters.`);

	const tags = [
		...new Set(
			text(form, "tags")
				.split(",")
				.map((tag) => tag.trim().toLowerCase())
				.filter(Boolean),
		),
	];
	check(tags.length <= LIMITS.tags, `Use at most ${LIMITS.tags} tags.`);
	check(tags.every((tag) => tag.length <= LIMITS.tag), `Each tag must be at most ${LIMITS.tag} characters.`);

	const takeaways = TAKEAWAY_LABELS.map((label, i) => {
		const value = text(form, `takeaway_${i}`);
		check(value, `Takeaway "${label}" is required.`);
		check(value.length <= LIMITS.takeaway, `Takeaway "${label}" is too long.`);
		return value;
	});

	const terms = form.getAll("term").map((v) => String(v).trim());
	const meanings = form.getAll("meaning").map((v) => String(v).trim());
	const tech_terms: TechTerm[] = [];
	terms.forEach((term, i) => {
		const meaning = meanings[i] ?? "";
		if (!term && !meaning) return; // empty row
		check(term && meaning, "Each tech term needs both a term and a meaning.");
		check(term.length <= LIMITS.term && meaning.length <= LIMITS.meaning, `Tech term "${term}" is too long.`);
		tech_terms.push({ term, meaning });
	});
	check(tech_terms.length <= LIMITS.terms, `Use at most ${LIMITS.terms} tech terms.`);

	const notes = text(form, "notes");
	check(notes.length <= LIMITS.notes, `Notes must be at most ${LIMITS.notes} characters.`);

	const rawImage = form.get("image");
	let image: File | null = null;
	if (rawImage instanceof File && rawImage.size > 0) {
		check(IMAGE_TYPES.includes(rawImage.type), "Image must be WebP, JPEG or PNG.");
		check(rawImage.size <= LIMITS.imageBytes, "Image is too large (max 4 MB).");
		image = rawImage;
	}

	return {
		input: {
			log_date,
			log_type,
			title,
			source: source || null,
			tags,
			takeaways,
			tech_terms,
			notes: notes || null,
		},
		image,
		removeImage: text(form, "remove_image") === "1",
	};
}

export function parseId(value: string | undefined): number {
	const id = Number(value);
	check(Number.isInteger(id) && id > 0, "Invalid entry id.");
	return id;
}
