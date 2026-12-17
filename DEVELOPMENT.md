# Development Guide

How to set up, run, test, and contribute to the marketplace locally. For what
the project is, its data sources, and deployment, see [README.md](README.md).

## Contents

- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Environment variables and secrets](#environment-variables-and-secrets)
- [Available scripts](#available-scripts)
- [Code quality](#code-quality)
- [Running the chat with the MCP server](#running-the-chat-with-the-mcp-server)
- [Running with Docker](#running-with-docker)
- [Troubleshooting](#troubleshooting)

## Prerequisites

| Tool                                                           | Version            | Notes                                        |
| -------------------------------------------------------------- | ------------------ | -------------------------------------------- |
| [Node.js](https://nodejs.org/)                                 | 22 (see `.nvmrc`)  | Run `nvm use` in the repo root               |
| npm                                                            | Bundled with Node  | Use npm; the lockfile is `package-lock.json` |
| [vault-sync](https://github.com/jordigarciaventura/vault-sync) | Latest             | Needed to pull/push shared secrets           |
| Bash                                                           | Any recent version | Used by `scripts/`                           |
| Docker (optional)                                              | Any recent version | Only for running the production image        |

The committed `secrets.yaml` tells vault-sync which files to sync and where:
the `enterprise-market` folder of the `vault-sync` project in the AgrospAI
Infisical (`dev` environment). vault-sync asks you to log in when your session
is missing or expired. Ask an administrator for access to the project.

## Getting started

```bash
git clone https://github.com/AgrospAI/enterprise-market.git
cd enterprise-market
nvm use                 # switch to the Node version in .nvmrc
vault-sync pull         # restore .env and the other secret files from Infisical
npm install             # also installs the Husky git hooks
npm start               # http://localhost:8008
```

`npm start` first runs `scripts/pregenerate.sh`, which writes generated files
under `content/` (repo and network metadata, runtime config). These are
regenerated on every start and build; don't edit them by hand.

No Infisical access? Copy the template and fill in the values yourself:

```bash
cp .env.example .env
```

## Environment variables and secrets

`.env` is the file the app reads. It is git-ignored and must never be
committed. The shared copies of the secret files listed in `secrets.yaml`
(`.env`, `.env.local` and the asset-publication example's `.env` and keys)
live in [Infisical](https://infisical.com/), and
[vault-sync](https://github.com/jordigarciaventura/vault-sync) syncs them:

| Command                   | What it does                                                         |
| ------------------------- | -------------------------------------------------------------------- |
| `vault-sync pull`         | Overwrite the local files with the shared copies. No backup is kept. |
| `vault-sync push`         | Replace the shared copies with your local files, whole.              |
| `vault-sync pull/push -n` | Dry run: list what would change without touching anything.           |

`push` uploads whole files, so it overwrites changes others pushed in the
meantime. Pull first, apply your change, then push.

### Adding a new environment variable

1. Run `vault-sync pull` to get the latest shared files, then add it to `.env`
   with its value.
2. Document it in `.env.example` with a comment explaining its purpose and
   leave the value empty. This file is the reference for every variable.
3. Prefix it with `NEXT_PUBLIC_` **only** if the browser needs it. Those
   values are inlined into the client bundle at build time and are public.
   Secrets (API keys, tokens, client secrets) must not use the prefix.
4. Check what will be uploaded, then share it with the team:

   ```bash
   vault-sync push --dry-run
   vault-sync push
   ```

5. If the variable must exist in deployed environments, add it there too and
   mention it in your pull request.

## Available scripts

| Script                  | Description                                                                    |
| ----------------------- | ------------------------------------------------------------------------------ |
| `npm start`             | Generate content and start the dev server on port 8008                         |
| `npm run build`         | Generate content and create a production build                                 |
| `npm run start-docker`  | Serve an existing production build on port 8008                                |
| `npm test`              | Full check: pregenerate, lint, type-check, and unit tests                      |
| `npm run jest`          | Unit tests only                                                                |
| `npm run jest:watch`    | Unit tests in watch mode                                                       |
| `npm run lint`          | ESLint                                                                         |
| `npm run lint:fix`      | ESLint with auto-fix                                                           |
| `npm run format`        | Format the codebase with Prettier                                              |
| `npm run type-check`    | TypeScript checks without emitting files                                       |
| `npm run knip`          | Report unused files, exports, and dependencies                                 |
| `npm run set-barge-env` | Point the app at a local [Barge](https://github.com/oceanprotocol/barge) stack |

## Code quality

- **Formatting:** Prettier, configured in `.prettierrc`. A Husky pre-commit
  hook formats staged files automatically.
- **Linting and types:** ESLint (`.eslintrc`) and TypeScript. Neither runs on
  commit, so run `npm test` before opening a pull request.
- **Commits:** follow [Conventional Commits](https://www.conventionalcommits.org/),
  e.g. `fix(asset): ...`, `feat: ...`, `style(brand): ...`.
- **Pull requests:** keep them focused, describe what changed and why, and list
  any new environment variables. Code owners are defined in
  `.github/CODEOWNERS`.

## Running the chat with the MCP server

The assistant panel calls `/api/chat`, which talks to two services: a
language model (`CHAT_LLM_*`) and the market MCP server (`MCP_URL`,
`MCP_AUTH_TOKEN`). The panel stays hidden until all the required chat values
in `.env.example` are set.

The values pulled from Infisical point at the production AgrospAI services.
Two of them only work inside the cluster, so override them in `.env.local`.
It is git-ignored, Next.js reads it on top of `.env`, and `vault-sync pull`
already restores one with these overrides:

```bash
# .env.local
SIWE_ORIGIN='http://localhost:8008'
MCP_URL='http://localhost:18080/mcp'
```

- `SIWE_ORIGIN` must be the origin you open the market at. `/api/chat`
  answers `403 Forbidden` to any request whose `Origin` header differs.
- `MCP_URL` in `.env` is a cluster-internal address. Reach the production
  MCP server through a port-forward instead.

Then, with `kubectl` pointed at the AgrospAI cluster, start the port-forward
in a separate terminal and keep it running while you work:

```bash
kubectl -n agrospai port-forward svc/agrospai-on-mcp-market-svc 18080:8080
npm start               # in another terminal
```

The MCP server is in the `agrospai` namespace, not in `ocean-enterprise` with
the rest of the market's services. The local port, 18080, is arbitrary. If
you change it, change `MCP_URL` too.

To check the setup without the browser, send a chat request as an anonymous
visitor (without signing in, the chat can only search the catalogue):

```bash
curl -N -X POST http://localhost:8008/api/chat \
  -H 'Origin: http://localhost:8008' \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"List 2 datasets"}]}'
```

It streams newline-delimited JSON: a `search_assets` tool call, the answer
text, then `{"type":"done"}`. A `404` means a required chat variable is
missing. A `403` means `SIWE_ORIGIN` does not match the origin. Any other
error usually means the port-forward has stopped: start it again.

To sign in from the panel, your wallet must be on the chain in
`SIWE_CHAIN_ID`. Links in the answers point to the production portal.

## Running with Docker

`docker-compose.yml` runs the published image with your local `.env`:

```bash
docker compose up -d     # http://localhost:8008
docker compose logs -f
docker compose down
```

To test local changes in a container, build the image from the `Dockerfile`
instead (`docker build -t enterprise-market .`). `NEXT_PUBLIC_*` values are
fixed at build time, so pass them as build arguments rather than only at
runtime.
