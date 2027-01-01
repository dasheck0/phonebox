// Fixed Friday evening in Berlin. The browser is still on Friday when the chosen hour falls on Saturday.
const { test, expect } = require('@playwright/test');

function forecast() {
  const hourly = { time: [], cloud_cover: [], precipitation_probability: [], is_day: [], temperature_2m: [], weather_code: [] };
  for (let i = 0; i < 7 * 24; i++) {
    const hour = i % 24, day = Math.floor(i / 24);
    hourly.time.push(new Date(Date.UTC(2027, 0, 1, i)).toISOString().slice(0, 16));
    hourly.is_day.push(hour >= 7 && hour < 18 ? 1 : 0);
    hourly.cloud_cover.push([26, 10, 5, 15, 41, 58, 65, 77, 80, 90, 90, 90,
      90, 90, 90, 80, 75, 73, 78, 60, 53, 38, 22, 16][hour] + day * 4);
    hourly.precipitation_probability.push(hour >= 21 || hour < 4 ? 5 : 35);
    hourly.temperature_2m.push(8);
    hourly.weather_code.push(3);
  }
  return { timezone: 'Europe/Berlin', current: { time: '2027-01-01T17:00', is_day: 1, temperature_2m: 8, weather_code: 3 },
    hourly, daily: { time: ['2027-01-01'], weather_code: [3], temperature_2m_max: [14], temperature_2m_min: [2] } };
}

async function open(page, { w = 12, h = 6, data = forecast(), mode = 'stargazing', stack = false } = {}) {
  const asked = [];
  await page.clock.setFixedTime(new Date('2027-01-01T16:00:00Z'));
  await page.route('https://api.open-meteo.com/**', route => {
    asked.push(new URL(route.request().url()).searchParams.get('hourly').split(','));
    const hourly = { ...data.hourly };
    if (!asked[asked.length - 1].includes('cloud_cover')) delete hourly.cloud_cover;
    return route.fulfill({ json: { ...data, hourly } });
  });
  await page.goto('/panel/style.css');
  await page.evaluate(({ w, h, mode, stack }) => {
    localStorage.clear();
    const card = { type: 'forecast', options: { mode } };
    const widget = stack ? { type: 'stack', options: { widgets: [card] } } : card;
    localStorage.setItem('pb-demo-config', JSON.stringify({
      night: { enabled: false }, rules: [], shortcuts: [], display: { idleReturnSec: 0, language: 'en' },
      weather: { city: 'Berlin', lat: 52.52, lon: 13.41, unit: 'celsius', model: '' },
      pages: [{ id: 'one', title: 'One', widgets: [{ id: 'fc', x: 0, y: 0, w, h, ...widget }] },
        { id: 'hidden', enabled: false, widgets: [{ id: 'off', type: 'forecast', options: { mode: 'stargazing' }, x: 0, y: 0, w, h }] }],
    }));
  }, { w, h, mode, stack });
  await page.goto('/panel/');
  const box = page.locator('.w-forecast').first();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(box).toBeVisible();
  return { box, asked };
}

test('a night spans midnight in the forecast city and a tap gives the actual date', async ({ page }) => {
  const { box, asked } = await open(page);
  await expect(box.locator('.stars-hour')).toHaveCount(13);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('cloud_cover');
  const summary = box.locator('.stars-summary');
  await expect(summary).toContainText('22:00–04:00');
  await expect(summary).toContainText('Cloud cover ≤ 30%');
  await expect(box.locator('.in-window')).toHaveCount(6);
  const hour = box.locator('.stars-hour').filter({ hasText: '01:00' });
  await hour.click();
  await expect(summary).toContainText(/2 Jan|Jan 2/);
  await expect(summary).toContainText('Cloud cover 14%');
  await hour.click();
  await expect(summary).toContainText('22:00–04:00');
  await box.locator('.stars-night').nth(1).click();
  await expect(summary).toContainText('01:00–04:00');
});

test('the 3 × 2 card keeps night navigation, hour details and missing values', async ({ page }) => {
  const data = forecast();
  data.hourly.cloud_cover[24] = null;
  const { box } = await open(page, { w: 3, h: 2, data });
  await expect(box.locator('.stars-summary')).toContainText('01:00–04:00');
  await expect(box.locator('.stars-chart')).toBeVisible();
  const gap = box.locator('.stars-hour.unknown');
  await expect(gap).toHaveAccessibleName(/00:00.*Missing data/);
  await gap.click();
  await expect(box.locator('.stars-summary')).toContainText('00:00');
  await expect(box.locator('.stars-alert')).toBeVisible();
  await box.locator('.stars-step').last().click();
  await expect(box.locator('.stars-date')).toContainText(/2 Jan|Jan 2/);
  expect(await box.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
});

test('a missing timestamp and unknown rain risk both break a window', async ({ page }) => {
  const data = forecast();
  data.hourly.precipitation_probability[26] = null;
  for (const values of Object.values(data.hourly)) values.splice(24, 1);
  const { box } = await open(page, { data });
  await expect(box.locator('.unknown')).toHaveCount(2);
  await expect(box.locator('.stars-summary')).toContainText('22:00–00:00');
});

for (const mode of ['hourly', 'daily']) {
  test(mode + ' and a disabled night view leave the hourly request alone', async ({ page }) => {
    const { asked, box } = await open(page, { mode });
    await expect(box.locator('.fc-i').first()).toBeVisible();
    for (const fields of asked) expect(fields).not.toContain('cloud_cover');
  });
}

test('a Smart Stack forwards the need for cloud cover', async ({ page }) => {
  const { asked } = await open(page, { stack: true });
  expect(asked[0]).toContain('cloud_cover');
});

for (const [field, value, message] of [
  ['cloud_cover', null, 'Missing data'], ['is_day', 1, 'No night hours'], ['precipitation_probability', 80, 'Poor conditions'],
]) {
  test(message, async ({ page }) => {
    const data = forecast();
    data.hourly[field].fill(value);
    const { box } = await open(page, { data });
    await expect(box.locator('.stars-summary')).toHaveText(message);
    await expect(box.locator('.in-window')).toHaveCount(0);
  });
}

test('after midnight the first night still belongs to yesterday evening', async ({ page }) => {
  const { box } = await open(page);
  await page.clock.setFixedTime(new Date('2027-01-02T00:15:00Z'));
  await page.reload();
  await expect(box.locator('.stars-night').first()).toHaveAccessibleName(/Fri.*1 Jan/);
  await expect(box.locator('.stars-hour').first()).toContainText('01:00');
  await expect(box.locator('.stars-summary')).toContainText('01:00–04:00');
});

test('switching from an ordinary cached forecast requests the new field immediately', async ({ page }) => {
  const { asked, box } = await open(page, { mode: 'hourly' });
  await expect(box.locator('.fc-i').first()).toBeVisible();
  await page.evaluate(() => {
    const config = JSON.parse(localStorage.getItem('pb-demo-config'));
    config.pages[0].widgets[0].options.mode = 'stargazing';
    localStorage.setItem('pb-demo-config', JSON.stringify(config));
  });
  await page.reload();
  await expect(box.locator('.stars-hour')).toHaveCount(13);
  expect(asked[0]).not.toContain('cloud_cover');
  expect(asked[asked.length - 1]).toContain('cloud_cover');
});
