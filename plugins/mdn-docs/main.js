const MDN_BASE = "https://developer.mozilla.org";

function stripHTML(str) {
  return String(str || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x2F;/g, "/")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .trim();
}

function mapDoc(doc) {
  const path = doc.mdn_url || "/en-US/docs/Web";
  const url = path.startsWith("http") ? path : `${MDN_BASE}${path}`;
  const title = stripHTML(doc.title);
  const summary = stripHTML(doc.summary || "MDN Web Docs reference");
  const slug = doc.slug || path.replace(/^\/en-US\/docs\//i, "");

  return {
    id: `mdn:${slug}`,
    title,
    subtitle: `${slug} · ${summary}`,
    icon: "sf:book.fill:#83D0F2",
    data: { url, title, slug },
    preview: {
      type: "markdown",
      title,
      content: [
        `### ${title}`,
        "",
        summary,
        "",
        `**Path:** \`${slug}\``,
        `**URL:** ${url}`
      ].join("\n"),
      metadata: [
        { label: "Locale", value: doc.locale || "en-us" },
        { label: "Score", value: typeof doc.score === "number" ? doc.score.toFixed(1) : "—" }
      ]
    },
    secondaryActions: [
      { id: "open-mdn", title: "Open on MDN", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: url },
      { id: "copy-url", title: "Copy URL", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: url }
    ]
  };
}

export async function items(stepId, query, ctx) {
  const q = (query || "").trim();
  if (!q) {
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        {
          id: "mdn-hint",
          title: "Type to search MDN Web Docs",
          subtitle: "Examples: Array, fetch, CSS grid, Promise, localStorage",
          icon: "badge:MDN:#83D0F2",
          data: { url: "https://developer.mozilla.org/en-US/docs/Web" },
          preview: {
            type: "markdown",
            title: "MDN Web Docs",
            content: "Search documentation for **JavaScript**, **CSS**, **HTML**, and **Web APIs**.\n\nPress **Return** to open the selected reference in your browser.",
            metadata: []
          },
          secondaryActions: [
            { id: "open-mdn-home", title: "Open MDN Home", icon: "sf:safari", type: "openURL", value: "https://developer.mozilla.org/en-US/docs/Web" }
          ]
        }
      ]
    };
  }

  const cacheKey = `mdn:search:${q.toLowerCase()}`;
  const cached = await flit.cache.get(cacheKey);
  let data;
  if (cached) {
    data = typeof cached === "string" ? JSON.parse(cached) : cached;
  } else {
    const res = await flit.fetch(`${MDN_BASE}/api/v1/search?q=${encodeURIComponent(q)}&locale=en-US&size=15`);
    if (!res.ok) {
      throw new Error(`MDN API returned HTTP ${res.status}`);
    }
    data = await res.json();
    await flit.cache.set(cacheKey, data, 600);
  }

  const docs = (data && data.documents) || [];
  return {
    view: "listWithPreview",
    showPreview: true,
    items: docs.map(mapDoc),
    message: docs.length === 0 ? `No MDN docs found for "${q}".` : undefined
  };
}

export async function run(stepId, item, ctx) {
  const url = (item && item.data && item.data.url) || `${MDN_BASE}/en-US/docs/Web`;
  return {
    openURL: url,
    message: `Opened ${(item && item.title) || "MDN Docs"}`,
    shouldDismiss: true
  };
}
