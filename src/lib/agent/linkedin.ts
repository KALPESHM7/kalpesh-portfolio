// LinkedIn: connect your account once (OAuth 2.0), then share articles.
//
// Uses LinkedIn's official API ("Sign In with LinkedIn using OpenID Connect" +
// "Share on LinkedIn" products, scope w_member_social). The access token is
// stored encrypted in the `integrations` table and lasts about 60 days; if
// LinkedIn also returns a refresh token it's used to renew automatically,
// otherwise the admin page asks you to reconnect.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Sql } from "../rag/store.ts";
import type { AgentConfig } from "./config.ts";

type LinkedInConfig = NonNullable<AgentConfig["linkedin"]>;

const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const SCOPES = "openid profile w_member_social";
const NAME = "linkedin";

interface StoredToken {
	accessToken: string;
	expiresAt: number; // ms
	refreshToken?: string;
	refreshExpiresAt?: number;
}

export interface LinkedInStatus {
	configured: boolean; // LINKEDIN_CLIENT_ID/SECRET are set
	connected: boolean;
	name: string | null;
	expiresAt: string | null;
	expired: boolean;
}

// ---------- token encryption (AES-256-GCM, key derived from the client secret) ----------
const key = (config: LinkedInConfig) => createHash("sha256").update(`linkedin-token:${config.clientSecret}`).digest();

function encrypt(config: LinkedInConfig, token: StoredToken): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key(config), iv);
	const data = Buffer.concat([cipher.update(JSON.stringify(token), "utf8"), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function decrypt(config: LinkedInConfig, value: string): StoredToken {
	const raw = Buffer.from(value, "base64");
	const decipher = createDecipheriv("aes-256-gcm", key(config), raw.subarray(0, 12));
	decipher.setAuthTag(raw.subarray(12, 28));
	return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
}

// ---------- OAuth ----------
export function authorizationUrl(config: LinkedInConfig, redirectUri: string, state: string): string {
	const params = new URLSearchParams({ response_type: "code", client_id: config.clientId, redirect_uri: redirectUri, state, scope: SCOPES });
	return `${AUTH_URL}?${params}`;
}

async function tokenRequest(config: LinkedInConfig, params: Record<string, string>): Promise<StoredToken> {
	const response = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ ...params, client_id: config.clientId, client_secret: config.clientSecret }),
		signal: AbortSignal.timeout(15_000),
	});
	const body = await response.json().catch(() => ({}));
	if (!response.ok || !body.access_token) throw new Error(`LinkedIn token request failed (${response.status}): ${body.error_description ?? body.error ?? "no token"}`);
	const now = Date.now();
	return {
		accessToken: body.access_token,
		expiresAt: now + Number(body.expires_in ?? 0) * 1000,
		refreshToken: body.refresh_token,
		refreshExpiresAt: body.refresh_token_expires_in ? now + Number(body.refresh_token_expires_in) * 1000 : undefined,
	};
}

// Called by the OAuth callback: code → token → who you are → saved (encrypted).
export async function completeConnection(sql: Sql, config: LinkedInConfig, code: string, redirectUri: string): Promise<{ name: string }> {
	const token = await tokenRequest(config, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
	const response = await fetch("https://api.linkedin.com/v2/userinfo", {
		headers: { Authorization: `Bearer ${token.accessToken}` },
		signal: AbortSignal.timeout(15_000),
	});
	const me = await response.json().catch(() => ({}));
	if (!response.ok || !me.sub) throw new Error(`Couldn't read your LinkedIn profile (${response.status}). Is "Sign In with LinkedIn using OpenID Connect" added to the app?`);
	await saveToken(sql, config, token, me.sub, me.name ?? null);
	return { name: me.name ?? "your account" };
}

async function saveToken(sql: Sql, config: LinkedInConfig, token: StoredToken, accountId: string, accountName: string | null) {
	await sql.query(
		`INSERT INTO integrations (name, account_id, account_name, token_encrypted, expires_at, connected_at)
		 VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), now())
		 ON CONFLICT (name) DO UPDATE SET account_id = $2, account_name = COALESCE($3, integrations.account_name),
		   token_encrypted = $4, expires_at = to_timestamp($5 / 1000.0)`,
		[NAME, accountId, accountName, encrypt(config, token), token.expiresAt],
	);
}

async function loadConnection(sql: Sql) {
	const rows = (await sql.query(`SELECT account_id, account_name, token_encrypted, expires_at FROM integrations WHERE name = $1`, [NAME])) as {
		account_id: string;
		account_name: string | null;
		token_encrypted: string;
		expires_at: string | null;
	}[];
	return rows[0] ?? null;
}

export async function linkedInStatus(sql: Sql, config: AgentConfig): Promise<LinkedInStatus> {
	const row = await loadConnection(sql);
	const expired = Boolean(row?.expires_at && new Date(row.expires_at).getTime() < Date.now());
	return { configured: Boolean(config.linkedin), connected: Boolean(row), name: row?.account_name ?? null, expiresAt: row?.expires_at ?? null, expired };
}

export async function disconnect(sql: Sql): Promise<void> {
	await sql.query(`DELETE FROM integrations WHERE name = $1`, [NAME]);
}

// A valid access token, refreshed if possible. Throws a clear message otherwise.
async function accessToken(sql: Sql, config: LinkedInConfig): Promise<{ token: string; author: string }> {
	const row = await loadConnection(sql);
	if (!row) throw new Error("LinkedIn is not connected. Use Connect LinkedIn on the admin page.");
	let stored: StoredToken;
	try {
		stored = decrypt(config, row.token_encrypted);
	} catch {
		throw new Error("The saved LinkedIn token can't be read (the client secret changed?). Reconnect LinkedIn.");
	}
	if (stored.expiresAt - Date.now() < 5 * 60_000) {
		if (!stored.refreshToken || (stored.refreshExpiresAt && stored.refreshExpiresAt < Date.now())) {
			throw new Error("The LinkedIn connection expired (tokens last about 60 days). Reconnect LinkedIn on the admin page.");
		}
		stored = { ...stored, ...(await tokenRequest(config, { grant_type: "refresh_token", refresh_token: stored.refreshToken })) };
		await saveToken(sql, config, stored, row.account_id, row.account_name);
	}
	return { token: stored.accessToken, author: `urn:li:person:${row.account_id}` };
}

// ---------- posts ----------

// LinkedIn's post text format ("little text") treats some characters as markup;
// they must be escaped or the post is cut off. Hashtags become hashtag templates.
export function toLittleText(text: string): string {
	return text
		.split(/(#[\p{L}\p{N}]+)/u)
		.map((part) => (/^#[\p{L}\p{N}]+$/u.test(part) ? `{hashtag|\\#|${part.slice(1)}}` : part.replace(/[\\|{}@[\]()<>#*_~]/g, "\\$&")))
		.join("");
}

const restHeaders = (config: LinkedInConfig, token: string) => ({
	Authorization: `Bearer ${token}`,
	"LinkedIn-Version": config.apiVersion,
	"X-Restli-Protocol-Version": "2.0.0",
	"Content-Type": "application/json",
});

// Shares the article (link card + your text). Returns the post URN.
export async function sharePost(
	sql: Sql,
	config: LinkedInConfig,
	post: { text: string; url: string; title: string; description: string },
): Promise<string> {
	const { token, author } = await accessToken(sql, config);
	const response = await fetch("https://api.linkedin.com/rest/posts", {
		method: "POST",
		headers: restHeaders(config, token),
		body: JSON.stringify({
			author,
			commentary: toLittleText(`${post.text.trim()}\n\n${post.url}`),
			visibility: "PUBLIC",
			distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
			content: { article: { source: post.url, title: post.title.slice(0, 200), description: post.description.slice(0, 250) } },
			lifecycleState: "PUBLISHED",
			isReshareDisabledByAuthor: false,
		}),
		signal: AbortSignal.timeout(20_000),
	});
	if (response.status !== 201) {
		const detail = (await response.text()).slice(0, 300);
		throw new Error(`LinkedIn post failed (${response.status}): ${detail}${response.status === 426 || /version/i.test(detail) ? " (set LINKEDIN_API_VERSION to a current YYYYMM version)" : ""}`);
	}
	const urn = response.headers.get("x-restli-id");
	if (!urn) throw new Error("LinkedIn accepted the post but returned no post id.");
	return urn;
}

export async function deletePost(sql: Sql, config: LinkedInConfig, urn: string): Promise<void> {
	const { token } = await accessToken(sql, config);
	const response = await fetch(`https://api.linkedin.com/rest/posts/${encodeURIComponent(urn)}`, {
		method: "DELETE",
		headers: restHeaders(config, token),
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status !== 204 && response.status !== 404) throw new Error(`LinkedIn delete failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
}

export const postUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;
