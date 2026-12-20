const ALGOLIA_API = "https://hn.algolia.com/api/v1";

function extractDomain(url) {
  if (!url) return "news.ycombinator.com";
  const match = String(url).match(/^https?:\/\/(?:www\.)?([^/?#]+)/i);
  return match ? match[1] : "news.ycombinator.com";
}

function stripHTML(str) {
  return String(str || "")
    .replace(/<p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#x2F;/g, "/")
    .trim();
}

function mapStory(hit) {
  const objectID = String(hit.objectID || hit.story_id || "");
  const title = hit.title || hit.story_title || "(Untitled)";
  const commentsURL = `https://news.ycombinator.com/item?id=${encodeURIComponent(objectID)}`;
  const articleURL = hit.url || commentsURL;
  const domain = extractDomain(hit.url);
  const points = typeof hit.points === "number" ? hit.points : 0;
  const comments = typeof hit.num_comments === "number" ? hit.num_comments : 0;
  const author = hit.author || "unknown";
  const date = (hit.created_at || "").slice(0, 10) || "—";
  const body = hit.story_text ? stripHTML(hit.story_text) : "";
  const snippet = body.length > 600 ? `${body.slice(0, 600).trim()}…` : body;

  const lines = [
    `### ${title}`,
    "",
    `**${domain}** · ${points} points · ${comments} comments · by \`${author}\``
  ];
  if (snippet) {
    lines.push("", snippet);
  }
  if (hit.url) {
    lines.push("", `**Article:** ${articleURL}`);
  }
  lines.push(`**Comments:** ${commentsURL}`);

  return {
    id: `hn:${objectID}`,
    title,
    subtitle: `${points} pts · ${comments} comments · ${domain}`,
    icon: "badge:HN:#FF6600",
    data: {
      articleURL,
      commentsURL,
      title
    },
    preview: {
      type: "markdown",
      title,
      content: lines.join("\n"),
      metadata: [
        { label: "Points", value: String(points) },
        { label: "Comments", value: String(comments) },
        { label: "Author", value: author },
        { label: "Date", value: date }
      ]
    },
    secondaryActions: [
      { id: "open-article", title: "Open Article", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: articleURL },
      { id: "open-comments", title: "Open Comments", icon: "sf:bubble.left.and.bubble.right", shortcut: "⌘⇧O", type: "openURL", value: commentsURL },
      { id: "copy-link", title: "Copy Article Link", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: articleURL },
      { id: "copy-comments", title: "Copy Comments Link", icon: "sf:link", type: "copyText", value: commentsURL }
    ]
  };
}

export async function items(stepId, query, ctx) {
  const q = (query || "").trim();
  const isTop = stepId === "top-stories";
  const cacheKey = isTop
    ? `hn:top:${q.toLowerCase()}`
    : `hn:search:${q.toLowerCase()}`;

  let url;
  if (isTop) {
    url = q
      ? `${ALGOLIA_API}/search?tags=front_page&query=${encodeURIComponent(q)}&hitsPerPage=30`
      : `${ALGOLIA_API}/search?tags=front_page&hitsPerPage=30`;
  } else if (!q) {
    url = `${ALGOLIA_API}/search?tags=front_page&hitsPerPage=25`;
  } else {
    url = `${ALGOLIA_API}/search?tags=story&query=${encodeURIComponent(q)}&hitsPerPage=25`;
  }

  const cached = await flit.cache.get(cacheKey);
  let data;
  if (cached) {
    data = typeof cached === "string" ? JSON.parse(cached) : cached;
  } else {
    const res = await flit.fetch(url);
    if (!res.ok) {
      throw new Error(`Hacker News API returned HTTP ${res.status}`);
    }
    data = await res.json();
    await flit.cache.set(cacheKey, data, isTop ? 180 : 300);
  }

  const hits = (data && data.hits) || [];
  return {
    view: "listWithPreview",
    showPreview: true,
    items: hits.map(mapStory),
    message: hits.length === 0 ? `No Hacker News stories found for "${q}".` : undefined
  };
}

export async function run(stepId, item, ctx) {
  const d = (item && item.data) || {};
  const url = d.articleURL || d.commentsURL || "https://news.ycombinator.com";
  return {
    openURL: url,
    message: `Opened ${d.title || "Hacker News"}`,
    shouldDismiss: true
  };
}
