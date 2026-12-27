# Contributing

## Setup

```bash
pnpm install
pnpm prepare:runtimes:win
pnpm dev
```

Read [the architecture guide](docs/architecture.md) before you add a process
boundary or a top-level folder, and [the design system](.interface-design/system.md)
before you change the interface.

## Working conventions

- Keep `App.tsx` and the `index.ts` of the main and indexer processes to
  coordination. Put the work in a file beside them.
- Put interface code in the folder of its feature.
- Put calculations and decisions in plain functions, so they can be tested without
  Electron or a browser.
- Validate IPC input with the schemas in `packages/contracts`.
- Nothing leaves the computer unless a feature says so where people turn it on.
  Videos, voices and search vectors never do.
- Write errors for the person who reads them: what happened and what to do, then the
  technical cause on the next lines.
- Never change a released migration. Add one, and test it on an existing index.
- Avoid barrel files inside feature folders, unless several other places need the same
  things from one.

## Validation

Run the checks that match your change, and all of them before you open a pull request:

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test <part of a path>` runs only matching test files. Tests work whether
`better-sqlite3` was last built for Node or for Electron, so you do not have to
rebuild it. If it is built for neither, the command tells you what to run.

`pnpm package:win` builds the installer without publishing it.
