# Flit Plugins

Official zero-build plugin catalog for [Flit](https://github.com/jrmd/flit) — the fast, lightweight macOS launcher.

Repository: [`https://github.com/jrmd/flit-plugins`](https://github.com/jrmd/flit-plugins)

## Zero-Build Plugin Format

Every plugin lives in `plugins/<id>/` and requires **no npm, no `package.json`, and no build step**:

- **Declarative plugin (Tier 1):** `plugin.json` only (URL schemes, templates, aliases, promoted root actions).
- **JavaScript plugin (Tier 2):** `plugin.json` + plain ES2023 `main.js` exporting `items(stepId, query, ctx)` and/or `run(stepId, item, ctx)` running inside Flit's capability-gated JavaScriptCore runtime.

See [`schema/plugin.schema.json`](./schema/plugin.schema.json) for the full manifest schema.

### Required `plugin.json` fields

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "Short summary shown in Flit Settings and the marketplace.",
  "author": "Your Name",
  "category": "Productivity",
  "icon": "sf:bolt.fill",
  "permissions": ["url:open"],
  "actions": [
    {
      "id": "my-plugin",
      "title": "My Plugin",
      "urlTemplate": "https://example.com/search?q={{query}}",
      "acceptsFreeText": true
    }
  ]
}
```

### Security & Permissions

Plugins must explicitly declare every capability they use:

- `url:open`, `file:open`, `clipboard:read`, `clipboard:write`, `paste`
- `fetch:<domain>` (e.g. `fetch:api.github.com`)
- `fs:read:<scope>` / `fs:write:<scope>` (supports `$settingKey` folder scopes)

> `exec:local` is **forbidden** in marketplace plugins and rejected by CI. Local shell execution is strictly limited to user-installed local plugins with explicit approval.

## Submitting a Plugin

1. Fork [`jrmd/flit-plugins`](https://github.com/jrmd/flit-plugins) and add your folder at `plugins/<your-plugin-id>/`.
2. Add `plugin.json` (and optional ES2023 `main.js` — no `package.json` or build artifacts).
3. Validate locally and regenerate `registry.json`:

   ```bash
   node scripts/build-registry.mjs
   ```

4. Open a pull request. CI runs `node scripts/build-registry.mjs` to validate the manifest schema, semver, icon prefixes, JS syntax, forbidden permissions, and deterministic SHA-256 bundle hashes.

## Registry Index

The generated index is served from:

`https://raw.githubusercontent.com/jrmd/flit-plugins/main/registry.json`

`build-registry.mjs` always writes `registry.json` inside the catalog directory, and also mirrors it to a sibling `../flit-site/public/registry.json` when that directory is present during local development.

## Links

- Flit macOS app: [`https://github.com/jrmd/flit`](https://github.com/jrmd/flit)
- Flit Plugins catalog: [`https://github.com/jrmd/flit-plugins`](https://github.com/jrmd/flit-plugins)
