const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function randomUUIDv4() {
  const bytes = new Array(16);
  if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 16; i++) bytes[i] = buf[i];
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Pure JS UTF-8 encode/decode so we have zero dependency on Buffer/TextEncoder/btoa/atob in JavaScriptCore
function stringToUTF8Bytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return bytes;
}

function utf8BytesToString(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0 && i < bytes.length) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0 && i + 1 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if (b1 >= 0xf0 && i + 2 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      const cp = (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function base64Encode(input) {
  const bytes = stringToUTF8Bytes(input);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i];
    const hasB2 = i + 1 < bytes.length;
    const hasB3 = i + 2 < bytes.length;
    const b2 = hasB2 ? bytes[i + 1] : 0;
    const b3 = hasB3 ? bytes[i + 2] : 0;

    out += B64_CHARS[b1 >> 2];
    out += B64_CHARS[((b1 & 0x03) << 4) | (b2 >> 4)];
    out += hasB2 ? B64_CHARS[((b2 & 0x0f) << 2) | (b3 >> 6)] : "=";
    out += hasB3 ? B64_CHARS[b3 & 0x3f] : "=";
  }
  return out;
}

function base64Decode(input) {
  const cleaned = input.replace(/[\s]+/g, "");
  if (!cleaned) return "";
  if (cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new Error("Invalid Base64 input");
  }
  const bytes = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c1 = B64_CHARS.indexOf(cleaned[i]);
    const c2 = B64_CHARS.indexOf(cleaned[i + 1]);
    const c3 = cleaned[i + 2] === "=" ? -1 : B64_CHARS.indexOf(cleaned[i + 2]);
    const c4 = cleaned[i + 3] === "=" ? -1 : B64_CHARS.indexOf(cleaned[i + 3]);
    if (c1 < 0 || c2 < 0) throw new Error("Invalid Base64 character");

    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) bytes.push(((c2 & 0x0f) << 4) | (c3 >> 2));
    if (c4 >= 0) bytes.push(((c3 & 0x03) << 6) | c4);
  }
  return utf8BytesToString(bytes);
}

function wordsFrom(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function makeItem(id, title, subtitle, value, icon) {
  return {
    id,
    title,
    subtitle,
    icon: icon || "sf:number.square.fill:#10B981",
    data: { title, subtitle, value },
    preview: {
      type: "code",
      title: subtitle,
      content: value,
      language: "text",
      metadata: [
        { label: "Length", value: `${value.length} chars` },
        { label: "Mode", value: "Offline (zero permissions)" }
      ]
    },
    secondaryActions: []
  };
}

export async function items(stepId, query, ctx) {
  const q = query || "";
  const trimmed = q.trim();

  if (stepId === "uuid") {
    const id1 = randomUUIDv4();
    const id2 = id1.toUpperCase();
    const id3 = id1.replace(/-/g, "");
    const batch = [randomUUIDv4(), randomUUIDv4(), randomUUIDv4(), randomUUIDv4(), randomUUIDv4()].join("\n");
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        makeItem("uuid-lower", id1, "UUID v4 (lowercase)", id1, "sf:key.fill:#10B981"),
        makeItem("uuid-upper", id2, "UUID v4 (UPPERCASE)", id2, "sf:key.fill:#10B981"),
        makeItem("uuid-compact", id3, "UUID v4 (no dashes)", id3, "sf:key.fill:#10B981"),
        makeItem("uuid-batch", "Batch of 5 UUIDs", "Five fresh RFC 4122 v4 UUIDs", batch, "sf:list.bullet:#10B981")
      ]
    };
  }

  if (stepId === "timestamp") {
    let date = new Date();
    let sourceLabel = "Current time";
    if (trimmed) {
      if (/^-?\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        date = new Date(trimmed.length >= 13 ? num : num * 1000);
        sourceLabel = `Parsed from Unix (${trimmed})`;
      } else {
        const parsed = new Date(trimmed);
        if (!Number.isNaN(parsed.getTime())) {
          date = parsed;
          sourceLabel = "Parsed from date string";
        } else {
          return {
            view: "listWithPreview",
            showPreview: true,
            items: [makeItem("ts-invalid", "Unrecognized timestamp", "Enter Unix seconds, ms, or ISO-8601 date", trimmed, "sf:exclamationmark.triangle:#F59E0B")]
          };
        }
      }
    }
    const iso = date.toISOString();
    const unixSec = String(Math.floor(date.getTime() / 1000));
    const unixMs = String(date.getTime());
    const utc = date.toUTCString();
    const dateOnly = iso.slice(0, 10);
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        makeItem("ts-iso", iso, `ISO 8601 · ${sourceLabel}`, iso, "sf:clock.fill:#10B981"),
        makeItem("ts-sec", unixSec, `Unix Seconds · ${sourceLabel}`, unixSec, "sf:clock.fill:#10B981"),
        makeItem("ts-ms", unixMs, `Unix Milliseconds · ${sourceLabel}`, unixMs, "sf:clock.fill:#10B981"),
        makeItem("ts-utc", utc, "RFC 7231 / UTC String", utc, "sf:clock.fill:#10B981"),
        makeItem("ts-date", dateOnly, "Date (YYYY-MM-DD)", dateOnly, "sf:calendar:#10B981")
      ]
    };
  }

  if (stepId === "slugify") {
    const sample = trimmed || "Hello World Example 2026!";
    const words = wordsFrom(sample);
    const kebab = words.join("-");
    const snake = words.join("_");
    const constant = snake.toUpperCase();
    const camel = words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join("");
    const pascal = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        makeItem("slug-kebab", kebab, "kebab-case", kebab, "sf:textformat.abc:#10B981"),
        makeItem("slug-snake", snake, "snake_case", snake, "sf:textformat.abc:#10B981"),
        makeItem("slug-camel", camel, "camelCase", camel, "sf:textformat.abc:#10B981"),
        makeItem("slug-pascal", pascal, "PascalCase", pascal, "sf:textformat.abc:#10B981"),
        makeItem("slug-const", constant, "CONSTANT_CASE", constant, "sf:textformat.abc:#10B981")
      ]
    };
  }

  if (stepId === "base64-encode") {
    const input = q || "hello world";
    const encoded = base64Encode(input);
    const urlSafe = encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        makeItem("b64-std", encoded, trimmed ? "Base64 Encoded" : "Example: base64('hello world')", encoded, "sf:lock.fill:#10B981"),
        makeItem("b64-url", urlSafe, "Base64 URL-safe (no padding)", urlSafe, "sf:lock.fill:#10B981")
      ]
    };
  }

  if (stepId === "base64-decode") {
    const input = trimmed || "aGVsbG8gd29ybGQ=";
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.length % 4 === 0 ? normalized : normalized + "=".repeat(4 - (normalized.length % 4));
    try {
      const decoded = base64Decode(padded);
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [makeItem("b64-dec", decoded, trimmed ? "Base64 Decoded" : "Example decode", decoded, "sf:lock.open.fill:#10B981")]
      };
    } catch (err) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [makeItem("b64-err", "Invalid Base64 string", String(err.message || err), input, "sf:exclamationmark.triangle:#F59E0B")]
      };
    }
  }

  if (stepId === "url-encode") {
    const input = q || "https://example.com/search?q=hello world&a=1";
    const comp = encodeURIComponent(input);
    const full = encodeURI(input);
    return {
      view: "listWithPreview",
      showPreview: true,
      items: [
        makeItem("url-comp", comp, "encodeURIComponent", comp, "sf:link:#10B981"),
        makeItem("url-full", full, "encodeURI (preserves URL separators)", full, "sf:link:#10B981")
      ]
    };
  }

  if (stepId === "url-decode") {
    const input = trimmed || "hello%20world%20%26%20friends";
    try {
      const decoded = decodeURIComponent(input.replace(/\+/g, " "));
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [makeItem("url-dec", decoded, trimmed ? "URL Decoded" : "Example decode", decoded, "sf:link.badge.plus:#10B981")]
      };
    } catch {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [makeItem("url-err", "Invalid percent-encoding", "Check for incomplete % sequences", input, "sf:exclamationmark.triangle:#F59E0B")]
      };
    }
  }

  return [];
}

export async function run(stepId, item, ctx) {
  const d = (item && item.data) || {};
  const value = d.value || (item && item.title) || "";
  return {
    shouldDismiss: false,
    detail: {
      title: d.subtitle || "Result",
      subtitle: "Zero-permission offline utility",
      markdown: `\`\`\`text\n${value}\n\`\`\`\n\nSelect the output above and press **⌘C** to copy.`,
      metadata: [
        { label: "Length", value: `${value.length} chars` },
        { label: "Permissions", value: "None (offline)" }
      ],
      actions: []
    },
    message: value
  };
}
