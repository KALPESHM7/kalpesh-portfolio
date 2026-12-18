// @ts-check
import { defineConfig, envField } from 'astro/config';

import vercel from '@astrojs/vercel';

// https://astro.build/config
// The site stays static by default. Only routes that export
// `prerender = false` (the admin page and /api/*) run as Vercel functions.
export default defineConfig({
  adapter: vercel(),

  env: {
    schema: {
      // Neon connection string (Neon dashboard → Connect → pooled connection).
      DATABASE_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Password for /admin. Use a long, random value.
      ADMIN_PASSWORD: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Vercel Blob token for local dev. On Vercel, the connected store uses BLOB_STORE_ID + OIDC instead.
      BLOB_READ_WRITE_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),

      // ---- Chatbot (docs/chatbot/) ----
      // Google AI Studio key: embeddings (required for the chatbot) and LLM fallback.
      GEMINI_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Groq key: main LLM for answers.
      GROQ_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional: last LLM fallback.
      OPENROUTER_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional: Langfuse tracing (phase 3).
      LANGFUSE_PUBLIC_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional: Langfuse tracing (phase 3).
      LANGFUSE_SECRET_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional: e.g. https://cloud.langfuse.com or https://us.cloud.langfuse.com
      LANGFUSE_BASE_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional: classic (default) or agentic.
      CHAT_MODE: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional model overrides (defaults in src/lib/rag/config.ts).
      EMBEDDING_MODEL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional model override.
      GROQ_MODEL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional model override.
      GEMINI_MODEL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional model override.
      OPENROUTER_MODEL: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional rate limits (defaults 15 / 40 / 500).
      CHAT_LIMIT_PER_HOUR: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional rate limit.
      CHAT_LIMIT_PER_DAY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Optional rate limit.
      CHAT_LIMIT_GLOBAL_PER_DAY: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
