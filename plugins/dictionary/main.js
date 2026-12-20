const DICT_API = "https://api.dictionaryapi.dev/api/v2/entries/en";

function buildMarkdown(entries) {
  const lines = [];
  for (const entry of entries.slice(0, 2)) {
    const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
    for (const meaning of meanings) {
      const pos = meaning.partOfSpeech || "definition";
      lines.push(`### *${pos}*`);
      const defs = Array.isArray(meaning.definitions) ? meaning.definitions.slice(0, 4) : [];
      defs.forEach((d, idx) => {
        lines.push(`${idx + 1}. ${d.definition}`);
        if (d.example) {
          lines.push(`   > "${d.example}"`);
        }
      });
      if (Array.isArray(meaning.synonyms) && meaning.synonyms.length > 0) {
        lines.push("", `**Synonyms:** ${meaning.synonyms.slice(0, 8).join(", ")}`);
      }
      if (Array.isArray(meaning.antonyms) && meaning.antonyms.length > 0) {
        lines.push(`**Antonyms:** ${meaning.antonyms.slice(0, 6).join(", ")}`);
      }
      lines.push("");
    }
  }
  return lines.join("\n").trim();
}

function getPhonetic(entry) {
  if (entry.phonetic) return entry.phonetic;
  if (Array.isArray(entry.phonetics)) {
    const found = entry.phonetics.find((p) => p && p.text);
    if (found) return found.text;
  }
  return "";
}

function buildFirstSummary(entry) {
  const firstMeaning = (entry.meanings && entry.meanings[0]) || {};
  const firstDef = (firstMeaning.definitions && firstMeaning.definitions[0]) || {};
  return `${firstMeaning.partOfSpeech ? `(${firstMeaning.partOfSpeech}) ` : ""}${firstDef.definition || ""}`;
}

export async function items(stepId, query, ctx) {
  const word = (query || "").trim();
  if (!word) {
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        {
          id: "dict-hint",
          title: "Type a word to define",
          subtitle: "Examples: ephemeral, serendipity, pragmatic, ubiquitous",
          icon: "sf:character.book.closed.fill:#6366F1",
          data: { isHint: "true" },
          preview: {
            type: "markdown",
            title: "Dictionary",
            content: "Powered by `api.dictionaryapi.dev`.\n\nType any English word and press **Return** to open a formatted detail card with phonetics, examples, and synonyms.",
            metadata: []
          },
          secondaryActions: []
        }
      ]
    };
  }

  const normalized = word.toLowerCase();
  const cacheKey = `dict:en:${normalized}`;
  let entries = await flit.cache.get(cacheKey);
  if (typeof entries === "string") {
    entries = JSON.parse(entries);
  }

  if (!entries) {
    const res = await flit.fetch(`${DICT_API}/${encodeURIComponent(normalized)}`);
    if (res.status === 404) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [
          {
            id: `notfound:${normalized}`,
            title: `No definition found for "${word}"`,
            subtitle: "Press Return to search on Wiktionary",
            icon: "sf:questionmark.circle:#9CA3AF",
            data: {
              word,
              notFound: "true",
              wiktionaryURL: `https://en.wiktionary.org/wiki/${encodeURIComponent(normalized)}`
            },
            preview: {
              type: "markdown",
              title: word,
              content: `No English dictionary entry was found for **${word}**.\n\nPress **Return** to open Wiktionary.`,
              metadata: []
            },
            secondaryActions: [
              { id: "open-wiktionary", title: "Search Wiktionary", icon: "sf:safari", type: "openURL", value: `https://en.wiktionary.org/wiki/${encodeURIComponent(normalized)}` }
            ]
          }
        ]
      };
    }
    if (!res.ok) {
      throw new Error(`Dictionary API returned HTTP ${res.status}`);
    }
    entries = await res.json();
    await flit.cache.set(cacheKey, entries, 86400);
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  const primary = entries[0];
  const phonetic = getPhonetic(primary);
  const wiktionaryURL = (Array.isArray(primary.sourceUrls) && primary.sourceUrls[0])
    || `https://en.wiktionary.org/wiki/${encodeURIComponent(primary.word || normalized)}`;
  const markdown = buildMarkdown(entries);
  const summary = buildFirstSummary(primary);
  const meaningCount = entries.reduce((acc, e) => acc + ((e.meanings && e.meanings.length) || 0), 0);

  return {
    view: "listWithPreview",
    showPreview: true,
    items: [
      {
        id: `word:${primary.word || normalized}`,
        title: primary.word || word,
        subtitle: `${phonetic ? `${phonetic} · ` : ""}${summary}`,
        icon: "sf:character.book.closed.fill:#6366F1",
        data: {
          word: primary.word || word,
          phonetic,
          markdown,
          summary,
          wiktionaryURL,
          meaningCount: String(meaningCount)
        },
        preview: {
          type: "markdown",
          title: `${primary.word || word}${phonetic ? `  ${phonetic}` : ""}`,
          content: markdown,
          metadata: [
            { label: "Phonetic", value: phonetic || "—" },
            { label: "Meanings", value: String(meaningCount) }
          ]
        },
        secondaryActions: [
          { id: "copy-def", title: "Copy First Definition", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value: `${primary.word || word}: ${summary}` },
          { id: "open-wiktionary", title: "Open Wiktionary", icon: "sf:safari", shortcut: "⌘O", type: "openURL", value: wiktionaryURL }
        ]
      }
    ]
  };
}

export async function run(stepId, item, ctx) {
  const d = (item && item.data) || {};
  if (d.isHint === "true") {
    return { message: "Type a word to look up its definition.", shouldDismiss: false };
  }
  if (d.notFound === "true") {
    return {
      openURL: d.wiktionaryURL,
      message: `Opened Wiktionary for "${d.word}"`,
      shouldDismiss: true
    };
  }

  return {
    shouldDismiss: false,
    detail: {
      title: d.word || item.title,
      subtitle: d.phonetic || "English Dictionary",
      markdown: d.markdown || d.summary || "",
      metadata: [
        { label: "Phonetic", value: d.phonetic || "—" },
        { label: "Meanings", value: d.meaningCount || "1" }
      ],
      actions: [
        { id: "copy-def", title: "Copy Definition", icon: "sf:doc.on.doc", type: "copyText", value: `${d.word}: ${d.summary}` },
        { id: "open-wiktionary", title: "Open Wiktionary", icon: "sf:safari", type: "openURL", value: d.wiktionaryURL }
      ]
    }
  };
}
