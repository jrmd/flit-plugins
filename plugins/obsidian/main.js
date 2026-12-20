// Zero-build ES2023 plugin for Obsidian.
// Uses Flit's capability-gated JS runtime APIs (no npm, no build step).

const MAX_LIST_FILES = 500;
const MAX_VISIBLE_RESULTS = 25;
const MAX_PREVIEW_CHARS = 8000;

function trimTrailingSlash(p) {
  return String(p || "").replace(/\/+$/, "");
}

function stripLeadingSlash(p) {
  return String(p || "").replace(/^\/+/, "");
}

function vaultConfig(ctx) {
  const settings = (ctx && ctx.settings) || {};
  const vaultPath = trimTrailingSlash(settings.vaultPath || "");
  const fallbackName = vaultPath ? vaultPath.split("/").filter(Boolean).pop() : "";
  const vaultName = (settings.vaultName || fallbackName || "").trim();
  const dailyFolder = trimTrailingSlash(stripLeadingSlash((settings.dailyFolder || "").trim()));
  return { vaultPath, vaultName, dailyFolder };
}

function stripMarkdownExt(name) {
  return String(name || "").replace(/\.md$/i, "");
}

function sanitizeSegment(segment) {
  return String(segment || "")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\.\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeRelativeFolder(folder) {
  return String(folder || "")
    .split("/")
    .map((part) => sanitizeSegment(part))
    .filter((part) => part && part !== ".")
    .join("/");
}

function buildObsidianFileURL(vaultName, relativePath) {
  const fileNoExt = stripMarkdownExt(stripLeadingSlash(relativePath));
  const params = [];
  if (vaultName) {
    params.push(`vault=${encodeURIComponent(vaultName)}`);
  }
  if (fileNoExt) {
    params.push(`file=${encodeURIComponent(fileNoExt)}`);
  }
  return `obsidian://open${params.length ? `?${params.join("&")}` : ""}`;
}

function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatModifiedDate(raw) {
  if (!raw) return "Unknown";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

function scoreMatch(entry, terms) {
  if (terms.length === 0) return 1;
  const title = stripMarkdownExt(entry.basename || entry.name || "").toLowerCase();
  const rel = String(entry.relativePath || "").toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (title === term) score += 100;
    else if (title.startsWith(term)) score += 60;
    else if (title.includes(term)) score += 35;
    else if (rel.includes(term)) score += 15;
    else return 0;
  }
  return score;
}

function newNoteForm() {
  return {
    title: "New Obsidian Note",
    subtitle: "Creates a Markdown file inside your configured vault",
    submitLabel: "Create Note",
    submitStepID: "new-note",
    fields: [
      {
        id: "title",
        label: "Title",
        type: "text",
        placeholder: "Project Kickoff Notes",
        required: true,
      },
      {
        id: "folder",
        label: "Folder",
        type: "text",
        placeholder: "Optional subfolder (e.g. Inbox)",
        required: false,
      },
      {
        id: "body",
        label: "Body",
        type: "textarea",
        placeholder: "Write note content in Markdown…",
        required: false,
      },
    ],
  };
}

export async function items(stepId, query, ctx) {
  if (stepId === "new-note") {
    return {
      view: "form",
      showPreview: false,
      items: [],
      form: newNoteForm(),
    };
  }

  const { vaultPath, vaultName } = vaultConfig(ctx);
  if (!vaultPath) {
    return {
      view: "list",
      showPreview: false,
      items: [],
      message: "Set your Obsidian Vault Folder in Flit Plugin Settings.",
    };
  }

  if (stepId === "search-notes" || stepId === "search") {
    const rawFiles = await flit.fs.list(vaultPath, {
      ext: ".md",
      recursive: true,
      limit: MAX_LIST_FILES,
    });

    const files = (Array.isArray(rawFiles) ? rawFiles : []).filter((entry) => {
      if (!entry || entry.isDirectory) return false;
      const rel = String(entry.relativePath || "");
      return !rel.startsWith(".obsidian/") && !rel.includes("/.obsidian/") && !rel.startsWith(".trash/");
    });

    const terms = String(query || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const ranked = files
      .map((entry) => ({ entry, score: scoreMatch(entry, terms) }))
      .filter((row) => row.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const tA = new Date(a.entry.modifiedAt || 0).getTime();
        const tB = new Date(b.entry.modifiedAt || 0).getTime();
        return tB - tA;
      })
      .slice(0, MAX_VISIBLE_RESULTS);

    const mapped = await Promise.all(
      ranked.map(async ({ entry }) => {
        const rel = String(entry.relativePath || entry.name || "");
        const title = stripMarkdownExt(entry.basename || entry.name || rel);
        const folder = entry.relativeDir && entry.relativeDir !== "." ? entry.relativeDir : vaultName || "Vault";
        const obsidianURL = buildObsidianFileURL(vaultName, rel);

        let content = "";
        try {
          const text = await flit.fs.read(entry.path);
          content = String(text || "").slice(0, MAX_PREVIEW_CHARS);
        } catch {
          content = "*Unable to preview note contents.*";
        }

        return {
          id: rel,
          title,
          subtitle: folder,
          kindHint: "Note",
          icon: "sf:doc.text",
          data: {
            path: entry.path,
            relativePath: rel,
            obsidianURL,
          },
          preview: {
            type: "markdown",
            title,
            content: content || "*Empty note*",
            metadata: [
              { label: "Folder", value: folder },
              { label: "Size", value: formatBytes(entry.size) },
              { label: "Modified", value: formatModifiedDate(entry.modifiedAt) },
            ],
          },
          secondaryActions: [
            {
              id: "open-obsidian",
              title: "Open in Obsidian",
              icon: "app:Obsidian",
              shortcut: "↩",
              type: "openURL",
              value: obsidianURL,
            },
            {
              id: "reveal-finder",
              title: "Reveal in Finder",
              icon: "sf:folder",
              shortcut: "⌘⇧R",
              type: "revealInFinder",
              value: entry.path,
            },
            {
              id: "copy-path",
              title: "Copy Path",
              icon: "sf:doc.on.doc",
              shortcut: "⌘C",
              type: "copyText",
              value: entry.path,
            },
          ],
        };
      })
    );

    return {
      view: "listWithPreview",
      showPreview: true,
      items: mapped,
      message: mapped.length === 0 ? "No matching Markdown notes found." : undefined,
    };
  }

  return { view: "list", showPreview: false, items: [] };
}

export async function run(stepId, item, ctx) {
  const { vaultPath, vaultName, dailyFolder } = vaultConfig(ctx);

  if (stepId === "open-vault") {
    const url = vaultName ? `obsidian://open?vault=${encodeURIComponent(vaultName)}` : "obsidian://";
    await flit.openURL(url);
    return { message: vaultName ? `Opened ${vaultName}` : "Opened Obsidian", shouldDismiss: true };
  }

  if (stepId === "daily-note") {
    if (!vaultPath) {
      return { message: "Set your Obsidian Vault Folder in Flit Plugin Settings.", shouldDismiss: false };
    }
    const date = todayISO();
    const relPath = dailyFolder ? `${dailyFolder}/${date}.md` : `${date}.md`;
    const fullPath = `${vaultPath}/${relPath}`;
    const exists = await flit.fs.exists(fullPath);
    if (!exists) {
      await flit.fs.write(fullPath, `# ${date}\n\n`);
    }
    const obsidianURL = buildObsidianFileURL(vaultName, relPath);
    await flit.openURL(obsidianURL);
    return { message: `Opened Daily Note (${date})`, shouldDismiss: true };
  }

  if (stepId === "search-notes" || stepId === "search") {
    const data = (item && item.data) || {};
    const obsidianURL =
      data.obsidianURL ||
      (data.relativePath ? buildObsidianFileURL(vaultName, data.relativePath) : "obsidian://");
    await flit.openURL(obsidianURL);
    return { message: `Opened ${item && item.title ? item.title : "note"}`, shouldDismiss: true };
  }

  if (stepId === "new-note") {
    if (!vaultPath) {
      return { message: "Set your Obsidian Vault Folder in Flit Plugin Settings.", shouldDismiss: false };
    }
    const formValues = (ctx && ctx.formValues) || {};
    const rawTitle = formValues.title || (ctx && ctx.query) || "";
    const title = sanitizeSegment(rawTitle);
    if (!title) {
      return { form: newNoteForm(), message: "Please provide a note title.", shouldDismiss: false };
    }
    const folder = sanitizeRelativeFolder(formValues.folder || "");
    const body = String(formValues.body || "");
    const relPath = folder ? `${folder}/${title}.md` : `${title}.md`;
    const fullPath = `${vaultPath}/${relPath}`;
    const markdown = body.trim() ? `# ${title}\n\n${body}\n` : `# ${title}\n\n`;
    await flit.fs.write(fullPath, markdown);
    const obsidianURL = buildObsidianFileURL(vaultName, relPath);
    await flit.openURL(obsidianURL);
    return { message: `Created ${stripMarkdownExt(relPath)}`, shouldDismiss: true };
  }

  return { shouldDismiss: false };
}
