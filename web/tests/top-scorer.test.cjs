// After npm run build, with Playwright and Chromium installed, run node --test tests/top-scorer.test.cjs from web/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright');

test('the top scorer covers all teams regardless of table sorting or search', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const state = {
    format: 'monstera-v1',
    schedule: [],
    pending_issues: [],
    scouting_schema: { name: 'Fixture', version: 1, fields: [{ key: 'score', section: 'Auto', points: 1 }] },
    scouting_entries: [[101, 10], [202, 20], [202, 40]].map(([team_number, score], i) => ({
      id: String(i), team_number, match_number: i + 1, values: { score, broke: i === 1 },
    })),
  };
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/state') return route.fulfill({ json: state });
    return route.fulfill({ path: join(__dirname, '../dist', pathname === '/' ? 'index.html' : pathname) });
  });
  await page.goto('http://127.0.0.1/');
  const tile = page.locator('.metric-tile').filter({ hasText: 'Top est. scorer' });
  const checkLeader = async () => {
    assert.match(await tile.innerText(), /Team 202\s+50% reliable · 30\.0 avg pts · 2 matches/);
  };
  await checkLeader();
  for (const name of ['Est. pts', 'Team', 'Matches', 'Auto pts', 'Reliability']) {
    const header = page.getByRole('button', { name, exact: true });
    for (let i = 0; i < 2; i++) {
      await header.click();
      await checkLeader();
    }
  }
  const search = page.getByPlaceholder('Filter by team number…');
  await search.fill('101');
  assert.equal(await page.getByText('Team 202', { exact: true }).count(), 1);
  await checkLeader();
  await search.fill('999');
  await checkLeader();
});
