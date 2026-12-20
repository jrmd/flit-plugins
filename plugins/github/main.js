const API_BASE = "https://api.github.com";

function buildHeaders(ctx) {
  const settings = (ctx && ctx.settings) || {};
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Flit-Plugin-GitHub/1.0"
  };
  const token = (settings.token || "").trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function hasToken(ctx) {
  const settings = (ctx && ctx.settings) || {};
  return Boolean((settings.token || "").trim());
}

function formatCount(n) {
  if (typeof n !== "number") return "0";
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

function trimBody(text, maxLen = 600) {
  const clean = (text || "").trim();
  if (!clean) return "_No description provided._";
  return clean.length > maxLen ? `${clean.slice(0, maxLen).trim()}…` : clean;
}

function formatDate(iso) {
  if (!iso) return "Unknown";
  return String(iso).slice(0, 10);
}

function mapRepoItem(repo) {
  const url = repo.html_url || `https://github.com/${repo.full_name}`;
  const stars = formatCount(repo.stargazers_count);
  const forks = formatCount(repo.forks_count);
  const language = repo.language || "Unknown";
  const desc = (repo.description || "No description").trim();
  const topics = Array.isArray(repo.topics) && repo.topics.length > 0
    ? `\n\n**Topics:** ${repo.topics.slice(0, 8).join(", ")}`
    : "";

  const markdown = [
    `### ${repo.full_name}`,
    "",
    desc,
    "",
    `**Language:** ${language}  •  **Stars:** ${stars}  •  **Forks:** ${forks}`,
    `**Open Issues:** ${repo.open_issues_count ?? 0}  •  **Updated:** ${formatDate(repo.updated_at)}`,
    topics
  ].join("\n").trim();

  return {
    id: `repo:${repo.id}`,
    title: repo.full_name,
    subtitle: `★ ${stars} · ${language} · ${desc}`,
    icon: "sf:book.closed.fill:#6E5494",
    data: {
      url,
      fullName: repo.full_name
    },
    preview: {
      type: "markdown",
      title: repo.full_name,
      content: markdown,
      metadata: [
        { label: "Stars", value: stars },
        { label: "Forks", value: forks },
        { label: "Language", value: language },
        { label: "Updated", value: formatDate(repo.updated_at) }
      ]
    },
    secondaryActions: [
      { id: "open-repo", title: "Open Repository", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: url },
      { id: "open-issues", title: "Open Issues", icon: "sf:smallcircle.filled.circle", type: "openURL", value: `${url}/issues` },
      { id: "open-prs", title: "Open Pull Requests", icon: "sf:arrow.triangle.pull", type: "openURL", value: `${url}/pulls` },
      { id: "copy-url", title: "Copy URL", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: url },
      { id: "copy-clone", title: "Copy git clone", icon: "sf:terminal", type: "copyText", value: `git clone ${url}.git` }
    ]
  };
}

function mapIssueItem(issue, isPRFallback) {
  const url = issue.html_url || "https://github.com/pulls";
  const isPR = isPRFallback || Boolean(issue.pull_request);
  const state = (issue.state || "open").toUpperCase();
  const repoPath = (issue.repository_url || "").replace(`${API_BASE}/repos/`, "");
  const author = (issue.user && issue.user.login) || "unknown";
  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean)
    : [];
  const labelLine = labels.length > 0 ? `\n\n**Labels:** ${labels.join(", ")}` : "";

  const markdown = [
    `### ${issue.title}`,
    "",
    `**${repoPath || "GitHub"}** #${issue.number} · **${state}** · by @${author}`,
    "",
    trimBody(issue.body, 700),
    labelLine
  ].join("\n").trim();

  return {
    id: `${isPR ? "pr" : "issue"}:${issue.id}`,
    title: issue.title,
    subtitle: `${repoPath ? `${repoPath} ` : ""}#${issue.number} · ${state} · @${author}`,
    icon: isPR ? "sf:arrow.triangle.pull:#3FB950" : "sf:smallcircle.filled.circle:#3FB950",
    data: {
      url,
      title: issue.title
    },
    preview: {
      type: "markdown",
      title: `${repoPath} #${issue.number}`,
      content: markdown,
      metadata: [
        { label: "State", value: state },
        { label: "Author", value: `@${author}` },
        { label: "Comments", value: String(issue.comments ?? 0) },
        { label: "Updated", value: formatDate(issue.updated_at) }
      ]
    },
    secondaryActions: [
      { id: "open-item", title: isPR ? "Open Pull Request" : "Open Issue", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: url },
      { id: "copy-url", title: "Copy URL", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: url }
    ]
  };
}

async function fetchJSON(url, ctx, cacheKey, ttlSeconds) {
  if (cacheKey) {
    const cached = await flit.cache.get(cacheKey);
    if (cached) {
      return typeof cached === "string" ? JSON.parse(cached) : cached;
    }
  }
  const res = await flit.fetch(url, { headers: buildHeaders(ctx) });
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error("GitHub API rate limit reached. Add an optional token in Flit Settings → Plugins → GitHub.");
    }
    if (res.status === 401) {
      throw new Error("GitHub token is invalid or expired. Update it in Flit Settings → Plugins → GitHub.");
    }
    throw new Error(`GitHub API returned HTTP ${res.status}`);
  }
  const data = await res.json();
  if (cacheKey) {
    await flit.cache.set(cacheKey, data, ttlSeconds || 120);
  }
  return data;
}

export async function items(stepId, query, ctx) {
  const q = (query || "").trim();

  if (stepId === "search-repos") {
    const searchQuery = q || "stars:>50000";
    const url = `${API_BASE}/search/repositories?q=${encodeURIComponent(searchQuery)}&sort=stars&order=desc&per_page=15`;
    const cacheKey = `gh:repos:${searchQuery.toLowerCase()}`;
    const data = await fetchJSON(url, ctx, cacheKey, q ? 120 : 600);
    const list = (data && data.items) || [];
    return {
      view: "listWithPreview",
      showPreview: true,
      items: list.map(mapRepoItem),
      message: list.length === 0 ? `No repositories found for "${searchQuery}".` : undefined
    };
  }

  if (stepId === "my-prs") {
    if (!hasToken(ctx)) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [
          {
            id: "open-pulls-web",
            title: "Open Pull Requests on GitHub",
            subtitle: "Add an optional GitHub token in Settings to list your PRs inline",
            icon: "sf:arrow.triangle.pull:#3FB950",
            data: { url: "https://github.com/pulls" },
            preview: {
              type: "markdown",
              title: "My Pull Requests",
              content: "Add a GitHub Personal Access Token in **Flit Settings → Plugins → GitHub** to list your open pull requests right inside Flit.\n\nPress **Return** to open `https://github.com/pulls` in your browser.",
              metadata: [
                { label: "Token", value: "Not configured" },
                { label: "Storage", value: "macOS Keychain" }
              ]
            },
            secondaryActions: [
              { id: "open-pulls", title: "Open github.com/pulls", icon: "sf:safari", type: "openURL", value: "https://github.com/pulls" }
            ]
          }
        ]
      };
    }
    const prQuery = q ? `is:pr is:open author:@me ${q}` : "is:pr is:open author:@me";
    const url = `${API_BASE}/search/issues?q=${encodeURIComponent(prQuery)}&sort=updated&order=desc&per_page=20`;
    const data = await fetchJSON(url, ctx, `gh:prs:${prQuery.toLowerCase()}`, 60);
    const list = (data && data.items) || [];
    return {
      view: "listWithPreview",
      showPreview: true,
      items: list.map((it) => mapIssueItem(it, true)),
      message: list.length === 0 ? "No open pull requests found." : undefined
    };
  }

  if (stepId === "search-issues") {
    const issueQuery = q ? `is:issue ${q}` : "is:issue is:open stars:>5000";
    if (!q) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [
          {
            id: "search-issues-hint",
            title: "Type to search GitHub issues",
            subtitle: "Example: repo:apple/swift crash or label:bug memory leak",
            icon: "sf:magnifyingglass:#6E5494",
            data: { url: "https://github.com/issues" },
            preview: {
              type: "markdown",
              title: "Search GitHub Issues",
              content: "Type any keyword or GitHub search qualifier:\n\n- `repo:owner/name bug`\n- `is:open label:help-wanted`\n- `author:username`\n\nPress **Return** to open `https://github.com/issues`.",
              metadata: []
            },
            secondaryActions: [
              { id: "open-issues-web", title: "Open github.com/issues", icon: "sf:safari", type: "openURL", value: "https://github.com/issues" }
            ]
          }
        ]
      };
    }
    const url = `${API_BASE}/search/issues?q=${encodeURIComponent(issueQuery)}&sort=updated&order=desc&per_page=15`;
    const data = await fetchJSON(url, ctx, `gh:issues:${issueQuery.toLowerCase()}`, 120);
    const list = (data && data.items) || [];
    return {
      view: "listWithPreview",
      showPreview: true,
      items: list.map((it) => mapIssueItem(it, false)),
      message: list.length === 0 ? `No issues found for "${q}".` : undefined
    };
  }

  return [];
}

export async function run(stepId, item, ctx) {
  const url = item && item.data && item.data.url;
  if (url) {
    return {
      openURL: url,
      message: `Opened ${(item && item.title) || url}`,
      shouldDismiss: true
    };
  }
  return {
    openURL: "https://github.com",
    message: "Opened GitHub",
    shouldDismiss: true
  };
}
