/**
 * Content blocks: the one intermediate representation every body format is
 * converted into.
 *
 * Confluence returns page bodies as storage XHTML or as ADF depending on the
 * endpoint, and the demo seed data lives as Markdown. Converting all three into
 * the same block list means section splitting, step extraction and quote
 * verification are written once and behave identically for every source.
 */

const BLOCK = {
  HEADING: 'heading',
  PARAGRAPH: 'paragraph',
  LIST_ITEM: 'list-item',
  CODE: 'code',
};

export const blockTypes = BLOCK;

const ENTITIES = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&apos;', "'"],
  ['&nbsp;', ' '],
]);

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES.get(m) ?? m);
}

function htmlUnescapeDeep(text) {
  let value = String(text ?? '');
  for (let i = 0; i < 2; i += 1) value = decodeEntities(value);
  return value;
}

function squash(text) {
  return String(text ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function pushParagraph(blocks, text) {
  const clean = squash(text);
  if (clean) blocks.push({ type: BLOCK.PARAGRAPH, text: clean });
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/** Removes YAML frontmatter and HTML comments (seed data uses both). */
export function stripFrontmatter(markdown) {
  let body = String(markdown ?? '');
  if (body.startsWith('---')) {
    const end = body.indexOf('\n---', 3);
    if (end !== -1) {
      const after = body.indexOf('\n', end + 4);
      body = after === -1 ? '' : body.slice(after + 1);
    }
  }
  return body.replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * Minimal Markdown reader covering what runbooks actually use: ATX headings,
 * paragraphs, ordered/unordered lists, fenced code and block quotes.
 */
export function markdownToBlocks(markdown) {
  const lines = stripFrontmatter(markdown).split(/\r?\n/u);
  const blocks = [];
  let paragraph = [];
  let code = null;
  let codeLang = '';

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      pushParagraph(blocks, paragraph.join(' '));
      paragraph = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/u, '');

    if (code !== null) {
      if (/^\s*```/u.test(line)) {
        blocks.push({ type: BLOCK.CODE, text: code.join('\n').trim(), language: codeLang });
        code = null;
        codeLang = '';
      } else {
        code.push(rawLine);
      }
      continue;
    }

    const fence = line.match(/^\s*```(\w*)\s*$/u);
    if (fence) {
      flushParagraph();
      code = [];
      codeLang = fence[1] ?? '';
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/u);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: BLOCK.HEADING,
        level: heading[1].length,
        text: squash(heading[2].replace(/\s+#+\s*$/u, '')),
      });
      continue;
    }

    const listItem = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/u);
    if (listItem) {
      flushParagraph();
      blocks.push({
        type: BLOCK.LIST_ITEM,
        ordered: Boolean(listItem[2]),
        marker: listItem[2] ? `${listItem[2]}.` : '-',
        text: squash(listItem[3]),
      });
      continue;
    }

    if (/^\s*>/u.test(line)) {
      flushParagraph();
      pushParagraph(blocks, line.replace(/^\s*>\s?/u, ''));
      continue;
    }

    if (/^\s*\|/u.test(line)) {
      // Tables are kept as one-line text; a runbook table row is readable as is.
      if (/^\s*\|[\s|:-]+\|\s*$/u.test(line)) continue;
      flushParagraph();
      pushParagraph(
        blocks,
        line
          .split('|')
          .map((cell) => squash(cell))
          .filter((cell) => cell.length > 0)
          .join(' / '),
      );
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/u.test(line)) {
      flushParagraph();
      continue;
    }

    paragraph.push(line.trim());
  }

  if (code !== null) {
    blocks.push({ type: BLOCK.CODE, text: code.join('\n').trim(), language: codeLang });
  }
  flushParagraph();
  return blocks;
}

// ---------------------------------------------------------------------------
// Confluence storage format (XHTML with ac:/ri: extensions)
// ---------------------------------------------------------------------------

const INLINE_THAT_KEEPS_A_GAP = new Set(['br', 'td', 'th', 'ac:link', 'ac:image', 'ri:page']);

/**
 * Reads Confluence storage XHTML into blocks. Macro parameters are dropped
 * (they are configuration, not page text); macro bodies and normal markup are
 * kept.
 */
export function storageToBlocks(html) {
  const source = String(html ?? '');
  const blocks = [];
  const stack = [];
  let buffer = '';
  let mode = 'flow'; // 'flow' | 'para' | 'list-item' | 'heading' | 'code' | 'macro-param'
  let headingLevel = 0;
  let listItemOrdered = false;
  let codeBuffer = null;
  let paramDepth = 0;

  const flushBuffer = () => {
    buffer = '';
  };

  const closePara = () => {
    if (mode === 'para' || mode === 'list-item' || mode === 'heading') {
      const text = squash(htmlUnescapeDeep(buffer));
      if (mode === 'heading') {
        if (text) blocks.push({ type: BLOCK.HEADING, level: headingLevel, text });
      } else if (mode === 'list-item') {
        if (text) blocks.push({ type: BLOCK.LIST_ITEM, ordered: listItemOrdered, text });
      } else if (text) {
        blocks.push({ type: BLOCK.PARAGRAPH, text });
      }
      flushBuffer();
      mode = 'flow';
    }
  };

  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  let lastIndex = 0;
  let match;

  while ((match = tagRe.exec(source)) !== null) {
    const textBetween = source.slice(lastIndex, match.index);
    if (textBetween) {
      if (mode === 'macro-param') {
        // drop macro parameter content
      } else if (mode === 'code') {
        codeBuffer += htmlUnescapeDeep(textBetween);
      } else {
        buffer += textBetween;
      }
    }
    lastIndex = tagRe.lastIndex;

    const closing = match[1] === '/';
    const rawName = match[2].toLowerCase();
    const selfClosing = match[4] === '/';

    if (rawName === 'ac:parameter') {
      if (closing) {
        paramDepth = Math.max(0, paramDepth - 1);
        if (paramDepth === 0 && mode === 'macro-param') mode = 'flow';
      } else if (!selfClosing) {
        paramDepth += 1;
        if (mode !== 'macro-param') {
          closePara();
          mode = 'macro-param';
        }
      }
      continue;
    }

    if (rawName === 'ac:structured-macro' || rawName === 'ac:macro') {
      if (closing) {
        if (mode === 'macro-param' && paramDepth === 0) mode = 'flow';
      }
      continue;
    }

    if (mode === 'macro-param') continue;

    if (rawName === 'pre') {
      if (closing) {
        if (mode === 'code') {
          blocks.push({ type: BLOCK.CODE, text: codeBuffer.replace(/\n{3,}/gu, '\n\n').trim() });
          codeBuffer = null;
          mode = 'flow';
          flushBuffer();
        }
      } else {
        closePara();
        mode = 'code';
        codeBuffer = '';
      }
      continue;
    }

    if (/^h[1-6]$/u.test(rawName)) {
      if (closing) {
        closePara();
      } else {
        closePara();
        mode = 'heading';
        headingLevel = Number(rawName.slice(1));
        flushBuffer();
      }
      continue;
    }

    if (rawName === 'p') {
      if (closing) {
        closePara();
      } else {
        closePara();
        mode = 'para';
        flushBuffer();
      }
      continue;
    }

    if (rawName === 'li') {
      if (closing) {
        closePara();
      } else {
        closePara();
        mode = 'list-item';
        listItemOrdered = stack.includes('ol');
        flushBuffer();
      }
      continue;
    }

    if (rawName === 'br') {
      buffer += ' ';
      continue;
    }

    if (rawName === 'tr') {
      if (closing) closePara();
      continue;
    }

    if (INLINE_THAT_KEEPS_A_GAP.has(rawName) && closing) {
      buffer += ' ';
      continue;
    }

    if (!closing && !selfClosing) {
      stack.push(rawName);
    } else if (closing) {
      const at = stack.lastIndexOf(rawName);
      if (at !== -1) stack.length = at;
    }
  }

  const tail = source.slice(lastIndex);
  if (tail) {
    if (mode === 'macro-param') {
      // dropped
    } else if (mode === 'code') {
      codeBuffer += htmlUnescapeDeep(tail);
    } else {
      buffer += tail;
    }
  }

  if (mode === 'code' && codeBuffer !== null) {
    blocks.push({ type: BLOCK.CODE, text: codeBuffer.trim() });
  } else {
    closePara();
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// Atlassian Document Format
// ---------------------------------------------------------------------------

export function adfToBlocks(adf) {
  const doc = typeof adf === 'string' ? safeJson(adf) : adf;
  const blocks = [];

  const collectText = (node) => {
    if (!node) return '';
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return ' ';
    if (node.type === 'mention') return node.attrs?.text ?? '';
    if (node.type === 'inlineCard') return node.attrs?.url ?? '';
    if (!Array.isArray(node.content)) return '';
    return node.content.map(collectText).join('');
  };

  const walk = (node, listContext) => {
    if (!node) return;
    switch (node.type) {
      case 'doc':
        (node.content ?? []).forEach((child) => walk(child, null));
        return;
      case 'heading': {
        const text = squash(collectText(node));
        if (text) blocks.push({ type: BLOCK.HEADING, level: node.attrs?.level ?? 1, text });
        return;
      }
      case 'paragraph': {
        const text = squash(collectText(node));
        if (text) {
          if (listContext) {
            blocks.push({ type: BLOCK.LIST_ITEM, ordered: listContext.ordered, text });
          } else {
            blocks.push({ type: BLOCK.PARAGRAPH, text });
          }
        }
        return;
      }
      case 'codeBlock': {
        const text = (node.content ?? []).map((child) => child.text ?? '').join('\n').trim();
        if (text) blocks.push({ type: BLOCK.CODE, text });
        return;
      }
      case 'bulletList':
      case 'orderedList': {
        const ordered = node.type === 'orderedList';
        for (const item of node.content ?? []) walk(item, { ordered });
        return;
      }
      case 'listItem':
        (node.content ?? []).forEach((child) => walk(child, listContext ?? { ordered: false }));
        return;
      case 'blockquote':
        (node.content ?? []).forEach((child) => walk(child, null));
        return;
      case 'table':
        for (const row of node.content ?? []) walk(row, null);
        return;
      case 'tableRow': {
        const cells = (node.content ?? []).map((cell) => squash(collectText(cell))).filter(Boolean);
        if (cells.length > 0) blocks.push({ type: BLOCK.PARAGRAPH, text: cells.join(' / ') });
        return;
      }
      default:
        if (Array.isArray(node.content)) node.content.forEach((child) => walk(child, listContext));
    }
  };

  walk(doc, null);
  return blocks;
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Auto-detects the body shape used by a Confluence endpoint:
 * `{storage:{value}}`, `{atlas_doc_format:{value}}`, a raw storage string, or
 * an ADF object.
 */
export function bodyToBlocks(body) {
  if (!body) return [];
  if (typeof body === 'string') {
    return /^\s*</u.test(body) ? storageToBlocks(body) : markdownToBlocks(body);
  }
  if (body.storage?.value) return storageToBlocks(body.storage.value);
  if (body.atlas_doc_format?.value) return adfToBlocks(body.atlas_doc_format.value);
  if (body.value && typeof body.value === 'string' && /^\s*</u.test(body.value)) {
    return storageToBlocks(body.value);
  }
  if (body.type === 'doc') return adfToBlocks(body);
  return [];
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Renders blocks as the plain text a reader sees (used for verification). */
export function blocksToText(blocks) {
  const parts = [];
  let order = 0;

  for (const block of blocks) {
    switch (block.type) {
      case BLOCK.HEADING:
        order = 0;
        parts.push(block.text);
        break;
      case BLOCK.LIST_ITEM: {
        if (block.ordered) {
          order += 1;
          parts.push(`${order}. ${block.text}`);
        } else {
          order = 0;
          parts.push(`- ${block.text}`);
        }
        break;
      }
      case BLOCK.CODE:
        order = 0;
        parts.push(block.text);
        break;
      default:
        order = 0;
        parts.push(block.text);
    }
  }
  return parts.join('\n\n');
}

/** Renders blocks back to Confluence storage XHTML (used by the seed script). */
export function blocksToStorage(blocks) {
  const out = [];
  let listKind = null;

  const closeList = () => {
    if (listKind) {
      out.push(listKind === 'ol' ? '</ol>' : '</ul>');
      listKind = null;
    }
  };

  for (const block of blocks) {
    switch (block.type) {
      case BLOCK.HEADING: {
        closeList();
        const level = Math.min(Math.max(block.level ?? 2, 1), 6);
        out.push(`<h${level}>${escapeHtml(block.text)}</h${level}>`);
        break;
      }
      case BLOCK.LIST_ITEM: {
        const kind = block.ordered ? 'ol' : 'ul';
        if (listKind !== kind) {
          closeList();
          out.push(kind === 'ol' ? '<ol>' : '<ul>');
          listKind = kind;
        }
        out.push(`<li>${escapeHtml(block.text)}</li>`);
        break;
      }
      case BLOCK.CODE:
        closeList();
        out.push(`<pre>${escapeHtml(block.text)}</pre>`);
        break;
      default:
        closeList();
        out.push(`<p>${escapeHtml(block.text)}</p>`);
    }
  }
  closeList();
  return out.join('\n');
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
