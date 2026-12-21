import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { parse } from '@babel/parser';

import { APP_DIR } from './helpers.mjs';

const PANEL = path.join(APP_DIR, 'src', 'frontend', 'index.jsx');

async function parsePanel() {
  const source = await readFile(PANEL, 'utf8');
  return { source, ast: parse(source, { sourceType: 'module', plugins: ['jsx'] }) };
}

test('the panel parses as JSX with a default export (UI Kit renders it)', async () => {
  const { ast } = await parsePanel();
  const exported = ast.program.body.filter((node) => node.type === 'ExportDefaultDeclaration');
  assert.equal(exported.length, 1);
  assert.equal(exported[0].declaration.name, 'App');
});

test('the panel mounts itself with ForgeReconciler.render', async () => {
  // `render: native` only declares the module as UI Kit. The bundle still has to
  // hand its root element to the reconciler or the panel renders empty.
  const { source } = await parsePanel();
  assert.match(source, /ForgeReconciler\.render\(\s*<App\s*\/>\s*\)/u);
});

test('the panel only imports components that exist in the UI Kit package', async () => {
  const { source } = await parsePanel();
  const importLine = source.match(/import\s+(?:ForgeReconciler,\s*)?\{([^}]+)\}\s*from\s+'@forge\/react';/su);
  assert.ok(importLine, 'the panel should import from @forge/react');

  // @forge/react cannot be imported outside an Atlassian product (the bridge is
  // absent), so the component list is read from its own type declarations.
  const packageOut = path.join(APP_DIR, 'node_modules', '@forge', 'react', 'out');
  const declarations = await readFile(path.join(packageOut, 'components', 'ui-kit-components.d.ts'), 'utf8');
  const indexTypes = await readFile(path.join(packageOut, 'index.d.ts'), 'utf8');
  const exported = new Set([
    ...[...declarations.matchAll(/export declare const (\w+)/gu)].map((match) => match[1]),
    // @forge/react also exports hooks such as useProductContext from its entry.
    ...[...indexTypes.matchAll(/export \{ (\w+) \}/gu)].map((match) => match[1]),
  ]);

  const names = importLine[1]
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  for (const name of names) {
    assert.ok(exported.has(name), `@forge/react has no component named ${name}`);
  }
});

test('the panel renders all three answer states, not just the happy path', async () => {
  const { source } = await parsePanel();
  assert.match(source, /covered/u);
  assert.match(source, /partially_covered|status !== 'covered'/u);
  assert.match(source, /Request this runbook/u);
  assert.match(source, /Not in the runbooks/u);
  assert.match(source, /recheck/u);
});

test('the panel never renders a step without its citation', async () => {
  const { source } = await parsePanel();
  assert.match(source, /citationId/u);
  assert.match(source, /Receipt:/u);
});

test('the resolver exports a Forge handler definition', async () => {
  const module = await import('../src/resolvers/index.js');
  assert.equal(typeof module.handler, 'function');
});
