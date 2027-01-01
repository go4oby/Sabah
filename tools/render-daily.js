// Renders the morning Sabah picture without touching the app.
// It opens the real index.html in a headless browser (so the design is always identical),
// waits for the day's photo, and saves the canvas as out/YYYY-MM-DD-AM.jpg and -PM.jpg (plus today.jpg + date.txt).
// Used by .github/workflows/daily-picture.yml — the app itself never runs this.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.env.OUT_DIR || path.join(ROOT, 'out'));
const NAME = process.env.SABAH_NAME || '';
const TZ = process.env.SABAH_TZ || 'Asia/Riyadh';
// Which morning to make the picture for (YYYY-MM-DD). The workflow passes it; after noon it is tomorrow.
const DATE = process.env.SABAH_DATE || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.css': 'text/css' };

// tiny static server for the repo (fonts and the page load exactly as on GitHub Pages)
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ timezoneId: TZ, locale: 'ar' })).newPage();
  let OFF = '+00:00';
  if (DATE) {
    // pretend it is 7 AM on that day, so greeting, Friday line and duaa match that morning
    OFF = new Intl.DateTimeFormat('en', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date(DATE + 'T12:00:00Z')).find(p => p.type === 'timeZoneName').value.replace('GMT', '') || '+00:00';
    await page.clock.setFixedTime(new Date(`${DATE}T07:00:00${OFF}`));
  }
  page.on('pageerror', e => console.log('page error:', e.message));

  // set the name before the app starts, the same way the app stores it
  await page.addInitScript(n => { try { localStorage.setItem('name', n) } catch (e) {} }, NAME);
  await page.goto(url);

  // wait for the online photo (retry "new photo" a few times if it fails)
  let ok = false;
  for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
    ok = await page.waitForFunction(() => typeof photo !== 'undefined' && photo, null, { timeout: 20000 }).then(() => true, () => false);
    if (!ok) { console.log(`photo not loaded (attempt ${attempt}), retrying`); await page.evaluate(() => newOnlinePhoto()).catch(() => {}); }
  }
  if (!ok) console.log('WARNING: no online photo, using the plain background');

  const shot = () => page.evaluate(async () => { await draw(); return document.getElementById('c').toDataURL('image/jpeg', 0.92); });
  const dayOf = () => page.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  const save = (name, data) => fs.writeFileSync(path.join(OUT, name), Buffer.from(data.split(',')[1], 'base64'));
  fs.mkdirSync(OUT, { recursive: true });

  // morning picture (صباح) and, with the same photo, evening picture (مساء)
  const am = await shot();
  const today = await dayOf();
  save(`${today}-AM.jpg`, am);
  save('today.jpg', am);                      // kept for older setups
  fs.writeFileSync(path.join(OUT, 'date.txt'), today + '\n');
  if (DATE) {
    await page.clock.setFixedTime(new Date(`${DATE}T17:00:00${OFF}`));
    save(`${today}-PM.jpg`, await shot());
  }
  console.log(`saved ${today}-AM.jpg${DATE ? ' and ' + today + '-PM.jpg' : ''} in ${OUT} (${TZ})`);
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
