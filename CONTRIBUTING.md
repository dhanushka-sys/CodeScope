# Contributing to CodeScope

CodeScope is an MIT-licensed project for exploring source-level request flows in unfamiliar repositories. Contributions that improve accuracy, reproducibility, accessibility, or documentation are welcome.

## Start here

- Read the [README](README.md) and [known limitations](docs/KNOWN_LIMITATIONS.md).
- Check [existing issues](https://github.com/dhanushka-sys/CodeScope/issues) to avoid duplicating work.
- For a bug, describe the expected and actual behavior, the framework or language involved, and a minimal reproducible example. A small synthetic fixture is preferable to uploading a private repository.
- For a new framework or major change, discuss scope in an issue before implementing it.

## Development

Use Node.js 24 or newer and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm dev
```

The analysis engine lives in `packages/analysis-engine`, the web app in `apps/web`, and the bundled sample in `fixtures/next-express-prisma`.

Useful first contributions include reproducing an unrecognized request flow with a minimal fixture, improving error messages, or clarifying the setup documentation. Do not represent a static relationship as proof of runtime execution.

## Verify and submit

```sh
pnpm lint
pnpm test
pnpm typecheck
pnpm build
```

For UI or browser-flow changes, install Chromium with `pnpm --filter @codescope/web exec playwright install chromium` and run `pnpm test:e2e` after building. See [testing](docs/TESTING.md) for details.

Keep pull requests focused. Explain the problem, the change, and the checks you actually ran. Add regression coverage for analyzer fixes where possible. Do not include secrets, private repository contents, access tokens, or generated artifacts unrelated to the change.

Contributions are subject to the repository's [MIT license](LICENSE).
