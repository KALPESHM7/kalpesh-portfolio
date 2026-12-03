import { createHmac, timingSafeEqual } from "node:crypto";
import type { AstroCookies } from "astro";
import { ADMIN_PASSWORD } from "astro:env/server";

// Admin login: one password (ADMIN_PASSWORD). After login the browser gets an
// HttpOnly cookie "<expiry>.<signature>", signed with a key derived from the
// password, so changing the password logs out every existing session.

const COOKIE = "admin_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60;

function key(): string {
	if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
		throw new Error("ADMIN_PASSWORD is not set or shorter than 12 characters.");
	}
	return createHmac("sha256", "learning-logs-session").update(ADMIN_PASSWORD).digest("hex");
}

function sign(value: string): string {
	return createHmac("sha256", key()).update(value).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
	// Hash both sides so the comparison is constant-time regardless of length.
	const ha = createHmac("sha256", "cmp").update(a).digest();
	const hb = createHmac("sha256", "cmp").update(b).digest();
	return timingSafeEqual(ha, hb);
}

export function isAuthConfigured(): boolean {
	return Boolean(ADMIN_PASSWORD && ADMIN_PASSWORD.length >= 12);
}

export function checkPassword(password: string): boolean {
	return isAuthConfigured() && safeEqual(password, ADMIN_PASSWORD!);
}

export function startSession(cookies: AstroCookies, secure: boolean) {
	const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
	cookies.set(COOKIE, `${expires}.${sign(String(expires))}`, {
		httpOnly: true,
		secure,
		sameSite: "strict",
		path: "/",
		maxAge: SESSION_SECONDS,
	});
}

export function endSession(cookies: AstroCookies) {
	cookies.delete(COOKIE, { path: "/" });
}

export function isAdmin(cookies: AstroCookies): boolean {
	if (!isAuthConfigured()) return false;
	const value = cookies.get(COOKIE)?.value ?? "";
	const [expires, signature] = value.split(".");
	if (!expires || !signature) return false;
	if (Number(expires) < Date.now() / 1000) return false;
	return safeEqual(signature, sign(expires));
}

export function unauthorized() {
	return Response.json({ error: "Not signed in." }, { status: 401 });
}
