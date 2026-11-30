// End-to-end rooktest: start `vite preview`, klik en sleep door de app heen.
// Gebruik: npm run build && npm run e2e
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const PORT = 4183;
const BASE = `http://localhost:${PORT}/`;
const shots = process.env.SHOTS || '';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
const errors = [];
let failed = 0;

function check(name, cond) {
  console.log(`${cond ? '✓' : '✗'} ${name}`);
  if (!cond) failed++;
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server start niet');
}

try {
  await waitForServer();
  const browser = await chromium.launch();

  /* ---------------- Desktop ---------------- */
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, locale: 'nl-NL', timezoneId: 'Europe/Amsterdam' });
  await ctx.addInitScript(() => {
    // Vaste "nu": maandag 30 nov 2026 10:00
    const fixed = new Date(2026, 10, 30, 10, 0).getTime();
    const RealDate = Date;
    const offset = fixed - RealDate.now();
    class FakeDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(RealDate.now() + offset); else super(...a); }
      static now() { return RealDate.now() + offset; }
    }
    globalThis.Date = FakeDate;
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(BASE);
  await page.waitForSelector('.day-col');
  check('weekweergave toont 7 dagen', (await page.locator('.day-col').count()) === 7);

  const qa = page.locator('.qa-row input');
  await qa.fill('morgen 14:00 tandarts @ Centrum');
  check('live voorbeeld', (await page.locator('.qa-preview').innerText()).includes('Tandarts'));
  await qa.press('Enter');
  await qa.fill('dinsdag 9-12 workshop');
  await qa.press('Enter');
  await qa.fill('dinsdag 12:00 lunch 1u');
  await qa.press('Enter');
  await qa.fill('dinsdag 13:00-13:30 overleg team');
  await qa.press('Enter');
  await qa.fill('woensdag 15:00 kapper @ Dorpsstraat');
  await qa.press('Enter');
  await qa.fill('taak offerte schrijven woensdag');
  await qa.press('Enter');
  await qa.fill('belastingaangifte');
  await qa.press('Enter');
  await page.waitForTimeout(200);
  const tandarts = page.locator('.event', { hasText: 'Tandarts' });
  check('afspraak staat in agenda', (await tandarts.count()) === 1);

  // Muis-slepen: tandarts 2 uur later en een dag verder
  const box = await tandarts.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + 40, { steps: 4 });
  const colW = (await page.locator('.day-col').first().boundingBox()).width;
  await page.mouse.move(box.x + box.width / 2 + colW, box.y + 8 + 52 * 2, { steps: 8 });
  check('sleep-voorbeeld zichtbaar', (await page.locator('.event.preview').count()) === 1);
  await page.mouse.up();
  await page.waitForTimeout(100);
  const t = await page.locator('.event', { hasText: 'Tandarts' }).innerText();
  check(`tandarts verplaatst naar 16:00 (${t.replace(/\n/g, ' ')})`, t.includes('16:00'));
  const wedCol = page.locator('.day-col').nth(2);
  check('tandarts staat op woensdag', (await wedCol.locator('.event', { hasText: 'Tandarts' }).count()) === 1);

  // Ongedaan maken
  await page.locator('.toast .link').click();
  await page.waitForTimeout(100);
  check('ongedaan maken zet hem terug', (await page.locator('.day-col').nth(1).locator('.event', { hasText: 'Tandarts' }).count()) === 1);

  // Formaat wijzigen
  const ev2 = page.locator('.event', { hasText: 'Tandarts' });
  const b2 = await ev2.boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height - 3);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height + 30, { steps: 5 });
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height + 52, { steps: 5 });
  await page.mouse.up();
  check('formaat wijzigen tot 16:00', (await page.locator('.event', { hasText: 'Tandarts' }).innerText()).includes('14:00–16:00'));

  // Taak naar agenda slepen
  await page.locator('.side-tabs button', { hasText: 'Taken' }).click();
  const taskRow = page.locator('.task-row', { hasText: 'Belastingaangifte' });
  const tb = await taskRow.boundingBox();
  const thu = await page.locator('.day-col').nth(3).boundingBox();
  await page.mouse.move(tb.x + 60, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + 20, tb.y + 20, { steps: 3 });
  await page.mouse.move(thu.x + thu.width / 2, thu.y + 52 * 3 + 5, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  check('taak ingepland als tijdsblok', (await page.locator('.day-col').nth(3).locator('.event.is-task', { hasText: 'Belastingaangifte' }).count()) === 1);

  // Taak inplannen-knop
  await qa.fill('taak rapport lezen');
  await qa.press('Enter');
  await page.locator('.task-row', { hasText: 'Rapport lezen' }).locator('button', { hasText: 'Inplannen' }).click();
  check('automatisch ingepland', (await page.locator('.event.is-task', { hasText: 'Rapport lezen' }).count()) === 1);

  // Voorstellen: bericht plakken
  await page.locator('.side-tabs button', { hasText: 'Berichten' }).click();
  await page.locator('.paste textarea').fill('Hoi! Zullen we donderdag om 19:00 eten bij Luigi? En kun je de foto’s uiterlijk vrijdag sturen?');
  await page.locator('.paste button', { hasText: 'Analyseren' }).click();
  await page.waitForTimeout(100);
  const suggTxt = await page.locator('.suggestions').innerText();
  check('voorstel uit bericht: eten', /Luigi/i.test(suggTxt));
  check('voorstel uit bericht: taak', /foto/i.test(suggTxt));
  check('voorstel: pauze na lange reeks', /Pauze/i.test(suggTxt));
  check('voorstel: reistijd', /Reistijd/i.test(suggTxt));
  await page.locator('.sugg', { hasText: 'Luigi' }).locator('button', { hasText: 'Inplannen' }).click();
  await page.waitForTimeout(100);
  check('voorstel geaccepteerd → in agenda', (await page.locator('.event', { hasText: /Luigi/i }).count()) === 1);

  // Klik op dagkop → dagweergave
  await page.locator('.day-head-btn').nth(1).click();
  check('dagweergave', (await page.locator('.day-col').count()) === 1);
  if (shots) await page.screenshot({ path: `${shots}/desktop-dag.png` });
  await page.locator('.seg button', { hasText: 'Week' }).click();
  if (shots) await page.screenshot({ path: `${shots}/desktop-week.png` });

  // Persistentie na herladen
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('.day-col');
  check('gegevens blijven na herladen', (await page.locator('.event', { hasText: 'Tandarts' }).count()) === 1);

  // Corrupte opslag → geen crash
  await page.evaluate(() => localStorage.setItem('agenda-state-v1', '{kapot'));
  await page.reload();
  await page.waitForSelector('.day-col');
  check('corrupte opslag crasht niet', (await page.locator('.crash').count()) === 0);
  await ctx.close();

  /* ---------------- Mobiel ---------------- */
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'nl-NL' });
  const m = await mctx.newPage();
  m.on('pageerror', (e) => errors.push(String(e)));
  await m.goto(BASE);
  await m.waitForSelector('.day-col');
  const mqa = m.locator('.qa-row input');
  for (const s of ['vandaag 11:00 koffie met Sam', 'morgen 9-10:30 sprint planning', 'woensdag 18:00 sporten @ Gym', 'taak boodschappen', 'taak verjaardagscadeau kopen vrijdag']) {
    await mqa.fill(s);
    await mqa.press('Enter');
  }
  check('mobiel: weekraster', (await m.locator('.day-col').count()) === 7);
  check('mobiel: takenlade', (await m.locator('.tray-chip').count()) >= 1);
  if (shots) await m.screenshot({ path: `${shots}/mobiel-week.png` });

  // Touch: lang indrukken + slepen via pointer-events
  const kb = await m.locator('.event', { hasText: 'Koffie' }).first().boundingBox();
  const cdp = await mctx.newCDPSession(m);
  const tp = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await tp('touchStart', kb.x + kb.width / 2, kb.y + 6);
  await m.waitForTimeout(450);
  for (let i = 1; i <= 8; i++) await tp('touchMove', kb.x + kb.width / 2, kb.y + 6 + i * 11);
  await tp('touchEnd');
  await m.waitForTimeout(150);
  const after = await m.locator('.event', { hasText: 'Koffie' }).first().innerText();
  check(`mobiel: lang indrukken + slepen verplaatst (${after.replace(/\n/g, ' ')})`, !after.includes('11:00–12:00'));

  await m.locator('.day-head-btn').nth(1).click();
  check('mobiel: tik op dag → dagweergave', (await m.locator('.day-col').count()) === 1);
  if (shots) await m.screenshot({ path: `${shots}/mobiel-dag.png` });
  await m.locator('.bottom-tabs button', { hasText: 'Voorstellen' }).click();
  if (shots) await m.screenshot({ path: `${shots}/mobiel-voorstellen.png` });
  await mctx.close();

  await browser.close();
} catch (err) {
  console.error(err);
  failed++;
} finally {
  server.kill();
}

const realErrors = errors.filter((e) => !/accounts\.google|favicon/.test(e));
check(`geen JS-fouten in console${realErrors.length ? ': ' + realErrors.join(' | ') : ''}`, realErrors.length === 0);
console.log(failed ? `\n${failed} controle(s) mislukt` : '\nAlles OK');
process.exit(failed ? 1 : 0);
