## Project status

Read `PROJECT_STATUS.md` first: it records what has been built (Learning Logs feature, Neon database, Vercel Blob images, admin page), how to run it, and what is left. Update it when you finish work.

## Development

Work in `C:\kalpesh-portfolio` (outside OneDrive; OneDrive locks `node_modules`). Secrets live in `.env` (never commit it).

Run commands from the project folder. `astro` is not installed globally, so call it through npm/npx:

```
npm install                  # first time, or after package.json changes
npm run dev                  # start at http://localhost:4321 (stop with Ctrl + C)
npx astro dev --background   # or start it in the background
npx astro dev status         # also: npx astro dev stop, npx astro dev logs
npm run check                # type check
npm run build                # production build
```

Agents: start the dev server in background mode (`npx astro dev --background`).

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
