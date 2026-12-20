#!/usr/bin/env node
/**
 * Validates every plugin under plugins/ and emits registry.json (and mirrors
 * it to ../flit-site/public/registry.json when that sibling directory exists).
 *
 * Pure Node.js — zero npm dependencies.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const catalogDir = path.resolve(__dirname, "..");
const pluginsDir = path.join(catalogDir, "plugins");

const OUTPUT_TARGETS = [
  path.join(catalogDir, "registry.json"),
  path.resolve(catalogDir, "..", "flit-site", "public", "registry.json"),
];

const DEFAULT_BASE_URL = process.env.FLIT_REGISTRY_BASE_URL || "https://raw.githubusercontent.com/jrmd/flit-plugins/main";

const ID_RE = /^[a-z0-9-]+$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ICON_RE = /^(app|sf|emoji|file|badge):.+$/;
const SETTING_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const ALLOWED_CATEGORIES = new Set([
  "Productivity",
  "Developer",
  "Web",
  "Utilities",
  "System",
]);
const ALLOWED_SETTING_TYPES = new Set([
  "string",
  "folder",
  "secret",
  "toggle",
  "select",
]);
const ALLOWED_VIEW_KINDS = new Set([
  "list",
  "listWithPreview",
  "detail",
  "form",
]);
const ALLOWED_FORM_FIELD_TYPES = new Set([
  "text",
  "textarea",
  "select",
  "toggle",
  "date",
]);
const SIMPLE_PERMISSIONS = new Set([
  "url:open",
  "file:open",
  "clipboard:read",
  "clipboard:write",
  "paste",
]);

function isValidPermission(perm) {
  if (typeof perm !== "string" || perm.length === 0) return false;
  if (perm === "exec:local") return false;
  if (SIMPLE_PERMISSIONS.has(perm)) return true;
  if (perm.startsWith("fetch:") && perm.length > "fetch:".length) return true;
  if (perm.startsWith("fs:read:") && perm.length > "fs:read:".length) return true;
  if (perm.startsWith("fs:write:") && perm.length > "fs:write:".length) return true;
  return false;
}

function collectFiles(rootDir, currentDir = rootDir) {
  const results = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join("/");
      results.push(rel);
    }
  }
  return results.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
}

function computeBundleSHA256(pluginDir, sortedRelFiles) {
  const hash = crypto.createHash("sha256");
  for (const rel of sortedRelFiles) {
    hash.update(rel + "\0", "utf8");
    hash.update(fs.readFileSync(path.join(pluginDir, rel)));
  }
  return hash.digest("hex");
}

const SINGLE_BRACE_PLACEHOLDER_RE = /(?<!\{)\{(?:query|settings\.[^}]+|item\.[^}]+)\}(?!\})/;

function validateURLTemplate(template, ctx, errors) {
  if (typeof template !== "string") {
    errors.push(`${ctx}.urlTemplate must be a string`);
    return;
  }
  if (SINGLE_BRACE_PLACEHOLDER_RE.test(template)) {
    errors.push(`${ctx}.urlTemplate uses single-brace placeholder; use double braces ({{query}}, {{settings.<key>}}, {{item.<field>}})`);
  }
}

function validateFormSpec(form, ctx, errors) {
  if (!form || typeof form !== "object") {
    errors.push(`${ctx}: form must be an object`);
    return;
  }
  for (const req of ["title", "submitLabel", "submitStepID"]) {
    if (typeof form[req] !== "string" || form[req].trim() === "") {
      errors.push(`${ctx}.form.${req} must be a non-empty string`);
    }
  }
  if (!Array.isArray(form.fields) || form.fields.length === 0) {
    errors.push(`${ctx}.form.fields must be a non-empty array`);
    return;
  }
  const seenFieldIDs = new Set();
  for (const [idx, field] of form.fields.entries()) {
    const fCtx = `${ctx}.form.fields[${idx}]`;
    if (!field || typeof field !== "object") {
      errors.push(`${fCtx} must be an object`);
      continue;
    }
    if (typeof field.id !== "string" || field.id.trim() === "") {
      errors.push(`${fCtx}.id must be a non-empty string`);
    } else if (seenFieldIDs.has(field.id)) {
      errors.push(`${fCtx}.id "${field.id}" is duplicated`);
    } else {
      seenFieldIDs.add(field.id);
    }
    if (typeof field.label !== "string" || field.label.trim() === "") {
      errors.push(`${fCtx}.label must be a non-empty string`);
    }
    if (!ALLOWED_FORM_FIELD_TYPES.has(field.type)) {
      errors.push(`${fCtx}.type "${field.type}" is invalid`);
    }
    if (field.type === "select" && (!Array.isArray(field.options) || field.options.length === 0)) {
      errors.push(`${fCtx}.options must be a non-empty array for select field`);
    }
  }
}

function checkJSSyntax(filePath, ctx, errors) {
  const source = fs.readFileSync(filePath, "utf8");
  try {
    execFileSync(process.execPath, ["--input-type=module", "--check"], {
      input: source,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString("utf8").trim() : err.message;
    errors.push(`${ctx}: JS syntax check failed: ${stderr}`);
  }
}

function validatePluginDir(folderName, seenIDs) {
  const errors = [];
  const pluginDir = path.join(pluginsDir, folderName);
  const manifestPath = path.join(pluginDir, "plugin.json");

  if (!fs.existsSync(manifestPath)) {
    return { errors: [`${folderName}: missing plugin.json`], entry: null };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return { errors: [`${folderName}: invalid JSON in plugin.json (${err.message})`], entry: null };
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { errors: [`${folderName}: plugin.json must be a JSON object`], entry: null };
  }

  // Required id, name, version
  if (typeof manifest.id !== "string" || !ID_RE.test(manifest.id)) {
    errors.push(`${folderName}: id must match ^[a-z0-9-]+$ (got ${JSON.stringify(manifest.id)})`);
  } else {
    if (manifest.id !== folderName) {
      errors.push(`${folderName}: id "${manifest.id}" must match folder name "${folderName}"`);
    }
    if (seenIDs.has(manifest.id)) {
      errors.push(`${folderName}: duplicate plugin id "${manifest.id}"`);
    } else {
      seenIDs.add(manifest.id);
    }
  }

  if (typeof manifest.name !== "string" || manifest.name.trim() === "") {
    errors.push(`${folderName}: name must be a non-empty string`);
  }

  if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
    errors.push(`${folderName}: version must be valid semver (got ${JSON.stringify(manifest.version)})`);
  }

  if (manifest.description !== undefined && typeof manifest.description !== "string") {
    errors.push(`${folderName}: description must be a string`);
  }

  if (manifest.author !== undefined && typeof manifest.author !== "string") {
    errors.push(`${folderName}: author must be a string`);
  }

  if (manifest.category !== undefined && !ALLOWED_CATEGORIES.has(manifest.category)) {
    errors.push(`${folderName}: invalid category "${manifest.category}"`);
  }

  if (manifest.icon !== undefined && (typeof manifest.icon !== "string" || !ICON_RE.test(manifest.icon))) {
    errors.push(`${folderName}: icon must have a valid prefix (app:|sf:|emoji:|file:|badge:) (got ${JSON.stringify(manifest.icon)})`);
  }

  // Permissions — exec:local is strictly forbidden in marketplace catalog
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  if (manifest.permissions !== undefined && !Array.isArray(manifest.permissions)) {
    errors.push(`${folderName}: permissions must be an array`);
  } else {
    const seenPerms = new Set();
    for (const perm of permissions) {
      if (perm === "exec:local") {
        errors.push(`${folderName}: forbidden permission "exec:local" in marketplace catalog`);
      } else if (!isValidPermission(perm)) {
        errors.push(`${folderName}: invalid permission ${JSON.stringify(perm)}`);
      }
      if (seenPerms.has(perm)) {
        errors.push(`${folderName}: duplicate permission "${perm}"`);
      }
      seenPerms.add(perm);
    }
  }

  // Settings
  if (manifest.settings !== undefined) {
    if (!Array.isArray(manifest.settings)) {
      errors.push(`${folderName}: settings must be an array`);
    } else {
      const seenKeys = new Set();
      for (const [idx, s] of manifest.settings.entries()) {
        const sCtx = `${folderName}.settings[${idx}]`;
        if (!s || typeof s !== "object") {
          errors.push(`${sCtx} must be an object`);
          continue;
        }
        if (typeof s.key !== "string" || !SETTING_KEY_RE.test(s.key)) {
          errors.push(`${sCtx}.key "${s.key}" is invalid`);
        } else if (seenKeys.has(s.key)) {
          errors.push(`${sCtx}.key "${s.key}" is duplicated`);
        } else {
          seenKeys.add(s.key);
        }
        if (typeof s.label !== "string" || s.label.trim() === "") {
          errors.push(`${sCtx}.label must be a non-empty string`);
        }
        if (!ALLOWED_SETTING_TYPES.has(s.type)) {
          errors.push(`${sCtx}.type "${s.type}" is invalid`);
        }
        if (s.type === "select" && (!Array.isArray(s.options) || s.options.length === 0)) {
          errors.push(`${sCtx}.options must be a non-empty array for select setting`);
        }
      }
    }
  }

  // Entry JS check
  const hasEntry = manifest.entry !== undefined && manifest.entry !== null;
  if (hasEntry) {
    if (typeof manifest.entry !== "string" || manifest.entry.includes("..") || !manifest.entry.endsWith(".js")) {
      errors.push(`${folderName}: entry must be a safe relative .js path`);
    } else {
      const entryPath = path.join(pluginDir, manifest.entry);
      if (!fs.existsSync(entryPath)) {
        errors.push(`${folderName}: entry file "${manifest.entry}" does not exist`);
      } else {
        checkJSSyntax(entryPath, `${folderName}/${manifest.entry}`, errors);
      }
    }
  }

  // Also syntax-check any other .js files in the plugin directory
  const relFiles = collectFiles(pluginDir);
  for (const rel of relFiles) {
    if (rel.endsWith(".js") && rel !== manifest.entry) {
      checkJSSyntax(path.join(pluginDir, rel), `${folderName}/${rel}`, errors);
    }
    if (rel === "package.json") {
      errors.push(`${folderName}: marketplace plugins must be zero-build (remove package.json)`);
    }
  }

  // Actions
  const actionTitles = [];
  if (!Array.isArray(manifest.actions) || manifest.actions.length === 0) {
    errors.push(`${folderName}: actions must be a non-empty array`);
  } else {
    const seenActionIDs = new Set();
    for (const [aIdx, action] of manifest.actions.entries()) {
      const aCtx = `${folderName}.actions[${aIdx}]`;
      if (!action || typeof action !== "object") {
        errors.push(`${aCtx} must be an object`);
        continue;
      }
      if (typeof action.id !== "string" || action.id.trim() === "") {
        errors.push(`${aCtx}.id must be a non-empty string`);
      } else if (seenActionIDs.has(action.id)) {
        errors.push(`${aCtx}.id "${action.id}" is duplicated`);
      } else {
        seenActionIDs.add(action.id);
      }
      if (typeof action.title !== "string" || action.title.trim() === "") {
        errors.push(`${aCtx}.title must be a non-empty string`);
      } else {
        actionTitles.push(action.title);
      }
      if (action.icon !== undefined && (typeof action.icon !== "string" || !ICON_RE.test(action.icon))) {
        errors.push(`${aCtx}.icon "${action.icon}" must have a valid prefix`);
      }
      if (action.subActions !== undefined) {
        if (!Array.isArray(action.subActions)) {
          errors.push(`${aCtx}.subActions must be an array`);
        } else {
          const seenSubIDs = new Set();
          for (const [sIdx, sub] of action.subActions.entries()) {
            const subCtx = `${aCtx}.subActions[${sIdx}]`;
            if (!sub || typeof sub !== "object") {
              errors.push(`${subCtx} must be an object`);
              continue;
            }
            if (typeof sub.id !== "string" || sub.id.trim() === "") {
              errors.push(`${subCtx}.id must be a non-empty string`);
            } else if (seenSubIDs.has(sub.id)) {
              errors.push(`${subCtx}.id "${sub.id}" is duplicated`);
            } else {
              seenSubIDs.add(sub.id);
            }
            if (typeof sub.title !== "string" || sub.title.trim() === "") {
              errors.push(`${subCtx}.title must be a non-empty string`);
            } else if (manifest.actions.length === 1 && !actionTitles.includes(sub.title)) {
              // Keep action summary informative for single-namespace plugins
            }
            if (sub.icon !== undefined && (typeof sub.icon !== "string" || !ICON_RE.test(sub.icon))) {
              errors.push(`${subCtx}.icon "${sub.icon}" must have a valid prefix`);
            }
            if (sub.view !== undefined && !ALLOWED_VIEW_KINDS.has(sub.view)) {
              errors.push(`${subCtx}.view "${sub.view}" is invalid`);
            }
            if (sub.form !== undefined) {
              validateFormSpec(sub.form, subCtx, errors);
            }
            if (sub.urlTemplate !== undefined) {
              validateURLTemplate(sub.urlTemplate, subCtx, errors);
            }
            if (!sub.urlTemplate && !hasEntry && !sub.form) {
              errors.push(`${subCtx}: must declare urlTemplate, form, or plugin entry JS`);
            }
          }
        }
      } else if (!action.urlTemplate && !hasEntry) {
        errors.push(`${aCtx}: must declare urlTemplate, subActions, or plugin entry JS`);
      }
      if (action.urlTemplate !== undefined) {
        validateURLTemplate(action.urlTemplate, aCtx, errors);
      }
    }
  }

  // Prefer subAction titles in registry summary when a plugin has a single top-level action namespace
  let summaryActions = actionTitles;
  if (Array.isArray(manifest.actions) && manifest.actions.length === 1 && Array.isArray(manifest.actions[0].subActions) && manifest.actions[0].subActions.length > 0) {
    summaryActions = manifest.actions[0].subActions
      .map((s) => (s && typeof s.title === "string" ? s.title : null))
      .filter(Boolean);
  }

  if (errors.length > 0) {
    return { errors, entry: null };
  }

  const filesMap = {};
  for (const rel of relFiles) {
    filesMap[rel] = `plugins/${manifest.id}/${rel}`;
  }

  const sha256 = computeBundleSHA256(pluginDir, relFiles);
  const latestMtime = relFiles.reduce((max, rel) => {
    const stat = fs.statSync(path.join(pluginDir, rel));
    return stat.mtimeMs > max ? stat.mtimeMs : max;
  }, 0);

  return {
    errors: [],
    entry: {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description || "",
      author: manifest.author || "Flit",
      category: manifest.category || "Utilities",
      icon: manifest.icon || "sf:puzzlepiece.extension",
      permissions,
      sha256,
      files: filesMap,
      actions: summaryActions,
      hasJS: Boolean(hasEntry),
      homepage: manifest.homepage || null,
      updatedAt: new Date(latestMtime || Date.now()).toISOString(),
    },
  };
}

function main() {
  if (!fs.existsSync(pluginsDir)) {
    console.error(`Error: plugins directory not found at ${pluginsDir}`);
    process.exit(1);
  }

  const folders = fs
    .readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));

  const seenIDs = new Set();
  const allErrors = [];
  const entries = [];

  for (const folder of folders) {
    const { errors, entry } = validatePluginDir(folder, seenIDs);
    if (errors.length > 0) {
      allErrors.push(...errors);
    } else if (entry) {
      entries.push(entry);
    }
  }

  if (allErrors.length > 0) {
    console.error(`Plugin catalog validation failed (${allErrors.length} error(s)):`);
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const registry = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseURL: DEFAULT_BASE_URL,
    plugins: entries,
  };

  const json = JSON.stringify(registry, null, 2) + "\n";

  for (const target of OUTPUT_TARGETS) {
    const parentDir = path.dirname(target);
    if (!fs.existsSync(parentDir)) {
      if (target.includes("flit-site")) {
        // In CI where flit-site sibling repo is not checked out, skip silently.
        console.log(`Skipping ${target} (parent directory not present)`);
        continue;
      }
      fs.mkdirSync(parentDir, { recursive: true });
    }
    fs.writeFileSync(target, json, "utf8");
    console.log(`Wrote ${target}`);
  }

  const jsCount = entries.filter((p) => p.hasJS).length;
  console.log(`Validated ${entries.length} plugin(s) (${jsCount} JS, ${entries.length - jsCount} declarative) with 0 errors.`);
}

main();
