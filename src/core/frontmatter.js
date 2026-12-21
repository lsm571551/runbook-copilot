/**
 * A small YAML front-matter reader (only the subset runbooks use): scalar
 * values, inline arrays and `- item` lists. Keeping it here means the seed
 * script and the fixtures read the same keywords from the same source.
 */

export function parseFrontmatter(markdown) {
  const text = String(markdown ?? '').replace(/^\uFEFF/u, '');
  if (!text.startsWith('---')) return { data: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { data: {}, body: text };

  const raw = text.slice(3, end);
  const restIndex = text.indexOf('\n', end + 4);
  const body = restIndex === -1 ? '' : text.slice(restIndex + 1);
  const data = {};
  let currentKey = null;

  for (const line of raw.split(/\r?\n/u)) {
    if (!line.trim() || /^\s*#/u.test(line)) continue;

    const listItem = line.match(/^\s*-\s+(.*)$/u);
    if (listItem && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push(unquote(listItem[1]));
      continue;
    }

    const pair = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/u);
    if (!pair) continue;
    const [, key, rawValue] = pair;
    currentKey = key;
    const value = rawValue.trim();

    if (!value) {
      data[key] = [];
      continue;
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value
        .slice(1, -1)
        .split(',')
        .map((item) => unquote(item))
        .filter((item) => item.length > 0);
      currentKey = null;
      continue;
    }
    data[key] = unquote(value);
    currentKey = null;
  }

  return { data, body };
}

function unquote(value) {
  const trimmed = String(value ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
