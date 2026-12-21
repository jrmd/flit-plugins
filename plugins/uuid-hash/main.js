const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_SAFE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const NANOID_ALPHABET = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";
const PASS_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const PASS_LOWER = "abcdefghijklmnopqrstuvwxyz";
const PASS_DIGITS = "0123456789";
const PASS_SYMBOLS = "!@#$%^&*()-_=+[]{}?";
const PASS_ALL = PASS_UPPER + PASS_LOWER + PASS_DIGITS + PASS_SYMBOLS;

// Module-level monotonic state for RFC 9562 UUID v7 batches within the same millisecond.
let lastV7Ms = -1;
let lastV7Seq = 0;

// MARK: - Randomness & Encodings

function hasCSPRNG() {
  return typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function";
}

function randomBytes(byteLength) {
  const buf = new Uint8Array(byteLength);
  if (hasCSPRNG()) {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < byteLength; i++) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return buf;
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function bytesToBase64(bytes) {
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

function bytesToBase64URL(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomIndex(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  const limit = Math.floor(256 / maxExclusive) * maxExclusive;
  while (true) {
    const sample = randomBytes(1)[0];
    if (sample < limit) return sample % maxExclusive;
  }
}

function randomFromAlphabet(length, alphabet) {
  const len = alphabet.length;
  const limit = Math.floor(256 / len) * len;
  let out = "";
  while (out.length < length) {
    const chunk = randomBytes(Math.max(16, (length - out.length) * 2));
    for (let i = 0; i < chunk.length && out.length < length; i++) {
      if (chunk[i] < limit) {
        out += alphabet[chunk[i] % len];
      }
    }
  }
  return out;
}

function generatePassword(length = 24) {
  const chars = [
    PASS_UPPER[randomIndex(PASS_UPPER.length)],
    PASS_LOWER[randomIndex(PASS_LOWER.length)],
    PASS_DIGITS[randomIndex(PASS_DIGITS.length)],
    PASS_SYMBOLS[randomIndex(PASS_SYMBOLS.length)]
  ];
  const rest = randomFromAlphabet(Math.max(0, length - chars.length), PASS_ALL);
  for (let i = 0; i < rest.length; i++) {
    chars.push(rest[i]);
  }
  // Unbiased Fisher-Yates shuffle.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

// MARK: - UUID v4 & RFC 9562 UUID v7

function formatUUIDBytes(bytes) {
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function randomUUIDv4() {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUUIDBytes(bytes);
}

function randomUUIDv7() {
  let ms = Date.now();
  const rand = randomBytes(10);

  if (ms === lastV7Ms) {
    lastV7Seq += 1;
    if (lastV7Seq > 0x0fff) {
      ms = lastV7Ms + 1;
      lastV7Ms = ms;
      lastV7Seq = ((rand[0] & 0x0f) << 8) | rand[1];
    }
  } else if (ms < lastV7Ms) {
    // Clock stepped backwards; stay monotonic.
    ms = lastV7Ms;
    lastV7Seq += 1;
    if (lastV7Seq > 0x0fff) {
      ms = lastV7Ms + 1;
      lastV7Ms = ms;
      lastV7Seq = 0;
    }
  } else {
    lastV7Ms = ms;
    lastV7Seq = ((rand[0] & 0x0f) << 8) | rand[1];
  }

  const bytes = new Uint8Array(16);
  // Encode 48-bit Unix epoch ms big-endian without 32-bit bitwise shifts.
  let remaining = ms;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }

  // Version 7 + 12-bit monotonic rand_a.
  bytes[6] = 0x70 | ((lastV7Seq >> 8) & 0x0f);
  bytes[7] = lastV7Seq & 0xff;

  // RFC 4122/9562 variant 10xx + 62-bit rand_b.
  bytes[8] = (rand[2] & 0x3f) | 0x80;
  for (let i = 0; i < 7; i++) {
    bytes[9 + i] = rand[3 + i];
  }

  return formatUUIDBytes(bytes);
}

function decodeUUIDv7Timestamp(uuid) {
  const clean = String(uuid || "").replace(/-/g, "");
  if (clean.length < 12) return null;
  const ms = parseInt(clean.slice(0, 12), 16);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// MARK: - Pure JS UTF-8 & Base64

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
  return bytesToBase64(stringToUTF8Bytes(input));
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

// MARK: - Item Builders

function randomnessLabel() {
  return hasCSPRNG() ? "CSPRNG" : "PRNG fallback";
}

function makeItem(id, title, subtitle, value, icon, options = {}) {
  const isError = Boolean(options.isError);
  const metadata = [
    { label: "Length", value: `${value.length} chars` }
  ];
  if (Array.isArray(options.metadata)) {
    for (const row of options.metadata) metadata.push(row);
  }
  metadata.push({ label: "Mode", value: "Offline" });

  const secondaryActions = isError
    ? []
    : [
        { id: "copy", title: "Copy", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value },
        { id: "paste", title: "Paste", icon: "sf:arrow.down.doc", type: "runStep", value: "paste-item" }
      ];

  if (!isError && Array.isArray(options.extraActions)) {
    for (const act of options.extraActions) secondaryActions.push(act);
  }
  if (!isError) {
    secondaryActions.push({ id: "detail", title: "Show Details", icon: "sf:info.circle", type: "runStep", value: "show-detail" });
  }

  return {
    id,
    title,
    subtitle,
    kindHint: isError ? undefined : (options.kindHint || "Copy"),
    icon: icon || "sf:wrench.and.screwdriver.fill:#10B981",
    data: {
      title,
      subtitle,
      value,
      isError: isError ? "true" : "false",
      extraMeta: options.metadata ? JSON.stringify(options.metadata) : ""
    },
    preview: {
      type: "code",
      title: subtitle,
      content: value,
      language: "text",
      metadata
    },
    secondaryActions
  };
}

function makeUUIDItem(id, value, label, versionLabel, extraMeta = [], extraActions = []) {
  return makeItem(id, value, label, value, "sf:key.fill:#10B981", {
    metadata: [
      { label: "Version", value: versionLabel },
      { label: "Randomness", value: randomnessLabel() },
      ...extraMeta
    ],
    extraActions
  });
}

function makeUUIDBatchItem(id, count, versionLabel, values, extraMeta = []) {
  const joined = values.join("\n");
  return makeItem(id, `Batch of ${count} UUID ${versionLabel}s`, `${count} fresh ${versionLabel} UUIDs (one per line)`, joined, "sf:list.bullet:#10B981", {
    metadata: [
      { label: "Count", value: String(count) },
      { label: "Version", value: versionLabel },
      { label: "Randomness", value: randomnessLabel() },
      ...extraMeta
    ]
  });
}

function uuidExtraActions(uuid) {
  return [
    { id: "copy-upper", title: "Copy UPPERCASE", icon: "sf:textformat.size.larger", type: "copyText", value: uuid.toUpperCase() },
    { id: "copy-nodash", title: "Copy without dashes", icon: "sf:scissors", type: "copyText", value: uuid.replace(/-/g, "") }
  ];
}

function makeSecretItem(id, title, subtitle, value, entropyLabel, icon = "sf:lock.shield.fill:#10B981") {
  return makeItem(id, title, subtitle, value, icon, {
    metadata: [
      { label: "Entropy", value: entropyLabel },
      { label: "Randomness", value: randomnessLabel() }
    ],
    extraActions: [
      { id: "copy-env", title: "Copy as .env (SECRET=...)", icon: "sf:terminal", type: "copyText", value: `SECRET=${value}` }
    ]
  });
}

// MARK: - Query Parsers

function parseUUIDQuery(trimmed) {
  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  let version = null; // null | "v4" | "v7"
  let format = null; // null | "upper" | "compact"
  let batchCount = null;

  for (const tok of tokens) {
    if (tok === "v4" || tok === "uuid4" || tok === "4") {
      version = "v4";
    } else if (tok === "v7" || tok === "uuid7" || tok === "7") {
      version = "v7";
    } else if (tok === "upper" || tok === "uppercase") {
      format = "upper";
    } else if (tok === "compact" || tok === "nodash" || tok === "nodashes" || tok === "raw") {
      format = "compact";
    } else if (/^\d+$/.test(tok)) {
      const n = Number(tok);
      if (n >= 2 && n <= 100) batchCount = n;
    }
  }

  return { version, format, batchCount };
}

function buildSecretPresets() {
  const b128 = randomBytes(16);
  const b256 = randomBytes(32);
  const b512 = randomBytes(64);
  const apiKey = `sk_${randomFromAlphabet(32, URL_SAFE_ALPHABET)}`;
  const nano = randomFromAlphabet(21, NANOID_ALPHABET);
  const password = generatePassword(24);

  return [
    {
      tags: "128 128bit 128-bit 16b hex secret",
      item: makeSecretItem(
        "sec-128-hex",
        "128-bit Secret (Hex)",
        "16 random bytes · 32 hex chars",
        bytesToHex(b128),
        "128 bits"
      )
    },
    {
      tags: "128 128bit 128-bit 16b base64url b64 url secret",
      item: makeSecretItem(
        "sec-128-b64url",
        "128-bit Secret (Base64URL)",
        "16 random bytes · 22 URL-safe chars",
        bytesToBase64URL(b128),
        "128 bits"
      )
    },
    {
      tags: "256 256bit 256-bit 32b hex secret jwt",
      item: makeSecretItem(
        "sec-256-hex",
        "256-bit Secret (Hex)",
        "32 random bytes · 64 hex chars",
        bytesToHex(b256),
        "256 bits"
      )
    },
    {
      tags: "256 256bit 256-bit 32b base64url b64 url secret jwt",
      item: makeSecretItem(
        "sec-256-b64url",
        "256-bit Secret (Base64URL)",
        "32 random bytes · 43 URL-safe chars",
        bytesToBase64URL(b256),
        "256 bits"
      )
    },
    {
      tags: "256 256bit 256-bit 32b base64 b64 secret jwt",
      item: makeSecretItem(
        "sec-256-b64",
        "256-bit Secret (Base64)",
        "32 random bytes · 44 Base64 chars",
        bytesToBase64(b256),
        "256 bits"
      )
    },
    {
      tags: "512 512bit 512-bit 64b hex secret",
      item: makeSecretItem(
        "sec-512-hex",
        "512-bit Secret (Hex)",
        "64 random bytes · 128 hex chars",
        bytesToHex(b512),
        "512 bits"
      )
    },
    {
      tags: "512 512bit 512-bit 64b base64url b64 url secret",
      item: makeSecretItem(
        "sec-512-b64url",
        "512-bit Secret (Base64URL)",
        "64 random bytes · 86 URL-safe chars",
        bytesToBase64URL(b512),
        "512 bits"
      )
    },
    {
      tags: "api key token sk bearer",
      item: makeSecretItem(
        "sec-api-key",
        "API Key (sk_...)",
        "sk_ + 32 URL-safe chars",
        apiKey,
        "192 bits",
        "sf:key.horizontal.fill:#10B981"
      )
    },
    {
      tags: "nanoid nano id short token url",
      item: makeSecretItem(
        "sec-nanoid",
        "NanoID (21 chars)",
        "URL-safe compact random ID",
        nano,
        "~126 bits",
        "sf:number.square.fill:#10B981"
      )
    },
    {
      tags: "password pass strong pwd",
      item: makeSecretItem(
        "sec-password",
        "Strong Password (24 chars)",
        "Upper, lower, digits & symbols",
        password,
        "~157 bits",
        "sf:asterisk.circle.fill:#10B981"
      )
    }
  ];
}

function parseCustomSecretBits(trimmed) {
  const byteMatch = /^(\d+)\s*(?:b|byte|bytes)$/i.exec(trimmed);
  if (byteMatch) {
    const byteCount = Number(byteMatch[1]);
    if (byteCount >= 4 && byteCount <= 512) {
      return byteCount * 8;
    }
    return null;
  }

  const bitMatch = /^(\d+)\s*(?:bit|bits)?$/i.exec(trimmed);
  if (bitMatch) {
    const bits = Number(bitMatch[1]);
    if (bits >= 32 && bits <= 4096 && bits % 8 === 0) {
      return bits;
    }
  }
  return null;
}

// MARK: - Plugin Entrypoints

export async function items(stepId, query, ctx) {
  const q = query || "";
  const trimmed = q.trim();

  if (stepId === "uuid") {
    const { version, format, batchCount } = parseUUIDQuery(trimmed);
    const v4 = randomUUIDv4();
    const v7 = randomUUIDv7();
    const v7Ts = decodeUUIDv7Timestamp(v7);
    const v7Meta = v7Ts ? [{ label: "Timestamp", value: v7Ts }] : [];

    const wantV4 = !version || version === "v4";
    const wantV7 = !version || version === "v7";

    const list = [];

    if (batchCount !== null) {
      if (wantV7) {
        const batch7 = Array.from({ length: batchCount }, () => {
          const id = randomUUIDv7();
          if (format === "upper") return id.toUpperCase();
          if (format === "compact") return id.replace(/-/g, "");
          return id;
        });
        list.push(makeUUIDBatchItem(`uuid-v7-batch-${batchCount}`, batchCount, "v7", batch7, v7Meta));
      }
      if (wantV4) {
        const batch4 = Array.from({ length: batchCount }, () => {
          const id = randomUUIDv4();
          if (format === "upper") return id.toUpperCase();
          if (format === "compact") return id.replace(/-/g, "");
          return id;
        });
        list.push(makeUUIDBatchItem(`uuid-v4-batch-${batchCount}`, batchCount, "v4", batch4));
      }
    }

    if (format === "upper") {
      if (wantV4) list.push(makeUUIDItem("uuid-v4-upper", v4.toUpperCase(), "UUID v4 (UPPERCASE)", "v4 (random)", [], uuidExtraActions(v4)));
      if (wantV7) list.push(makeUUIDItem("uuid-v7-upper", v7.toUpperCase(), "UUID v7 (UPPERCASE)", "v7 (time-ordered)", v7Meta, uuidExtraActions(v7)));
    } else if (format === "compact") {
      if (wantV4) list.push(makeUUIDItem("uuid-v4-compact", v4.replace(/-/g, ""), "UUID v4 (no dashes)", "v4 (random)", [], uuidExtraActions(v4)));
      if (wantV7) list.push(makeUUIDItem("uuid-v7-compact", v7.replace(/-/g, ""), "UUID v7 (no dashes)", "v7 (time-ordered)", v7Meta, uuidExtraActions(v7)));
    } else {
      if (wantV4) list.push(makeUUIDItem("uuid-v4-lower", v4, "UUID v4 (lowercase)", "v4 (random)", [], uuidExtraActions(v4)));
      if (wantV7) list.push(makeUUIDItem("uuid-v7-lower", v7, "UUID v7 (time-ordered)", "v7 (time-ordered)", v7Meta, uuidExtraActions(v7)));
      if (wantV4) list.push(makeUUIDItem("uuid-v4-upper", v4.toUpperCase(), "UUID v4 (UPPERCASE)", "v4 (random)", [], uuidExtraActions(v4)));
      if (wantV7) list.push(makeUUIDItem("uuid-v7-upper", v7.toUpperCase(), "UUID v7 (UPPERCASE)", "v7 (time-ordered)", v7Meta, uuidExtraActions(v7)));
      if (wantV4) list.push(makeUUIDItem("uuid-v4-compact", v4.replace(/-/g, ""), "UUID v4 (no dashes)", "v4 (random)", [], uuidExtraActions(v4)));
      if (wantV7) list.push(makeUUIDItem("uuid-v7-compact", v7.replace(/-/g, ""), "UUID v7 (no dashes)", "v7 (time-ordered)", v7Meta, uuidExtraActions(v7)));
    }

    if (batchCount === null) {
      if (wantV4) {
        const batch4 = Array.from({ length: 5 }, () => randomUUIDv4());
        list.push(makeUUIDBatchItem("uuid-v4-batch-5", 5, "v4", batch4));
      }
      if (wantV7) {
        const batch7 = Array.from({ length: 5 }, () => randomUUIDv7());
        list.push(makeUUIDBatchItem("uuid-v7-batch-5", 5, "v7", batch7, v7Meta));
      }
    }

    return {
      view: "listWithPreview",
      showPreview: true,
      items: list
    };
  }

  if (stepId === "secrets") {
    const customBits = trimmed ? parseCustomSecretBits(trimmed) : null;
    const list = [];

    if (customBits !== null) {
      const byteCount = customBits / 8;
      const customBytes = randomBytes(byteCount);
      const hex = bytesToHex(customBytes);
      const b64url = bytesToBase64URL(customBytes);
      const b64 = bytesToBase64(customBytes);
      list.push(
        makeSecretItem(
          `sec-custom-${customBits}-hex`,
          `${customBits}-bit Secret (Hex)`,
          `${byteCount} random bytes · ${hex.length} hex chars`,
          hex,
          `${customBits} bits`
        ),
        makeSecretItem(
          `sec-custom-${customBits}-b64url`,
          `${customBits}-bit Secret (Base64URL)`,
          `${byteCount} random bytes · ${b64url.length} URL-safe chars`,
          b64url,
          `${customBits} bits`
        ),
        makeSecretItem(
          `sec-custom-${customBits}-b64`,
          `${customBits}-bit Secret (Base64)`,
          `${byteCount} random bytes · ${b64.length} Base64 chars`,
          b64,
          `${customBits} bits`
        )
      );
      return {
        view: "listWithPreview",
        showPreview: true,
        items: list
      };
    }

    const presets = buildSecretPresets();
    if (!trimmed) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: presets.map((p) => p.item)
      };
    }

    const needle = trimmed.toLowerCase();
    const filtered = presets.filter((p) => {
      const haystack = `${p.item.title} ${p.item.subtitle} ${p.tags}`.toLowerCase();
      return haystack.includes(needle);
    });

    if (filtered.length === 0) {
      return {
        view: "listWithPreview",
        showPreview: true,
        items: [
          makeItem(
            "sec-no-match",
            "No matching secret preset",
            "Try 128, 192 bits, 256, 32 bytes, 512, hex, base64, api, nanoid, or password",
            trimmed,
            "sf:exclamationmark.triangle:#F59E0B",
            { isError: true }
          )
        ]
      };
    }

    return {
      view: "listWithPreview",
      showPreview: true,
      items: filtered.map((p) => p.item)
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
            items: [
              makeItem(
                "ts-invalid",
                "Unrecognized timestamp",
                "Enter Unix seconds, ms, or ISO-8601 date",
                trimmed,
                "sf:exclamationmark.triangle:#F59E0B",
                { isError: true }
              )
            ]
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
        items: [
          makeItem(
            "b64-err",
            "Invalid Base64 string",
            String(err.message || err),
            input,
            "sf:exclamationmark.triangle:#F59E0B",
            { isError: true }
          )
        ]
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
        items: [
          makeItem(
            "url-err",
            "Invalid percent-encoding",
            "Check for incomplete % sequences",
            input,
            "sf:exclamationmark.triangle:#F59E0B",
            { isError: true }
          )
        ]
      };
    }
  }

  return [];
}

export async function run(stepId, item, ctx) {
  if (stepId === "quick-uuid-v4") {
    const id = randomUUIDv4();
    return {
      copyText: id,
      message: `Copied UUID v4: ${id}`,
      shouldDismiss: true
    };
  }

  if (stepId === "quick-uuid-v7") {
    const id = randomUUIDv7();
    return {
      copyText: id,
      message: `Copied UUID v7: ${id}`,
      shouldDismiss: true
    };
  }

  const d = (item && item.data) || {};
  const value = d.value !== undefined ? d.value : ((item && item.title) || "");
  const label = d.subtitle || (item && item.title) || "result";

  if (stepId === "paste-item") {
    return {
      pasteText: value,
      message: `Pasted ${label}`,
      shouldDismiss: true
    };
  }

  if (stepId === "show-detail") {
    let extraMeta = [];
    if (d.extraMeta) {
      try {
        const parsed = JSON.parse(d.extraMeta);
        if (Array.isArray(parsed)) extraMeta = parsed;
      } catch {}
    }
    return {
      shouldDismiss: false,
      detail: {
        title: d.subtitle || "Result",
        subtitle: "Offline developer utility",
        markdown: `\`\`\`text\n${value}\n\`\`\``,
        metadata: [
          { label: "Length", value: `${value.length} chars` },
          ...extraMeta,
          { label: "Mode", value: "Offline" }
        ],
        actions: [
          { id: "copy", title: "Copy", icon: "sf:doc.on.doc", shortcut: "⌘C", type: "copyText", value },
          { id: "paste", title: "Paste", icon: "sf:arrow.down.doc", type: "runStep", value: "paste-item" }
        ]
      }
    };
  }

  if (d.isError === "true") {
    return {
      message: d.subtitle || (item && item.title) || "Invalid input",
      shouldDismiss: false
    };
  }

  return {
    copyText: value,
    message: `Copied ${label}`,
    shouldDismiss: true
  };
}
