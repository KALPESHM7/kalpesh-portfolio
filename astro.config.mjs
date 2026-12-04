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
    },
  },
});
