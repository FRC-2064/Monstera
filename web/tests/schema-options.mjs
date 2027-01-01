// From web/ after npm ci and npm run build:
// npm install --no-save --package-lock=false playwright && npx playwright install chromium
// node tests/schema-options.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const state = {
  format: 'monstera-v1',
  scouting_entries: [],
  pending_issues: [],
  schedule: [],
  scouting_schema: {
    id: 'test', name: 'Test', version: 1,
    fields: [{
      key: 'endgame', label: 'Climb', section: 'Endgame', type: 'select', options: ['None'],
    }],
  },
};

const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/api/state', (route) => route.fulfill({ json: state }));
  await page.route('**/api/schema', (route) => {
    state.scouting_schema = route.request().postDataJSON();
    return route.fulfill({ json: state });
  });
  await page.goto(server.resolvedUrls.local[0]);
  const open = async () => {
    await page.getByText(/Test \(v[0-9]+\)/).waitFor();
    await page.getByRole('button', { name: 'Schema', exact: true }).click();
  };
  await open();
  const input = page.getByPlaceholder('None, Parked, Shallow, Deep');
  await input.fill('');
  await input.pressSequentially('None, ');

  // Remount the editor so the input has to recover its value from the draft.
  await page.getByText('Teams', { exact: true }).click();
  await open();
  assert.equal(await input.inputValue(), 'None, ');
  await input.press('End');
  await input.pressSequentially('Shallow Climb, Deep');
  const saved = page.waitForResponse('**/api/schema');
  await input.press('Enter');
  await saved;
  const [field] = state.scouting_schema.fields;
  assert.deepEqual(field.options, ['None', 'Shallow Climb', 'Deep']);
  assert.ok(!('optionsText' in field));

  await page.reload();
  await open();
  assert.equal(await input.inputValue(), 'None, Shallow Climb, Deep');
} finally {
  await browser?.close();
  await server.close();
}
