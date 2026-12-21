/**
 * Forge adapter: the only file in the app that talks to Atlassian.
 *
 * Using `asUser()` means every search, read and write happens with the caller's
 * own permissions - an incident responder never gets to see a runbook page they
 * could not already open in Confluence, and the audit trail names them.
 */

import api, { route } from '@forge/api';
import { AppError } from '../service.js';

const CONFLUENCE_ACCEPT = { Accept: 'application/json' };

async function readJson(response, context) {
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message = body?.message ?? `${context} failed with HTTP ${response.status}.`;
    throw new AppError('confluence_request_failed', message, {
      status: response.status,
      details: { context, status: response.status },
    });
  }
  return body;
}

export function createForgeAdapter() {
  return {
    async searchPages({ cql, limit = 10 }) {
      const url = route`/wiki/rest/api/content/search?cql=${cql}&limit=${limit}&expand=space,version`;
      const response = await api.asUser().requestConfluence(url, { headers: CONFLUENCE_ACCEPT });
      const body = await readJson(response, 'Confluence search');
      const results = body?.results ?? [];
      return results.map((item) => {
        const content = item.content ?? item;
        return {
          pageId: String(content.id ?? item.id ?? ''),
          title: content.title ?? item.title ?? '',
          spaceKey: content.space?.key ?? item.space?.key ?? null,
          version: content.version?.number ?? item.version?.number ?? null,
          excerpt: item.excerpt ?? '',
          url: item.url ?? null,
        };
      });
    },

    async getPage({ pageId }) {
      const url = route`/wiki/api/v2/pages/${pageId}?body-format=storage`;
      const response = await api.asUser().requestConfluence(url, { headers: CONFLUENCE_ACCEPT });
      if (response.status === 404) return null;
      const body = await readJson(response, `Reading page ${pageId}`);
      if (!body?.id) return null;
      return {
        pageId: String(body.id),
        title: body.title ?? '',
        spaceId: body.spaceId ?? null,
        spaceKey: body.spaceKey ?? null,
        version: body.version?.number ?? null,
        body: body.body ?? null,
        url: body._links?.webui ? `${body._links.base ?? ''}${body._links.webui}` : null,
      };
    },

    async createPage({ spaceKey, title, bodyStorage, labels = [] }) {
      const spaceUrl = route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`;
      const spaceResponse = await api.asUser().requestConfluence(spaceUrl, { headers: CONFLUENCE_ACCEPT });
      const spaces = await readJson(spaceResponse, `Resolving space ${spaceKey}`);
      const spaceId = spaces?.results?.[0]?.id;
      if (!spaceId) {
        throw new AppError('space_not_found', `No Confluence space with key ${spaceKey} is visible to you.`, { status: 404 });
      }

      const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { ...CONFLUENCE_ACCEPT, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spaceId: String(spaceId),
          status: 'current',
          title,
          body: { representation: 'storage', value: bodyStorage },
        }),
      });
      const created = await readJson(response, 'Creating the runbook stub');
      const pageId = String(created.id);

      let appliedLabels = [];
      // Labels are best effort: the page body carries the RUNBOOKSTUB marker that
      // retrieval uses to exclude stubs, so a label failure never breaks the flow.
      try {
        const labelResponse = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}/labels`, {
          method: 'POST',
          headers: { ...CONFLUENCE_ACCEPT, 'Content-Type': 'application/json' },
          body: JSON.stringify(labels.map((name) => ({ name, prefix: 'global' }))),
        });
        if (labelResponse.ok) appliedLabels = labels;
      } catch {
        appliedLabels = [];
      }

      return {
        pageId,
        title: created.title ?? title,
        labels: appliedLabels,
        url: created._links?.webui ? `${created._links.base ?? ''}${created._links.webui}` : null,
      };
    },

    async getIssue({ issueKey }) {
      const url = route`/rest/api/3/issue/${issueKey}?fields=summary,status,priority,issuetype,labels`;
      const response = await api.asUser().requestJira(url, { headers: CONFLUENCE_ACCEPT });
      if (response.status === 404) return null;
      const body = await readJson(response, `Reading issue ${issueKey}`);
      return {
        key: body.key ?? issueKey,
        summary: body.fields?.summary ?? '',
        status: body.fields?.status?.name ?? null,
        priority: body.fields?.priority?.name ?? null,
        issueType: body.fields?.issuetype?.name ?? null,
        labels: body.fields?.labels ?? [],
      };
    },
  };
}

export const forgeAdapter = createForgeAdapter();
