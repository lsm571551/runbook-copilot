import assert from 'node:assert/strict';
import test from 'node:test';

import { APP_DIR } from './helpers.mjs';
import { validateManifest } from '../tools/validate-manifest.mjs';

test('manifest.yml validates against the schema the Forge CLI ships', async () => {
  const result = await validateManifest({ appDir: APP_DIR });
  assert.deepEqual(result.errors, []);
  assert.equal(result.schemaValidated, true);
});

test('the manifest declares the modules the submission claims', async () => {
  const { manifest } = await validateManifest({ appDir: APP_DIR });
  const modules = manifest.modules;

  assert.equal(modules['rovo:agent'].length, 1);
  assert.equal(modules['rovo:skill'].length, 1);
  assert.equal(modules['rovo:mcp'].length, 1);
  assert.equal(modules['jira:issuePanel'].length, 1);

  const actionKeys = modules.action.map((action) => action.key).sort();
  assert.deepEqual(actionKeys, ['get-runbook-section', 'propose-runbook-stub', 'search-runbooks', 'verify-quote']);

  // The MCP server exposes read tools only: a write tool would let any connected
  // agent create pages in the team's space.
  const mcpTools = modules['rovo:mcp'][0].tools;
  assert.ok(!mcpTools.includes('propose-runbook-stub'));
  assert.deepEqual(mcpTools.sort(), ['get-runbook-section', 'search-runbooks', 'verify-quote']);
});

test('every action tells an agent what its inputs mean', async () => {
  const { manifest } = await validateManifest({ appDir: APP_DIR });
  for (const action of manifest.modules.action) {
    assert.ok(action.description && action.description.length > 40, `${action.key} needs a description for the model`);
    for (const input of Object.values(action.inputs ?? {})) {
      assert.ok(input.title && input.description);
    }
  }
});

test('app.rovo metadata is within the platform limits', async () => {
  const { manifest } = await validateManifest({ appDir: APP_DIR });
  const rovo = manifest.app.rovo;
  assert.ok(rovo.tag.length <= 8);
  assert.ok(rovo.description.length <= 100);
  assert.ok(rovo.keywords.join('').length <= 50);
});

test('the write scope is only used by the stub action', async () => {
  const { manifest } = await validateManifest({ appDir: APP_DIR });
  assert.ok(manifest.permissions.scopes.includes('write:page:confluence'));
  const writer = manifest.modules.action.filter((action) => action.actionVerb === 'CREATE');
  assert.deepEqual(writer.map((action) => action.key), ['propose-runbook-stub']);
  assert.ok(!manifest.modules['rovo:mcp'][0].tools.includes('propose-runbook-stub'));
});

test('the runtime and app id are what forge create produces', async () => {
  const { manifest } = await validateManifest({ appDir: APP_DIR });
  assert.match(manifest.app.id, /^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/u);
  assert.equal(manifest.app.runtime.name, 'nodejs24.x');
});
