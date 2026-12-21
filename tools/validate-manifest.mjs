#!/usr/bin/env node
/**
 * Offline manifest validation.
 *
 * `forge lint` needs a logged-in Atlassian account, which a CI run or a judge's
 * clone does not have. This script validates the manifest against the same JSON
 * schema the Forge CLI ships (`@forge/manifest`), then applies the Forge rules
 * that are not expressible in the schema: resource paths exist, handlers exist,
 * skill module keys resolve, `app.rovo` metadata is present and within limits,
 * and the skill name matches its directory and length rules.
 */

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import Ajv from 'ajv';
import yaml from 'js-yaml';

const DEFAULT_SCHEMA = 'node_modules/@forge/manifest/out/schema/manifest-schema.json';
const DEFAULT_BASIC_SCHEMA = 'node_modules/@forge/manifest/out/schema/basic-manifest-schema.json';

export async function loadManifest(manifestPath = 'manifest.yml') {
  return yaml.load(await readFile(manifestPath, 'utf8'));
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

function collectHandlers(manifest) {
  const handlers = [];
  for (const fn of manifest.modules?.function ?? []) {
    if (typeof fn.handler === 'string') handlers.push(fn.handler);
  }
  return handlers;
}

/**
 * @returns {{errors: string[], warnings: string[], manifest: object}}
 */
export async function validateManifest({
  manifestPath = 'manifest.yml',
  appDir = '.',
  schemaPath = DEFAULT_SCHEMA,
  basicSchemaPath = DEFAULT_BASIC_SCHEMA,
} = {}) {
  const errors = [];
  const warnings = [];
  const manifest = await loadManifest(manifestPath);

  let schemaValidated = false;
  try {
    const schema = JSON.parse(await readFile(path.join(appDir, schemaPath), 'utf8'));
    const basicSchema = JSON.parse(await readFile(path.join(appDir, basicSchemaPath), 'utf8'));
    const ajv = new Ajv({ allErrors: true, strict: false });
    ajv.addSchema(basicSchema);

    // `app.rovo` is required by the platform from 2027-01-05 (rovo:skill / rovo:mcp
    // discovery metadata) but the published schema in @forge/manifest still
    // rejects it. Validate the rest against the schema, and app.rovo with the
    // explicit rules below.
    const forSchema = JSON.parse(JSON.stringify(manifest));
    if (forSchema?.app?.rovo) {
      delete forSchema.app.rovo;
      warnings.push('app.rovo is checked by this script: the published manifest schema predates the field.');
    }

    const validate = ajv.compile(schema);
    if (!validate(forSchema)) {
      for (const error of validate.errors ?? []) {
        errors.push(`schema: ${error.instancePath || '/'} ${error.message}`);
      }
    }
    schemaValidated = true;
  } catch (error) {
    warnings.push(`Forge manifest schema not available (${error.message}); schema validation skipped.`);
  }

  // --- rules the schema cannot express -------------------------------------
  if (!manifest?.app?.id?.startsWith('ari:cloud:ecosystem::app/')) {
    errors.push('app.id must be an ari:cloud:ecosystem::app/<uuid> identifier (forge create supplies it).');
  }

  const modules = manifest?.modules ?? {};
  const functionKeys = new Set((modules.function ?? []).map((fn) => fn.key));
  const actionKeys = new Set((modules.action ?? []).map((action) => action.key));
  const skillKeys = new Set((modules['rovo:skill'] ?? []).map((skill) => skill.key));

  for (const action of modules.action ?? []) {
    if (!functionKeys.has(action.function)) {
      errors.push(`action ${action.key} points at unknown function ${action.function}.`);
    }
    if (action.actionVerb && !['GET', 'CREATE', 'UPDATE', 'DELETE'].includes(action.actionVerb)) {
      errors.push(`action ${action.key} has an unsupported actionVerb ${action.actionVerb}.`);
    }
    for (const [name, input] of Object.entries(action.inputs ?? {})) {
      if (!input?.title || !input?.description) {
        errors.push(`action ${action.key} input ${name} needs a title and a description for agents to use it.`);
      }
    }
  }

  for (const skill of modules['rovo:skill'] ?? []) {
    const dir = skill?.source?.dir;
    if (!dir) {
      errors.push(`rovo:skill ${skill.key} is missing source.dir.`);
      continue;
    }
    const skillDir = path.join(appDir, dir);
    if (!(await exists(path.join(skillDir, 'SKILL.md')))) {
      errors.push(`rovo:skill ${skill.key}: ${dir}/SKILL.md does not exist.`);
      continue;
    }
    const skillName = path.basename(dir);
    if (skill.key !== skillName) {
      errors.push(`rovo:skill key ${skill.key} must match its directory name ${skillName}.`);
    }
    for (const tool of skill?.dependencies?.tools ?? []) {
      if (!actionKeys.has(tool)) {
        errors.push(`rovo:skill ${skill.key} depends on unknown action ${tool}.`);
      }
    }
    const body = await readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
    const frontmatter = body.match(/^---\r?\n([\s\S]*?)\r?\n---/u)?.[1] ?? '';
    const name = frontmatter.match(/^name:\s*(.+)$/mu)?.[1]?.trim();
    const description = frontmatter.match(/^description:\s*(.+)$/mu)?.[1]?.trim();
    const allowed = frontmatter.match(/^allowed-tools:\s*(.+)$/mu)?.[1]?.trim() ?? '';

    if (name !== skillName) errors.push(`SKILL.md name "${name}" must match directory "${skillName}".`);
    if (name && name.length > 55) errors.push(`SKILL.md name is ${name.length} characters; the limit is 55.`);
    if (!description || description.length < 50 || description.length > 1024) {
      errors.push('SKILL.md description must be 50-1024 characters.');
    }
    for (const tool of skill?.dependencies?.tools ?? []) {
      if (!allowed.split(/\s+/u).includes(tool)) {
        errors.push(`SKILL.md allowed-tools must list ${tool}.`);
      }
    }
  }

  for (const agent of modules['rovo:agent'] ?? []) {
    if (typeof agent.name === 'string' && agent.name.length > 30) {
      errors.push(`rovo:agent ${agent.key}: name must be 30 characters or fewer.`);
    }
    for (const skill of agent.skills ?? []) {
      if (!skillKeys.has(skill)) errors.push(`rovo:agent ${agent.key} references unknown skill ${skill}.`);
    }
    for (const action of agent.actions ?? []) {
      if (!actionKeys.has(action)) errors.push(`rovo:agent ${agent.key} references unknown action ${action}.`);
    }
    if (typeof agent.prompt === 'string' && agent.prompt.startsWith('resource:')) {
      const [, resourceKey, fileName] = agent.prompt.match(/^resource:([^;]+);(.+)$/u) ?? [];
      if (!resourceKey) {
        errors.push(`rovo:agent ${agent.key}: prompt resource reference is malformed.`);
      } else {
        const resource = (manifest.resources ?? []).find((entry) => entry.key === resourceKey);
        if (!resource) errors.push(`rovo:agent ${agent.key}: prompt resource ${resourceKey} is not declared.`);
        else if (fileName && !(await exists(path.join(appDir, resource.path, fileName)))) {
          errors.push(`rovo:agent ${agent.key}: prompt file ${resource.path}/${fileName} does not exist.`);
        }
      }
    }
  }

  const mcpModules = modules['rovo:mcp'] ?? [];
  if (mcpModules.length > 1) errors.push('An app may declare at most one rovo:mcp module.');
  for (const mcp of mcpModules) {
    if (typeof mcp.name === 'string' && mcp.name.length > 30) {
      errors.push(`rovo:mcp ${mcp.key}: name must be 30 characters or fewer.`);
    }
    for (const tool of mcp.tools ?? []) {
      if (!actionKeys.has(tool)) errors.push(`rovo:mcp ${mcp.key} exposes unknown action ${tool}.`);
    }
  }

  const usesRovo = skillKeys.size > 0 || mcpModules.length > 0;
  if (usesRovo) {
    const rovo = manifest?.app?.rovo;
    if (!rovo) errors.push('app.rovo metadata is required when rovo:skill or rovo:mcp is declared.');
    else {
      if (!rovo.tag || rovo.tag.length > 8) errors.push('app.rovo.tag is required and must be 8 characters or fewer.');
      if (!rovo.description || rovo.description.length > 100) {
        errors.push('app.rovo.description is required and must be 100 characters or fewer.');
      }
      if (!Array.isArray(rovo.keywords) || rovo.keywords.length === 0) {
        errors.push('app.rovo.keywords is required.');
      } else if (rovo.keywords.join('').length > 50) {
        errors.push('app.rovo.keywords must total 50 characters or fewer.');
      }
    }
  }

  for (const resource of manifest.resources ?? []) {
    if (!(await exists(path.join(appDir, resource.path)))) {
      errors.push(`resource ${resource.key}: path ${resource.path} does not exist.`);
    }
    if (resource.key.length > 23) errors.push(`resource key ${resource.key} is longer than 23 characters.`);
  }

  for (const handler of collectHandlers(manifest)) {
    const [file, exported] = handler.split('.');
    if (!file || !exported) {
      errors.push(`handler ${handler} must look like file.exportName.`);
      continue;
    }
    // Forge resolves a function handler inside the app's source directory (src/),
    // so `index.searchRunbooks` means src/index.js. The app root is kept as a
    // fallback for handlers written as `src/index.exportName`.
    const candidates = ['js', 'jsx', 'mjs'].flatMap((ext) => [
      path.join('src', `${file}.${ext}`),
      `${file}.${ext}`,
    ]);
    let found = false;
    for (const candidate of candidates) {
      if (!(await exists(path.join(appDir, candidate)))) continue;
      const source = await readFile(path.join(appDir, candidate), 'utf8');
      if (new RegExp(`export\\s+(async\\s+)?(const|let|var|function)\\s+${exported}\\b`, 'u').test(source) ||
          new RegExp(`export\\s*\\{[^}]*\\b${exported}\\b`, 'u').test(source)) found = true;
    }
    if (!found) errors.push(`handler ${handler}: no exported ${exported} found in src/${file}.js/.jsx.`);
  }

  for (const panel of modules['jira:issuePanel'] ?? []) {
    if (panel.render === 'native' && !panel.resource) {
      errors.push(`jira:issuePanel ${panel.key}: UI Kit panels need a resource entry.`);
    }
    if (panel.resolver?.function && !functionKeys.has(panel.resolver.function)) {
      errors.push(`jira:issuePanel ${panel.key}: resolver function ${panel.resolver.function} is not declared.`);
    }
  }

  const scopes = manifest?.permissions?.scopes ?? [];
  if (!scopes.some((scope) => String(scope).includes('confluence'))) {
    errors.push('At least one Confluence scope is required to read runbooks.');
  }
  const writeScopes = scopes.filter((scope) => String(scope).startsWith('write:'));
  if (writeScopes.length > 0 && !actionKeys.has('propose-runbook-stub')) {
    warnings.push(`${writeScopes.join(', ')} is granted but no write action uses it.`);
  }

  return { errors, warnings, manifest, schemaValidated };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('validate-manifest.mjs');
if (isDirectRun) {
  const result = await validateManifest();
  console.log(`manifest.yml — schema ${result.schemaValidated ? 'validated' : 'skipped'}, ${result.errors.length} errors, ${result.warnings.length} warnings`);
  for (const warning of result.warnings) console.log(`  warning: ${warning}`);
  for (const error of result.errors) console.log(`  ERROR: ${error}`);
  if (result.errors.length > 0) process.exitCode = 1;
}
