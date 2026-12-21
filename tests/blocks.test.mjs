import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  adfToBlocks,
  blocksToStorage,
  blocksToText,
  bodyToBlocks,
  markdownToBlocks,
  storageToBlocks,
  stripFrontmatter,
} from '../src/core/blocks.js';
import { RUNBOOK_DIR } from './helpers.mjs';

test('frontmatter and seed markers are stripped before parsing', () => {
  const markdown = '---\nname: rb-01\n---\n\n<!--marker:START-->\n\n## Summary\n\nBody.\n';
  const blocks = markdownToBlocks(markdown);
  assert.deepEqual(blocks, [
    { type: 'heading', level: 2, text: 'Summary' },
    { type: 'paragraph', text: 'Body.' },
  ]);
  assert.ok(!stripFrontmatter(markdown).includes('marker'));
});

test('ordered and bullet lists keep their kind', () => {
  const blocks = markdownToBlocks('## Steps\n\n1. First.\n2. Second.\n\n- Note one.\n- Note two.\n');
  assert.deepEqual(
    blocks.filter((block) => block.type === 'list-item').map((block) => [block.ordered, block.text]),
    [
      [true, 'First.'],
      [true, 'Second.'],
      [false, 'Note one.'],
      [false, 'Note two.'],
    ],
  );
});

test('fenced code is kept out of the prose', () => {
  const blocks = markdownToBlocks('Run:\n\n```bash\npython -m payments.replay --batch 500\n```\n');
  const code = blocks.find((block) => block.type === 'code');
  assert.equal(code.text, 'python -m payments.replay --batch 500');
});

test('storage format: macros lose parameters but keep their body', () => {
  const storage =
    '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Careful</ac:parameter>' +
    '<ac:rich-text-body><p>Replay only after the gate.</p></ac:rich-text-body></ac:structured-macro>' +
    '<h2>Steps</h2><ol><li>First step.</li><li>Second step.</li></ol>';
  const blocks = storageToBlocks(storage);
  const text = blocksToText(blocks);
  assert.ok(!text.includes('Careful'), 'macro parameter is configuration, not page text');
  assert.ok(text.includes('Replay only after the gate.'));
  assert.deepEqual(
    blocks.filter((block) => block.type === 'list-item').map((block) => block.ordered),
    [true, true],
  );
});

test('storage format: entities and inline markup are readable text', () => {
  const storage = '<p>The <strong>ratio</strong> is &lt; 0.5% &amp; stays there.</p>';
  const blocks = storageToBlocks(storage);
  assert.equal(blocks[0].text, 'The ratio is < 0.5% & stays there.');
});

test('ADF bodies parse into the same blocks', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Fix' }] },
      {
        type: 'orderedList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cancel the session.' }] }] },
        ],
      },
    ],
  };
  const blocks = adfToBlocks(adf);
  assert.equal(blocks[0].text, 'Fix');
  assert.equal(blocks[1].type, 'list-item');
  assert.equal(blocks[1].ordered, true);
  assert.equal(blocks[1].text, 'Cancel the session.');
});

test('bodyToBlocks detects storage, ADF and markdown bodies', () => {
  assert.equal(bodyToBlocks({ storage: { value: '<p>hello</p>' } })[0].text, 'hello');
  assert.equal(bodyToBlocks({ atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [] }) } }).length, 0);
  assert.equal(bodyToBlocks('<p>raw storage</p>')[0].text, 'raw storage');
  assert.equal(bodyToBlocks('## Heading\n\nprose')[0].type, 'heading');
});

test('every fixture runbook survives Markdown -> storage -> blocks', async () => {
  const manifest = JSON.parse(await readFile(path.join(RUNBOOK_DIR, 'index.json'), 'utf8'));
  for (const entry of manifest.pages) {
    const markdown = await readFile(path.join(RUNBOOK_DIR, entry.file), 'utf8');
    const first = markdownToBlocks(markdown);
    const storage = blocksToStorage(first);
    const second = storageToBlocks(storage);
    assert.equal(blocksToText(second), blocksToText(first), `${entry.file} changed in the round trip`);
    assert.ok(storage.includes('<h2>'), `${entry.file} lost its headings`);
  }
});
