// Zero-build ES2023 plugin helper for Logseq.
// Searches local Markdown pages and journals when graphPath is configured.

const MAX_RESULTS = 25;
const MAX_PREVIEW_CHARS = 6000;

function trimTrailingSlash(p) {
  return String(p || "").replace(/\/+$/, "");
}

function graphConfig(ctx) {
  const settings = (ctx && ctx.settings) || {};
  const graphPath = trimTrailingSlash(settings.graphPath || "");
  const fallbackName = graphPath ? graphPath.split("/").filter(Boolean).pop() : "";
  const graphName = (settings.graphName || fallbackName || "").trim();
  return { graphPath, graphName };
}

function stripMarkdownExt(name) {
  return String(name || "").replace(/\.md$/i, "");
}

function buildLogseqPageURL(graphName, pageTitle) {
  if (!graphName) return "logseq://";
  return `logseq://graph/${encodeURIComponent(graphName)}?page=${encodeURIComponent(pageTitle)}`;
}

export async function items(stepId, query, ctx) {
  if (stepId !== "search-pages") {
    return { view: "list", showPreview: false, items: [] };
  }

  const { graphPath, graphName } = graphConfig(ctx);
  if (!graphPath) {
    return {
      view: "list",
      showPreview: false,
      items: [],
      message: "Set Graph Folder in Flit Plugin Settings to search Logseq pages.",
    };
  }

  const allFiles = await flit.fs.list(graphPath, {
    ext: ".md",
    recursive: true,
    limit: 500,
  });

  const q = String(query || "").trim().toLowerCase();
  const candidates = (Array.isArray(allFiles) ? allFiles : [])
    .filter((entry) => {
      if (!entry || entry.isDirectory) return false;
      const rel = String(entry.relativePath || "");
      return rel.startsWith("pages/") || rel.startsWith("journals/");
    })
    .filter((entry) => {
      if (!q) return true;
      const name = stripMarkdownExt(entry.basename || entry.name || "").toLowerCase();
      const rel = String(entry.relativePath || "").toLowerCase();
      return name.includes(q) || rel.includes(q);
    })
    .sort((a, b) => new Date(b.modifiedAt || 0).getTime() - new Date(a.modifiedAt || 0).getTime())
    .slice(0, MAX_RESULTS);

  const results = await Promise.all(
    candidates.map(async (entry) => {
      const rel = String(entry.relativePath || "");
      const isJournal = rel.startsWith("journals/");
      const pageTitle = stripMarkdownExt(entry.basename || entry.name || "").replace(/___/g, "/");
      const url = buildLogseqPageURL(graphName, pageTitle);
      let content = "";
      try {
        content = String((await flit.fs.read(entry.path)) || "").slice(0, MAX_PREVIEW_CHARS);
      } catch {
        content = "*Unable to preview page contents.*";
      }

      return {
        id: rel,
        title: pageTitle,
        subtitle: isJournal ? "Journal" : "Page",
        kindHint: isJournal ? "Journal" : "Page",
        icon: isJournal ? "sf:calendar" : "sf:doc.text",
        data: { path: entry.path, url, pageTitle },
        preview: {
          type: "markdown",
          title: pageTitle,
          content: content || "*Empty page*",
          metadata: [{ label: "Type", value: isJournal ? "Journal" : "Page" }],
        },
        secondaryActions: [
          {
            id: "open-logseq",
            title: "Open in Logseq",
            icon: "app:Logseq",
            shortcut: "↩",
            type: "openURL",
            value: url,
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
    items: results,
    message: results.length === 0 ? "No matching Logseq pages found." : undefined,
  };
}

export async function run(stepId, item, ctx) {
  const { graphName } = graphConfig(ctx);

  if (stepId === "today") {
    const url = graphName
      ? `logseq://graph/${encodeURIComponent(graphName)}?page=today`
      : "logseq://";
    await flit.openURL(url);
    return { message: "Opened today's journal", shouldDismiss: true };
  }

  if (stepId === "search-pages") {
    const url = (item && item.data && item.data.url) || "logseq://";
    await flit.openURL(url);
    return { message: `Opened ${item && item.title ? item.title : "page"}`, shouldDismiss: true };
  }

  if (stepId === "open") {
    await flit.openURL("logseq://");
    return { shouldDismiss: true };
  }

  return { shouldDismiss: false };
}
