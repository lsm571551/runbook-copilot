#!/usr/bin/env node
/**
 * Prints the section map of every fixture runbook. Used while curating the
 * evaluation questions, and handy when reviewing what the app can quote.
 */
import { loadFixtureAdapter } from '../src/adapters/fixture.js';

const dir = process.argv[2] ?? 'fixtures/runbooks';
const adapter = await loadFixtureAdapter({ dir });
const { createService } = await import('../src/service.js');
const service = createService(adapter);

for (const page of adapter.pages.values()) {
  const sections = service._internal.sectionsOfPage(await adapter.getPage({ pageId: page.pageId }));
  console.log(`\n=== ${page.pageId} ${page.title}`);
  for (const section of sections) {
    console.log(`  - ${section.headingPath} (${section.text.length} chars)`);
  }
}
