const BREW_API = "https://formulae.brew.sh/api";
const FORMULA_INDEX_KEY = "brew:index:formulae:v1";
const CASK_INDEX_KEY = "brew:index:casks:v1";
const INDEX_TTL_SECONDS = 86400;

async function getPopularIndex(kind) {
  const key = kind === "cask" ? CASK_INDEX_KEY : FORMULA_INDEX_KEY;
  const cached = await flit.cache.get(key);
  if (cached) {
    return typeof cached === "string" ? JSON.parse(cached) : cached;
  }

  const endpoint = kind === "cask"
    ? `${BREW_API}/analytics/cask-install/30d.json`
    : `${BREW_API}/analytics/install-on-request/30d.json`;

  const res = await flit.fetch(endpoint);
  if (!res.ok) {
    throw new Error(`Homebrew API returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const field = kind === "cask" ? "cask" : "formula";
  const compact = ((data && data.items) || []).slice(0, 1200).map((row) => ({
    n: row[field],
    c: row.count
  })).filter((row) => row.n);

  await flit.cache.set(key, compact, INDEX_TTL_SECONDS);
  return compact;
}

async function fetchSingle(kind, name) {
  const safeName = String(name).trim().toLowerCase();
  if (!safeName || !/^[a-z0-9@._+-]+$/.test(safeName)) return null;
  const cacheKey = `brew:item:${kind}:${safeName}`;
  const cached = await flit.cache.get(cacheKey);
  if (cached) {
    return typeof cached === "string" ? JSON.parse(cached) : cached;
  }
  const endpoint = kind === "cask"
    ? `${BREW_API}/cask/${encodeURIComponent(safeName)}.json`
    : `${BREW_API}/formula/${encodeURIComponent(safeName)}.json`;
  const res = await flit.fetch(endpoint);
  if (!res.ok) return null;
  const json = await res.json();
  await flit.cache.set(cacheKey, json, 3600);
  return json;
}

function buildListItem(kind, name, count) {
  const isCask = kind === "cask";
  const installCmd = isCask ? `brew install --cask ${name}` : `brew install ${name}`;
  const brewURL = isCask
    ? `https://formulae.brew.sh/cask/${encodeURIComponent(name)}`
    : `https://formulae.brew.sh/formula/${encodeURIComponent(name)}`;
  const installsText = count ? `${count} installs (30d)` : "Direct match";

  return {
    id: `${kind}:${name}`,
    title: name,
    subtitle: `${isCask ? "Cask" : "Formula"} · ${installsText}`,
    icon: isCask ? "sf:macwindow:#FBB040" : "sf:terminal.fill:#FBB040",
    data: {
      kind,
      name,
      installCmd,
      brewURL,
      count: count || ""
    },
    preview: {
      type: "markdown",
      title: name,
      content: [
        `### ${name}`,
        "",
        `**Type:** Homebrew ${isCask ? "Cask" : "Formula"}`,
        `**Popularity:** ${installsText}`,
        "",
        "```bash",
        installCmd,
        "```",
        "",
        "Press **Return** for full package details, version, homepage, and dependencies."
      ].join("\n"),
      metadata: [
        { label: "Kind", value: isCask ? "Cask" : "Formula" },
        { label: "30d Installs", value: count || "—" }
      ]
    },
    secondaryActions: [
      { id: "copy-install", title: `Copy "${installCmd}"`, icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: installCmd },
      { id: "open-brew", title: "Open on formulae.brew.sh", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: brewURL }
    ]
  };
}

export async function items(stepId, query, ctx) {
  const kind = stepId === "search-casks" ? "cask" : "formula";
  const q = (query || "").trim().toLowerCase();
  const index = await getPopularIndex(kind);

  let matches;
  if (!q) {
    matches = index.slice(0, 20);
  } else {
    const exact = [];
    const prefix = [];
    const contains = [];
    for (const row of index) {
      const lower = row.n.toLowerCase();
      if (lower === q) exact.push(row);
      else if (lower.startsWith(q)) prefix.push(row);
      else if (lower.includes(q)) contains.push(row);
    }
    matches = exact.concat(prefix, contains).slice(0, 20);

    // If no exact match in top analytics, probe single-package endpoint directly
    if (!exact.length && /^[a-z0-9@._+-]+$/.test(q)) {
      const direct = await fetchSingle(kind, q);
      if (direct) {
        matches.unshift({ n: direct.token || direct.name || q, c: "" });
      }
    }
  }

  return {
    view: "listWithPreview",
    showPreview: true,
    items: matches.map((row) => buildListItem(kind, row.n, row.c)),
    message: matches.length === 0 ? `No Homebrew ${kind} found for "${query}".` : undefined
  };
}

export async function run(stepId, item, ctx) {
  const d = (item && item.data) || {};
  const kind = d.kind || (stepId === "search-casks" ? "cask" : "formula");
  const name = d.name || item.title;
  const info = await fetchSingle(kind, name);

  if (!info) {
    return {
      openURL: d.brewURL,
      message: `Opened ${name} on formulae.brew.sh`,
      shouldDismiss: true
    };
  }

  const isCask = kind === "cask";
  const installCmd = isCask ? `brew install --cask ${name}` : `brew install ${name}`;
  const brewURL = isCask
    ? `https://formulae.brew.sh/cask/${encodeURIComponent(name)}`
    : `https://formulae.brew.sh/formula/${encodeURIComponent(name)}`;
  const version = isCask ? (info.version || "—") : ((info.versions && info.versions.stable) || "—");
  const title = isCask && Array.isArray(info.name) && info.name.length > 0 ? `${info.name[0]} (${name})` : name;
  const desc = info.desc || "No description provided.";
  const homepage = info.homepage || "";
  const license = info.license || "—";
  const deps = !isCask && Array.isArray(info.dependencies) && info.dependencies.length > 0
    ? info.dependencies.slice(0, 12).join(", ")
    : "";

  const lines = [
    desc,
    "",
    "### Install",
    "```bash",
    installCmd,
    "```"
  ];
  if (deps) {
    lines.push("", `**Dependencies:** ${deps}`);
  }
  if (info.caveats) {
    lines.push("", `**Caveats:** ${String(info.caveats).trim()}`);
  }

  const actions = [
    { id: "copy-install", title: "Copy Install", icon: "sf:doc.on.doc", type: "copyText", value: installCmd },
    { id: "open-brew", title: "Open Homebrew", icon: "sf:safari", type: "openURL", value: brewURL }
  ];
  if (homepage && homepage.startsWith("http")) {
    actions.push({ id: "open-home", title: "Homepage", icon: "sf:link", type: "openURL", value: homepage });
  }

  const metadata = [
    { label: "Version", value: String(version) },
    { label: "Tap", value: info.tap || (isCask ? "homebrew/cask" : "homebrew/core") }
  ];
  if (!isCask) metadata.push({ label: "License", value: license });
  if (d.count) metadata.push({ label: "30d Installs", value: d.count });

  return {
    shouldDismiss: false,
    detail: {
      title,
      subtitle: `Homebrew ${isCask ? "Cask" : "Formula"} · v${version}`,
      markdown: lines.join("\n"),
      metadata,
      actions
    }
  };
}
