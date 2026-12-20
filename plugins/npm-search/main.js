const SEARCH_URL = "https://registry.npmjs.org/-/v1/search";

function formatNumber(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

function normalizeRepoURL(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@github\.com\//, "https://github.com/")
    .replace(/\.git$/, "");
}

function mapPackage(entry) {
  const pkg = entry.package || {};
  const name = pkg.name || "";
  const version = pkg.version || "latest";
  const desc = (pkg.description || "No description provided.").trim();
  const links = pkg.links || {};
  const npmURL = links.npm || `https://www.npmjs.com/package/${encodeURIComponent(name)}`;
  const repoURL = normalizeRepoURL(links.repository || links.homepage || "");
  const installCmd = `npm install ${name}`;
  const weekly = entry.downloads ? formatNumber(entry.downloads.weekly) : "—";
  const monthly = entry.downloads ? formatNumber(entry.downloads.monthly) : "—";
  const license = pkg.license || "—";
  const updated = (entry.updated || pkg.date || "").slice(0, 10) || "—";
  const keywords = Array.isArray(pkg.keywords) && pkg.keywords.length > 0
    ? pkg.keywords.slice(0, 8).join(", ")
    : "—";

  const markdown = [
    `## ${name} \`v${version}\``,
    "",
    desc,
    "",
    "```bash",
    installCmd,
    "```",
    "",
    `**Weekly Downloads:** ${weekly}  •  **Monthly:** ${monthly}  •  **License:** ${license}`,
    `**Keywords:** ${keywords}`
  ].join("\n");

  const secondaryActions = [
    { id: "copy-install", title: `Copy "${installCmd}"`, icon: "sf:terminal", shortcut: "⌘C", type: "copyText", value: installCmd },
    { id: "open-npm", title: "Open on npmjs.com", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: npmURL }
  ];
  if (repoURL && repoURL.startsWith("http")) {
    secondaryActions.push({ id: "open-repo", title: "Open Repository", icon: "sf:chevron.left.forwardslash.chevron.right", type: "openURL", value: repoURL });
  }

  return {
    id: `npm:${name}`,
    title: name,
    subtitle: `v${version} · ${weekly}/wk · ${desc}`,
    icon: "badge:npm:#CB3837",
    data: {
      name,
      version,
      description: desc,
      license,
      weekly,
      monthly,
      updated,
      keywords,
      npmURL,
      repoURL,
      installCmd
    },
    preview: {
      type: "markdown",
      title: `${name}@${version}`,
      content: markdown,
      metadata: [
        { label: "Version", value: version },
        { label: "Weekly", value: weekly },
        { label: "License", value: license },
        { label: "Updated", value: updated }
      ]
    },
    secondaryActions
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
          id: "npm-hint",
          title: "Type a package name to search npm",
          subtitle: "Examples: react, zod, tailwindcss, typescript",
          icon: "badge:npm:#CB3837",
          data: { npmURL: "https://www.npmjs.com", isHint: "true" },
          preview: {
            type: "markdown",
            title: "npm Package Search",
            content: "Search over 2 million packages on `registry.npmjs.org`.\n\n- Press **Return** to open the full package detail card.\n- Press **⌘K** to copy `npm install <pkg>`, open npmjs.com, or open the repository.",
            metadata: []
          },
          secondaryActions: [
            { id: "open-npm-home", title: "Open npmjs.com", icon: "sf:safari", type: "openURL", value: "https://www.npmjs.com" }
          ]
        }
      ]
    };
  }

  const cacheKey = `npm:search:${q.toLowerCase()}`;
  const cached = await flit.cache.get(cacheKey);
  let data;
  if (cached) {
    data = typeof cached === "string" ? JSON.parse(cached) : cached;
  } else {
    const res = await flit.fetch(`${SEARCH_URL}?text=${encodeURIComponent(q)}&size=15`);
    if (!res.ok) {
      throw new Error(`npm registry returned HTTP ${res.status}`);
    }
    data = await res.json();
    await flit.cache.set(cacheKey, data, 300);
  }

  const objects = (data && data.objects) || [];
  return {
    view: "listWithPreview",
    showPreview: true,
    items: objects.map(mapPackage),
    message: objects.length === 0 ? `No npm packages found for "${q}".` : undefined
  };
}

export async function run(stepId, item, ctx) {
  const d = (item && item.data) || {};
  if (d.isHint === "true") {
    return { openURL: "https://www.npmjs.com", message: "Opened npmjs.com", shouldDismiss: true };
  }
  const actions = [
    { id: "copy-install", title: "Copy Install", icon: "sf:doc.on.doc", type: "copyText", value: d.installCmd },
    { id: "open-npm", title: "Open npmjs", icon: "sf:safari", type: "openURL", value: d.npmURL }
  ];
  if (d.repoURL && d.repoURL.startsWith("http")) {
    actions.push({ id: "open-repo", title: "Open Repo", icon: "sf:chevron.left.forwardslash.chevron.right", type: "openURL", value: d.repoURL });
  }

  const markdown = [
    d.description || "No description provided.",
    "",
    "### Install",
    "```bash",
    d.installCmd,
    "```",
    "",
    `**Keywords:** ${d.keywords || "—"}`
  ].join("\n");

  return {
    shouldDismiss: false,
    detail: {
      title: d.name || item.title,
      subtitle: `v${d.version || "latest"} · ${d.license || "—"}`,
      markdown,
      metadata: [
        { label: "Version", value: d.version || "—" },
        { label: "Weekly", value: d.weekly || "—" },
        { label: "Monthly", value: d.monthly || "—" },
        { label: "Updated", value: d.updated || "—" }
      ],
      actions
    }
  };
}
