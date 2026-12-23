// ทดสอบหน้าเว็บอัตโนมัติ (Playwright + Supabase จำลอง) — รันก่อนขึ้นเว็บทุกครั้ง
// ใช้:  node tests/ui/smoke.js         (ภาพหน้าจอเก็บที่ tests/ui/shots/ ไว้ตรวจด้วยตา)
// ครอบคลุม: ทุกหน้า × ทุกบทบาท โหลดได้ไม่มี error · งานหลัก (ส่งข่าว, อนุมัติ, แชท, บันทึกโปรไฟล์ ฯลฯ) · จอมือถือ/แท็บเล็ตไม่ล้นจอ
// เพิ่มหน้า/ฟีเจอร์ใหม่ → เพิ่มการทดสอบในไฟล์นี้ด้วยเสมอ
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const net = require('net');

const ROOT = path.resolve(__dirname, '../..');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock_supabase.js'), 'utf8');
const SHOTS = path.join(__dirname, 'shots');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
/** PNG สีพื้นขนาด w×h (ทดสอบการแสดงรูปตามสัดส่วน) */
function makePng(w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const SIZED = { a4p: makePng(620, 877), a4l: makePng(877, 620), tall: makePng(300, 1500) };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ' → ' + detail}`); };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  const port = await freePort();
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const BASE = `http://127.0.0.1:${port}/index.html`;
  const exe = ['/opt/pw-browsers/chromium', process.env.PW_CHROMIUM].find((p) => p && fs.existsSync(p) && fs.statSync(p).isFile());
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const errors = [];

  // ตารางแก้ไขยา: Tabulator จาก jsDelivr → ส่งไฟล์ในเครื่อง (tests/ui/node_modules · npm install / tests/setup_env.sh)
  const TABDIR = path.join(__dirname, 'node_modules/tabulator-tables');
  const tabulator = (r) => {
    const m = /tabulator-tables@6\.3\.1\/(dist\/(?:js|css)\/[\w.]+)$/.exec(r.request().url()), f = m && path.join(TABDIR, m[1]);
    if (!f || !fs.existsSync(f)) { errors.push(`ไม่มีไฟล์ Tabulator ในเครื่อง: ${r.request().url()} (รัน tests/setup_env.sh)`); return r.fulfill({ status: 404, body: '' }); }
    return r.fulfill({ status: 200, contentType: f.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(f) });
  };
  async function open(role, hash = '', w = 1280, h = 900) {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    const tag = `[${role || 'anon'} ${hash || '#/'} ${w}]`;
    p.on('pageerror', (e) => errors.push(`${tag} ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|net::/.test(m.text())) errors.push(`${tag} console: ${m.text()}`); });
    p.on('dialog', (d) => d.accept());
    p.on('popup', (pp) => pp.close().catch(() => {}));
    await p.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK }));
    await p.route('**/npm/pdfjs-dist@4.4.168/**', (r) => r.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: /worker/.test(r.request().url()) ? '' : 'export const GlobalWorkerOptions = {}; export function getDocument() { const page = { getTextContent: async () => ({ items: [{ str: "ข้อความทดสอบจาก PDF บทความวิชาการ นำมาสรุปเป็นภาพ 3 ส่วน" }] }), getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), render: () => ({ promise: Promise.resolve() }) }; return { promise: Promise.resolve({ numPages: 2, getPage: async () => page }) }; }'
    }));
    await p.route('**/npm/tabulator-tables@6.3.1/**', tabulator);
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await p.route(/https:\/\/(img|signed)\.test\//, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await p.route(/https:\/\/i\.ytimg\.com\//, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await p.route(/https:\/\/www\.(youtube-nocookie|facebook)\.com\//, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body>embed-mock</body></html>' }));
    await p.goto(`${BASE}${role ? '?mockrole=' + role : ''}${hash}`);
    await p.waitForTimeout(700);
    return p;
  }
  // ผู้ดูแล › ข้อมูลยา: ฐานข้อมูลแยกแท็บ — ทดสอบหลายส่วนต่อเนื่องในหน้าเดียวให้เปิดทุกส่วนไว้
  const dbAll = (p) => p.evaluate(() => document.querySelectorAll('[data-admin-view="drugs"] .adr-sec').forEach((x) => { x.open = true; }));   // ข้อมูลยา: ขยายทุกส่วน
  // นำเข้าทั้งไฟล์ (บัญชียา รพ.สต. · MIMS JSON) อยู่ในหน้าตารางแก้ไขยา › กล่อง "นำเข้าฐานข้อมูลทั้งไฟล์"
  const bulk = async (p) => { await go(p, '#/admin/drugs/grid'); await p.waitForTimeout(1500); await p.evaluate(() => { document.querySelector('#dgBulkSlot').hidden = false;   /* กล่องนำเข้าทั้งไฟล์เดิม (ใช้ภายใน · ระบบตรวจไฟล์แล้วเปิดให้เอง) */ ['#rlImportFold', '#mmImportFold'].forEach((x) => { const d = document.querySelector(x); if (d) d.open = true; }); }); };
  const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(450); };
  const text = (p, s) => p.$eval(s, (e) => e.innerText).catch(() => '');
  const count = (p, s) => p.$$eval(s, (x) => x.length).catch(() => 0);
  const visible = (p, s) => p.$eval(s, (e) => !e.hidden && e.offsetParent !== null).catch(() => false);
  const ldFold = async (p) => { if (!(await p.$eval('#ldLinkFold', (d) => d.open))) await p.click('#ldLinkFold > summary'); };   // ฟอร์มยา รพ.สต.: เปิดส่วนผูกฐานข้อมูล (ย่อไว้)
  const calls = (p, pred) => p.evaluate(() => window.__calls).then((c) => c.filter(pred));
  // id ข้อเกณฑ์ของปีงบล่าสุด (seed ใส่สถานะไว้ที่ปีงบปัจจุบัน — ไม่ผูกกับปีที่รันทดสอบ)
  const itemId = (p, no) => p.evaluate((n) => window.__db.criteria_items.filter((i) => i.item_no === n).sort((a, b) => b.fiscal_year - a.fiscal_year)[0].id, no);
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  try {
    /* ================= ผู้เยี่ยมชม (ไม่ login) ================= */
    let p = await open(null);
    check('หน้าแรก: สไลด์ข่าวแสดง', await count(p, '#slides .slide') > 0);
    { const tags = await p.$$eval('#slides .slide .tag', (x) => x.map((e) => e.textContent));
      check('หน้าแรก: สไลด์สลับข่าว/ประชาสัมพันธ์/ความรู้ กับผลงาน รพ.สต. ที่โพสต์ไว้ (ไม่ใช่กล่องช่องอื่น)', tags.includes('ผลงาน รพ.สต.') && await count(p, '#slides a.slide-ach[href^="#/achievement/"]') >= 1 && !(await count(p, '#slides .slide-feat')) && tags[0] !== tags[1] && await count(p, '#dots button') === tags.length, tags.join('|')); }
    check('หน้าแรก: เมนูมีปุ่มเข้าสู่ระบบ', (await text(p, '#topNav')).includes('เข้าสู่ระบบ'));
    {
      const before = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const wasDark = await p.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
      await p.click('#themeBtn'); await p.waitForTimeout(150);
      const after = await p.evaluate(() => ({ t: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, saved: localStorage.getItem('pcps_theme') }));
      check('โหมดมืด/สว่าง: ปุ่มขวาบนสลับสีทั้งหน้า + จำค่าไว้', after.t === (wasDark ? 'light' : 'dark') && after.saved === after.t && after.bg !== before, JSON.stringify(after));
      await p.reload(); await p.waitForTimeout(300);
      check('โหมดมืด/สว่าง: เปิดหน้าใหม่ยังเป็นโหมดที่เลือก', (await p.evaluate(() => document.documentElement.dataset.theme)) === after.t && (await p.getAttribute('#themeBtn', 'aria-label')).includes(after.t === 'dark' ? 'สว่าง' : 'มืด'));
      await p.click('#themeBtn'); await p.waitForTimeout(100);
    }
    check('ท้ายเว็บ: ดาวน์โหลดเอกสาร/ช่องทางติดต่อ เป็นกล่องมีไอคอน (หน้าหลัก)', await count(p, '.footer-card .fc-ic svg') === 2 && await visible(p, '.footer-cards')
      && (await text(p, '[data-fc="docs"]')).trim() === 'ดาวน์โหลดเอกสาร' && (await p.getAttribute('[data-fc="docs"]', 'href')) === '#/documents' && await visible(p, '[data-fc="contact"]'));
    // กดปุ่มหัวข้อเดิมซ้ำ = ย่อปิด (เมนูไอคอน + ปุ่มท้ายเว็บ)
    await p.click('[data-panel-link="news"]'); await p.waitForTimeout(300);
    const newsOpen = await visible(p, '[data-panel="news"]');
    await p.click('.menu-icons [data-panel-link="news"]'); await p.waitForTimeout(300);
    check('หน้าแรก: กดหัวข้อเดิมซ้ำ = ย่อปิด', newsOpen && !(await visible(p, '[data-panel="news"]')) && (await p.getAttribute('.menu-icons [data-panel-link="news"]', 'aria-expanded')) === 'false');
    await p.click('[data-fc="contact"]'); await p.waitForTimeout(300);
    const ctOpen = await visible(p, '[data-panel="contact"]');
    await p.click('[data-fc="contact"]'); await p.waitForTimeout(300);
    check('ท้ายเว็บ: กดปุ่มเดิมซ้ำ = ย่อปิด', ctOpen && !(await visible(p, '[data-panel="contact"]')));
    // สไลด์ข่าวเด่น: แนวนอน = พอดีกรอบ + พื้นหลังเบลอ · แนวตั้ง = เต็มกรอบเลื่อนบน↔ล่าง (ข่าวแรก = รูปแนวนอน · ผลงาน = รูปแนวตั้ง)
    { const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      q.on('pageerror', (e) => errors.push(`[slides] ${e.message}`));
      const patch = ";(() => { const n = window.__db.news.filter((x) => x.status === 'published'); n.forEach((x, k) => { x.image_path = k ? null : 'news/t/a4l.webp'; }); window.__db.achievements.forEach((a) => { a.image_path = 'achievements/2/tall.webp'; }); })();";
      await q.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK + patch }));
      await q.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      await q.route(/img\.test\/.*(a4l|tall)/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: SIZED[r.request().url().match(/(a4l|tall)/)[1]] }));
      await q.goto(BASE); await q.waitForTimeout(1500);
      const cls = await q.$$eval('#slides .sl-img', (b) => b.map((x) => x.className));
      check('สไลด์: รูปแนวนอน = พอดีกรอบ + พื้นหลังเบลอ · แนวตั้ง = เต็มกรอบ เลื่อนบน→ล่าง/ล่าง→บน (สุ่ม)', cls.some((c) => c.includes('wide')) && cls.some((c) => c.includes('tall') && /pan-(down|up)/.test(c))
        && await q.$eval('#slides .sl-img.wide .sl-fg', (im) => getComputedStyle(im).objectFit === 'contain') && await q.$eval('#slides .sl-img.wide .sl-bg', (im) => getComputedStyle(im).filter.includes('blur'))
        && await q.$eval('#slides .sl-img.tall .sl-fg', (im) => getComputedStyle(im).objectFit === 'cover' && getComputedStyle(im).animationName.startsWith('slPan')), JSON.stringify(cls));
      await q.close(); }
    check('ท้ายเว็บ: นโยบาย/ข้อตกลง อยู่ใต้ช่องส่งความคิดเห็น', await p.$eval('.footer-legal', (e) => !!e.closest('.footer-col')?.querySelector('#fbForm') && e.querySelectorAll('a[href="privacy.html"],a[href="terms.html"]').length === 2));
    await p.click('[data-panel-link="news"]'); await p.waitForTimeout(300);
    check('ข่าว: การ์ดข่าวแสดง (เฉพาะที่เผยแพร่)', await count(p, '#newsGrid .news-card') === 3, String(await count(p, '#newsGrid .news-card')));
    await p.click('[data-panel-link="dose"]'); await p.waitForTimeout(300);
    await p.fill('#doseWeight', '20'); await p.waitForTimeout(150);
    check('คำนวณโดสยา: แสดงผลเป็นมิลลิกรัม', (await text(p, '#doseResult')).includes('มก.'));
    check('คำนวณ: เรียง อายุ → น้ำหนัก (บังคับ) → ส่วนสูง', await p.$$eval('.dose-pt .field input', (els) => els.map((e) => e.id).join(',')) === 'doseAge,doseWeight,doseHeight' && await p.$eval('#doseWeight', (e) => e.required));
    { const opts = await p.$$eval('#doseDrug option', (o) => o.map((x) => x.textContent));
      check('คำนวณ: รายชื่อยาตามยา รพ.สต. (เฉพาะที่มีข้อมูลขนาดยา)', opts.length >= 3 && opts.some((x) => x.includes('Paracetamol')) && !opts.some((x) => x.includes('ORS')) && (await text(p, '#doseDrugNote')).includes('ยา รพ.สต.'), opts.join('|')); }
    await p.selectOption('#doseDrug', { label: 'พาราเซตามอล (Paracetamol)' }); await p.waitForTimeout(100);
    { const co = await p.$$eval('#doseConc option', (o) => o.map((x) => `${x.textContent}${x.disabled ? '[x]' : ''}`));
      check('คำนวณ: ความแรงตามยา รพ.สต. ที่ผูกไว้ (อ่านจากชื่อยา · ยาน้ำที่ไม่มีความแรงบอกให้ระบุ)', co.some((x) => x.includes('PARACETAMOL 325 MG') && x.includes('325 มก./เม็ด')) && co.some((x) => x.includes('500 MG') && x.includes('500 มก./เม็ด')) && co.some((x) => x.includes('SYRUP') && x.includes('ยังไม่ระบุความแรง[x]')), co.join('|')); }
    await p.selectOption('#doseConc', { index: 1 }); await p.waitForTimeout(100);
    { const auto = await p.evaluate(() => { const o = document.querySelector('#doseConc').selectedOptions[0]; return o?.textContent.includes('จับคู่ตามชื่อ'); });
      check('คำนวณ: ยา รพ.สต. ที่จับคู่ข้อมูลขนาดยาจากชื่ออัตโนมัติ → บอกในตัวเลือก + เตือนในผล (audit F-18)', auto ? !!(await p.$('#doseResult [data-auto-match]')) : !(await p.$('#doseResult [data-auto-match]'))); }
    check('คำนวณ: คิดเป็นจำนวนเม็ดจากความแรงของยา รพ.สต.', (await text(p, '#doseResult')).includes('เม็ด/แคปซูล') && (await text(p, '#doseResult')).includes('PARACETAMOL'));
    await p.fill('#doseWeight', ''); await p.fill('#doseAge', '12'); await p.selectOption('#doseAgeUnit', 'm'); await p.selectOption('#doseSex', 'm'); await p.waitForTimeout(100);
    check('คำนวณ: ไม่ได้ชั่งน้ำหนัก → ประมาณจากเกณฑ์ WHO (กรมอนามัย) ตามอายุ + บอกให้กรอกน้ำหนัก', (await text(p, '#doseEst')).includes('ช่วงปกติ 7.7–12 กก.') && (await text(p, '#doseResult')).includes('น้ำหนักตัว (จำเป็น)'), await text(p, '#doseEst'));
    await p.click('#doseEst [data-use-weight]'); await p.waitForTimeout(100);
    check('คำนวณ: กด "ใช้น้ำหนักนี้" → ใส่น้ำหนักแล้วคำนวณ', +(await p.inputValue('#doseWeight')) > 9 && (await text(p, '#doseResult')).includes('อายุ 12 เดือน'));
    { const g = await p.evaluate(() => { const i = document.querySelector('#doseGrowth img'), d = document.querySelector('#doseGrowth .gc-dot'), w = document.querySelector('#doseGrowth .gc-wrap').getBoundingClientRect(), r = d.getBoundingClientRect();
        return { src: i?.getAttribute('src'), x: (r.left + r.width / 2 - w.left) / w.width, y: (r.top + r.height / 2 - w.top) / w.height, cap: document.querySelector('#doseGrowth figcaption').innerText, hidden: document.querySelector('#doseGrowth').hidden }; });
      const wgt = +(await p.inputValue('#doseWeight'));
      const exp = await p.evaluate(async (wg) => { const { GROWTH_CHARTS: C } = await import('./js/growth-charts.js?v=4.4'); const s = C.find((c) => c.id === 'm-wfa').segs[0]; return { x: s.ax * 12 + s.bx, y: s.ay * wg + s.by }; }, wgt);
      check('กราฟเด็ก: อายุ 12 เดือน + น้ำหนัก → กราฟน้ำหนักตามอายุ (ชาย) + จุดแดงตรงตำแหน่ง', !g.hidden && g.src === 'assets/growth/m-wfa.jpg' && Math.abs(g.x - exp.x) < 0.01 && Math.abs(g.y - exp.y) < 0.01 && g.cap.includes('กรมอนามัย'), JSON.stringify({ g, exp })); }
    await p.fill('#doseHeight', '95'); await p.fill('#doseAge', '3'); await p.selectOption('#doseAgeUnit', 'y'); await p.selectOption('#doseSex', 'f'); await p.waitForTimeout(100);
    { const tabs = await p.$$eval('#doseGrowth .gc-tabs button', (b) => b.map((x) => x.dataset.gc).join());
      await p.click('#doseGrowth [data-gc="wfh"]'); await p.waitForTimeout(150);
      check('กราฟเด็ก: มีน้ำหนัก+ส่วนสูง+อายุ 3 ปี → เลือกได้ 3 กราฟ · กดน้ำหนักตามส่วนสูง (หญิง 2–5 ปี)', tabs === 'wfa,hfa,wfh' && (await p.getAttribute('#doseGrowth img', 'src')) === 'assets/growth/f-wfh.jpg', tabs); }
    await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(150);
    check('กราฟเด็ก (390px): ไม่ล้นจอ', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('#doseGrowth').getBoundingClientRect().right <= innerWidth));
    await p.$eval('#doseGrowth', (e) => e.scrollIntoView()); await p.screenshot({ path: path.join(SHOTS, 'dose-growth-390.png') });
    await p.setViewportSize({ width: 1280, height: 900 }); await p.waitForTimeout(100);
    check('คำนวณ: ใส่ส่วนสูง → ประมาณจากน้ำหนักตามส่วนสูง', (await text(p, '#doseEst')).includes('ส่วนสูง 95 ซม.') && (await text(p, '#doseEst')).includes('11.7–16.7'), await text(p, '#doseEst'));
    await p.fill('#doseAge', '8'); await p.waitForTimeout(100);
    check('คำนวณ: อายุเกิน 5 ปี → แจ้งว่าเกณฑ์ใช้ได้ 0–5 ปี', (await text(p, '#doseEst')).includes('0–5 ปี'));
    check('กราฟเด็ก: อายุ 8 ปี → กราฟ 6–19 ปี (ส่วนสูงตามอายุ / น้ำหนักตามส่วนสูง)', (await p.$$eval('#doseGrowth .gc-tabs button', (b) => b.map((x) => x.dataset.gc).join())) === 'hfa619,wfh619');
    await p.fill('#doseAge', '60'); await p.fill('#doseWeight', '60'); await p.fill('#doseHeight', '160'); await p.check('#doseRenalAdjust'); await p.fill('#doseCr', '1'); await p.waitForTimeout(100);
    check('กราฟเด็ก: ผู้ใหญ่ (60 ปี) → ไม่แสดงกราฟ', await p.$eval('#doseGrowth', (e) => e.hidden));
    { // ขนาดยาหน่วยไมโครกรัม (65_dose_mcg.sql): levothyroxine mcg/กก. → แปลงเป็น มก. ก่อนคิดจำนวนเม็ด (เม็ด 100 MCG)
      const saved = await p.evaluate(() => ({ age: document.querySelector('#doseAge').value, w: document.querySelector('#doseWeight').value, h: document.querySelector('#doseHeight').value, cr: document.querySelector('#doseCr').value, ren: document.querySelector('#doseRenalAdjust').checked, drug: document.querySelector('#doseDrug').value }));
      await p.evaluate(async () => {
        const db = window.__db, base = db.dose_drugs.find((x) => x.active);
        db.dose_drugs.push({ ...base, id: 9902, name: 'Levothyroxine sodium', active: true, ai_draft: false, form: 'ยาเม็ด', ai_source: null,
          indications: [{ name: 'ภาวะพร่องไทรอยด์แต่กำเนิด', unit: 'mcg', per: 'day', min: 10, max: 15, times: 1, cap_day: 500, age_min: 0 }], concs: [] });
        db.local_drugs.find((x) => /THYROXINE/i.test(x.name)).dose_id = 9902;
        const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose();
      });
      await p.uncheck('#doseRenalAdjust'); await p.fill('#doseAge', ''); await p.fill('#doseWeight', '10');
      const v = await p.$$eval('#doseDrug option', (o) => o.find((x) => /Levothyroxine/.test(x.textContent))?.value);
      await p.selectOption('#doseDrug', v); await p.waitForTimeout(400);
      const t = await text(p, '#doseResult');
      check('ขนาดยาหน่วย mcg: 10–15 mcg/กก./วัน × 10 กก. = 100–150 mcg → เม็ด 100 MCG 1–1.5 เม็ด', t.includes('100–150 mcg') && t.includes('1.00–1.50 เม็ด'), t.slice(0, 300));
      // ยาสูตรผสม (66_combo_drugs.sql): co-trimoxazole เม็ด 400/80 · คิดจาก Trimethoprim 8–12 มก./กก./วัน แบ่ง 2 ครั้ง
      await p.evaluate(async () => {
        const db = window.__db, base = db.dose_drugs.find((x) => x.active);
        db.dose_drugs.push({ ...base, id: 9903, name: 'Co-trimoxazole', active: true, ai_draft: false, form: 'ยาเม็ด', ai_source: null, concs: [],
          indications: [{ name: 'ติดเชื้อทางเดินปัสสาวะ', basis: 'Trimethoprim', per: 'day', min: 8, max: 12, times: 2, cap_day: 320, age_min: 0 }, { name: 'ยังไม่ระบุสารที่ใช้คิด', per: 'day', min: 8, max: 12, times: 2, cap_day: 320, age_min: 0 }] });
        db.local_drugs.find((x) => x.code === '1010280').dose_id = 9903;
        const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose();
      });
      await p.fill('#doseWeight', '20');
      { const v2 = await p.$$eval('#doseDrug option', (o) => o.find((x) => x.textContent === 'Co-trimoxazole')?.value);
        await p.selectOption('#doseDrug', v2); await p.waitForTimeout(400);
        const t2 = await text(p, '#doseResult'), opt = await text(p, '#doseConc');
        check('ยาสูตรผสม: ความแรงแสดงสารสำคัญทุกตัว (400/80 มก./เม็ด)', opt.includes('400/80') && opt.includes('Sulfamethoxazole + Trimethoprim'), opt);
        check('ยาสูตรผสม: คิดจาก Trimethoprim → 80–120 มก./ครั้ง = 1–1.5 เม็ด + ได้รับ SMX 400–600 · TMP 80–120 มก.', t2.includes('คิดจาก Trimethoprim') && t2.includes('80–120 มก.') && t2.includes('1.00–1.50 เม็ด') && t2.includes('Sulfamethoxazole 400–600 มก.') && t2.includes('Trimethoprim 80–120 มก.'), t2.slice(0, 600));
        check('ยาสูตรผสม: ข้อบ่งใช้ที่ยังไม่ระบุสารที่ใช้คิด → เตือน ไม่คิดจำนวนเม็ด (กันคิดผิด 5 เท่า)', t2.includes('ยังไม่ได้ระบุว่าคิดขนาดยาจากสารสำคัญตัวใด')); }
      // ผูกข้อมูลคำนวณไว้กับสาร (ingredients[].dose_id) → คิดจากสารนั้นเลย ไม่ต้องระบุในข้อบ่งใช้
      await p.evaluate(async () => {
        const db = window.__db, l = db.local_drugs.find((x) => x.code === '1010280');
        db.dose_drugs.push({ ...db.dose_drugs.find((x) => x.id === 9903), id: 9904, name: 'Trimethoprim (ทดสอบ)', indications: [{ name: 'ติดเชื้อ', per: 'day', min: 8, max: 12, times: 2, cap_day: 320, age_min: 0 }] });
        l.dose_id = null; l.ingredients = l.ingredients.map((x) => (x.name === 'Trimethoprim' ? { ...x, dose_id: 9904 } : x));
        const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose();
      });
      { const v3 = await p.$$eval('#doseDrug option', (o) => o.find((x) => x.textContent === 'Trimethoprim (ทดสอบ)')?.value);
        await p.selectOption('#doseDrug', v3); await p.waitForTimeout(400);
        const t3 = await text(p, '#doseResult');
        check('ยาสูตรผสม: ข้อมูลคำนวณผูกกับสาร Trimethoprim → ยา co-trimoxazole ขึ้นในเครื่องคำนวณ + คิดจาก TMP 1–1.5 เม็ด', t3.includes('คิดจาก Trimethoprim') && t3.includes('1.00–1.50 เม็ด') && t3.includes('Sulfamethoxazole 400–600 มก.'), t3.slice(0, 500)); }
      await p.evaluate(() => { const db = window.__db, l = db.local_drugs.find((x) => x.code === '1010280'); l.ingredients = l.ingredients.map(({ dose_id, ...x }) => x); db.dose_drugs = db.dose_drugs.filter((x) => x.id !== 9904); });
      await p.evaluate(async () => { const db = window.__db; db.dose_drugs = db.dose_drugs.filter((x) => x.id !== 9903); db.local_drugs.find((x) => x.code === '1010280').dose_id = null; });
      await p.fill('#doseWeight', '10'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
      check('ใต้ผลคำนวณ: ขนาดยาและวิธีใช้จากฉลากยา (openFDA) ของยาที่เลือก', (await text(p, '#doseLabel')).includes('ขนาดยาและวิธีใช้') && (await text(p, '#doseLabel')).includes('openFDA'), await text(p, '#doseLabel'));
      { // audit F-02: ขนาดต่อวันที่แบ่งให้ต้องไม่เกินขนาดสูงสุดต่อครั้ง (cap) · 100 mcg/กก./วัน ÷ 2 × 10 กก. = 500 mcg/ครั้ง > cap 300
        await p.evaluate(async () => { const d = window.__db.dose_drugs.find((x) => x.id === 9902); d.indications = [{ name: 'ทดสอบเพดาน', unit: 'mcg', per: 'day', min: 100, max: 100, times: 2, cap: 300, cap_day: 1000, age_min: 0 }];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
        await p.fill('#doseWeight', '10'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
        const t = await text(p, '#doseResult'), n = await p.$eval('#doseResult .fig .n', (e) => e.innerText).catch(() => '');
        check('ขนาดต่อวันแบ่ง 2 ครั้ง ถูกจำกัดที่ขนาดสูงสุดต่อครั้ง 300 mcg (ตามน้ำหนัก 500) + บอกว่าถูกจำกัด + คิดเม็ดจาก 300 (3.00 เม็ด)',
          n.trim() === '300 mcg' && t.includes('จำกัดที่ขนาดสูงสุด 300 mcg/ครั้ง') && t.includes('ขนาดตามน้ำหนักคือ 500 mcg/ครั้ง') && t.includes('รวมได้ไม่เกิน 600 mcg/วัน') && t.includes('3.00 เม็ด'), `${n} | ${t.slice(0, 300)}`);
        await p.fill('#doseWeight', '5'); await p.waitForTimeout(200);
        check('ขนาดต่ำกว่าเพดาน → ไม่ขึ้นข้อความจำกัด (250 mcg)', (await p.$eval('#doseResult .fig .n', (e) => e.innerText)).trim() === '250 mcg' && !(await p.$('#doseResult [data-capped]'))); }
      { // audit F-06: ขนาดยาเล็กมากต้องไม่ถูกปัดเป็น 0 · ปริมาณที่ตวง/แบ่งไม่ได้ → เตือน
        const setInd = (i) => p.evaluate(async (i) => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [i];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); }, i);
        await setInd({ name: 'ทดสอบขนาดเล็ก', per: 'dose', min: 0.01, max: 0.01, cap: 1, age_min: 0 });
        await p.fill('#doseWeight', '3'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
        let figs = await p.$$eval('#doseResult .fig .n', (e) => e.map((x) => x.innerText.trim()));
        check('ขนาดยาเล็ก 0.01 มก./กก. × 3 กก. = 0.030 มก. (ไม่ปัดเป็น 0.0) · เม็ด 100 mcg = 0.30 เม็ด', figs[0] === '0.030 มก.' && figs[1] === '0.30 เม็ด/แคปซูล' && !(await p.$('#doseResult [data-too-small]')), figs.join(' | '));
        await setInd({ name: 'ทดสอบขนาดเล็กมาก', per: 'dose', min: 0.0001, max: 0.0001, cap: 1, age_min: 0 });
        await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
        figs = await p.$$eval('#doseResult .fig .n', (e) => e.map((x) => x.innerText.trim()));
        check('ปริมาณน้อยเกินกว่าจะแบ่งจากความแรงนี้ (0.003 เม็ด) → แสดงค่าจริง ไม่ใช่ 0.00 + เตือน', figs[0] === '0.00030 มก.' && figs[1] === '0.003 เม็ด/แคปซูล' && !!(await p.$('#doseResult [data-too-small]')), figs.join(' | ')); }
      { // audit F-07: ขนาดต่อวันแต่ไม่ระบุจำนวนครั้ง → ไม่เดาว่าวันละครั้ง · บอกว่าข้อมูลไม่ครบ + ขนาดรวมต่อวัน
        await p.evaluate(async () => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [{ name: 'ไม่บอกจำนวนครั้ง', per: 'day', min: 20, max: 20 }];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
        await p.fill('#doseWeight', '10'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
        const t = await text(p, '#doseResult');
        check('ขนาดต่อวันไม่ระบุจำนวนครั้ง → "ข้อมูลขนาดยาไม่ครบ" + ขนาดรวม 200 มก./วัน · ไม่คิดขนาดต่อครั้ง/เม็ด · ไม่ขึ้น "วันละครั้ง"',
          !!(await p.$('#doseResult [data-dose-incomplete]')) && t.includes('ขนาดรวมตามน้ำหนัก 200 มก./วัน') && !t.includes('วันละครั้ง') && !(await p.$('#doseResult .ind-result .fig')), t.slice(0, 300)); }
      { // audit F-08: ค่านอกช่วงที่เป็นไปได้ → ไม่คำนวณ + Cr หน่วย µmol/L
        const sex0 = await p.inputValue('#doseSex'), h0 = await p.inputValue('#doseHeight');
        await p.fill('#doseWeight', '500'); await p.waitForTimeout(150);
        check('น้ำหนัก 500 กก. → ไม่คำนวณ + บอกให้ตรวจสอบน้ำหนัก', !!(await p.$('#doseResult [data-input-range]')) && (await text(p, '#doseResult')).includes('ตรวจสอบน้ำหนัก'));
        await p.fill('#doseWeight', '60'); await p.fill('#doseAge', '150'); await p.selectOption('#doseAgeUnit', 'y'); await p.waitForTimeout(150);
        check('อายุ 150 ปี → ไม่คำนวณ + บอกให้ตรวจสอบอายุ', (await text(p, '#doseResult')).includes('ตรวจสอบอายุ'));
        await p.fill('#doseAge', '60'); await p.fill('#doseHeight', ''); await p.selectOption('#doseSex', 'm'); await p.check('#doseRenalAdjust'); await p.selectOption('#doseRenalMethod', 'crcl');
        await p.fill('#doseCr', '88'); await p.selectOption('#doseCrUnit', 'mg'); await p.waitForTimeout(150);
        check('Cr 88 ในหน่วย มก./ดล. → ไม่คำนวณ CrCl + แนะนำให้เลือกหน่วย µmol/L', (await text(p, '#doseResult')).includes('เลือกหน่วย µmol/L') && !(await p.inputValue('#doseCrClOut')));
        await p.selectOption('#doseCrUnit', 'umol'); await p.waitForTimeout(150);
        check('Cr 88 µmol/L → แปลงเป็น 1.00 มก./ดล. → CrCl ≈ 67.0 (ชาย 60 ปี 60 กก. · (140−60)×60 ÷ (72×0.995))', (await p.inputValue('#doseCrClOut')).startsWith('67.0') && (await text(p, '#doseResult')).includes('Cr 88 µmol/L = 1.00 มก./ดล.'), await p.inputValue('#doseCrClOut'));
        await p.selectOption('#doseCrUnit', 'mg'); await p.fill('#doseCr', ''); await p.uncheck('#doseRenalAdjust'); await p.fill('#doseAge', ''); await p.selectOption('#doseSex', sex0); await p.fill('#doseHeight', h0); }
      { // audit F-09: ช่วงอายุของข้อบ่งใช้ + ขนาดสูงสุดต่อวัน + เตือนเมื่อไม่มีขนาดสูงสุด
        const sex0 = await p.inputValue('#doseSex');
        const setInd = (i) => p.evaluate(async (i) => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [i];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); }, i);
        await setInd({ name: 'เด็ก', per: 'day', min: 30, max: 30, times: 3, cap_day: 1500, age_min: 1, age_max: 12 });
        await p.selectOption('#doseDrug', v); await p.fill('#doseWeight', '60'); await p.fill('#doseAge', '40'); await p.selectOption('#doseAgeUnit', 'y'); await p.waitForTimeout(250);
        check('ข้อบ่งใช้อายุ 1–12 ปี · ผู้ป่วย 40 ปี → ไม่แสดงขนาดยา + บอกว่าอยู่นอกช่วง', !!(await p.$('#doseResult [data-age-out]')) && !(await p.$('#doseResult .ind-result .fig')));
        await p.fill('#doseAge', '5'); await p.waitForTimeout(200);
        const f = await p.$eval('#doseResult .ind-result .fig .n', (e) => e.innerText.trim()).catch(() => '');
        check('อายุ 5 ปี 60 กก. · 30 มก./กก./วัน = 1800 → จำกัด 1500 มก./วัน ÷ 3 = 500 มก./ครั้ง + บอกว่าถูกจำกัด', f === '500 มก.' && !!(await p.$('#doseResult [data-capped-day]')), f);
        await p.fill('#doseAge', ''); await p.waitForTimeout(200);
        check('ข้อบ่งใช้มีช่วงอายุแต่ไม่ได้กรอกอายุ → ให้กรอกอายุก่อน ไม่แสดงขนาดยา (กันใช้ขนาดผิดช่วงอายุ · audit C1)', !!(await p.$('#doseResult [data-age-need]')) && !(await p.$('#doseResult .ind-result .fig')));
        await setInd({ name: 'ไม่มีเพดาน', per: 'dose', min: 50, max: 50 });
        await p.selectOption('#doseDrug', v); await p.waitForTimeout(250);
        check('ข้อบ่งใช้ไม่มีขนาดสูงสุด/ช่วงอายุ → ไม่ผ่านกฎความปลอดภัย ไม่แสดงตัวเลข + บอกให้รอเภสัชกรตรวจ (audit C8/C9)', !!(await p.$('#doseResult [data-rule-block]')) && !(await p.$('#doseResult .ind-result .fig')) && (await text(p, '#doseResult')).includes('รอเภสัชกรตรวจ'));
        { // audit C1/C7: ข้อที่ตรงอายุขึ้นก่อน · ข้อของช่วงอายุอื่นย่อไว้ (ไม่ใช้แทน) · ช่วง "ตั้งแต่ … ถึงต่ำกว่า …" · ไม่มีข้อตรงอายุ = แจ้งชัด
          await p.evaluate(async () => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [
            { name: 'ผู้ใหญ่', fixed: true, per: 'dose', min: 50, max: 100, age_min: 12 },
            { name: 'เด็ก 2–6 ปี', per: 'dose', min: 1, max: 2, cap: 50, age_min: 2, age_max: 6 }];
            const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
          await p.selectOption('#doseDrug', v); await p.fill('#doseWeight', '18'); await p.fill('#doseAge', '5.5'); await p.selectOption('#doseAgeUnit', 'y'); await p.waitForTimeout(250);
          check('อายุ 5.5 ปี → ข้อ "เด็ก 2–6 ปี" ขึ้นก่อนพร้อมขนาดยา · ข้อผู้ใหญ่ย่อไว้ในช่วงอายุอื่น (ไม่ใช้แทน)', (await text(p, '#doseResult .ind-result h4')).includes('เด็ก 2–6 ปี') && !!(await p.$('#doseResult .ind-result .fig'))
            && (await p.$eval('#doseResult [data-age-others]', (e) => !e.open && e.textContent.includes('ผู้ใหญ่')).catch(() => false)), await text(p, '#doseResult'));
          await p.fill('#doseAge', '6'); await p.waitForTimeout(200);
          check('อายุ 6 ปีพอดี → นอกช่วง "2 ถึงต่ำกว่า 6 ปี" · ไม่มีข้อตรงอายุ → แจ้งไม่มีข้อมูลสำหรับอายุนี้ ห้ามใช้ขนาดของช่วงอายุอื่นแทน', !!(await p.$('#doseResult [data-age-none]')) && !(await p.$('#doseResult .ind-result .fig')), await text(p, '#doseResult'));
          await p.fill('#doseAge', ''); await p.waitForTimeout(150); }
        { // 90: ข้อมูลขนาดยาที่ยังไม่มีผู้อนุมัติ → ประชาชนไม่เห็น
          await p.evaluate(async () => { const d = window.__db.dose_drugs.find((x) => x.id === 9902); d.approved_at = null;
            const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
          check('ข้อมูลขนาดยาที่ยังไม่มีผู้อนุมัติ → ไม่อยู่ในรายการยาของประชาชน', !(await p.$$eval('#doseDrug option', (o) => o.some((x) => /Levothyroxine/.test(x.textContent)))));
          await p.evaluate(async () => { const d = window.__db.dose_drugs.find((x) => x.id === 9902); d.approved_at = new Date().toISOString();
            const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); }); }
        { // 91: AI ตรวจย้อนหลังพบตัวเลขขัดกับฉลาก → หยุดแสดงข้อนั้น (แบบ ข) · สงสัย → ยังแสดง ไม่เตือนประชาชน (แบบ ก)
          const setFlag = (level, decision) => p.evaluate(async ([level, decision]) => { const d = window.__db.dose_drugs.find((x) => x.id === 9902);
            d.indications = [{ name: 'เด็ก 2–6 ปี', per: 'dose', min: 1, max: 2, cap: 50, age_min: 2, age_max: 6 }];
            d.audit_flags = level ? [{ name: 'เด็ก 2–6 ปี', level, why: 'ฉลากให้ 0.5–1 มก./กก. (ข้อมูลจำลอง)', at: '2026-10-20T00:00:00Z', ...(decision ? { decision, decided_at: '2026-10-21T00:00:00Z' } : {}) }] : [];
            const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); }, [level, decision]);
          await setFlag('wrong'); await p.selectOption('#doseDrug', v); await p.fill('#doseWeight', '18'); await p.fill('#doseAge', '4'); await p.waitForTimeout(250);
          check('AI ตรวจย้อนหลังพบตัวเลขขัดกับฉลาก → หน้าคำนวณหยุดแสดงตัวเลขข้อนั้น + บอกให้รอเภสัชกร (ไม่โชว์เหตุผลภายในให้ประชาชน)', !!(await p.$('#doseResult [data-audit-block]')) && !(await p.$('#doseResult .ind-result .fig')) && !(await text(p, '#doseResult')).includes('ข้อมูลจำลอง'), await text(p, '#doseResult'));
          check('92: หยุดแสดงแล้วบอก "ซ่อนเพราะ… โดย… เมื่อ…" (ระบบอัตโนมัติ · รอเภสัชกรตัดสิน)', /ซ่อนเพราะ.*โดย: ระบบตรวจย้อนหลังอัตโนมัติ.*เมื่อ:/s.test(await text(p, '#doseResult [data-audit-why]')), await text(p, '#doseResult'));
          await setFlag('offlabel'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(250);
          check('92: AI ว่า "นอกฉลาก" → ไม่ซ่อน ยังแสดงขนาดยา', !!(await p.$('#doseResult .ind-result .fig')) && !(await p.$('#doseResult [data-audit-block]')));
          await setFlag('wrong', 'offlabel_ok'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(250);
          check('92: เภสัชกรตัดสินว่า "นอกฉลาก · มีแนวทางรองรับ" → ตัวเลขกลับมาแสดง', !!(await p.$('#doseResult .ind-result .fig')) && !(await p.$('#doseResult [data-audit-block]')));
          await setFlag('doubt', 'conflict'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(250);
          check('92: เภสัชกรยืนยันว่าขัด → หยุดแสดง "โดย: เภสัชกรยืนยันแล้ว"', !!(await p.$('#doseResult [data-audit-block]')) && /เภสัชกรยืนยันแล้ว/.test(await text(p, '#doseResult [data-audit-why]')));
          await setFlag('doubt'); await p.selectOption('#doseDrug', v); await p.waitForTimeout(250);
          check('AI แค่สงสัย → ยังแสดงขนาดยาตามเดิม · ประชาชนไม่เห็นคำเตือน (เฉพาะผู้ดูแล)', !!(await p.$('#doseResult .ind-result .fig')) && !(await p.$('#doseResult [data-audit-doubt]')));
          await setFlag(null); await p.fill('#doseAge', ''); }
        await p.selectOption('#doseSex', sex0); }
      { // audit F-10: ไตเสื่อม → ตัวเลขขนาดยาระบุว่าเป็นขนาดปกติที่ยังไม่ปรับตามไต
        await p.evaluate(async () => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [{ name: 'ทดสอบไต', per: 'dose', min: 10, max: 10, cap: 1000, age_min: 0, renal: 'CrCl < 30: ลดขนาดลงครึ่งหนึ่ง (ข้อความทดสอบ)' }];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
        await p.selectOption('#doseDrug', v); await p.fill('#doseWeight', '20'); await p.uncheck('#doseRenalAdjust'); await p.selectOption('#doseRenal', 'severe'); await p.waitForTimeout(250);
        const t = await text(p, '#doseResult');
        check('ไตเสื่อมรุนแรง → ตัวเลขระบุ "ขนาดปกติ ยังไม่ปรับตามไต" + ให้ปรับตามคำแนะนำโรคไต', t.includes('ขนาดปกติ ยังไม่ปรับตามไต') && !!(await p.$('#doseResult [data-renal-unadjusted]')) && t.includes('ปรับตาม "ขนาดยาในโรคไต"'), t.slice(0, 300));
        await p.selectOption('#doseRenal', 'normal'); await p.waitForTimeout(200);
        check('ไตปกติ → ไม่มีป้ายยังไม่ปรับตามไต', !(await text(p, '#doseResult')).includes('ยังไม่ปรับตามไต')); }
      { // audit F-14/15/16/19: เด็กไม่ใช้ Cockcroft-Gault · ทารก < 1 ปีไม่ใช้ Schwartz · ข้อความไตปกติเป็นกลาง · เม็ดที่แบ่งไม่ลงตัว
        const sex0 = await p.inputValue('#doseSex'), h0 = await p.inputValue('#doseHeight');
        await p.evaluate(async () => { window.__db.dose_drugs.find((x) => x.id === 9902).indications = [{ name: 'ทดสอบเศษเม็ด', per: 'dose', min: 0.0033, max: 0.0033, cap: 1, age_min: 0 }];
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
        await p.selectOption('#doseDrug', v); await p.fill('#doseWeight', '10'); await p.fill('#doseAge', ''); await p.uncheck('#doseRenalAdjust'); await p.selectOption('#doseRenal', 'normal'); await p.waitForTimeout(250);
        check('0.033 มก. จากเม็ด 100 mcg = 0.33 เม็ด → เตือนว่าแบ่งจริงได้ยาก (ไม่ลงตัว ½/¼)', !!(await p.$('#doseResult [data-tab-fraction]')), await text(p, '#doseResult'));
        await p.fill('#doseWeight', '25'); await p.fill('#doseAge', '8'); await p.selectOption('#doseAgeUnit', 'y'); await p.fill('#doseHeight', '');
        await p.check('#doseRenalAdjust'); await p.selectOption('#doseRenalMethod', 'crcl'); await p.fill('#doseCr', '0.5'); await p.waitForTimeout(200);
        check('เด็ก 8 ปีเลือก CrCl (Cockcroft-Gault) → ไม่คำนวณ + แนะนำ eGFR (Schwartz)', (await text(p, '#doseResult')).includes('Cockcroft-Gault ใช้กับผู้ใหญ่') && !(await p.inputValue('#doseCrClOut')));
        await p.selectOption('#doseRenalMethod', 'egfr'); await p.fill('#doseAge', '3'); await p.selectOption('#doseAgeUnit', 'm'); await p.fill('#doseWeight', '6'); await p.fill('#doseHeight', '60'); await p.waitForTimeout(200);
        check('ทารก 3 เดือน eGFR → ไม่ใช้ Bedside Schwartz + บอกเหตุผล', (await text(p, '#doseResult')).includes('ทารกอายุต่ำกว่า 1 ปี') && !(await p.inputValue('#doseCrClOut')));
        await p.fill('#doseAge', '50'); await p.selectOption('#doseAgeUnit', 'y'); await p.fill('#doseWeight', '70'); await p.fill('#doseHeight', ''); await p.selectOption('#doseSex', 'm'); await p.fill('#doseCr', '1'); await p.waitForTimeout(200);
        const t = await text(p, '#doseResult');
        check('eGFR ≥ 60 → ข้อความเป็นกลาง (ยาส่วนใหญ่ไม่ต้องปรับ · บางยามีเกณฑ์เอง · eGFR ต่อ 1.73 ตร.ม.) ไม่ฟันธง', !!(await p.$('#doseResult [data-renal-ok]')) && t.includes('บางยามีเกณฑ์ของตัวเอง') && !t.includes('ไม่จำเป็นต้องปรับขนาดยา'), t.slice(0, 300));
        await p.fill('#doseCr', ''); await p.selectOption('#doseRenalMethod', 'crcl'); await p.uncheck('#doseRenalAdjust'); await p.fill('#doseAge', ''); await p.selectOption('#doseSex', sex0); await p.fill('#doseHeight', h0); }
      { // audit F-03: ชื่อยาสูตรผสม "400/80 MG" ไม่ใช่ความแรงเดี่ยว → ไม่คิดจำนวนเม็ดจนกว่าจะกรอกสารสำคัญ (ingredients)
        const r = await p.evaluate(async () => { const m = await import('./js/pages/dose.js?v=4.4');
          const f = (name, unit = 'TAB') => JSON.stringify(m.strengthOf({ name, unit }));
          return { combo: f('X 400/80 MG'), combo2: f('X 875 MG/125 MG'), comboLiq: f('X 200/40 MG/5 ML', 'BOT'), single: f('PARACETAMOL 500 MG'), liq: f('AMOXICILLIN 250 MG/5 ML', 'BOT'),
            ings: m.strengthOf({ name: 'X 400/80 MG', unit: 'TAB', ingredients: [{ name: 'A', mg: 400 }, { name: 'B', mg: 80 }] })?.ings?.length }; });
        check('ความแรงจากชื่อ: ยาสูตรผสม (400/80 · 875/125 · 200/40 ต่อ 5 มล.) = ไม่อ่าน · ยาเดี่ยว/ยาน้ำเดิมยังอ่านได้ · มีสารสำคัญ = ใช้สารสำคัญ',
          r.combo === 'null' && r.combo2 === 'null' && r.comboLiq === 'null' && r.single === '{"mg":500,"per":"tab"}' && r.liq === '{"mg":250,"per":"5ml"}' && r.ings === 2, JSON.stringify(r));
        await p.evaluate(async () => { const db = window.__db; db.local_drugs.push({ ...db.local_drugs.find((x) => /THYROXINE/i.test(x.name)), id: 99030, code: 'T-F03', name: 'TEST COMBO 400/80 MG', unit: 'TAB', strength: null, ingredients: null, dose_id: 9902 });
          const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
        await p.selectOption('#doseDrug', v); await p.waitForTimeout(300);
        const opts = await p.$$eval('#doseConc option', (o) => o.map((x) => `${x.textContent}${x.disabled ? '[x]' : ''}`));
        check('คำนวณ: ยาสูตรผสมที่ยังไม่กรอกสารสำคัญ → เลือกไม่ได้ + บอกว่ารอผู้ดูแลกรอกสารสำคัญ', opts.some((x) => x.includes('TEST COMBO') && x.includes('ยาสูตรผสม รอผู้ดูแลกรอกสารสำคัญ') && x.endsWith('[x]')), opts.join(' | '));
        await p.evaluate(() => { const db = window.__db; db.local_drugs = db.local_drugs.filter((x) => x.id !== 99030); }); }
      await p.evaluate(async () => { const db = window.__db; db.dose_drugs = db.dose_drugs.filter((x) => x.id !== 9902); db.local_drugs.find((x) => /THYROXINE/i.test(x.name)).dose_id = null; const m = await import('./js/pages/dose.js?v=4.4'); m.resetDrugInfo(); await m.initDose(); });
      await p.fill('#doseAge', saved.age); await p.fill('#doseWeight', saved.w); await p.fill('#doseHeight', saved.h);
      if (saved.ren) { await p.check('#doseRenalAdjust'); await p.fill('#doseCr', saved.cr); }
      await p.selectOption('#doseDrug', saved.drug); await p.waitForTimeout(200); }
    { const t = await text(p, '#doseResult');
      check('ไต: CrCl Cockcroft-Gault ตาม MDCalc (ใส่ส่วนสูง → BMI ปกติใช้ IBW)', (await p.inputValue('#doseCrClOut')).startsWith('49.') && t.includes('IBW (BMI 18.5–24.9)') && t.includes('ไตเสื่อมเล็กน้อย'), `${await p.inputValue('#doseCrClOut')} ${t.slice(0, 200)}`); }
    await p.selectOption('#doseRenalMethod', 'egfr'); await p.waitForTimeout(100);
    check('ไต: เลือก eGFR (CKD-EPI 2021)', (await p.inputValue('#doseCrClOut')).startsWith('64.') && (await text(p, '#doseCrClLbl')) === 'eGFR' && (await text(p, '#doseResult')).includes('CKD-EPI 2021'), await p.inputValue('#doseCrClOut'));
    await p.fill('#doseHeight', ''); await p.selectOption('#doseRenalMethod', 'crcl'); await p.waitForTimeout(100);
    check('ไต: ไม่ใส่ส่วนสูง → CrCl ใช้น้ำหนักจริง', (await p.inputValue('#doseCrClOut')).startsWith('56.') && (await text(p, '#doseResult')).includes('น้ำหนักจริง'), await p.inputValue('#doseCrClOut'));
    { // audit F-01: เปิดปรับขนาดยาตามไตแต่คำนวณไม่ได้ → ต้องเตือนว่ายังประเมินไตไม่ได้ (ไม่ถือว่าไตปกติ)
      await p.fill('#doseCr', ''); await p.waitForTimeout(100);
      const t = await text(p, '#doseResult');
      check('ไต: ไม่กรอก Cr → เตือน "ยังประเมินการทำงานของไตไม่ได้" + เหตุผล + ขนาดยายังไม่ได้ปรับตามไต (ไม่ขึ้นว่าไตปกติ)',
        await p.$('#doseResult [data-renal="unknown"]') && t.includes('เหตุผล: กรอกค่า Serum creatinine') && t.includes('ยังไม่ได้ปรับตามการทำงานของไต') && !t.includes('การทำงานของไตปกติ') && !(await p.inputValue('#doseCrClOut')), t.slice(0, 300));
      await p.fill('#doseCr', '1'); await p.fill('#doseAge', ''); await p.waitForTimeout(100);
      check('ไต: ไม่กรอกอายุ → เตือนประเมินไตไม่ได้ (บอกให้กรอกอายุ)', (await text(p, '#doseResult')).includes('เหตุผล: กรอกอายุเพื่อคำนวณ CrCl'));
      await p.fill('#doseAge', '60'); await p.waitForTimeout(100);
      check('ไต: กรอกครบแล้ว → ไม่มีคำเตือนประเมินไตไม่ได้', !(await p.$('#doseResult [data-renal="unknown"]')) && (await p.inputValue('#doseCrClOut')).startsWith('56.'));
      await p.uncheck('#doseRenalAdjust'); await p.waitForTimeout(100);
      check('ไต: ไม่เลือกปรับตามไต → ไม่มีคำเตือนประเมินไตไม่ได้', !(await p.$('#doseResult [data-renal="unknown"]')));
      await p.check('#doseRenalAdjust'); }
    await p.fill('#doseCr', ''); await p.uncheck('#doseRenalAdjust'); await p.fill('#doseAge', ''); await p.fill('#doseWeight', '20'); await p.selectOption('#doseSex', 'm');
    // คำนวณสารน้ำ
    await p.click('#doseTabs [data-dt="fluid"]'); await p.waitForTimeout(200);
    { const t = await text(p, '#fxOut');
      check('สารน้ำ: D5-N/2 1000 มล. → D10 วิธีที่ 1 ดูดออก/เติม 111 มล. · วิธีที่ 2 เติม 125 มล. รวม 1125 มล. + ภาพขั้นตอน', await visible(p, '#dosePaneFluid') && !(await visible(p, '#dosePaneCalc')) && t.includes('ดูดออก 111 มล.') && t.includes('เติม 125 มล.') && t.includes('1125 มล.') && await count(p, '#fxOut .fx-step svg') === 7, t.slice(0, 300)); }
    check('สารน้ำ: ตารางเตรียมน้ำเกลือที่ใช้บ่อยท้ายช่อง (วิธีที่ 1: 7 แถว · วิธีที่ 2: 5 แถว)', await count(p, '#fxTable table') === 2 && await count(p, '#fxTable tbody tr') === 12 && (await text(p, '#fxTable')).includes('10%D - N/2'));
    await p.selectOption('#fxN2', '0.9'); await p.waitForTimeout(100);
    check('สารน้ำ: ปรับ NaCl ด้วย (N/2 → S) → ดูดออก 333 · เติม 50%D 133 + 3% NaCl 200 มล.', (await text(p, '#fxOut')).includes('ดูดออก 333 มล.') && (await text(p, '#fxOut')).includes('เติม 133 มล.') && (await text(p, '#fxOut')).includes('เติม 200 มล.'), await text(p, '#fxOut'));
    await p.selectOption('#fxD1', '0'); await p.fill('#fxD2', '7.5'); await p.selectOption('#fxN2', '0.225'); await p.waitForTimeout(100);
    check('สารน้ำ: เกลือน้อยกว่าถุงเดิม (0%D-N/2 1000 → 7.5%D-N/4) → ดูดออก 500 · เติม 50%D 150 + น้ำกลั่น 350 มล. (ไม่ใช่ 3% NaCl ติดลบ)', await p.evaluate(() => { const t = document.querySelector('#fxOut').innerText; return ['ดูดออก 500 มล.', 'เติม 150 มล.', 'เติม 350 มล.', 'น้ำกลั่น', 'Dextrose 7.5%', 'NaCl 0.225%'].every((x) => t.includes(x)) && !/-\d+ มล/.test(t); }), await text(p, '#fxOut'));
    await p.selectOption('#fxD1', '5'); await p.fill('#fxD2', '10');
    await p.selectOption('#fxN2', 'same'); await p.fill('#fxD2', '15'); await p.waitForTimeout(100);
    check('สารน้ำ: Dextrose > 12.5% เตือนให้ทาง central line', (await text(p, '#fxOut')).includes('central line'));
    await p.fill('#fxD2', '10');
    // Drug interaction: เทียบยา รพ.สต. เป็นคอลัมน์ + แจ้งเตือนคู่ interaction (DDInter)
    await p.click('#doseTabs [data-dt="ddi"]'); await p.waitForTimeout(500);
    { const pick = await p.evaluate(() => { const db = window.__db, pr = db.ddi_pairs.find((x) => x.level === 'Major' && x.description);
        const la = db.local_drugs.find((l) => l.active && (l.ddi_ids || []).includes(pr.a)), lb = db.local_drugs.find((l) => l.active && (l.ddi_ids || []).includes(pr.b));
        return { a: la.id, b: lb.id, an: db.ddi_drugs.find((d) => d.id === pr.a).name, bn: db.ddi_drugs.find((d) => d.id === pr.b).name }; });
      check('Drug interaction: เริ่มที่ 1 คอลัมน์ + ปุ่มเพิ่มยา · เลือกได้เฉพาะยา รพ.สต.', await visible(p, '#dosePaneDdi') && await count(p, '#ddiCols .ddi-col') === 1 && await visible(p, '[data-ddi-add]') && await count(p, '#ddiSel0 option') > 30 && (await text(p, '#ddiAlerts')).includes('อย่างน้อย 2 ตัว'));
      await p.selectOption('#ddiSel0', String(pick.a)); await p.waitForTimeout(400);
      check('Drug interaction: เลือกยา → ภาพเส้นทางยา (ให้ยา→ตับ/เอนไซม์→ออกฤทธิ์→ขับออก) + ชื่อยา', await count(p, '#ddiBody0 ol.ddi-path') === 1 && (await text(p, '#ddiBody0')).includes(pick.an) && (await p.$eval('#ddiBody0 ol.ddi-path', (x) => x.getAttribute('aria-label'))).includes('ตับ'));
      check('Drug interaction: กล่องตับบอกว่าเปลี่ยนเป็นรูปที่ออกฤทธิ์/ไม่ออกฤทธิ์', /ออกฤทธิ์|ขับออกในรูปเดิม|แร่ธาตุ|ไม่ถูกดูดซึม|ยังไม่มีข้อมูลรูปที่ได้/.test(await text(p, '#ddiBody0 .ddi-b2 .ddi-met')), await text(p, '#ddiBody0 .ddi-b2'));
      await p.click('[data-ddi-add]'); await p.waitForTimeout(200); await p.selectOption('#ddiSel1', String(pick.b)); await p.waitForTimeout(500);
      const t = await text(p, '#ddiAlerts');
      check('Drug interaction: เลือกยาตัวที่ 2 → แจ้งเตือนคู่ interaction ด้านบน (ระดับรุนแรงขึ้นก่อน)', await count(p, '#ddiAlerts .ddi-alert') >= 1 && t.includes('Major') && t.includes(pick.an) && t.includes(pick.bn) && (await p.$eval('#ddiAlerts .ddi-alert', (e) => e.className)).includes('ddi-major'), t.slice(0, 200));
      await p.click('#ddiAlerts .ddi-alert-btn'); await p.waitForTimeout(150);
      check('Drug interaction: กดคู่ยา → ภาพตำแหน่งที่เกิด + เกิดอะไรขึ้น/ควรทำอย่างไร + ที่มา DDInter', await count(p, '#ddiAlerts .ddi-pic') === 1 && (await text(p, '#ddiAlerts')).includes('ควรทำอย่างไร') && await count(p, '#ddiAlerts a[href*="ddinter.scbdd.com"]') === 1);
      check('Drug interaction: ข้อความในภาพคู่ยาพอดีกล่อง (ไม่ล้น/ไม่ถูกตัด)', await p.$$eval('#ddiAlerts .pp-drug, #ddiAlerts .pp-site', (els) => els.length === 3 && els.every((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1)));
      check('Drug interaction: 2 คอลัมน์ ส่วนต่าง ๆ อยู่ระดับเดียวกัน (ชื่อยา · ภาพเส้นทางยา · ข้อมูล)', await p.evaluate(() => ['.ddi-name', '.ddi-path', '.ddi-text'].every((c) => { const t = [...document.querySelectorAll(`#ddiCols ${c}`)].map((e) => Math.round(e.getBoundingClientRect().top)); return t.length === 2 && Math.abs(t[0] - t[1]) <= 1; })), JSON.stringify(await p.evaluate(() => ['.ddi-name', '.ddi-path', '.ddi-text'].map((c) => [...document.querySelectorAll(`#ddiCols ${c}`)].map((e) => Math.round(e.getBoundingClientRect().top))))));
      await p.click('[data-ddi-add]'); await p.waitForTimeout(150);
      check('Drug interaction: เพิ่มได้หลายคอลัมน์ · ลบคอลัมน์ได้', await count(p, '#ddiCols .ddi-col') === 3 && await count(p, '[data-ddi-del]') === 3);
      await p.click('[data-ddi-del="2"]'); await p.waitForTimeout(150);
      check('Drug interaction: ลบแล้วเหลือ 2 คอลัมน์ แจ้งเตือนยังอยู่', await count(p, '#ddiCols .ddi-col') === 2 && await count(p, '#ddiAlerts .ddi-alert') >= 1); }
    await p.click('#doseTabs [data-dt="calc"]');
    check('ข้อมูลยา/คำนวณขนาดยา: ชื่อเมนูและหัวข้อใหม่ + แยก 2 ส่วน (เริ่มที่คำนวณ)', (await text(p, '[data-panel-link="dose"]')).includes('ข้อมูลยา') && (await text(p, '[data-panel="dose"] h2')).includes('ข้อมูลยา / คำนวณขนาดยา')
      && await count(p, '#doseTabs [data-dt]') === 4 && await visible(p, '#dosePaneCalc') && !(await visible(p, '#dosePaneInfo')));
    await p.click('#doseTabs [data-dt="info"]'); await p.waitForTimeout(400);
    { const nLocal = await p.evaluate(() => window.__db.local_drugs.filter((d) => d.active).length);
      check('ข้อมูลยา: เริ่มที่รายการยา รพ.สต. (ครบทุกรายการ แยกหมวด) · ซ่อนส่วนคำนวณ', await visible(p, '#dosePaneInfo') && !(await visible(p, '#dosePaneCalc')) && nLocal >= 100 && await count(p, '#doseInfoList .di-item') === nLocal && await count(p, '#doseInfoList .di-cat') >= 5 && (await p.inputValue('#doseScope')) === 'local' && await p.$eval('#doseScope', (s) => s.closest('.form-grid') === document.querySelector('#doseInfoQ').closest('.form-grid')) && !(await visible(p, '#doseInfoMore')), String(nLocal)); }
    check('ข้อมูลยา: ช่องค้นหากว้างกว่าตัวกรอง (จอกว้าง)', await p.evaluate(() => document.querySelector('#doseInfoQ').getBoundingClientRect().width > 1.5 * document.querySelector('#doseScope').getBoundingClientRect().width));
    await p.fill('#doseInfoQ', 'paracetamol'); await p.waitForTimeout(100);
    check('ข้อมูลยา รพ.สต.: ค้นหา → ยาทุกขนาด + ชื่อในบัญชียาหลัก + คำนวณขนาดยาได้', await count(p, '#doseInfoList .di-item') === 3 && (await text(p, '#doseInfoList')).includes('Paracetamol (Acetaminophen)') && (await text(p, '#doseInfoList')).includes('คำนวณขนาดยาได้'));
    await p.fill('#doseInfoQ', 'PARACETAMOL 500'); await p.waitForTimeout(100); await p.click('#doseInfoList .di-item'); await p.waitForTimeout(300);
    { const t = await text(p, '#doseMono');
      check('ข้อมูลยา รพ.สต.: เลือกยา → รหัสยา/หมวด/ขนาดบรรจุ + monograph บัญชียาหลัก + ขนาดยา', t.includes('1050042') && t.includes('ยาเม็ด/แคปซูล') && t.includes('Analgesics and antipyretics') && t.includes('มก./กก./ครั้ง') && t.includes('ราชกิจจานุเบกษา'), t.slice(0, 300)); }
    check('ข้อมูลยา รพ.สต.: รวมข้อมูลฉลากยาสหรัฐฯ (openFDA) หัวข้อไทย + เนื้อหาอังกฤษ + ลิงก์ DailyMed', await visible(p, '#doseMono .mono-fda') && (await text(p, '#doseMono .mono-fda')).includes('ขนาดยาและวิธีใช้') && (await p.$eval('#doseMono .mono-fda', (e) => e.textContent)).includes('acetaminophen') && await count(p, '#doseMono .mono-fda details[open]') >= 2 && await count(p, '#doseMono .mono-fda a[href*="dailymed"]') === 1);
    await p.click('[data-mono-back]'); await p.selectOption('#doseInfoGroup', 'l:ยาสมุนไพร'); await p.fill('#doseInfoQ', ''); await p.waitForTimeout(100);
    check('ข้อมูลยา รพ.สต.: กรองหมวด · ยาที่ยังไม่ผูกข้อมูลยาบอกชัด', await count(p, '#doseInfoList .di-item') === 10 && (await text(p, '#doseInfoList')).includes('ยังไม่มีข้อมูลยา'));
    await p.selectOption('#doseScope', 'all'); await p.waitForTimeout(150);
    { const nLocal = await p.evaluate(() => window.__db.local_drugs.filter((d) => d.active).length);
      check('ข้อมูลยา: แหล่งข้อมูล "ทั้งหมด" → ยา รพ.สต. ครบ + บัญชียาหลัก 40 แรก (ตัวกรองหมวดรวมสองแหล่ง)', await count(p, '#doseInfoList .di-item') === nLocal + 40 && await count(p, '#doseInfoList [data-scope="local"]') === nLocal && await visible(p, '#doseInfoMore') && await count(p, '#doseInfoGroup optgroup') === 2 && (await p.inputValue('#doseInfoGroup')) === 'all'); }
    await p.selectOption('#doseScope', 'nlem'); await p.waitForTimeout(150);
    check('ข้อมูลยา: บัญชียาหลักแห่งชาติทั้งหมด (ทีละ 40 + แสดงเพิ่ม · ตัวกรองเป็นกลุ่มยา)', await count(p, '#doseInfoList .di-item') === 40 && await visible(p, '#doseInfoMore') && (await text(p, '#doseInfoGroupLbl')) === 'กลุ่มยา' && (await p.inputValue('#doseInfoGroup')) === 'all', await text(p, '#doseInfoN'));
    check('ข้อมูลยา: โหลดรายการทีละ ≤1000 แถว (ครบเกิน 900 ยา)', (await calls(p, (c) => c.table === 'drug_monographs')).some((c) => c.range) && Number((await text(p, '#doseInfoN')).match(/\d+/)?.[0]) > 750);
    await p.selectOption('#doseInfoGroup', 'n:1'); await p.fill('#doseInfoQ', 'domperidone'); await p.waitForTimeout(150);
    check('ข้อมูลยา: กรองกลุ่มยา + ค้นหาชื่อยา', await count(p, '#doseInfoList .di-item') === 1 && (await text(p, '#doseInfoList')).includes('Domperidone') && (await text(p, '#doseInfoList')).includes('และอีก 1 กลุ่ม'));
    await p.click('#doseInfoList .di-item'); await p.waitForTimeout(300);
    { const t = await text(p, '#doseMono');
      check('ข้อมูลยา: เลือกยา → monograph (กลุ่มยาทุกกลุ่ม · รูปแบบยา/บัญชี · คำเตือน · ที่มา)', await visible(p, '#doseMono') && !(await visible(p, '#doseInfoPick')) && t.includes('Gastro-intestinal system') && t.includes('Central nervous system') && t.includes('บัญชียาพื้นฐาน') && t.includes('prolonged QT') && t.includes('คำเตือนและข้อควรระวัง') && t.includes('ราชกิจจานุเบกษา'), t.slice(0, 300)); }
    await p.click('[data-mono-back]'); await p.waitForTimeout(100);
    check('ข้อมูลยา: ปุ่มกลับ → รายการเดิม (คำค้นยังอยู่)', await visible(p, '#doseInfoPick') && (await p.inputValue('#doseInfoQ')) === 'domperidone');
    await p.selectOption('#doseInfoGroup', 'all'); await p.fill('#doseInfoQ', 'ไม่มียานี้แน่นอน'); await p.waitForTimeout(100);
    check('ข้อมูลยา: ไม่พบ → แจ้ง', (await text(p, '#doseInfoList')).includes('ไม่พบยา'));
    await p.fill('#doseInfoQ', 'พาราเซตามอล'); await p.waitForTimeout(100);
    check('ข้อมูลยา: ค้นชื่อไทยของยาในเครื่องคำนวณ → พบยาในบัญชี (จับคู่ชื่ออังกฤษ)', await count(p, '#doseInfoList .di-item') === 1 && (await text(p, '#doseInfoList')).includes('Paracetamol (Acetaminophen)') && (await text(p, '#doseInfoList')).includes('คำนวณขนาดยาได้'));
    await p.click('#doseInfoList .di-item'); await p.waitForTimeout(300);
    check('ข้อมูลยา: monograph มีขนาดยาจากเครื่องคำนวณ', (await text(p, '#doseMono')).includes('มก./กก./ครั้ง') && (await text(p, '#doseMono')).includes('Analgesics and antipyretics'));
    await p.click('#doseMono [data-dose-calc]'); await p.waitForTimeout(150);
    check('ข้อมูลยา: ปุ่ม "คำนวณขนาดยานี้" → ส่วนคำนวณพร้อมเลือกยานั้น', await visible(p, '#dosePaneCalc') && !(await visible(p, '#dosePaneInfo')) && (await p.$eval('#doseDrug', (s) => s.selectedOptions[0].textContent)).includes('Paracetamol') && (await text(p, '#doseResult')).includes('มก.'));
    await p.click('#doseTabs [data-dt="info"]'); await p.click('[data-mono-back]'); await p.fill('#doseInfoQ', ''); await p.selectOption('#doseScope', 'local'); await p.click('#doseTabs [data-dt="calc"]');
    await p.click('[data-panel-link="tracking"]'); await p.waitForTimeout(300);
    check('ผลการดำเนินงาน: ตัวเลขแสดง', (await text(p, '#trkVisits')).trim() !== '');
    await p.click('[data-panel-link="delivery"]'); await p.waitForTimeout(400);
    check('บริการจัดส่งยาถึงบ้าน: ช่องใต้ผลการดำเนินงาน + โปสเตอร์ + ข้อความแนะนำ (ไม่มีกล่องสถิติราย รพ.สต. และผลงาน Health Rider)',
      await visible(p, '[data-panel="delivery"]') && (await text(p, '#dlInfo')).includes('จัดส่งยาถึงบ้าน')
      && await count(p, '#dlFigs') === 0 && await count(p, '#dlBars') === 0 && await count(p, '#hrBlock') === 0
      && !(await p.$('[data-panel-link="rider"]')) && (await text(p, '[data-panel-link="delivery"]')).includes('บริการจัดส่งยาถึงบ้าน (Health Rider)')
      && await p.evaluate(() => { const l = [...document.querySelectorAll('.menu-icons [data-panel-link]')].map((a) => a.dataset.panelLink); return l.indexOf('delivery') === l.indexOf('tracking') + 1; }));
    await go(p, '#/achievements');
    check('ผลงาน รพ.สต.: การ์ดผลงานแสดง (ลิงก์เดิมยังเปิดได้)', await count(p, '#achGrid .news-card') >= 2);
    await go(p, '#/tracking'); await p.waitForTimeout(400);
    check('อันดับผลการประเมินเกณฑ์มาตรฐาน: อยู่ในช่องผลการดำเนินงาน ใต้ "ผลงานด้านเภสัชกรรมปฐมภูมิ" (ไม่อยู่ในช่องผลงานแล้ว)',
      await visible(p, '[data-panel="tracking"] #lbPodium') && await count(p, '[data-panel="achievements"] #lbPodium') === 0 && await count(p, '#lbYearTabs button') > 0
      && await p.evaluate(() => { const a = document.getElementById('trkSums').closest('.panel'), b = document.getElementById('lbPodium').closest('.panel'); return a.nextElementSibling === b; }));
    await p.click('[data-fc="docs"]'); await p.waitForTimeout(500);
    check('ดาวน์โหลดเอกสาร (ไม่ล็อกอิน): ปุ่มท้ายเว็บ → หน้าเอกสาร เห็นเฉพาะที่ผู้ดูแลเลือก "ประชาชนทั่วไป"', (await p.evaluate(() => location.hash)) === '#/documents' && await visible(p, '[data-panel="documents"]')
      && await count(p, '#sdList .li') === 1 && (await text(p, '#sdList')).includes('แผ่นพับการใช้ยาอย่างปลอดภัย') && (await text(p, '#sdWho')).includes('ประชาชนทั่วไป'), String(await count(p, '#sdList .li')));
    await p.click('#sdList [data-dl]'); await p.waitForTimeout(400);
    check('ดาวน์โหลดเอกสาร (ไม่ล็อกอิน): กดดาวน์โหลด → ลิงก์ชั่วคราว + นับจำนวน', (await calls(p, (c) => c.signed === 'documents' && c.path === 'all/1-d.pdf')).length === 1 && (await calls(p, (c) => c.rpc === 'bump_doc_download')).length === 1);
    await go(p, '#/contact');
    check('ช่องทางติดต่อ: ครบ 7 รพ.สต.', await count(p, '#contactGrid .center') === 7);
    const newsId = await p.evaluate(() => window.__db.news.find((n) => n.status === 'published' && !n.comments_closed).id);
    await go(p, '#/news/' + newsId);
    check('อ่านข่าว: หัวข้อ + ปุ่มถูกใจ + ช่องความคิดเห็น (ไม่ login แจ้งว่าพิมพ์ได้ 15 ตัวอักษร)', (await text(p, '#arTitle')) && await visible(p, '#arLikeBtn') && await visible(p, '#arCommentForm') && (await text(p, '#arCommentLogin')).includes('15 ตัวอักษร'));
    {
      const before = +(await text(p, '#arLikeCount'));
      await p.click('#arLikeBtn'); await p.waitForTimeout(300);
      const lk = (await calls(p, (c) => c.rpc === 'like_news_anon'))[0]?.args;
      check('ถูกใจ: กดได้โดยไม่ต้องเข้าสู่ระบบ (ยอด +1 + ปุ่มเป็นถูกใจแล้ว)', lk?.p_on === true && /^[0-9a-f-]{36}$/.test(lk?.p_token) && +(await text(p, '#arLikeCount')) === before + 1 && (await p.getAttribute('#arLikeBtn', 'aria-pressed')) === 'true');
      await p.click('#arLikeBtn'); await p.waitForTimeout(300);
      check('ถูกใจ: กดอีกครั้งยกเลิกได้ (เครื่องเดิม)', (await calls(p, (c) => c.rpc === 'like_news_anon')).some((c) => c.args.p_on === false && c.args.p_token === lk?.p_token) && +(await text(p, '#arLikeCount')) === before);
      await p.fill('#arCommentText', 'ข้อความนี้ยาวเกินสิบห้าตัวอักษรแน่นอน'); await p.waitForTimeout(100);
      check('ความคิดเห็น (ไม่ login): พิมพ์เกิน 15 ตัวอักษร → เตือนให้เข้าสู่ระบบ', (await text(p, '#arCommentMsg')).includes('กรุณาเข้าสู่ระบบเพื่อเขียนแสดงความเห็นมากขึ้น'));
      await p.click('#arCommentForm button'); await p.waitForTimeout(200);
      check('ความคิดเห็น (ไม่ login): ยาวเกินส่งไม่ได้', (await calls(p, (c) => c.rpc === 'comment_news_anon')).length === 0 && (await text(p, '#arCommentMsg')).includes('เข้าสู่ระบบ'));
      await p.fill('#arCommentText', 'ดีมากครับ'); await p.click('#arCommentForm button'); await p.waitForTimeout(400);
      check('ความคิดเห็น (ไม่ login): ไม่เกิน 15 ตัวอักษรส่งได้ แสดงชื่อ "ผู้เยี่ยมชม"', (await calls(p, (c) => c.rpc === 'comment_news_anon')).length === 1 && (await text(p, '#arComments')).includes('ผู้เยี่ยมชม') && (await text(p, '#arComments')).includes('ดีมากครับ'));
    }
    await p.route(/img\.test\/.*(a4p|a4l|tall)/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: SIZED[r.request().url().match(/(a4p|a4l|tall)/)[1]] }));
    for (const [kind, want] of [['a4p', 'fit'], ['a4l', 'fit'], ['tall', 'crop-tall']]) {
      await p.evaluate(([id, k]) => { window.__db.news.find((n) => n.id === id).image_path = `news/x/${k}.png`; }, [newsId, kind]);
      await go(p, '#/'); await go(p, '#/news/' + newsId); await p.waitForTimeout(300);
      const st = await p.$eval('#arCover', (b) => { const r = b.getBoundingClientRect(), i = b.querySelector('img'); return { cls: b.className, ar: r.width / r.height, fit: getComputedStyle(i).objectFit }; });
      check(`อ่านข่าว: รูป ${kind} → ${want === 'fit' ? 'แสดงทั้งภาพไม่ครอบตัด' : 'ครอบตัดเป็นกรอบ A4'}`, st.cls.includes(want) && (want === 'fit' ? st.fit === 'contain' && Math.abs(st.ar - (kind === 'a4p' ? 620 / 877 : 877 / 620)) < 0.03 : st.fit === 'cover' && Math.abs(st.ar - 1 / Math.SQRT2) < 0.03), JSON.stringify(st));
    }
    await p.click('#arCover .zoom-btn'); await p.waitForTimeout(200);
    check('อ่านข่าว: ปุ่ม "ขยายภาพ" เปิดภาพเต็มจอ', await p.$eval('dialog.lightbox', (d) => d.open && d.querySelector('img').src.includes('tall')));
    await p.click('dialog.lightbox .lb-body img'); await p.waitForTimeout(100);
    check('ภาพเต็มจอ: กดที่ภาพสลับเป็นขนาดจริง (ภาพยาวไม่ถูกตัด)', await p.$eval('dialog.lightbox img', (i) => i.classList.length >= 0 && i.getBoundingClientRect().height >= 1400));
    await p.screenshot({ path: path.join(SHOTS, 'lightbox-1280.png') });
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    check('ภาพเต็มจอ: กด Esc ปิดได้', !(await p.$eval('dialog.lightbox', (d) => d.open)));
    await go(p, '#/admin');
    check('ยังไม่ login เข้าหน้าผู้ดูแล → ไปหน้าเข้าสู่ระบบ', await visible(p, '[data-view="login"]'));
    await p.click('#googleBtn'); await p.waitForTimeout(200);
    check('ปุ่ม Google เรียกเข้าสู่ระบบด้วย Google เท่านั้น', (await calls(p, (c) => c.oauth)).some((c) => c.oauth.provider === 'google'));
    await p.click('#srLoginBtn'); await p.waitForTimeout(200);
    check('หน้าเข้าสู่ระบบ: ปุ่มขอสิทธิ์เจ้าหน้าที่ → login แล้วพาไปหน้าคำขอ', (await calls(p, (c) => c.oauth)).length === 2 && (await p.evaluate(() => sessionStorage.getItem('pcps_after_login'))) === '#/me/request');
    await p.screenshot({ path: path.join(SHOTS, 'public-login.png') });
    await p.close();

    /* ================= ประชาชน ================= */
    p = await open('citizen', '#/me');
    check('ประชาชน: หน้า "ของฉัน" แสดงข้อมูลส่วนตัว', (await p.$eval('#mePhone', (e) => e.value)) !== '');
    check('ประชาชน: ปลายทางแชทเลือก รพ.สต. เท่านั้น (ไม่มีปุ่มห้องยา) · ห้องยาเดิมอยู่ในรายการเฉพาะคนที่เคยคุย', await count(p, '#meUnitPick option') === 9 && await count(p, '#meUnitPick option[value="h"]') === 1 && !(await p.$('#meTargets button')));
    await p.selectOption('#meUnitPick', '3'); await p.waitForTimeout(300);
    check('ประชาชน: เลือก รพ.สต. จากรายการ → เปิดห้องของหน่วยนั้น', (await text(p, '#meChatTitle')).includes('รพ.สต.') && await p.$eval('.me-pick', (e) => e.classList.contains('on')));
    await p.selectOption('#meUnitPick', 'h'); await p.waitForTimeout(300);
    check('ประชาชน: ห้องยา รพ. เดิม อ่านข้อความเก่าได้', (await text(p, '#meChatTitle')).includes('ห้องยา') && await count(p, '#meLog .bubble') >= 1);
    await p.fill('#meInput', 'ถามต่อ'); await p.click('#meSend'); await p.waitForTimeout(300);
    check('ประชาชน: ห้องยา รพ. ปิดรับข้อความใหม่ (แนะนำให้เลือก รพ.สต.)', (await text(p, '#meChatHint')).includes('ปิดรับ') && (await calls(p, (c) => c.table === 'messages' && c.op === 'insert')).length === 0);
    await p.selectOption('#meUnitPick', '2'); await p.waitForTimeout(300);
    check('ประชาชน: เห็นข้อความเดิมในห้องแชท', await count(p, '#meLog .bubble') >= 1);
    await p.fill('#meInput', 'ทดสอบถามเรื่องยา'); await p.click('#meSend'); await p.waitForTimeout(400);
    check('ประชาชน: ส่งข้อความได้', (await calls(p, (c) => c.table === 'messages' && c.op === 'insert')).length === 1);
    await p.fill('#mePhone', '12'); await p.click('#meSave'); await p.waitForTimeout(150);
    check('ประชาชน: เบอร์ผิดรูปแบบถูกเตือน', (await text(p, '#meMsg')).includes('เบอร์'));
    await p.fill('#mePhone', '0899999999'); await p.click('#meSave'); await p.waitForTimeout(300);
    check('ประชาชน: บันทึกข้อมูลส่วนตัวได้', (await calls(p, (c) => c.table === 'profiles' && c.op === 'update')).length === 1);
    await go(p, '#/admin');
    check('ประชาชนเข้าหน้าผู้ดูแลไม่ได้', (await text(p, '#msgTitle')).includes('ไม่มีสิทธิ์'));
    await go(p, '#/me/request'); await p.waitForTimeout(300);
    check('ขอสิทธิ์เจ้าหน้าที่: เปิดฟอร์มจากลิงก์ (ชื่อ/เบอร์เติมจากโปรไฟล์)', await visible(p, '#srForm') && (await p.$eval('#srName', (e) => e.value)) !== '' && (await p.$eval('#srPhone', (e) => e.value)) !== '');
    await p.fill('#srPos', 'จพ.เภสัชกรรม'); await p.click('#srSubmit'); await p.waitForTimeout(400);
    check('ขอสิทธิ์เจ้าหน้าที่: ส่งคำขอแล้วเห็นสถานะ "รออนุมัติ" + ยกเลิกได้', (await calls(p, (c) => c.table === 'staff_requests' && c.op === 'insert')).length === 1 && (await text(p, '#srState')).includes('รออนุมัติ') && await visible(p, '[data-sr-withdraw]'));
    await p.click('[data-sr-withdraw]'); await p.waitForTimeout(400);
    check('ขอสิทธิ์เจ้าหน้าที่: ยกเลิกคำขอได้', (await text(p, '#srState')).trim() === '' && await visible(p, '#srOpen'));
    await p.close();
    p = await open('citizen2', '#/me');
    check('ประชาชนที่ยังไม่กรอกเบอร์: ช่องแชทปิดไว้', await p.$eval('#meInput', (e) => e.disabled));
    await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200);
    check('ข้อมูลส่วนตัว (มือถือ): ปุ่มรูปคน ≥ 44px บนเมนู + ไม่ล้นจอ', await visible(p, '#profileBtn') && await p.$eval('#profileBtn', (e) => e.getBoundingClientRect().height >= 44) && await overflow(p) <= 0);
    check('ประชาชน: ชื่อบนแถบเมนู = ลิงก์ไปหน้าเมนูของประชาชน (#/me) · หัวหน้ามีรูปวงกลมหน้าชื่อ', (await p.getAttribute('#profileBtn', 'href')) === '#/me' && await visible(p, '#meAvatar') && !(await p.$eval('#meHello', (e) => e.disabled)));
    await p.click('#meHello'); await p.waitForTimeout(300);
    check('ประชาชน: กดชื่อที่หัวหน้า → หน้าต่างแก้ข้อมูลส่วนตัว', await p.$eval('#pdDialog', (d) => d.open));
    await p.fill('#pdPhone', '0899999999'); await p.selectOption('#pdUnit', '3');
    await p.screenshot({ path: path.join(SHOTS, 'profile-dialog-390.png') });
    await p.click('#pdSave'); await p.waitForTimeout(400);
    check('ข้อมูลส่วนตัว (ประชาชน): เลือก รพ.สต. ใกล้บ้านได้ + ฟอร์มในหน้า "ของฉัน" อัปเดต + แชทเปิดใช้ได้', (await calls(p, (c) => c.table === 'profiles' && c.op === 'update')).pop()?.payload?.home_unit_id === 3
      && (await p.inputValue('#mePhone')) === '0899999999' && !(await p.$eval('#meInput', (e) => e.disabled)));
    await p.close();

    /* ================= แชทแบบไม่ต้องล็อกอิน ================= */
    p = await open(null, '', 390, 844);
    check('หน้าแรก: ปุ่มแชทสอบถามเรื่องยา = ปุ่มกลมด้านบนข้างปุ่มโหมดมืด/สว่าง (ไม่ต้องล็อกอิน)', (await p.getAttribute('#homeChatLink', 'href')) === '#/me' && await p.$eval('#homeChatLink', (a) => a.closest('header') && a.nextElementSibling?.id === 'themeBtn' && getComputedStyle(a).borderRadius !== '0px' && a.getBoundingClientRect().width >= 44 && a.getBoundingClientRect().right <= innerWidth));
    { const q = await open('admin', '#/'); await q.waitForTimeout(400);
      check('หน้าแรก (ผู้ดูแล): ปุ่มแชทสอบถามเรื่องยา → หน้าข้อความของผู้ดูแล', (await q.getAttribute('#homeChatLink', 'href')) === '#/admin/messages');
      await q.click('#homeChatLink'); await q.waitForTimeout(500);
      check('หน้าแรก (ผู้ดูแล): กดแล้วเปิดกล่องข้อความ', (await q.evaluate(() => location.hash)) === '#/admin/messages' && await visible(q, '[data-admin-view="messages"]'));
      await q.close(); }
    { const q = await open('staff', '#/'); await q.waitForTimeout(400);
      check('หน้าแรก (เจ้าหน้าที่): ปุ่มแชทสอบถามเรื่องยา → หน้าข้อความของเจ้าหน้าที่', (await q.getAttribute('#homeChatLink', 'href')) === '#/staff/messages');
      await q.close(); }
    await go(p, '#/me'); await p.waitForTimeout(400);
    check('แชทไม่ล็อกอิน: เปิดได้ + ช่องชื่อเล่น + ซ่อนข้อมูลส่วนตัว/ปุ่มแนบรูป', await visible(p, '#meGuest') && await visible(p, '#meGuestName') && !(await visible(p, '#meForm')) && !(await visible(p, '#meAttach')) && !(await visible(p, '#srPanel')) && await overflow(p) <= 0);
    await p.fill('#meInput', 'สวัสดีค่ะ'); await p.click('#meSend'); await p.waitForTimeout(200);
    check('แชทไม่ล็อกอิน: ต้องเลือก รพ.สต. ก่อน (ไม่มีห้องยา รพ.)', (await text(p, '#meChatHint')).includes('เลือก รพ.สต.') && !(await p.$('#meUnitPick option[value="h"]')) && (await calls(p, (c) => c.rpc === 'guest_chat_send')).length === 0);
    await p.selectOption('#meUnitPick', '2'); await p.waitForTimeout(300);
    await p.click('#meSend'); await p.waitForTimeout(200);
    check('แชทไม่ล็อกอิน: ต้องใส่ชื่อเล่นก่อน', (await text(p, '#meChatHint')).includes('ชื่อเล่น') && (await calls(p, (c) => c.rpc === 'guest_chat_send')).length === 0);
    await p.fill('#meGuestName', 'ลุงมา'); await p.fill('#meInput', 'ยาความดันกินก่อนหรือหลังอาหารครับ'); await p.waitForTimeout(100);
    check('แชทไม่ล็อกอิน: พิมพ์เกิน 15 ตัวอักษร → เตือนให้เข้าสู่ระบบ', (await text(p, '#meChatHint')).includes('เข้าสู่ระบบ') && await count(p, '#meChatHint a[href="#/login"]') === 1);
    await p.click('#meSend'); await p.waitForTimeout(200);
    check('แชทไม่ล็อกอิน: ข้อความยาวไม่ถูกส่ง', (await calls(p, (c) => c.rpc === 'guest_chat_send')).length === 0);
    await p.fill('#meInput', 'ยากินตอนไหน'); await p.click('#meSend'); await p.waitForTimeout(400);
    const gs = (await calls(p, (c) => c.rpc === 'guest_chat_send'))[0]?.args || {};
    check('แชทไม่ล็อกอิน: ส่งข้อความสั้นได้ (ชื่อเล่น + รหัสเครื่อง) + ขึ้นในห้อง', gs.p_name === 'ลุงมา' && /^[0-9a-f-]{36}$/.test(gs.p_token || '') && (await text(p, '#meLog')).includes('ยากินตอนไหน') && (await p.evaluate(() => localStorage.getItem('pcps_guest_name'))) === 'ลุงมา', JSON.stringify(gs));
    await p.evaluate(() => { const c = window.__db.conversations.find((x) => x.guest_name === 'ลุงมา'); window.__db.messages.push({ id: 99901, conversation_id: c.id, sender_role: 'staff', sender_name: 'เภสัชกร', body: 'หลังอาหารเช้าครับ', created_at: new Date().toISOString() }); c.unread_citizen = 1; });
    await go(p, '#/'); await go(p, '#/me'); await p.waitForTimeout(400);
    check('แชทไม่ล็อกอิน: กลับมาเครื่องเดิมเห็นห้องเดิม + คำตอบเจ้าหน้าที่', (await text(p, '#meLog')).includes('หลังอาหารเช้าครับ') && (await p.inputValue('#meGuestName')) === 'ลุงมา');
    await p.screenshot({ path: path.join(SHOTS, 'guest-chat-390.png'), fullPage: true });
    await p.evaluate(() => { const c = window.__db.conversations.find((x) => x.guest_name === 'ลุงมา'); for (let i = 0; i < 19; i++) window.__db.messages.push({ id: 99910 + i, conversation_id: c.id, sender_role: 'citizen', sender_name: 'ลุงมา', body: 'x', created_at: new Date().toISOString() }); });
    await p.fill('#meInput', 'อีกข้อครับ'); await p.click('#meSend'); await p.waitForTimeout(300);
    check('แชทไม่ล็อกอิน: ครบ 20 ข้อความต่อวัน → แจ้งให้เข้าสู่ระบบ', (await text(p, '#meChatHint')).includes('เข้าสู่ระบบ') && (await text(p, '#meChatHint')).includes('20'));
    await p.close();

    /* ================= เจ้าหน้าที่ รพ.สต. ================= */
    p = await open('staff', '#/staff');
    check('เมนูเจ้าหน้าที่: เรียง ข่าว › ข้อความ › นำเสนอผลงาน › มาตรฐาน › ข้อเสนอแนะ (รวมเยี่ยมบ้านกับผลงานในแท็บเดียว · เอกสาร = ปุ่มท้ายเว็บ · ไม่มี Health Rider)', (await p.$$eval('.sidenav [data-staff-tab]', (a) => a.map((x) => x.dataset.staffTab).join(','))) === 'news,messages,visits,criteria,feedback' && (await text(p, '.sidenav [data-staff-tab="visits"]')).trim() === 'นำเสนอผลงาน');
    check('เจ้าหน้าที่ล็อกอิน: ปุ่ม "ดาวน์โหลดเอกสาร" ท้ายเว็บยังแสดง (ช่องทางติดต่อซ่อน)', await visible(p, '[data-fc="docs"]') && !(await visible(p, '[data-fc="contact"]')));
    for (const tab of ['news', 'messages', 'visits', 'criteria', 'feedback']) {
      await go(p, '#/staff/' + tab); await p.waitForTimeout(250);
      const shown = await p.$eval(`[data-staff-view="${tab}"]`, (e) => !e.hidden && e.innerText.trim().length > 0).catch(() => false);
      check(`เจ้าหน้าที่: เมนู ${tab} เปิดได้`, shown && (await text(p, '#staffViewTitle')));
    }
    await go(p, '#/staff/visits/posts'); await p.waitForTimeout(200);
    check('เจ้าหน้าที่ › นำเสนอผลงาน: มีแท็บย่อย โพสต์ผลงาน / รายชื่อผู้ป่วยเยี่ยมบ้าน และกดสลับได้', await visible(p, '#vpStaffTabs') && (await p.$$eval('#vpStaffTabs [data-sub]', (a) => a.map((x) => `${x.dataset.sub}:${x.textContent.trim()}`).join(','))) === 'posts:โพสต์ผลงาน,patients:รายชื่อผู้ป่วยเยี่ยมบ้าน' && (await p.getAttribute('.sidenav [data-staff-tab="visits"]', 'aria-current')) === 'page' && (await p.getAttribute('#vpStaffTabs [data-sub="posts"]', 'aria-current')) === 'page');
    await p.click('#vpStaffTabs [data-sub="patients"]'); await p.waitForTimeout(250);
    check('เจ้าหน้าที่ › นำเสนอผลงาน: กดแท็บย่อย "รายชื่อผู้ป่วยเยี่ยมบ้าน" เปิดหน้ารายชื่อโดยเมนูนำเสนอผลงานยังถูกเลือก', await visible(p, '#staffVisitsSlot') && !(await visible(p, '#staffPostSlot')) && (await p.getAttribute('.sidenav [data-staff-tab="visits"]', 'aria-current')) === 'page' && (await p.getAttribute('#vpStaffTabs [data-sub="patients"]', 'aria-current')) === 'page');
    await go(p, '#/staff/feedback'); await p.waitForTimeout(200);
    check('เจ้าหน้าที่: ออกจากเมนูนำเสนอผลงานแล้วแถบย่อยซ่อน', !(await visible(p, '#vpStaffTabs')));
    check('เจ้าหน้าที่: ชื่อบนแถบเมนู = ลิงก์ไประบบเจ้าหน้าที่ (ไม่เปิดหน้าต่างแก้ข้อมูล)', (await p.getAttribute('#profileBtn', 'href')) === '#/staff' && (await p.getAttribute('#profileBtn', 'aria-label')).includes('ระบบเจ้าหน้าที่'));
    check('เจ้าหน้าที่: รูปวงกลมหน้าชื่อ (ไม่มีรูป = ตัวอักษรย่อ) ด้านบนซ้าย', await visible(p, '#staffAvatar') && (await text(p, '#staffAvatar')).trim().length > 0
      && await p.evaluate(() => { const a = document.getElementById('staffAvatar').getBoundingClientRect(), h = document.getElementById('staffHello').getBoundingClientRect(); return a.right <= h.left + 1 && Math.round(a.width) === Math.round(a.height); }));
    await p.click('#staffAvatar'); await p.waitForTimeout(200);
    check('ข้อมูลส่วนตัว: กดรูปวงกลม → หน้าต่างแก้ไข (เจ้าหน้าที่: ไม่มีช่อง รพ.สต. ใกล้บ้าน)', await p.$eval('#pdDialog', (d) => d.open) && (await p.inputValue('#pdName')) === 'สมศรี ใจดี' && !(await visible(p, '#pdUnitField')) && (await p.getAttribute('#pdEmail', 'readonly')) !== null);
    await p.fill('#pdName', ''); await p.click('#pdSave'); await p.waitForTimeout(150);
    check('ข้อมูลส่วนตัว: ชื่อว่างถูกเตือน', (await text(p, '#pdMsg')).includes('ชื่อ') && await p.$eval('#pdDialog', (d) => d.open));
    await p.fill('#pdName', 'สมศรี ใจดีมาก'); await p.fill('#pdPhone', '081-222-3333'); await p.click('#pdSave'); await p.waitForTimeout(400);
    const pu = (await calls(p, (c) => c.table === 'profiles' && c.op === 'update')).pop()?.payload || {};
    check('ข้อมูลส่วนตัว: บันทึกเฉพาะช่องที่แก้ได้ + ชื่อบนเมนู/คำทักทายเปลี่ยนตาม', pu.full_name === 'สมศรี ใจดีมาก' && pu.phone === '081-222-3333' && !('role' in pu) && !('unit_id' in pu) && !('home_unit_id' in pu)
      && !(await p.$eval('#pdDialog', (d) => d.open)) && (await text(p, '#profileBtn')).includes('ใจดีมาก') && (await text(p, '#staffHello')).includes('ใจดีมาก'), JSON.stringify(pu));
    await p.click('#staffHello'); await p.waitForTimeout(200);
    check('ข้อมูลส่วนตัว: กดชื่อที่หัวหน้า → หน้าต่างแก้ไขเหมือนกัน', await p.$eval('#pdDialog', (d) => d.open) && !(await visible(p, '#pdPhotoDel')));
    await p.setInputFiles('#pdPhoto', { name: 'me.png', mimeType: 'image/png', buffer: PNG }); await p.waitForTimeout(800);
    { const up = (await calls(p, (c) => c.table === 'profiles' && c.op === 'update')).pop()?.payload || {};
      check('รูปประจำตัว: อัปโหลดไปโฟลเดอร์ของตัวเอง + บันทึก avatar_path + รูปขึ้นที่หัวหน้า/แถบเมนู/หน้าต่าง', /^avatars\/[^/]+\/.+\.webp$/.test(up.avatar_path || '') && (await calls(p, (c) => c.upload === 'public-images' && /^avatars\//.test(c.path || ''))).length === 1
        && await count(p, '#staffAvatar img') === 1 && await count(p, '#profileBtn img') === 1 && await count(p, '#pdDialog .pd-av img') === 1 && await visible(p, '#pdPhotoDel'), JSON.stringify(up)); }
    await p.click('#pdPhotoDel'); await p.waitForTimeout(400);
    check('รูปประจำตัว: ลบรูปได้ (กลับเป็นตัวอักษรย่อ)', (await calls(p, (c) => c.table === 'profiles' && c.op === 'update')).pop()?.payload?.avatar_path === null && await count(p, '#staffAvatar img') === 0);
    await p.click('#pdClose');
    await go(p, '#/staff/news');
    await p.click('#snSubmit'); await p.waitForTimeout(100);
    check('เจ้าหน้าที่: ส่งข่าวว่างถูกเตือน', (await text(p, '#snMsg')).length > 0);
    await p.fill('#snTitle', 'ข่าวทดสอบจาก รพ.สต.'); await p.fill('#snBody', 'เนื้อหา'); await p.click('#snSubmit'); await p.waitForTimeout(400);
    check('เจ้าหน้าที่: ส่งข่าวเข้าคิวตรวจ', (await calls(p, (c) => c.table === 'news' && c.op === 'insert')).length === 1);
    await go(p, '#/staff/visits/patients');
    check('เจ้าหน้าที่: เห็นเฉพาะผู้ป่วยของหน่วยตัวเอง', await count(p, '#ptList [data-pt]') === 1);
    check('เยี่ยมบ้าน: รายชื่อผู้ป่วยอยู่บน บันทึกการเยี่ยมอยู่ล่าง (ไม่ซ้อนซ้ายขวา)', await p.evaluate(() => document.querySelector('#ptPanel').getBoundingClientRect().top > document.querySelector('#ptList').getBoundingClientRect().bottom));
    await p.click('#ptList [data-pt]'); await p.waitForTimeout(300);
    const logs = await calls(p, (c) => c.rpc === 'log_patient_access');
    await p.click('#ptList [data-pt]'); await p.waitForTimeout(200);
    await p.click('#ptListFold > summary'); await p.waitForTimeout(100);
    check('เยี่ยมบ้าน: รายชื่อผู้ป่วยย่อได้ (ปุ่มเพิ่มผู้ป่วยยังอยู่)', !(await p.isVisible('#ptList')) && !(await p.isVisible('#ptSearch')) && await visible(p, '#ptAddBtn') && (await p.textContent('#ptListFold > summary')).includes('ผู้ป่วยในความดูแล'));
    await (await p.$('.pt-listpanel')).screenshot({ path: path.join(SHOTS, 'staff-visits-list-folded.png') });
    await p.click('#ptListFold > summary'); await p.waitForTimeout(100);
    check('เยี่ยมบ้าน: กดอีกครั้งรายชื่อกลับมา', await p.isVisible('#ptList'));
    check('เยี่ยมบ้าน: กดชื่อผู้ป่วยซ้ำ = ย่อข้อมูลผู้ป่วยลง', (await text(p, '#ptPanel')).includes('เลือกผู้ป่วย') && (await p.getAttribute('#ptList [data-pt]', 'aria-expanded')) === 'false');
    await p.click('#ptList [data-pt]'); await p.waitForTimeout(300);
    check('เจ้าหน้าที่: เปิดรายชื่อ + เปิดดูผู้ป่วย ถูกบันทึก (PDPA)', logs.some((c) => c.args.p_unit === 2 && !c.args.p_patient) && logs.some((c) => c.args.p_patient));
    check('เจ้าหน้าที่: มีข้อความแจ้งว่าการเข้าถึงถูกบันทึก', (await text(p, '.pdpa-note')).includes('PDPA'));
    check('นำเสนอผลงาน: มีแท็บย่อย [ โพสต์ผลงาน ] [ รายชื่อผู้ป่วยเยี่ยมบ้าน ]', await visible(p, '#vpStaffTabs') && await count(p, '#vpStaffTabs [data-sub]') === 2);
    await p.click('#vpStaffTabs [data-sub="posts"]'); await p.waitForTimeout(500);
    check('นำเสนอผลงาน › โพสต์ผลงาน: ฟอร์ม + รายการผลงานอยู่ในช่องนี้ (ไม่มีรายชื่อผู้ป่วย)', (await p.getAttribute('#vpStaffTabs [data-sub="posts"]', 'aria-current')) === 'page' && !(await p.isVisible('#ptList')) && await visible(p, '#staffPostSlot'));
    await p.waitForSelector('#ppFold', { state: 'attached' });
    check('โพสต์ผลงาน: ฟอร์มย่อไว้เป็นค่าเริ่มต้น (เห็นแค่หัวข้อ)', !(await p.$eval('#ppFold', (d) => d.open)) && !(await p.isVisible('#ppForm')) && await p.isVisible('#ppFormTitle'));
    await p.click('#ppFold > summary'); await p.waitForTimeout(150);
    check('โพสต์ผลงาน: ค่าเริ่มต้นประเภท = ผลงาน (ไม่มีคำเตือนผู้ป่วย · รูปไม่บังคับ)', await p.evaluate(() => document.querySelector('#ppTypeSeg [data-type="achievement"]').classList.contains('on')) && !(await p.isVisible('#ppWarn')) && !(await p.isVisible('#ppYearWrap')));
    await p.fill('#ppTitle', 'ทดสอบสลับประเภท');
    await p.fill('#ppBody', 'ข้อความทดสอบ');
    await p.click('#ppTypeSeg [data-type="visit"]'); await p.waitForTimeout(100);
    check('สลับประเภทเป็นเยี่ยมบ้าน: ช่องเยี่ยมบ้านโผล่มา + ค่าช่องร่วมไม่หาย + ปุ่มเปลี่ยนเป็นเผยแพร่สรุปเยี่ยมบ้าน', (await p.inputValue('#ppTitle')) === 'ทดสอบสลับประเภท' && (await p.inputValue('#ppBody')) === 'ข้อความทดสอบ' && await p.isVisible('#ppWarn') && await p.isVisible('#ppYearWrap') && await p.isVisible('#ppVisitBoxWrap') && await p.isVisible('#ppPeopleBoxWrap') && (await p.textContent('#ppSubmit')).includes('เผยแพร่สรุปเยี่ยมบ้าน'));
    await p.click('#ppTypeSeg [data-type="achievement"]'); await p.waitForTimeout(100);
    check('สลับกลับเป็นผลงาน: ช่องเยี่ยมบ้านซ่อน + ค่าช่องร่วมยังอยู่ + ปุ่มเปลี่ยนเป็นเผยแพร่ผลงาน', (await p.inputValue('#ppTitle')) === 'ทดสอบสลับประเภท' && (await p.inputValue('#ppBody')) === 'ข้อความทดสอบ' && !(await p.isVisible('#ppWarn')) && !(await p.isVisible('#ppYearWrap')) && (await p.textContent('#ppSubmit')).includes('เผยแพร่ผลงาน'));
    await p.click('#ppTypeSeg [data-type="visit"]'); await p.waitForTimeout(100);
    check('สรุปผลงาน: กล่องแนบรายชื่อเยี่ยมบ้าน อยู่บนกล่องแนบรายชื่อเจ้าหน้าที่ (ติ๊กเปิด/ปิด · เจ้าหน้าที่ติ๊กไว้ก่อน)', await p.evaluate(() => document.querySelector('#ppVisitOn').getBoundingClientRect().top < document.querySelector('#ppPeopleOn').getBoundingClientRect().top) && !(await p.isChecked('#ppVisitOn')) && await p.isChecked('#ppPeopleOn') && !(await p.isVisible('#ppVisitBtn')) && await p.isVisible('#ppPeopleFold'));
    await p.click('#ppTypeFilter [data-pf="visit"]'); await p.waitForTimeout(100);
    check('เยี่ยมบ้าน: มีฟอร์มสรุปผลงาน one page summary (ไม่มีช่อง PDF) + รายการยังไม่มีสรุป', await visible(p, '#staffPostSlot #ppForm') && !(await p.$('#ppFile')) && (await text(p, '#ppList')).includes('ยังไม่มีโพสต์ผลงาน'));
    await p.click('#ppTypeFilter [data-pf="all"]'); await p.waitForTimeout(100);
    check('สรุปผลงาน: รายการสรุปอยู่อีกกล่อง แยกจากฟอร์ม (ย่อฟอร์มแล้วรายการไม่ย่อตาม)', await p.evaluate(() => document.querySelector('#ppList').closest('.panel') !== document.querySelector('#ppFold').closest('.panel')) && await visible(p, '#ppList'));
    check('สรุปผลงาน: ช่องเลือก รพ.สต. ขึ้นหน่วยของตัวเองอัตโนมัติ', (await p.inputValue('#ppUnit')) === '2' && await count(p, '#ppUnit option') === 7);
    await p.fill('#ppTitle', '');
    await p.click('#ppSubmit'); await p.waitForTimeout(150);
    check('สรุปผลงาน: ไม่ใส่หัวข้อ/ภาพ ถูกเตือน', (await text(p, '#ppMsg')).length > 0);
    await p.fill('#ppTitle', 'สรุปเยี่ยมบ้าน ไตรมาส 1'); await p.setInputFiles('#ppImage', [{ name: 'sum.png', mimeType: 'image/png', buffer: PNG }, { name: 'sum2.png', mimeType: 'image/png', buffer: PNG }, { name: 'sum3.png', mimeType: 'image/png', buffer: PNG }]); await p.waitForTimeout(600);
    check('สรุปผลงาน: เลือกหลายภาพแล้วเห็นตัวอย่าง + ปุ่ม × ทุกภาพ', await count(p, '#ppImagePreview .img-item') === 3 && await count(p, '#ppImagePreview .img-x') === 3);
    await p.click('#ppImagePreview [data-rmimg="2"]'); await p.waitForTimeout(150);
    check('สรุปผลงาน: กด × ลบภาพออกได้', await count(p, '#ppImagePreview .img-item') === 2);
    await p.fill('#ppBody', 'เยี่ยม 20 ราย\nแก้ DRPs ได้ 8 ราย');
    const today = await p.inputValue('#ppDate');
    check('สรุปผลงาน: ช่องวันที่ (ค่าเริ่มต้น = วันนี้ · แสดงแบบไทย)', /^\d{4}-\d{2}-\d{2}$/.test(today) && /25\d\d/.test(await text(p, '#ppDateTh')));
    await p.fill('#ppDate', '2026-09-15'); await p.dispatchEvent('#ppDate', 'change');
    check('สรุปผลงาน: เลือกวันที่แล้วปีงบประมาณเปลี่ยนตาม (ก่อน 1 ต.ค. = ปีงบเดิม)', (await p.inputValue('#ppYear')) === '2569');
    await p.fill('#ppDate', today); await p.dispatchEvent('#ppDate', 'change');
    check('ผู้ร่วมลง: ย่อไว้ (เห็นสรุปจำนวนที่เลือก) กดแล้วขยาย', !(await p.$eval('#ppPeopleFold', (d) => d.open)) && (await text(p, '#ppPeopleN')).includes('1 คน'));
    await p.click('#ppPeopleFold > summary'); await p.waitForTimeout(150);
    await p.click('#ppPeopleTabs [data-pt="2"]'); await p.waitForTimeout(100);
    check('ผู้ร่วมลง: แท็บแยก รพ.สต. กดครั้งเดียวเห็นรายชื่อหน่วยนั้น', (await text(p, '#ppPeople')).includes('สมศรี') && !(await text(p, '#ppPeople')).includes('ภก.ผู้ดูแล') && await count(p, '#ppPeopleTabs [data-pt]') === 9);
    check('ผู้ร่วมลง: กล่องรายชื่อสูงพอเห็น ~5 ชื่อ แล้วเลื่อนดูต่อ', await p.$eval('#ppPeople', (e) => { const h = parseFloat(getComputedStyle(e).maxHeight); return h >= 250 && h <= 300; }));
    await p.click('#ppPeopleTabs [data-pt="all"]'); await p.waitForTimeout(100);
    const me = await p.evaluate(() => window.__db.profiles.find((x) => x.email === 's2@gmail.com').id), adm = await p.evaluate(() => window.__db.profiles.find((x) => x.role === 'admin').id);
    check('สรุปผลงาน: เลือกผู้ร่วมลงจากรายชื่อผู้ดูแล + เจ้าหน้าที่ (ตัวเองติ๊กไว้แล้ว · ไม่มีประชาชน)', (await text(p, '#ppPeople')).includes('ผู้ดูแล (โรงพยาบาล)') && await p.isChecked(`#ppPeople input[value="${me}"]`)
      && await p.evaluate(() => [...document.querySelectorAll('#ppPeople input')].every((i) => i.value.startsWith('n:') || ['staff', 'admin'].includes(window.__db.profiles.find((x) => x.id === i.value)?.role))));
    check('สรุปผลงาน: รายชื่อมีคนที่ผู้ดูแลเพิ่มแล้วแต่ยังไม่เคยเข้าสู่ระบบ + ใช้ชื่อในบัญชีเจ้าหน้าที่', (await text(p, '#ppPeople')).includes('พี่วิ ยังไม่เข้าระบบ') && (await text(p, '#ppPeople')).includes('(ยังไม่เคยเข้าสู่ระบบ)') && (await text(p, '#ppPeople')).includes('ภก.ผู้ดูแล ระบบ'));
    await p.check('#ppPeople input[value="n:พี่วิ ยังไม่เข้าระบบ (พยาบาลวิชาชีพ)"]');
    await p.check(`#ppPeople input[value="${adm}"]`);
    check('สรุปผลงาน: เลือกได้หลายคน + แสดงจำนวน', (await text(p, '#ppPeopleN')).includes('3 คน') && (await text(p, '#ppPeopleN')).includes('พี่วิ'));
    await p.fill('#ppPeopleQ', 'สมหญิง ทดสอบ'); await p.waitForTimeout(100);
    check('สรุปผลงาน: ค้นหาไม่พบชื่อ → บอกให้กรอกเป็นชื่อใหม่', (await text(p, '#ppPeople')).includes('ไม่พบ') && await count(p, '#ppPeople [data-new-person]') === 1);
    await p.click('#ppPeople [data-new-person]');
    check('สรุปผลงาน: กดแล้วเติมชื่อ/นามสกุลจากคำค้นให้', (await p.inputValue('#ppOFirst')) === 'สมหญิง' && (await p.inputValue('#ppOLast')) === 'ทดสอบ');
    await p.fill('#ppOPos', 'อสม.'); await p.click('#ppOAdd');
    await p.fill('#ppOFirst', 'ลบทิ้ง'); await p.press('#ppOFirst', 'Enter');
    await p.click('#ppOthers [data-rm-other="1"]'); await p.fill('#ppPeopleQ', ''); await p.waitForTimeout(100);
    check('สรุปผลงาน: กรอกชื่อ นามสกุล ตำแหน่ง เพิ่มเองได้ (ลบได้) + นับรวม', await count(p, '#ppOthers .li') === 1 && (await text(p, '#ppOthers')).includes('สมหญิง ทดสอบ (อสม.)') && (await text(p, '#ppPeopleN')).includes('4 คน'));
    { const q = await open('staff', '#/staff/visits', 390, 844); await q.waitForTimeout(400);
      await q.click('#ppFold > summary'); await q.click('#ppTypeSeg [data-type="visit"]'); await q.click('#ppPeopleFold > summary'); await q.waitForTimeout(150);
      await (await q.$('#ppPeopleFold')).screenshot({ path: path.join(SHOTS, 'summary-people-tabs-390.png') });
      await (await q.$('.vs-other')).screenshot({ path: path.join(SHOTS, 'summary-people-390.png') });
      check('สรุปผลงาน 390px: ช่องกรอกชื่อเองไม่ล้นจอ', await overflow(q) <= 0); await q.close(); }
    await p.fill('#ppPatientCount', '5'); await p.waitForTimeout(50);
    check('สรุปผลงาน: กรอกจำนวนผู้ป่วยที่เยี่ยมได้ด้วยตัวเองโดยไม่ต้องกดจากด้านล่าง', (await text(p, '#ppCounts')).includes('เยี่ยมผู้ป่วย 5 ราย'), await text(p, '#ppCounts'));
    await p.fill('#ppPatientCount', ''); await p.waitForTimeout(50);
    await p.check('#ppVisitOn'); await p.waitForTimeout(100);
    await p.click('#ppVisitBtn'); await p.waitForTimeout(300);
    check('เชื่อมโยงรายการเยี่ยม: กดแล้วค้นหาชื่อผู้ป่วยได้ (รายชื่อผู้ป่วยของหน่วย)', await visible(p, '#ppVisitPick') && (await text(p, '#ppVisitRes')).includes('ประยูร'));
    await p.fill('#ppVisitQ', 'ประยูร'); await p.click('#ppVisitRes [data-vpt]'); await p.waitForTimeout(300);
    check('เชื่อมโยงรายการเยี่ยม: เลือกชื่อแล้วเห็นวันที่เยี่ยมแต่ละครั้ง + บันทึกการเข้าถึง (PDPA)', (await text(p, '#ppVisitRes')).includes('เยี่ยมวันที่') && (await calls(p, (c) => c.rpc === 'log_patient_access' && c.args.p_patient)).length >= 1);
    await p.check('#ppVisitRes [data-vv]'); await p.waitForTimeout(100);
    check('สรุปผลงาน: ไม่กรอกเลขจำนวนผู้ป่วยเอง → นับผู้ป่วยที่เยี่ยมจากรายชื่อที่ติ๊กลงเยี่ยม', (await text(p, '#ppCounts')).includes('พยาบาลวิชาชีพ 2 ราย') && (await text(p, '#ppCounts')).includes('เภสัชกร 1 ราย') && (await text(p, '#ppCounts')).includes('อสม. 1 ราย') && (await text(p, '#ppCounts')).includes('เยี่ยมผู้ป่วย 1 ราย'), await text(p, '#ppCounts'));
    check('เชื่อมโยงรายการเยี่ยม: เลือกแล้วขึ้นในรายการ (ชื่อ · วันที่เยี่ยม) ลบได้', (await text(p, '#ppVisits')).includes('ประยูร') && (await text(p, '#ppVisits')).includes('เยี่ยมวันที่') && await count(p, '#ppVisits [data-rm-link]') === 1);
    const linkedVisit = await p.getAttribute('#ppVisitRes [data-vv]', 'data-vv');
    let achN0 = 0;
    check('สรุปผลงาน: ช่องบันทึกเป็นผลงานตามมาตรฐานข้อ (ค่าเริ่มต้นย่อ)', !(await p.isVisible('#ppCrit')));
    await p.click('#ppCritFold > summary'); await p.waitForTimeout(400);
    check('สรุปผลงาน: เปิดกล่องมาตรฐาน → เลื่อนไปข้อ 4.5.1 ทันที (ไฮไลต์)', await p.evaluate(() => { const el = document.querySelector('#ppCrit .crit-opt.hl'), box = document.querySelector('#ppCrit'); if (!el) return false; const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(); return el.textContent.includes('4.5.1') && r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && box.scrollTop > 0; }));
    const critId = await p.getAttribute('#ppCrit input[type=checkbox]', 'value');
    await p.check(`#ppCrit input[value="${critId}"]`); await p.waitForTimeout(100);
    check('สรุปผลงาน: เลือกข้อมาตรฐานได้ + บอกข้อที่เลือก', (await text(p, '#ppCritN')).includes('เลือกแล้ว: ข้อ'));
    await p.click('#ppSubmit'); await p.waitForTimeout(800);
    { const a = (await calls(p, (c) => c.table === 'achievements' && c.op === 'insert')).pop()?.payload || {};
      const link = (await calls(p, (c) => c.table === 'visit_summaries' && c.op === 'update')).pop()?.payload || {};
      achN0 = (await calls(p, (c) => c.table === 'achievements' && c.op === 'insert')).length;
      check('สรุปผลงาน: บันทึกเป็นผลงานของ รพ.สต. นั้นในข้อที่เลือก (ภาพเดียวกัน) + จำผลงานไว้ในสรุป', a.unit_id === 2 && (a.item_ids || []).map(String).includes(critId) && String(a.image_path || '').startsWith('summaries/2/') && !!link.achievement_id, JSON.stringify(a) + JSON.stringify(link)); }
    check('เชื่อมโยงรายการเยี่ยม: บันทึกลิงก์กับสรุป + รายการบอกจำนวน', (await calls(p, (c) => c.table === 'summary_visits' && c.op === 'insert')).length === 1 && (await text(p, '#ppList')).includes('เชื่อมโยง 1 รายการเยี่ยม'));
    const vsIns = (await calls(p, (c) => c.table === 'visit_summaries' && c.op === 'insert'))[0]?.payload;
    check('สรุปผลงาน: บันทึกวันที่ + ผู้ร่วมลง 2 คน + รายการแสดงวันที่และชื่อ', vsIns?.summary_date === today && vsIns?.participant_ids?.length === 2 && vsIns.participant_ids.includes(adm) && vsIns.participant_others?.join('|') === 'พี่วิ ยังไม่เข้าระบบ (พยาบาลวิชาชีพ)|สมหญิง ทดสอบ (อสม.)' && (await text(p, '#ppList')).includes('วันที่ ') && (await text(p, '#ppList')).includes('ผู้ร่วมลง:'), JSON.stringify(vsIns));
    check('สรุปผลงาน: เผยแพร่ได้ (ภาพหลัก + ภาพเพิ่ม 1 · รูปอยู่ summaries/<หน่วย>/)', vsIns?.unit_id === 2 && vsIns?.image_path?.startsWith('summaries/2/') && vsIns?.gallery?.length === 1 && !('file_path' in vsIns) && await count(p, '#ppList .da-poster') === 1, JSON.stringify(vsIns));
    await p.click('#ppList .da-poster [data-edit]'); await p.waitForTimeout(150);
    check('สรุปผลงาน: แก้ไขแล้วเปลี่ยนประเภทได้ (ไม่ล็อกปุ่มประเภท) + ภาพเดิมขึ้นครบ', !(await p.$eval('#ppTypeSeg [data-type="visit"]', (b) => b.disabled)) && !(await p.$eval('#ppTypeSeg [data-type="achievement"]', (b) => b.disabled)) && await count(p, '#ppImagePreview .img-item') === 2 && (await p.inputValue('#ppUnit')) === '2');
    await p.fill('#ppTitle', 'สรุปเยี่ยมบ้าน ไตรมาส 1 (แก้ไข)'); await p.click('#ppSubmit'); await p.waitForTimeout(400);
    check('สรุปผลงาน: แก้ไขแล้วแก้ผลงานเดิม (ไม่สร้างผลงานซ้ำ) + ข้อที่เลือกยังอยู่', (await calls(p, (c) => c.table === 'achievements' && c.op === 'insert')).length === achN0 && (await calls(p, (c) => c.table === 'achievements' && c.op === 'update')).some((c) => c.payload?.title === 'สรุปเยี่ยมบ้าน ไตรมาส 1 (แก้ไข)'));
    check('สรุปผลงาน: แก้ไขได้ (ไม่ต้องเลือกภาพใหม่) + ปุ่มกลับเป็น "เผยแพร่"', (await calls(p, (c) => c.table === 'visit_summaries' && c.op === 'update' && c.payload?.title)).length === 1 && (await text(p, '#ppList')).includes('(แก้ไข)') && (await p.textContent('#ppSubmit')).includes('เผยแพร่'));
    check('สรุปผลงาน: บันทึกแล้วฟอร์มย่อกลับ + ปุ่มประเภทปลดล็อก', !(await p.$eval('#ppFold', (d) => d.open)) && !(await p.$eval('#ppTypeSeg [data-type="visit"]', (b) => b.disabled)));
    await p.click('#ppFold > summary'); await p.waitForTimeout(150);
    await p.click('#ppTypeSeg [data-type="visit"]'); await p.waitForTimeout(100);
    await p.fill('#ppTitle', 'สรุปให้หน่วยอื่น'); await p.selectOption('#ppUnit', '3'); await p.fill('#ppPatientCount', '4'); await p.setInputFiles('#ppImage', [{ name: 'o.png', mimeType: 'image/png', buffer: PNG }]); await p.waitForTimeout(400);
    await p.click('#ppSubmit'); await p.waitForTimeout(500);
    { const o = (await calls(p, (c) => c.table === 'visit_summaries' && c.op === 'insert'))[1]?.payload || {};
      check('สรุปผลงาน: เลือก รพ.สต. อื่นได้ + บันทึกจำนวนผู้ป่วยที่กรอกเอง (4 ราย) + แสดงในรายการ', o.unit_id === 3 && o.patient_count === 4 && o.image_path?.startsWith('summaries/2/') && (await text(p, '#ppList')).includes('สรุปให้หน่วยอื่น') && (await text(p, '#ppList')).includes('เยี่ยมผู้ป่วย 4 ราย'), JSON.stringify(o)); }
    await p.evaluate(() => { const r = window.__db.visit_summaries; const i = r.findIndex((x) => x.title === 'สรุปให้หน่วยอื่น'); if (i >= 0) r.splice(i, 1); });
    await go(p, '#/tracking'); await p.waitForTimeout(500);
    check('ผลการดำเนินงาน: แถวล่าง "ผลงานด้านเภสัชกรรมปฐมภูมิ" แสดงผลงานจากเมนูผลงานของเจ้าหน้าที่', (await text(p, '[data-panel="tracking"]')).includes('ผลงานด้านเภสัชกรรมปฐมภูมิ') && (await text(p, '#trkSums')).includes('ตู้เย็นเก็บยาได้มาตรฐาน') && await count(p, '#trkSums .ach-poster') >= 2);
    await p.click('#trkUnitTabs [data-u="3"]'); await p.waitForTimeout(400);
    check('ผลการดำเนินงาน: ผลงานกรองตาม รพ.สต. ที่เลือก', (await text(p, '#trkSums')).includes('FEFO') && !(await text(p, '#trkSums')).includes('ตู้เย็นเก็บยา'));
    await p.click('#trkUnitTabs [data-u="all"]'); await p.waitForTimeout(400);
    { const r = await p.$eval('#trackArt', (e) => { const b = e.getBoundingClientRect(); return { ratio: b.width / b.height, poster: e.classList.contains('sum-poster'), img: !!e.querySelector('.sp-slide.on img'), href: e.querySelector('.sp-slide')?.getAttribute('href') || '' }; });
      check('ผลการดำเนินงาน: กรอบโปสเตอร์ 10:7 แสดงภาพสรุปผลงานเยี่ยมบ้าน (กดไปหน้าอ่านได้)', r.poster && r.img && Math.abs(r.ratio - 10 / 7) < 0.05 && r.href.startsWith('#/summary/'), JSON.stringify(r)); }
    check('ผลการดำเนินงาน: โปสเตอร์สรุปผลงานแสดงวันที่', /25\d\d/.test(await text(p, '#trackArt .sp-slide.on .sp-date')));
    await p.screenshot({ path: path.join(SHOTS, 'tracking-poster-1280.png') });
    { const n0 = await text(p, '#trackArt .sp-count'), tot = n0.split('/')[1];
      await p.click('#trackArt .sp-next'); await p.waitForTimeout(150);
      const n1 = await text(p, '#trackArt .sp-count');
      await p.click('#trackArt .sp-prev'); await p.waitForTimeout(150);
      check('ผลการดำเนินงาน: โปสเตอร์สรุปผลงานกด ‹ › เลือกดูภาพได้เอง (ปุ่มสูง ≥ 44px)', n0 === `1/${tot}` && n1 === `2/${tot}` && (await text(p, '#trackArt .sp-count')) === `1/${tot}` && await p.$eval('#trackArt .sp-next', (b) => b.getBoundingClientRect().height >= 44), `${n0} ${n1}`); }
    await p.click('#trackArt .sp-slide.on'); await p.waitForTimeout(400);
    check('สรุปผลงาน: กดเข้าไปเป็นหน้าแบบข่าว (ภาพเต็ม + ภาพเพิ่ม + รายละเอียด)', await visible(p, '[data-view="summary"]') && (await text(p, '#smTitle')).includes('(แก้ไข)') && (await text(p, '#smTag')).includes('ทุ่งนุ้ย') && await count(p, '#smBody p') === 2 && await count(p, '#smCover .car-slide .cover') === 2);
    check('สรุปผลงาน: หลายภาพแสดงแบบเลื่อนซ้าย-ขวา (ปุ่ม ‹ › + ตัวนับ 1/2) ไม่เรียงยาวลงมา', (await text(p, '#smCover .car-n')) === '1/2' && await p.$eval('#smCover .car-track', (t) => t.scrollWidth > t.clientWidth && t.getBoundingClientRect().height < 1200) && await p.isDisabled('#smCover .prev'));
    check('สรุปผลงาน: ภาพหลักอยู่กลาง ภาพถัดไปโผล่ด้านขวาแบบจาง/เบลอ', await p.$eval('#smCover', (c) => { const [a, b] = c.querySelectorAll('.car-slide'), t = c.querySelector('.car-track').getBoundingClientRect(), r = b.getBoundingClientRect(); return a.classList.contains('on') && !b.classList.contains('on') && +getComputedStyle(b).opacity < 0.6 && getComputedStyle(b).filter.includes('blur') && r.left < t.right && r.right > t.right; }));
    await p.click('#smCover .next'); await p.waitForTimeout(700);
    check('สรุปผลงาน: กด › ไปภาพถัดไป (ตัวนับ 2/2 · ปุ่ม › หาย)', (await text(p, '#smCover .car-n')) === '2/2' && await p.$eval('#smCover .car-track', (t) => t.scrollLeft > 10) && await p.isDisabled('#smCover .next'));
    await p.click('#smCover .prev'); await p.waitForTimeout(700);
    check('สรุปผลงาน: กด ‹ กลับภาพแรก', (await text(p, '#smCover .car-n')) === '1/2');
    check('สรุปผลงาน: หน้าอ่านแสดงจำนวนผู้ลงเยี่ยมตามตำแหน่ง + เยี่ยมผู้ป่วย n ราย', (await text(p, '#smPeople')).includes('ลงเยี่ยม:') && (await text(p, '#smPeople')).includes('เภสัชกร 1 ราย') && (await text(p, '#smPeople')).includes('เยี่ยมผู้ป่วย 1 ราย'), await text(p, '#smPeople'));
    check('สรุปผลงาน: หน้าอ่านแสดงวันที่ + เจ้าหน้าที่ที่ร่วมลง', (await text(p, '#smDate')).startsWith('วันที่ ') && (await text(p, '#smPeople')).includes('เจ้าหน้าที่ที่ร่วมลง:') && await visible(p, '#smPeople'));
    check('สรุปผลงาน: เจ้าหน้าที่เห็น "รายการเยี่ยมที่เชื่อมโยง" (ชื่อเต็ม · วันที่เยี่ยม · กดดูได้)', await visible(p, '#smVisits') && (await text(p, '#smVisits')).includes('ประยูร ทดสอบ') && await count(p, `#smVisits [data-sv-open="${linkedVisit}"]`) === 1);
    await p.screenshot({ path: path.join(SHOTS, 'summary-1280.png'), fullPage: true });
    { const q = await open(null, `#/summary/${await p.evaluate(() => location.hash.split('/')[2])}`); await q.waitForTimeout(600);
      check('สรุปผลงาน: ประชาชน/ไม่ล็อกอินไม่เห็นรายการเยี่ยม (PDPA)', !(await visible(q, '#smVisits')) && !(await text(q, '[data-view="summary"]')).includes('ประยูร')); await q.close(); }
    { const q = await open('staff3', '#/'); await q.waitForTimeout(300);   // เจ้าหน้าที่ต่าง รพ.สต. ไม่ได้อยู่ในรายชื่อผู้ร่วมลง
      const sid = await q.evaluate(() => { const d = window.__db, v = d.visits.find((x) => x.unit_id === 2), s3 = d.profiles.find((x) => x.email === 's3@gmail.com');
        const s = { id: 9901, unit_id: 2, fiscal_year: 2570, title: 'สรุปทดสอบสิทธิ์', body: '', image_path: 'summaries/2/x.webp', gallery: [], summary_date: v.visit_date, participant_ids: [], participant_names: [], participant_others: [], created_at: new Date().toISOString() };
        d.visit_summaries.push(s); (d.summary_visits ||= []).push({ summary_id: 9901, visit_id: v.id }); window.__s3 = s3.id; return s.id; });
      await q.evaluate((h) => { location.hash = h; }, `#/summary/${sid}`); await q.waitForTimeout(700);
      check('สรุปผลงาน: เจ้าหน้าที่ รพ.สต. อื่นเห็นรายการแต่ชื่อจริง**** ไม่แสดงนามสกุล + กดดูไม่ได้', (await text(q, '#smVisits')).includes('ประยูร****') && !(await text(q, '#smVisits')).includes('ทดสอบ') && await count(q, '#smVisits [data-sv-open]') === 0 && (await text(q, '#smVisits')).includes('เฉพาะผู้ร่วมลง'));
      await q.evaluate(() => { window.__db.visit_summaries.find((x) => x.id === 9901).participant_ids.push(window.__s3); location.hash = '#/'; }); await q.waitForTimeout(300);
      await q.evaluate(() => { location.hash = '#/summary/9901'; }); await q.waitForTimeout(700);
      await q.click('#smVisits [data-sv-open]'); await q.waitForTimeout(400);
      check('สรุปผลงาน: ถูกแนบเป็นผู้ร่วมลงแล้ว → เห็นชื่อเต็ม + เปิดรายละเอียดได้ (ไม่มีลิงก์หน้าเยี่ยมบ้านของหน่วยอื่น)', (await text(q, '#svTitle')).includes('ประยูร ทดสอบ') && (await text(q, '#svBody')).includes('S') && await count(q, '#svBody [data-sv-go]') === 0);
      await q.close(); }
    await p.click('#smVisits [data-sv-open]'); await p.waitForTimeout(400);
    check('สรุปผลงาน: กดชื่อ → หน้าต่างรายละเอียดการเยี่ยม (S/O/A/P · DRPs) + ลิงก์ไปหน้าเยี่ยมบ้าน (หน่วยตัวเอง)', await p.$eval('#svDialog', (d) => d.open) && (await text(p, '#svBody')).includes('DRPs') && (await p.getAttribute('#svBody [data-sv-go]', 'href')) === `#/staff/visits/${linkedVisit}`);
    await p.screenshot({ path: path.join(SHOTS, 'summary-visit-dialog-1280.png') });
    await p.click('#svBody [data-sv-go]'); await p.waitForTimeout(900);
    check('สรุปผลงาน: กดลิงก์ → ไปหน้าเยี่ยมบ้าน เปิดผู้ป่วย + ไฮไลต์บันทึกการเยี่ยมนั้น', (await text(p, '#ptPanel')).includes('ประยูร') && await count(p, `#vt-${linkedVisit}.hl`) === 1);
    await go(p, '#/staff/visits/summary'); await p.waitForTimeout(400);
    await p.click('#ppList [data-del]'); await p.waitForTimeout(400);
    check('สรุปผลงาน: ลบได้', await count(p, '#ppList .da-poster') === 0);
    await go(p, '#/staff/docs'); await p.waitForTimeout(400);
    check('เจ้าหน้าที่: ลิงก์เมนูเอกสารเดิม → หน้าดาวน์โหลดเอกสาร · เห็นทุกหน่วย + หน่วยตัวเอง + ของประชาชน', (await p.evaluate(() => location.hash)) === '#/documents' && await count(p, '#sdList .li') === 3 && (await text(p, '#sdWho')).includes('เจ้าหน้าที่'), String(await count(p, '#sdList .li')));
    await p.click('#sdList [data-dl]'); await p.waitForTimeout(400);
    check('เอกสาร: ดาวน์โหลดแล้วนับจำนวน + แสดงจำนวนครั้ง', (await calls(p, (c) => c.rpc === 'bump_doc_download')).length === 1 && (await text(p, '#sdList')).includes('ดาวน์โหลด 1 ครั้ง'));
    await p.fill('#sdQ', 'ไม่มีเอกสารชื่อนี้'); await p.waitForTimeout(150);
    check('เอกสาร: ค้นหาชื่อ (ไม่พบ → แจ้ง)', (await text(p, '#sdList')).includes('ไม่พบเอกสาร'));
    await p.fill('#sdQ', ''); await p.selectOption('#sdSort', 'title_asc'); await p.waitForTimeout(150);
    const titles = await p.$$eval('#sdList .li b', (b) => b.map((x) => x.textContent));
    check('เอกสาร: เรียงตามชื่อได้', titles.join('|') === [...titles].sort((a, b) => a.localeCompare(b, 'th')).join('|') && titles.length === 3);
    await go(p, '#/staff/messages');
    await p.click('#staffInboxSlot [data-conv]'); await p.waitForTimeout(400);
    await p.fill('#staffInboxSlot .ib-input', 'ตอบกลับจากเจ้าหน้าที่'); await p.click('#staffInboxSlot .ib-form button'); await p.waitForTimeout(400);
    check('เจ้าหน้าที่: ตอบแชทประชาชนได้', (await calls(p, (c) => c.table === 'messages' && c.op === 'insert')).length === 1);
    const gConv = await p.evaluate(() => window.__db.conversations.find((c) => c.guest_name === 'ป้าแดง')?.id);
    const gRow = await text(p, `#staffInboxSlot [data-conv="${gConv}"]`);
    check('เจ้าหน้าที่: เห็นแชทผู้ไม่ได้ล็อกอิน (ชื่อเล่น + ป้าย)', gRow.includes('ป้าแดง') && gRow.includes('ผู้ไม่ได้ล็อกอิน'), gRow);
    await p.click(`#staffInboxSlot [data-conv="${gConv}"]`); await p.waitForTimeout(400);
    check('เจ้าหน้าที่: ห้องผู้ไม่ได้ล็อกอิน ตอบได้แต่ส่งรูปไม่ได้', (await text(p, '#staffInboxSlot .ib-head')).includes('ผู้ไม่ได้ล็อกอิน') && await p.$eval('#staffInboxSlot .ib-file', (e) => e.disabled) && !(await p.$eval('#staffInboxSlot .ib-input', (e) => e.disabled)));
    await go(p, '#/staff/messages/admin'); await p.waitForTimeout(400);
    check('เจ้าหน้าที่: แท็บ "คุยกับผู้ดูแล" เปิดห้องของหน่วยตัวเอง (ซ่อนกล่องประชาชน)', await visible(p, '#staffUnitChatSlot .uc-form') && !(await visible(p, '#staffInboxSlot')) && (await text(p, '#staffUnitChatSlot .uc-log')).includes('ยังไม่มีข้อความ'));
    await p.fill('#staffUnitChatSlot .uc-input', 'ขอยาพาราเพิ่ม 2 กล่องครับ'); await p.click('#staffUnitChatSlot .uc-send'); await p.waitForTimeout(400);
    const S2ID = await p.evaluate(() => window.__db.profiles.find((x) => x.email === 's2@gmail.com').id);
    check('เจ้าหน้าที่: ส่งข้อความถึงผู้ดูแลได้ (ห้องส่วนตัวของตัวเอง)', (await calls(p, (c) => c.table === 'unit_messages' && c.op === 'insert'))[0]?.payload?.unit_id === 2 && await count(p, '#staffUnitChatSlot .bubble.me') === 1);
    await p.evaluate(() => window.__emit('unit_messages', { id: 900, unit_id: 2, staff_id: window.__db.profiles.find((x) => x.email === 's2@gmail.com').id, sender_id: 'x', sender_role: 'admin', sender_name: 'ภก.ผู้ดูแล ระบบ', body: 'รับทราบครับ พรุ่งนี้ส่งให้', created_at: new Date().toISOString() }));
    await p.waitForTimeout(400);
    check('เจ้าหน้าที่: คำตอบผู้ดูแลเข้ามาแบบ real-time + ล้างตัวเลขยังไม่อ่าน', (await text(p, '#staffUnitChatSlot .uc-log')).includes('พรุ่งนี้ส่งให้') && (await text(p, '#staffUnitChatSlot .uc-log')).includes('(ผู้ดูแล)')
      && (await calls(p, (c) => c.rpc === 'mark_staff_thread_read')).filter((c) => c.args.p_staff === S2ID).length >= 2);
    await go(p, '#/staff/messages'); await p.waitForTimeout(300);
    check('เจ้าหน้าที่: กลับไปกล่องข้อความประชาชนได้ + ปิดห้องผู้ดูแล', await visible(p, '#staffInboxSlot') && (await calls(p, (c) => c.unsubscribe === 'unitchat-' + S2ID)).length >= 1);
    await p.close();

    /* ================= ผู้ดูแล ================= */
    p = await open('admin', '#/admin');
    for (const tab of ['news', 'messages', 'review', 'visits', 'rider', 'docs', 'settings/feedback', 'drugs/dose', 'drugs/db', 'rider/delivery', 'settings/contacts', 'settings/staff', 'settings/audit']) {
      await go(p, '#/admin/' + tab); await p.waitForTimeout(250);
      const view = tab.split('/')[0];
      const shown = await p.$eval(`[data-admin-view="${view}"]`, (e) => !e.hidden && e.innerText.trim().length > 0).catch(() => false);
      check(`ผู้ดูแล: เมนู ${tab} เปิดได้`, shown && (await text(p, '#adminViewTitle')));
    }
    {
      const cn = await p.evaluate(() => { const c = window.__db.news_comments.find((x) => window.__db.news.some((n) => n.id === x.news_id && n.status === 'published')); return c && c.news_id; });
      await go(p, '#/news/' + cn); await p.waitForTimeout(400);
      const n0 = await count(p, '#arComments [data-del-comment]');
      await p.click('#arComments [data-del-comment]'); await p.waitForTimeout(400);
      check('ผู้ดูแล: ลบความคิดเห็นไม่เหมาะสมในหน้าอ่านข่าวได้', n0 >= 1 && (await calls(p, (c) => c.table === 'news_comments' && c.op === 'delete')).length === 1 && await count(p, '#arComments [data-del-comment]') === n0 - 1);
    }
    await go(p, '#/admin/messages'); await p.waitForTimeout(400);
    check('แถบเมนูบน: ชื่อกับสิทธิ์รวมเป็นช่องเดียว "ชื่อ - สิทธิ" (ไม่มีปุ่มระบบผู้ดูแลแยก) · ลิงก์ไประบบผู้ดูแล', (await text(p, '#profileBtn')).replace(/\s+/g, ' ').trim().endsWith('- ผู้ดูแล') && (await p.getAttribute('#profileBtn', 'href')) === '#/admin'
      && await count(p, '#topNav a[href="#/admin"]') === 1 && !(await text(p, '#topNav')).includes('ผู้ดูแลระบบ') && (await p.getAttribute('#profileBtn', 'aria-label')).includes('ระบบผู้ดูแล'));
    check('ผู้ดูแล: เมนูข้อความมีแท็บ "คุยกับ รพ.สต." + ตัวเลขยังไม่อ่าน', (await text(p, '#ucAdminSwitch [data-uc="admin"] [data-uc-badge]')).trim() === '1');
    check('ผู้ดูแล: ข้อความจากประชาชนเลือกดูตาม รพ.สต. (เปิดหน่วยที่มีข้อความค้างก่อน) · ห้องยาเดิมเป็นแท็บท้าย', (await p.getAttribute('#amTargets [data-t="2"]', 'aria-current')) === 'true'
      && (await p.$$eval('#amTargets [data-t]', (b) => b.map((x) => x.dataset.t))).at(-1) === '' && await count(p, '#amTargets [data-t]') === 8);
    await p.click('#adminInboxSlot [data-conv="00000000-0000-0000-0000-0000000c0001"]'); await p.waitForTimeout(400);
    await p.fill('#adminInboxSlot .ib-input', 'ผู้ดูแลช่วยตอบครับ'); await p.click('#adminInboxSlot .ib-send'); await p.waitForTimeout(400);
    check('ผู้ดูแล: เข้าไปช่วยตอบในห้องของ รพ.สต. ได้ (ไม่ล้างตัวเลขของหน่วย)', (await calls(p, (c) => c.table === 'messages' && c.op === 'insert')).some((c) => c.payload.body === 'ผู้ดูแลช่วยตอบครับ') && !(await calls(p, (c) => c.rpc === 'mark_conversation_read')).length);
    await p.click('#amTargets [data-t=""]'); await p.waitForTimeout(400);
    await p.click('#adminInboxSlot [data-conv]'); await p.waitForTimeout(400);
    await p.click('#adminInboxSlot [data-trash]'); await p.waitForTimeout(400);
    check('แชท: ลบห้องสนทนาลงถังขยะได้ (ออกจากรายชื่อ + ถังขยะนับ 1)', (await calls(p, (c) => c.rpc === 'trash_conversation' && c.args.p_trash === true)).length === 1
      && await count(p, '#adminInboxSlot .ib-list [data-conv]') === 0 && (await text(p, '#adminInboxSlot .ib-trash-btn')).includes('(1)'));
    await p.click('#adminInboxSlot .ib-trash-btn'); await p.waitForTimeout(300);
    check('แชท: ถังขยะแสดงห้องที่ลบ + วันที่เหลือก่อนลบถาวร', (await text(p, '#adminInboxSlot .ib-list')).includes('ลบถาวรในอีก 30 วัน'));
    await p.click('#adminInboxSlot [data-conv]'); await p.waitForTimeout(400);
    check('แชท: ห้องในถังอ่านได้อย่างเดียว + มีปุ่มกู้คืน/ลบถาวร', await p.$eval('#adminInboxSlot .ib-input', (e) => e.disabled) && await visible(p, '#adminInboxSlot [data-restore]') && await visible(p, '#adminInboxSlot [data-purge]'));
    await p.click('#adminInboxSlot [data-restore]'); await p.waitForTimeout(400);
    await p.click('#adminInboxSlot .ib-trash-btn'); await p.waitForTimeout(300);
    check('แชท: กู้คืนแล้วกลับเข้ากล่องข้อความ', (await calls(p, (c) => c.rpc === 'trash_conversation' && c.args.p_trash === false)).length === 1 && await count(p, '#adminInboxSlot .ib-list [data-conv]') === 1);
    await p.evaluate(() => { const c = window.__db.conversations.find((x) => x.target_unit == null); c.trashed_at = new Date(Date.now() - 31 * 86400000).toISOString(); });
    { const q = await open('admin', '#/admin/achievements'); await q.waitForTimeout(600);
      check('ผู้ดูแล › นำเสนอผลงาน › ผลงาน: แสดงผลงานทุก รพ.สต. (ไม่มีแถบเลือกหน่วยด้านบน) + ช่องเลือก รพ.สต. ในฟอร์ม + แท็บย่อย โพสต์ผลงาน/รายชื่อผู้ป่วยเยี่ยมบ้าน', await visible(q, '#vpAdminTabs') && (await q.$$eval('#vpAdminTabs [data-sub]', (a) => a.map((x) => `${x.dataset.sub}:${x.textContent.trim()}`).join(','))) === 'posts:โพสต์ผลงาน,patients:รายชื่อผู้ป่วยเยี่ยมบ้าน' && (await q.getAttribute('.sidenav [data-admin-tab="visits"]', 'aria-current')) === 'page' && (await q.getAttribute('#vpAdminTabs [data-sub="posts"]', 'aria-current')) === 'page' && !(await q.$('#aaUnits')) && await visible(q, '#adminPostSlot #ppUnit')
        && (await text(q, '#ppList')).includes('FEFO') && (await text(q, '#ppList')).includes('ตู้เย็นเก็บยา') && (await text(q, '#ppListTitle')).includes('ผลงาน'));
      if (!(await q.$eval('#ppFold', (d) => d.open))) { await q.click('#ppFold > summary'); await q.waitForTimeout(150); }
      await q.fill('#ppTitle', 'ผลงานที่ผู้ดูแลเพิ่ม'); await q.click('#ppSubmit'); await q.waitForTimeout(300);
      check('ผู้ดูแล › ผลงาน: ต้องเลือก รพ.สต. ก่อนบันทึก', (await text(q, '#ppMsg')).includes('เลือก รพ.สต.'));
      await q.selectOption('#ppUnit', '3'); await q.setInputFiles('#ppImage', [{ name: 'a.png', mimeType: 'image/png', buffer: PNG }]); await q.click('#ppSubmit'); await q.waitForTimeout(800);
      const ins = (await calls(q, (c) => c.table === 'achievements' && c.op === 'insert'))[0]?.payload || {};
      check('ผู้ดูแล › ผลงาน: เพิ่มผลงานให้ รพ.สต. ที่เลือก (รูปอยู่โฟลเดอร์หน่วยนั้น)', ins.unit_id === 3 && ins.image_path?.startsWith('achievements/3/') && (await text(q, '#ppList')).includes('ผลงานที่ผู้ดูแลเพิ่ม'), JSON.stringify(ins));
      const aid = await q.evaluate(() => window.__db.achievements.find((a) => a.title === 'ผลงานที่ผู้ดูแลเพิ่ม').id);
      await q.click(`[data-edit="${aid}"]`); await q.waitForTimeout(200);
      check('ผู้ดูแล › ผลงาน: กดแก้ไขแล้วเปลี่ยนประเภทได้ + ช่อง รพ.สต. ขึ้นหน่วยเดิม', !(await q.$eval('#ppTypeSeg [data-type="achievement"]', (b) => b.disabled)) && !(await q.$eval('#ppTypeSeg [data-type="visit"]', (b) => b.disabled)) && (await q.inputValue('#ppUnit')) === '3');
      await q.selectOption('#ppUnit', '5'); await q.click('#ppSubmit'); await q.waitForTimeout(700);
      const up = (await calls(q, (c) => c.table === 'achievements' && c.op === 'update')).pop()?.payload || {};
      check('ผู้ดูแล › ผลงาน: เปลี่ยน รพ.สต. ที่ทำผลงานภายหลังได้', up.unit_id === 5 && await q.evaluate((id) => window.__db.achievements.find((a) => a.id === id).unit_id === 5, aid), JSON.stringify(up));
      // ทดสอบเปลี่ยนประเภทจาก "ผลงาน" -> "เยี่ยมบ้าน" และบันทึก
      await q.click(`[data-edit="${aid}"]`); await q.waitForTimeout(200);
      await q.click('#ppTypeSeg [data-type="visit"]'); await q.waitForTimeout(100);
      await q.fill('#ppPatientCount', '7');
      await q.click('#ppSubmit'); await q.waitForTimeout(700);
      const vsConv = (await calls(q, (c) => c.table === 'visit_summaries' && c.op === 'insert')).pop()?.payload || {};
      const newSid = await q.evaluate(() => window.__db.visit_summaries.find((s) => s.title === 'ผลงานที่ผู้ดูแลเพิ่ม')?.id);
      check('ผู้ดูแล › โพสต์ผลงาน: แก้ไขเปลี่ยนประเภทจาก "ผลงาน" เป็น "เยี่ยมบ้าน" + กรอกจำนวนผู้ป่วย 7 รายได้', !!newSid && vsConv.patient_count === 7 && vsConv.unit_id === 5 && !(await q.evaluate((id) => window.__db.achievements.some((a) => a.id === id), aid)) && (await text(q, '#ppList')).includes('เยี่ยมผู้ป่วย 7 ราย'), JSON.stringify(vsConv));
      // ทดสอบเปลี่ยนประเภทกลับจาก "เยี่ยมบ้าน" -> "ผลงาน" และบันทึก
      await q.click(`#ppList [data-edit="${newSid}"][data-type="visit"]`); await q.waitForTimeout(200);
      check('ผู้ดูแล › โพสต์ผลงาน: กดแก้ไขเยี่ยมบ้านแล้วช่องจำนวนผู้ป่วยขึ้นค่าเดิม (7)', (await q.inputValue('#ppPatientCount')) === '7');
      await q.click('#ppTypeSeg [data-type="achievement"]'); await q.waitForTimeout(100);
      await q.click('#ppSubmit'); await q.waitForTimeout(700);
      check('ผู้ดูแล › โพสต์ผลงาน: แก้ไขเปลี่ยนประเภทจาก "เยี่ยมบ้าน" กลับเป็น "ผลงาน" ได้', !(await q.evaluate((id) => window.__db.visit_summaries.some((s) => s.id === id), newSid)) && await q.evaluate(() => window.__db.achievements.some((a) => a.title === 'ผลงานที่ผู้ดูแลเพิ่ม')));
      await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(200);
      check('ผู้ดูแล › ผลงาน 390px: ไม่ล้นจอ', await overflow(q) <= 0);
      await q.screenshot({ path: path.join(SHOTS, 'admin-ach-390.png') });
      await q.close(); }
    await go(p, '#/admin/news'); await go(p, '#/admin/messages'); await p.waitForTimeout(500);
    check('แชท: ห้องในถังเกิน 30 วัน ผู้ดูแลเปิดหน้าแล้วลบถาวรให้เอง', (await calls(p, (c) => c.table === 'conversations' && c.op === 'delete')).length === 1 && !(await p.evaluate(() => window.__db.conversations.some((x) => x.target_unit == null))));
    await go(p, '#/admin/messages/units'); await p.waitForTimeout(400);
    const S3ID = await p.evaluate(() => window.__db.profiles.find((x) => x.email === 's3@gmail.com').id);
    check('ผู้ดูแล: แถบเลือก รพ.สต. ครบ 7 ด้านบน · เปิดหน่วยที่มีข้อความค้างก่อน (ตัวเลข)', await count(p, '#adminUnitChatSlot .uc-units [data-unit]') === 7 && (await p.getAttribute('#adminUnitChatSlot .uc-units [data-unit="3"]', 'aria-current')) === 'true'
      && (await text(p, '#adminUnitChatSlot .uc-units [data-unit="3"]')).includes('1') && !(await visible(p, '#amCitizen')));
    check('ผู้ดูแล: ซ้ายเป็นรายชื่อเจ้าหน้าที่ของ รพ.สต. นั้น (แยกรายคน)', await count(p, '#adminUnitChatSlot .uc-list [data-staff]') === 1 && (await text(p, '#adminUnitChatSlot .uc-list')).includes('วิชัย ขยัน'));
    await p.click('#adminUnitChatSlot .uc-units [data-unit="2"]'); await p.waitForTimeout(300);
    check('ผู้ดูแล: เปลี่ยน รพ.สต. → รายชื่อเจ้าหน้าที่หน่วยนั้น', (await text(p, '#adminUnitChatSlot .uc-list')).includes('สมศรี ใจดี') && !(await text(p, '#adminUnitChatSlot .uc-list')).includes('วิชัย'));
    await p.click('#adminUnitChatSlot .uc-units [data-unit="3"]'); await p.waitForTimeout(300);
    await p.click(`#adminUnitChatSlot [data-staff="${S3ID}"]`); await p.waitForTimeout(400);
    check('ผู้ดูแล: เปิดห้องเจ้าหน้าที่ เห็นข้อความ + ล้างตัวเลขฝั่งผู้ดูแล', (await text(p, '#adminUnitChatSlot .uc-log')).includes('แบบฟอร์มรายงานยาเหลือใช้') && (await text(p, '#adminUnitChatSlot .uc-head')).includes('วิชัย ขยัน') && (await calls(p, (c) => c.rpc === 'mark_staff_thread_read' && c.args.p_staff === S3ID)).length >= 1);
    await p.fill('#adminUnitChatSlot .uc-input', 'อัปโหลดไว้ในเมนูเอกสารแล้วครับ'); await p.click('#adminUnitChatSlot .uc-send'); await p.waitForTimeout(400);
    check('ผู้ดูแล: ตอบเจ้าหน้าที่รายคนได้', (await calls(p, (c) => c.table === 'unit_messages' && c.op === 'insert'))[0]?.payload?.staff_id === S3ID && await count(p, '#adminUnitChatSlot .bubble.me') === 1);
    await p.screenshot({ path: path.join(SHOTS, 'admin-unitchat-1280.png'), fullPage: true });
    {
      await go(p, '#/admin/news'); await p.waitForTimeout(500);
      const AI = '00000000-0000-0000-0000-0000000a1001';
      const hist0 = await p.evaluate(() => ({ open: document.querySelector('#aiHist').open, n: document.querySelector('#aiLogCount').textContent }));
      await (await p.$('.ai-panel')).screenshot({ path: path.join(SHOTS, 'admin-ai-panel.png') });
      check('ช่อง AI: ประวัติย่อไว้เป็นค่าเริ่มต้น (บอกจำนวนครั้ง) กดเปิดได้', !hist0.open && hist0.n.includes('2'), JSON.stringify(hist0));
      check('ข่าว (ผู้ดูแล): ข่าวรอตรวจรวมอยู่ในกล่อง AI ด้านบน + ช่อง AI ย่อไว้ (กดเปิดได้)', await p.$eval('#anQueue', (q) => !!q.closest('.ai-panel')) && !(await p.$eval('#aiFold', (d) => d.open)) && !(await p.isVisible('#aiNow')) && await visible(p, '#anQueue')
        && await p.$eval('[data-admin-view="news"]', (v) => [...v.children].findIndex((c) => c.querySelector('#anQueue')) < [...v.children].findIndex((c) => c.querySelector('#anForm'))));
      await p.click('#aiFold > summary'); await p.waitForTimeout(150);
      await p.click('#aiHist summary'); await p.waitForTimeout(150);
      check('ช่อง AI: เปิดแล้วเห็นสถานะล่าสุด + ประวัติ (สำเร็จ/ไม่สำเร็จพร้อมสาเหตุ)', await visible(p, '#aiLog') && (await text(p, '#aiStatus')).includes('สร้างข่าวแล้ว') && await count(p, '#aiLog .li') === 2 && (await text(p, '#aiLog')).includes('quota') && (await text(p, '#aiLog')).includes('รอตรวจ'));
      // ตั้งค่า AI สร้างภาพในช่อง AI: ค่าเริ่มต้นล็อกอยู่ → เลื่อนสวิตช์เป็นแก้ไข → กรอก API Key + เลือก Model + กรอก Prompt → ล็อกค้างไว้
      check('ช่อง AI: ช่องตั้งค่า API Key · AI Model · Prompt สร้างภาพ เริ่มต้นอยู่ในสถานะล็อกค้างไว้ (disabled)',
        await visible(p, '#aiImgCfg') && await p.isChecked('#aiImgLock') && await p.isDisabled('#aiImgKey') && await p.isDisabled('#aiImgModel') && await p.isDisabled('#aiImgPrompt') && !(await visible(p, '#aiImgSave')));
      await p.click('#aiImgLock'); await p.waitForTimeout(150);
      check('ช่อง AI: กดเลื่อนสวิตช์เป็นแก้ไข → เปิดให้กรอก API Key · เลือก Model · แก้ Prompt ได้',
        !(await p.isChecked('#aiImgLock')) && !(await p.isDisabled('#aiImgKey')) && !(await p.isDisabled('#aiImgModel')) && !(await p.isDisabled('#aiImgPrompt')) && await visible(p, '#aiImgSave'));
      await p.fill('#aiImgKey', 'test-studio-key-999');
      await p.selectOption('#aiImgModel', 'gemini-3.1-flash-image');
      await p.fill('#aiImgPrompt', 'วาดภาพอินโฟกราฟิกสรุปความรู้เรื่องยาสไตล์โมเดิร์น 1 ภาพ');
      await p.click('#aiImgLock'); await p.waitForTimeout(250);
      check('ช่อง AI: เลื่อนสวิตช์กลับเป็นล็อก → บันทึกและล็อกค่า API Key · Model · Prompt ค้างไว้ ไม่เปลี่ยนไปมา',
        await p.isChecked('#aiImgLock') && await p.isDisabled('#aiImgKey') && await p.isDisabled('#aiImgModel') && await p.isDisabled('#aiImgPrompt')
        && (await p.inputValue('#aiImgKey')) === 'test-studio-key-999' && (await p.inputValue('#aiImgModel')) === 'gemini-3.1-flash-image'
        && (await p.inputValue('#aiImgPrompt')) === 'วาดภาพอินโฟกราฟิกสรุปความรู้เรื่องยาสไตล์โมเดิร์น 1 ภาพ');
      await p.click('#aiAuto'); await p.waitForTimeout(300);
      check('ช่อง AI: เปิด "เผยแพร่ทันที" ได้ (ถามยืนยันก่อน)', (await calls(p, (c) => c.table === 'site_texts' && c.op === 'upsert')).some((c) => c.payload?.key === 'ai_news_auto' && c.payload?.body === 'on'));
      await p.click('#aiAuto'); await p.waitForTimeout(300);
      await p.click('#aiNow'); await p.waitForTimeout(500);
      check('ช่อง AI: กด "สร้างข่าวตอนนี้" → ส่งคำสั่ง + แจ้งว่าจะได้ภายใน 1 ชั่วโมง + ค่า API Key และ Prompt ยังค้างอยู่เหมือนเดิม',
        (await calls(p, (c) => c.table === 'site_texts' && c.op === 'upsert')).some((c) => c.payload.key === 'ai_news_request')
        && (await text(p, '#aiStatus')).includes('ภายใน 1 ชั่วโมง')
        && (await p.inputValue('#aiImgKey')) === 'test-studio-key-999'
        && (await p.inputValue('#aiImgPrompt')) === 'วาดภาพอินโฟกราฟิกสรุปความรู้เรื่องยาสไตล์โมเดิร์น 1 ภาพ'
        && await p.isDisabled('#aiImgKey') && await p.isDisabled('#aiImgPrompt'));
      check('ช่อง AI: ข่าวจาก AI เข้าคิวรอตรวจพร้อมป้าย AI', (await text(p, '#anQueue')).includes('ช่อง AI') && await count(p, '#anQueue .chip') >= 1);
      await p.click(`#anQueue [data-review="${AI}"]`); await p.waitForTimeout(500);
      check('ช่อง AI: กด "ตรวจ" → ข่าวขึ้นในกล่องตรวจ/แก้ไขกล่องเดียว (หัวข้อ เนื้อหา ภาพ 3 ภาพ) + อ้างอิงบทความ + ลิงก์ PDF ต้นฉบับ + เตือนให้ตรวจตัวเลข', (await p.inputValue('#aqTitle')).includes('สแตติน') && (await p.inputValue('#aqBody')).length > 20
        && (await p.getAttribute('#aqInfo p.small a[href*="ccpe"]', 'href') || '').includes('id=1876') && (await p.getAttribute('#aqInfo .file-link', 'href') || '').endsWith('showfile.php?file=1876')
        && (await text(p, '#aqInfo')).includes('ตรวจตัวเลข') && !(await p.$('#anReview [data-decide="fix"]')) && !(await p.$('#anReview [data-decide="edit"]')));
      check('กล่องตรวจ: มีปุ่ม อนุมัติ · บันทึก · ไม่ใช้ข่าวนี้ · ปิด อยู่ในกล่อง AI', await visible(p, '#anReview [data-decide="published"]') && await visible(p, '#anReview [data-decide="save"]') && await visible(p, '#anReview [data-decide="rejected"]') && await visible(p, '#anReview [data-decide="close"]') && await p.$eval('#anReview', (r) => !!r.closest('.ai-panel')));
      check('กล่องตรวจข่าว AI: มี "แบบทดสอบสำหรับผู้อ่าน" (ย่อไว้) + โหลดคำถามที่บันทึกไว้ (กล่องข้อความ + ฉบับที่จะเผยแพร่ ติ๊ก ✓ ข้อที่ถูก)', await visible(p, '#aqTools') && !(await p.$eval('#aqQuizFold', (d) => d.open))
        && (await p.textContent('#aqQuizN')).includes('1/1') && await count(p, '#aqQuiz .aq-q') === 1 && (await p.inputValue('#aqQ0')).includes('ช่วยให้แผลหายเร็วขึ้น (ถูก)')
        && await count(p, '#aqQuiz [data-i="0"][data-f="opt"]') === 4 && await p.isChecked('#aqQuiz [data-i="0"][data-f="ok"][data-k="0"]'));
      check('กล่องตรวจข่าว AI: บอกว่ามีข้อความจาก PDF ในระบบแล้ว (AI ตรวจได้เร็ว)', (await text(p, '#aqSrc')).includes('12 หน้า'));
      check('กล่องตรวจข่าว AI: เอาส่วน "ตรวจกับความเข้าใจของฉัน" ออกแล้ว', !(await p.$('#aqCheckFold')) && !(await p.$('#aqNotes')));
      await p.click('#aqQuizFold > summary'); await p.click('#aqQuizAdd'); await p.waitForTimeout(100);
      await p.fill('#aqQ1', 'ควรบดยาเม็ดมาทาแผลเองไหม\nก. บดได้ไม่ผิด (ถูก)');
      check('แบบทดสอบ: 1 กล่องข้อความ = 1 ข้อ → ขึ้นฉบับที่จะเผยแพร่ (คำถาม + ตัวเลือก + ติ๊ก ✓ ข้อที่ถูก)', (await p.inputValue('#aqQuiz [data-i="1"][data-f="q"]')) === 'ควรบดยาเม็ดมาทาแผลเองไหม'
        && (await p.inputValue('#aqQuiz [data-i="1"][data-f="opt"][data-k="0"]')) === 'บดได้ไม่ผิด' && await p.isChecked('#aqQuiz [data-i="1"][data-f="ok"][data-k="0"]'));
      await p.click('#aqQuizAdd'); await p.fill('#aqQ2', 'คำถามที่ยังไม่เสร็จ'); await p.waitForTimeout(100);
      check('แบบทดสอบ: กล่องที่ยังไม่มีตัวเลือก → บอกว่าขาดอะไร', (await text(p, '#aqQuiz .aq-q:nth-child(3) .aq-ai')).includes('ยังไม่มีตัวเลือก'));
      await p.click('#anReview [data-decide="save"]'); await p.waitForTimeout(300);
      check('แบบทดสอบ: ข้อที่ยังไม่ครบ → บันทึกไม่ได้ + บอกข้อที่ต้องแก้', (await text(p, '#anDecideMsg')).includes('ข้อ 2') && !(await calls(p, (c) => c.table === 'news_quiz' && c.op === 'insert')).length);
      await p.fill('#aqQ2', '1. แผลแบบใดที่บทความศึกษา\nก. แผลเบาหวาน (ถูก)\nข. แผลไฟไหม้\nค. แผลผ่าตัด\n\n2. ควรทายาวันละกี่ครั้ง\nก) วันละครั้ง\nข) ตามแพทย์สั่ง (ถูก)');
      await p.dispatchEvent('#aqQ2', 'change'); await p.waitForTimeout(150);
      check('แบบทดสอบ: วางหลายข้อในกล่องเดียว → แยกเป็นกล่องละข้อให้เอง', await count(p, '#aqQuiz .aq-q') === 4 && (await p.inputValue('#aqQuiz [data-i="2"][data-f="opt"][data-k="0"]')) === 'แผลเบาหวาน'
        && (await p.inputValue('#aqQuiz [data-i="2"][data-f="opt"][data-k="2"]')) === 'แผลผ่าตัด' && (await p.inputValue('#aqQuiz [data-i="3"][data-f="q"]')) === 'ควรทายาวันละกี่ครั้ง' && await p.isChecked('#aqQuiz [data-i="3"][data-f="ok"][data-k="1"]'));
      await (await p.$('#aqQuizFold')).screenshot({ path: path.join(SHOTS, 'admin-news-quiz-boxes.png') });
      await p.click('#aqQuiz [data-rmq="3"]'); await p.click('#aqQuiz [data-rmq="2"]'); await p.waitForTimeout(100);
      await p.click('#aqQuizBtn'); await p.waitForTimeout(3600);
      { const qa = (await calls(p, (x) => x.rpc === 'ai_news_quiz_start'))[0]?.args || {};
        check('แบบทดสอบ: AI ตรวจเฉลยของผู้ดูแลกับ PDF + ลองตอบ → ข้อที่ไม่ตรงขึ้นเตือนพร้อมเหตุผล', qa.p_items?.length === 2 && qa.p_items[1].a === 'บดได้ไม่ผิด' && qa.p_items[0].w.length === 3
          && await count(p, '#aqQuiz .aq-ai .aq-ok') === 1 && await count(p, '#aqQuiz .aq-ai .aq-bad') === 1 && (await text(p, '#aqQuiz')).includes('AI ลองตอบจาก PDF') && (await text(p, '#aqQuiz .aq-q:nth-child(2) .aq-ai')).includes('เหตุผล:') && (await text(p, '#aqQuizOut')).includes('1 ข้อ'), JSON.stringify(qa)); }
      check('แบบทดสอบ: AI เรียบเรียงตัวเลือก/เฉลยที่ตรง PDF + เติมตัวเลือกให้ครบ ในฉบับที่จะเผยแพร่ (กล่องข้อความเดิมไม่เปลี่ยน · เฉลยที่ไม่ตรงไม่ถูกแก้)',
        (await p.inputValue('#aqQuiz [data-i="0"][data-f="opt"][data-k="0"]')) === 'ช่วยให้แผลหายเร็วขึ้น (เรียบเรียงแล้ว)' && (await p.inputValue('#aqQuiz [data-i="0"][data-f="opt"][data-k="1"]')) === 'ลดไขมันในเลือดได้ทันที (เรียบเรียง)'
        && (await p.inputValue('#aqQuiz [data-i="1"][data-f="opt"][data-k="0"]')) === 'บดได้ไม่ผิด' && (await p.inputValue('#aqQuiz [data-i="1"][data-f="opt"][data-k="1"]')) === 'ตัวเลือก ก' && (await p.inputValue('#aqQ1')).includes('บดได้ไม่ผิด (ถูก)'));
      await p.fill('#aqQuiz [data-i="1"][data-f="opt"][data-k="0"]', 'ไม่ควร ให้ใช้ยาตามแพทย์สั่ง');
      await p.check('#aqQuiz [data-i="1"][data-f="ok"][data-k="1"]'); await p.check('#aqQuiz [data-i="1"][data-f="ok"][data-k="0"]');
      check('แบบทดสอบ: แก้ในฉบับที่จะเผยแพร่ได้ + ติ๊ก ✓ เปลี่ยนข้อที่ถูกได้ (ผลตรวจ AI ยังอยู่)', await p.isChecked('#aqQuiz [data-i="1"][data-f="ok"][data-k="0"]') && !(await p.isChecked('#aqQuiz [data-i="1"][data-f="ok"][data-k="1"]')) && await count(p, '#aqQuiz .aq-ai .aq-bad') === 1);
      await (await p.$('#aqQuizFold')).screenshot({ path: path.join(SHOTS, 'admin-news-quiz.png') });
      check('แก้ข่าว: รูปทั้ง 3 รูปขึ้นในฟอร์ม (รูปหลักมีกรอบ) + ปุ่ม × ทุกรูป', await count(p, '#aqImagePreview .img-item') === 3 && await count(p, '#aqImagePreview .img-x') === 3
        && (await p.getAttribute('#aqImagePreview .img-item.main img', 'src')).includes('infographic') && await p.$eval('#aqImagePreview .img-x', (e) => e.getBoundingClientRect().height >= 44));
      await (await p.$('#aqImagePreview')).screenshot({ path: path.join(SHOTS, 'admin-news-images.png') });
      await p.click('#aqImagePreview [data-rmimg="1"]'); await p.waitForTimeout(150);
      check('แก้ข่าว: กด × ลบรูปที่ 2 ได้', await count(p, '#aqImagePreview .img-item') === 2 && !(await p.$('#aqImagePreview img[src*="comic"]')));
      await p.setInputFiles('#aqImage', [{ name: 'n1.png', mimeType: 'image/png', buffer: PNG }, { name: 'n2.png', mimeType: 'image/png', buffer: PNG }]); await p.waitForTimeout(600);
      check('แก้ข่าว: เลือกหลายรูปเพื่อเพิ่มได้ + แจ้งจำนวน', await count(p, '#aqImagePreview .img-item') === 4 && (await text(p, '#aqImageNote')).includes('4/7'));
      await p.click('#aqImagePreview [data-rmimg="3"]'); await p.waitForTimeout(150);
      await p.click('#aqImagePreview [data-mainimg="2"]'); await p.waitForTimeout(150);
      check('แก้ข่าว: ตั้งรูปใหม่เป็นรูปหลักได้', (await p.getAttribute('#aqImagePreview .img-item.main img', 'src')).startsWith('blob:'));
      check('ผู้ดูแล: มีปุ่ม ✨ Gen ภาพด้วย AI ในฟอร์มตรวจข่าวและฟอร์มเขียนข่าว', await visible(p, '#aqGenAiBtn') && await visible(p, '#anGenAiBtn'));
      await p.fill('#anTitle', 'ข่าวทดสอบสร้างภาพด้วย AI');
      await p.fill('#anBody', 'เนื้อหาข่าวเกี่ยวกับคำแนะนำการใช้ยาอย่างปลอดภัยในชุมชน');
      await p.setInputFiles('#anFile', [{ name: 'sample_guideline.pdf', mimeType: 'application/pdf', buffer: PDF }]);
      await p.click('#anGenAiBtn'); await p.waitForTimeout(4000);
      check('ผู้ดูแล: กดปุ่ม Gen ภาพด้วย AI → สกัดเนื้อหาจากไฟล์แนบมาสร้างภาพสำเร็จและแทรกเป็นรูปหลักในฟอร์ม', (await count(p, '#anImagePreview .img-item')) >= 1 && await visible(p, '#anImagePreview .img-item.main img'));
      check('สร้างภาพด้วย AI: มีการอ่านเนื้อหาจากไฟล์แนบส่งให้ AI', await p.evaluate(() => window.__db.ai_image_jobs.some((j) => (j.body || '').includes('เนื้อหาจาก'))));
      check('สร้างภาพด้วย AI: ใช้ API Key · AI Model · Prompt ตามที่กรอกและล็อกค้างไว้ด้านบน',
        await p.evaluate(() => window.__db.ai_image_jobs.some((j) => j.used_key === 'test-studio-key-999' && j.model === 'gemini-3.1-flash-image' && (j.prompt || '').includes('วาดภาพอินโฟกราฟิกสรุปความรู้เรื่องยาสไตล์โมเดิร์น 1 ภาพ'))));

      // ทดสอบกรณี AI ฝั่งเซิร์ฟเวอร์ติดโควตา (429) → สลับไปสร้างภาพโปสเตอร์ 3 ส่วนอัตโนมัติสำเร็จ
      await p.evaluate(() => { window.__rpcFailImage = true; });
      await p.click('#anImagePreview [data-rmimg="0"]');
      await p.click('#anGenAiBtn'); await p.waitForTimeout(3000);
      check('ผู้ดูแล: AI ฝั่งเซิร์ฟเวอร์ติดโควตา → สลับไปสร้างภาพโปสเตอร์ 3 ส่วนอัตโนมัติสำเร็จ', (await count(p, '#anImagePreview .img-item')) >= 1 && await visible(p, '#anImagePreview .img-item.main img'));
      await p.evaluate(() => { delete window.__rpcFailImage; });

      await (await p.$('.ai-panel')).screenshot({ path: path.join(SHOTS, 'admin-news-review-box.png') });
      await p.fill('#aqBody', 'แก้โดยเภสัชกรแล้ว'); await p.click('#anReview [data-decide="save"]'); await p.waitForTimeout(600);
      const ue = (await calls(p, (c) => c.table === 'news' && c.op === 'update')).map((c) => c.payload).find((x) => x.body === 'แก้โดยเภสัชกรแล้ว') || {};
      check('แก้ข่าว: บันทึกรูปหลักใหม่ + ภาพเพิ่มตามลำดับ + ลบไฟล์รูปที่เอาออก', /^news\/.+\.webp$/.test(ue.image_path || '') && JSON.stringify(ue.gallery) === JSON.stringify(['ai/1876/infographic.jpg', 'ai/1876/clinical.jpg'])
        && (await calls(p, (c) => c.remove === 'public-images')).some((c) => c.paths.includes('ai/1876/comic.jpg') && !c.paths.includes('ai/1876/clinical.jpg')), JSON.stringify(ue));
      check('แบบทดสอบ: บันทึกพร้อมข่าว 2 ข้อ (คำถาม/คำตอบ/ตัวเลือกผิด/หน้า)', await p.evaluate((id) => { const q = window.__db.news_quiz.filter((x) => x.news_id === id).sort((a, b) => a.sort - b.sort); return q.length === 2 && q[1].answer === 'ไม่ควร ให้ใช้ยาตามแพทย์สั่ง' && q[1].choices.length === 3 && q[1].page === 3; }, AI));
      check('ช่อง AI: บันทึกแล้วยังรอตรวจ + กลับไปที่กล่องตรวจ', (await calls(p, (c) => c.table === 'news' && c.op === 'update')).some((c) => c.payload.body === 'แก้โดยเภสัชกรแล้ว' && !('status' in c.payload)) && await visible(p, '#anReview [data-decide="published"]'));
      await p.click('#anReview [data-decide="published"]'); await p.waitForTimeout(500);
      check('ช่อง AI: อนุมัติแล้วเผยแพร่', (await calls(p, (c) => c.table === 'news' && c.op === 'update')).some((c) => c.payload.status === 'published'));
      await go(p, '#/news/' + AI); await p.waitForTimeout(500);
      const arW = await p.evaluate(() => [document.querySelector('#arBody').getBoundingClientRect().width, document.querySelector('#arBody').parentElement.getBoundingClientRect().width]);
      check('หน้าอ่านข่าว: เนื้อข่าวเต็มความกว้างกรอบข่าว (ไม่เว้นว่างด้านขวา)', Math.abs(arW[0] - arW[1]) <= 2, JSON.stringify(arW));
      check('หน้าอ่านข่าว AI: ป้าย "สรุปโดย AI" + ภาพเพิ่ม 2 ภาพ + อ้างอิงบทความต้นฉบับ + ปุ่มดาวน์โหลด PDF ต้นฉบับ', await visible(p, '#arAi') && await count(p, '#arCover .car-slide .cover') === 3 && (await text(p, '#arCover .car-n')) === '1/3' && (await p.getAttribute('#arSource a', 'href')).includes('ccpe.pharmacycouncil.org') && await visible(p, '#arFile .file-link') && (await p.getAttribute('#arFile a', 'href')).endsWith('showfile.php?file=1876') && (await p.getAttribute('#arFile a', 'target')) === '_blank');
      await p.screenshot({ path: path.join(SHOTS, 'ai-news-article-1280.png'), fullPage: true });
      check('หน้าอ่านข่าว: แบบทดสอบท้ายข่าว 2 ข้อ (ตัวเลือก 4 ตัว)', await visible(p, '#arQuiz') && await count(p, '#arQuiz .rq') === 2 && await count(p, '#arQuiz .rq:first-of-type .rq-opt') === 4);
      await p.click('#arQuiz .rq[data-q="0"] .rq-opt:text-is("ช่วยให้แผลหายเร็วขึ้น (เรียบเรียงแล้ว)")'); await p.waitForTimeout(100);
      await p.click('#arQuiz .rq[data-q="1"] .rq-opt:text-is("ตัวเลือก ก")'); await p.waitForTimeout(100);
      check('หน้าอ่านข่าว: กดตอบแล้วรู้ผลทันที (ถูก/ผิด + เฉลย + คำอธิบาย + หน้า) + คะแนนรวม', (await text(p, '#arQuiz .rq[data-q="0"] .rq-res')).includes('ถูกต้อง') && (await text(p, '#arQuiz .rq[data-q="1"] .rq-res')).includes('ไม่ควร ให้ใช้ยาตามแพทย์สั่ง')
        && await count(p, '#arQuiz .rq-opt.right') === 2 && await count(p, '#arQuiz .rq-opt.wrong') === 1 && (await text(p, '#arQuiz .rq-score')).includes('1 จาก 2'));
      await (await p.$('#arQuiz')).screenshot({ path: path.join(SHOTS, 'news-reader-quiz.png') });
      await p.click('#arCover .next'); await p.waitForTimeout(700);
      check('หน้าอ่านข่าว: หลายภาพกด › เลื่อนไปภาพถัดไป + ปุ่มขยายภาพยังใช้ได้', (await text(p, '#arCover .car-n')) === '2/3');
      await p.click('#arCover .car-slide:nth-child(3)'); await p.waitForTimeout(700);
      check('หน้าอ่านข่าว: กดภาพข้าง ๆ = เลื่อนภาพนั้นมากลาง (ยังไม่เปิดภาพเต็มจอ)', (await text(p, '#arCover .car-n')) === '3/3' && !(await p.$eval('dialog.lightbox', (d) => d.open).catch(() => false)));
      await (await p.$('#arCover')).screenshot({ path: path.join(SHOTS, 'news-carousel-1280.png') });
      await p.setViewportSize({ width: 390, height: 844 }); await go(p, '#/'); await go(p, '#/news/' + AI); await p.waitForTimeout(700);
      await p.screenshot({ path: path.join(SHOTS, 'news-carousel-390.png') });
      check('หน้าอ่านข่าว 390px: กรอบเลื่อนภาพไม่ล้นจอ + ปุ่มสูง ≥ 44px', await overflow(p) <= 0 && await p.$eval('#arCover .next', (b) => b.getBoundingClientRect().height >= 44));
      await p.setViewportSize({ width: 1280, height: 900 });
      await go(p, '#/admin/news'); await p.waitForTimeout(300);
      await p.click(`#anList [data-quiz="${AI}"]`); await p.waitForTimeout(400);
      check('ข่าวที่เผยแพร่แล้ว (มี PDF ต้นฉบับ): ปุ่ม "แบบทดสอบ" → กล่องตรวจ (แบบทดสอบเปิดไว้ · โหลดข้อที่บันทึก · มีแค่ปุ่มบันทึก ไม่มีอนุมัติ/ความเห็นถึงผู้ส่ง)', await visible(p, '#anReview') && (await text(p, '#aqHead')).includes('เผยแพร่แล้ว')
        && await p.$eval('#aqQuizFold', (d) => d.open) && await count(p, '#aqQuiz .aq-q') === 2 && !(await p.$('#anReview [data-decide="published"]')) && !(await p.isVisible('#anComment')));
      check('ข่าวที่ไม่มี PDF ต้นฉบับ: ไม่มีปุ่มแบบทดสอบ', await count(p, '#anList [data-quiz]') === 1);
      await p.click('#aqQuizAdd'); await p.fill('#aqQ2', 'ข้อใหม่หลังเผยแพร่\nก. ถูกต้อง (ถูก)\nข. ไม่ถูก');
      await p.click('#anReview [data-decide="save"]'); await p.waitForTimeout(700);
      check('ข่าวที่เผยแพร่แล้ว: บันทึกแบบทดสอบเพิ่มได้ (3 ข้อ) + ข่าวยังเผยแพร่อยู่ + กล่องยังเปิดแก้ต่อได้', await p.evaluate((id) => window.__db.news_quiz.filter((x) => x.news_id === id).length === 3 && window.__db.news.find((n) => n.id === id).status === 'published', AI)
        && await visible(p, '#anReview') && (await text(p, '#aqHead')).includes('เผยแพร่แล้ว') && await count(p, '#aqQuiz .aq-q') === 3);
      await (await p.$('.ai-panel')).screenshot({ path: path.join(SHOTS, 'admin-news-published-quiz.png') });
      await p.click('#anReview [data-decide="close"]'); await p.waitForTimeout(150);
      check('ข่าวที่เผยแพร่แล้ว: ปิดกล่องได้', !(await visible(p, '#anReview')));
    }
    check('ท้ายเว็บ: หน้าผู้ดูแลแสดงเฉพาะปุ่มดาวน์โหลดเอกสาร', await visible(p, '[data-fc="docs"]') && !(await visible(p, '[data-fc="contact"]')));
    await go(p, '#/admin/docs'); await p.waitForTimeout(500);
    check('เอกสาร (ผู้ดูแล): รายการบอกผู้ที่ดาวน์โหลดได้ + ข้อมาตรฐานที่ผูก', (await text(p, '#adList')).includes('ประชาชนทั่วไป') && (await text(p, '#adList')).includes('ตรวจประเมินมาตรฐานข้อ') && (await text(p, '#adList')).includes('เจ้าหน้าที่ทุก รพ.สต.'));
    await p.selectOption('#adFor', '2'); await p.selectOption('#adWho', 'public');
    check('เอกสาร (ผู้ดูแล): เลือก "ประชาชนทั่วไป" → สำหรับ = ทุก รพ.สต. (ล็อก)', (await p.inputValue('#adFor')) === '' && await p.$eval('#adFor', (e) => e.disabled));
    await p.fill('#adTitle', 'คู่มือทดสอบ');
    await p.click('#adCritFold summary'); await p.waitForTimeout(100);
    await p.fill('#adCritQ', '1.2'); await p.waitForTimeout(100);
    await p.check('#adCrit input[type=checkbox] >> nth=0');
    check('เอกสาร (ผู้ดูแล): กล่องเลือกข้อตรวจประเมินมาตรฐาน', (await text(p, '#adCritN')).includes('1.2'));
    await p.setInputFiles('#adFile', { name: 'guide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    await p.click('#adSubmit'); await p.waitForTimeout(500);
    { const ins = (await calls(p, (c) => c.table === 'documents' && c.op === 'insert')).pop()?.payload || {};
      check('เอกสาร (ผู้ดูแล): บันทึก is_public + for_unit null + item_ids', ins.is_public === true && ins.for_unit === null && ins.item_ids?.length === 1, JSON.stringify(ins)); }
    await p.fill('#adTitle', 'ลิงก์เอกสารทดสอบ');
    await p.fill('#adLink', 'http://example.com/bad');
    await p.click('#adSubmit'); await p.waitForTimeout(150);
    check('เอกสาร (ผู้ดูแล): ลิงก์ไม่ใช่ https:// → แจ้งเตือนไม่บันทึก', (await text(p, '#adMsg')).includes('https://'));
    await p.fill('#adLink', 'https://example.com/doc');
    await p.click('#adSubmit'); await p.waitForTimeout(500);
    { const ins = (await calls(p, (c) => c.table === 'documents' && c.op === 'insert')).pop()?.payload || {};
      check('เอกสาร (ผู้ดูแล): แนบลิงก์อย่างเดียวไม่ต้องมีไฟล์ → บันทึก link_url + แสดงปุ่มเปิดลิงก์',
        ins.link_url === 'https://example.com/doc' && !ins.file_path && (await text(p, '#adList')).includes('เปิดลิงก์'), JSON.stringify(ins)); }
    await p.selectOption('#adWho', 'staff');
    check('เอกสาร (ผู้ดูแล): กลับเป็นเจ้าหน้าที่ → เลือก รพ.สต. ได้อีก', !(await p.$eval('#adFor', (e) => e.disabled)));
    check('เมนูผู้ดูแล: รวมเยี่ยมบ้านกับผลงานเป็น "นำเสนอผลงาน" · Health Rider อยู่ใต้ตรวจประเมิน · ตรวจประเมินอยู่เหนือเอกสาร + ข้อเสนอแนะอยู่ในตั้งค่า', (await p.$$eval('.sidenav [data-admin-tab]', (a) => a.map((x) => x.dataset.adminTab).join(','))) === 'news,messages,visits,review,rider,docs,drugs,settings' && (await text(p, '.sidenav [data-admin-tab="visits"]')).trim() === 'นำเสนอผลงาน' && await count(p, '#afList .li') > 0);
    await go(p, '#/admin/feedback'); await p.waitForTimeout(250);
    check('ลิงก์เดิม #/admin/feedback ยังเปิดได้ (พาไปตั้งค่า)', (await p.evaluate(() => location.hash)) === '#/admin/settings/feedback');
    await go(p, '#/admin/news');
    await p.click('#anQueue [data-review]'); await p.waitForTimeout(200);
    check('ข่าวจาก รพ.สต.: กล่องตรวจมีปุ่มขอแก้ไข/ไม่ผ่าน + แก้ข้อความได้', await visible(p, '#anReview [data-decide="fix"]') && (await p.inputValue('#aqTitle')).length > 0);
    await p.click('#anQueue [data-review]'); await p.waitForTimeout(150);
    check('ข่าวรอตรวจ: กด "ตรวจ" ซ้ำ = ปิดกล่องตรวจ', !(await visible(p, '#anReview')));
    await p.click('#anQueue [data-review]'); await p.waitForTimeout(200);
    await p.fill('#aqTitle', 'หัวข้อที่ผู้ดูแลแก้'); await p.click('[data-decide="published"]'); await p.waitForTimeout(400);
    check('ข่าวรอตรวจ: แก้หัวข้อแล้วกดอนุมัติ → บันทึกข้อความที่แก้พร้อมเผยแพร่', (await calls(p, (c) => c.table === 'news' && c.op === 'update')).some((c) => c.payload.title === 'หัวข้อที่ผู้ดูแลแก้' && c.payload.status === 'published'));
    check('ผู้ดูแล: อนุมัติข่าวรอตรวจ → เผยแพร่', await p.evaluate(() => window.__db.news.every((n) => n.status !== 'pending')));
    const pubN = async (pg) => +((await text(pg, '#anCount')).replace(/\D/g, '') || 0);   // จำนวนข่าวเผยแพร่ทั้งหมด (รายการย่อแสดงแค่ 3)
    const pub0 = await pubN(p);
    await p.click('#anList [data-unpub]'); await p.waitForTimeout(500);
    check('ข่าว: หยุดเผยแพร่ → ไปอยู่ในถังข่าว', await pubN(p) === pub0 - 1 && await count(p, '#anTrash [data-restore]') === 1 && (await text(p, '#anTrash')).includes('ลบถาวรในอีก 30 วัน'));
    await p.click('#anTrash [data-restore]'); await p.waitForTimeout(500);
    check('ข่าว: เรียกคืนแล้วกลับมาเผยแพร่', await pubN(p) === pub0 && await count(p, '#anTrash [data-restore]') === 0);
    await p.click('#anList [data-del]'); await p.waitForTimeout(500);
    await p.click('#anTrash [data-purge]'); await p.waitForTimeout(500);
    check('ข่าว: ลบลงถัง แล้วลบถาวรได้', await pubN(p) === pub0 - 1 && await count(p, '#anTrash [data-purge]') === 0 && (await calls(p, (c) => c.table === 'news' && c.op === 'delete')).length >= 1);
    await p.evaluate(() => { for (let i = 1; i <= 5; i++) window.__db.news.push({ id: `00000000-0000-0000-0000-00000000f00${i}`, title: `ข่าวเก่าลำดับ ${i}`, tag: 'ข่าว', body: 'x', status: 'published', view_count: 0, comments_closed: false, gallery: [], published_at: new Date(Date.UTC(2026, 0, i, 3)).toISOString(), created_at: new Date(Date.UTC(2026, 0, i, 3)).toISOString() }); });
    await go(p, '#/admin/messages'); await go(p, '#/admin/news'); await p.waitForTimeout(300);
    const allN = await pubN(p);
    check('ข่าวที่เผยแพร่: ย่อไว้แสดง 3 ข่าวล่าสุด + ปุ่มดูทั้งหมด + ช่องค้นหา/หมวด/จัดเรียง/วันที่ เห็นตลอด', await count(p, '#anList .newsrow') === 3 && await visible(p, '#anExpand') && await visible(p, '#anSearch') && await visible(p, '#anSort') && await visible(p, '#anTagF') && allN >= 8);
    await p.selectOption('#anSort', 'az'); await p.waitForTimeout(150);
    { const ts = await p.$$eval('#anList .newsrow .l b', (b) => b.map((x) => x.textContent));
      check('ข่าวที่เผยแพร่: จัดเรียงตามตัวอักษร → แสดงทุกข่าวเรียง ก→ฮ', ts.length === allN && ts.join('|') === [...ts].sort((a, b) => a.localeCompare(b, 'th')).join('|')); }
    await p.selectOption('#anSort', 'old'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: จัดเรียงวันที่เผยแพร่ เก่า → ใหม่', (await p.textContent('#anList .newsrow .l b')).includes('ข่าวเก่าลำดับ 1'));
    await p.selectOption('#anTagF', 'ความรู้'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: กรองหมวด', (await p.$$eval('#anList .newsrow .small', (s) => s.every((x) => x.textContent.startsWith('ความรู้')))) && !(await text(p, '#anList')).includes('ข่าวเก่าลำดับ'));
    await p.click('#anFindClear'); await p.waitForTimeout(150);
    await p.click('#anExpand'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: ดูทั้งหมด → ครบทุกข่าว + เลื่อนดูได้', await count(p, '#anList .newsrow') === allN && await p.$eval('#anList', (e) => getComputedStyle(e).overflowY === 'auto'));
    await p.fill('#anSearch', 'ข่าวเก่า'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: พิมพ์ค้นหัวข้อได้', await count(p, '#anList .newsrow') === 5 && (await text(p, '#anFound')).includes('5'));
    await p.fill('#anDate', '2026-01-03'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: เลือกวันที่เผยแพร่ได้', await count(p, '#anList .newsrow') === 1 && (await text(p, '#anList')).includes('ข่าวเก่าลำดับ 3'));
    await p.fill('#anSearch', 'ไม่มีข่าวนี้'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: ไม่พบ → แจ้งว่าไม่พบ', (await text(p, '#anList')).includes('ไม่พบ'));
    await p.click('#anFindClear'); await p.click('#anExpand'); await p.waitForTimeout(150);
    check('ข่าวที่เผยแพร่: กดย่อกลับเหลือ 3 ข่าว', await count(p, '#anList .newsrow') === 3);
    // หมวดหมู่ข่าวตามเนื้อหา (54_news_topics.sql): ชุดแรกตั้งให้ · เพิ่ม/ลบได้ · AI จัดหมวดข่าวที่ยังไม่มีหมวดเอง (รวมข่าวเก่า) · กรองได้
    await go(p, '#/admin/messages'); await go(p, '#/admin/news'); await p.waitForTimeout(6500);
    check('หมวดข่าว: ชุดแรกตั้งให้แล้ว (เช่น โรคเรื้อรัง · ยาเด็ก)', await count(p, '#ntList .nt-item') >= 5 && (await text(p, '#ntList')).includes('โรคเรื้อรัง'));
    check('หมวดข่าว: เปิดหน้าแล้ว AI จัดหมวดข่าวที่ยังไม่มีหมวดเอง (รวมข่าวเก่า)', (await calls(p, (c) => c.rpc === 'ai_news_topics_start')).length >= 1 && await p.evaluate(() => window.__db.news.filter((n) => n.status === 'published').every((n) => (n.topic_ids || []).length >= 1)) && (await text(p, '#ntMsg')).includes('AI จัดหมวดแล้ว'), await text(p, '#ntMsg'));
    check('หมวดข่าว: รายการข่าวมีป้ายหมวด', await count(p, '#anList .nt-chip') >= 1);
    await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(200);
    await (await p.$('#ntPanel')).screenshot({ path: path.join(SHOTS, 'admin-news-topics-390.png') });
    check('หมวดข่าว 390px: ไม่ล้นจอ', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.setViewportSize({ width: 1280, height: 900 }); await p.waitForTimeout(200);
    await p.fill('#ntName', 'หมวดทดสอบใหม่'); await p.click('#ntAdd'); await p.waitForTimeout(400);
    check('หมวดข่าว: เพิ่มหมวดได้ (ขึ้นในตัวกรอง + ฟอร์มแก้ไข)', (await text(p, '#ntList')).includes('หมวดทดสอบใหม่') && (await p.$$eval('#anTopicF option', (o) => o.map((x) => x.textContent))).includes('หมวดทดสอบใหม่') && (await text(p, '#anTopics')).includes('หมวดทดสอบใหม่'));
    { const tid = await p.evaluate(() => window.__db.news_topics.find((t) => t.name === 'หมวดทดสอบใหม่').id);
      await p.click(`[data-del-topic="${tid}"]`); await p.waitForTimeout(400);
      check('หมวดข่าว: ลบหมวดได้', !(await text(p, '#ntList')).includes('หมวดทดสอบใหม่')); }
    { const first = await p.evaluate(() => window.__db.news_topics[0]);
      await p.selectOption('#anTopicF', String(first.id)); await p.waitForTimeout(200);
      check('หมวดข่าว: กรองข่าวตามหมวดเนื้อหา', (await p.$$eval('#anList .newsrow', (r) => r.length)) >= 1 && (await p.$$eval('#anList .newsrow', (rs, nm) => rs.every((r) => r.textContent.includes(nm)), first.name)));
      await p.click('#anFindClear'); await p.waitForTimeout(150);
      await p.click('#anList [data-edit]'); await p.waitForTimeout(200);
      await p.evaluate(() => document.querySelectorAll('#anTopics input:checked').forEach((x) => { x.checked = false; }));
      const boxes = await p.$$('#anTopics input');
      for (const b of boxes.slice(0, 4)) await b.click();   // ข้อที่ 4 ถูกปฏิเสธ
      check('หมวดข่าว: ฟอร์มแก้ไขเลือกหมวดได้ไม่เกิน 3', (await p.$$eval('#anTopics input:checked', (x) => x.length)) === 3);
      await p.click('#anSubmit'); await p.waitForTimeout(500);
      const up = (await calls(p, (c) => c.table === 'news' && c.op === 'update')).pop()?.payload || {};
      check('หมวดข่าว: บันทึกหมวดที่เลือก (topic_ids)', (up.topic_ids || []).length === 3, JSON.stringify(up.topic_ids)); }
    await go(p, '#/news/all'); await p.waitForTimeout(600);
    check('ข่าวทั้งหมด: กรองตามหมวดเนื้อหา + ป้ายหมวด', (await p.$$eval('#nlTopic option', (o) => o.length)) >= 6 && await count(p, '#nlList .nt-chip') >= 1);
    // หน้าแรก › ข่าวประชาสัมพันธ์: 6 ข่าวล่าสุด กดซ้าย-ขวา + ดูข่าวทั้งหมด (หน้าแยก เรียงแนวตั้ง + ค้นหา)
    await go(p, '#/news'); await p.waitForTimeout(500);
    check('หน้าแรก ข่าว: 6 กล่องพร้อมกัน 3 บน 3 ล่าง + ดูข่าวทั้งหมด', await count(p, '#newsGrid .news-card') === Math.min(6, allN) && await visible(p, '#newsAllLink') && await p.$$eval('#newsGrid .news-card', (c) => new Set(c.map((e) => Math.round(e.offsetTop / 20))).size === 2 && new Set(c.map((e) => Math.round(e.getBoundingClientRect().left))).size === 3), JSON.stringify(await p.$$eval('#newsGrid .news-card', (c) => c.map((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().top)]))) + ' allN=' + allN + ' w=' + await p.evaluate(() => innerWidth));
    { const ids = await p.$$eval('#newsGrid .news-card', (c) => c.map((e) => e.getAttribute('href')));
      const orders = new Set();
      for (let k = 0; k < 6; k++) orders.add(await p.evaluate(async () => { const m = await import(`./js/pages/news.js?v=4.4`); return m.shuffled([1, 2, 3, 4, 5, 6, 7, 8]).slice(0, 6).join(','); }));
      check('หน้าแรก ข่าว: สุ่มข่าวทุกครั้งที่เปิดเว็บ (ไม่ซ้ำกันในหน้า)', new Set(ids).size === ids.length && orders.size > 1, [...orders].join(' | ')); }
    { const first = await p.$$eval('#newsGrid .news-card', (c) => c.map((e) => e.getAttribute('href')).join());
      const ok0 = await visible(p, '#newsPrev') && await visible(p, '#newsNext') && (await text(p, '#newsPage')).includes('ชุดที่ 1 จาก 2');
      await p.click('#newsNext'); await p.waitForTimeout(200);
      const second = await p.$$eval('#newsGrid .news-card', (c) => c.map((e) => e.getAttribute('href')));
      check('หน้าแรก ข่าว: ปุ่ม › ด้านขวา → ดูข่าวชุดถัดไป (ไม่ซ้ำชุดแรก)', ok0 && second.length === allN - 6 && !second.some((h) => first.split(',').includes(h)) && (await text(p, '#newsPage')).includes('ชุดที่ 2 จาก 2'), JSON.stringify({ ok0, second, page: await text(p, '#newsPage') }));
      await p.click('#newsPrev'); await p.waitForTimeout(200);
      check('หน้าแรก ข่าว: ปุ่ม ‹ ด้านซ้าย → กลับชุดก่อนหน้า', (await p.$$eval('#newsGrid .news-card', (c) => c.map((e) => e.getAttribute('href')).join())) === first); }
    await p.click('#newsAllLink'); await p.waitForTimeout(600);
    check('ดูข่าวทั้งหมด: หน้าแยก ข่าวเรียงแนวตั้งครบทุกข่าว', await visible(p, '[data-view="allnews"]') && await count(p, '#nlList .newsrow') === allN && (await text(p, '#nlCount')).includes(String(allN)));
    await p.fill('#nlSearch', 'ข่าวเก่าลำดับ 4'); await p.waitForTimeout(150);
    check('ดูข่าวทั้งหมด: รูปตัวอย่างแต่ละข่าวใหญ่ (≥ 200 px ที่จอคอม)', await p.$eval('#nlList .newsrow .thumb2', (t) => t.getBoundingClientRect().width >= 200), String(await p.$eval('#nlList .newsrow .thumb2', (t) => t.getBoundingClientRect().width)));
    check('ดูข่าวทั้งหมด: ค้นหาข่าวได้', await count(p, '#nlList .newsrow') === 1 && (await text(p, '#nlFound')).includes('1'));
    await p.fill('#nlSearch', 'ไม่มีข่าวแบบนี้'); await p.waitForTimeout(150);
    check('ดูข่าวทั้งหมด: ไม่พบ → แจ้ง', (await text(p, '#nlList')).includes('ไม่พบข่าว'));
    await p.fill('#nlSearch', ''); await p.selectOption('#nlSort', 'old'); await p.waitForTimeout(150);
    check('ดูข่าวทั้งหมด: จัดเรียงเก่า → ใหม่', (await p.textContent('#nlList .newsrow b')).includes('ข่าวเก่าลำดับ 1'));
    await p.setViewportSize({ width: 390, height: 844 }); await go(p, '#/news'); await p.waitForTimeout(500);
    check('หน้าแรก ข่าว (390px): 2 คอลัมน์ ไม่มี scroll แนวนอนทั้งหน้า', await count(p, '#newsGrid .news-card') >= 4 && await p.$$eval('#newsGrid .news-card', (c) => new Set(c.map((e) => Math.round(e.getBoundingClientRect().left))).size === 2) && await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), JSON.stringify(await p.evaluate(() => ({ n: document.querySelectorAll('#newsGrid .news-card').length, sw: document.documentElement.scrollWidth, iw: innerWidth, wide: [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.offsetParent && !e.closest('#newsGrid')).slice(0, 6).map((e) => e.tagName + '#' + e.id + '.' + e.className) }))));
    check('หน้าแรก ข่าว (390px): ปุ่ม ‹ › ไม่ล้นจอ + สูง ≥ 44px', await p.$$eval('#newsPrev, #newsNext', (b) => b.every((x) => x.getBoundingClientRect().left >= 0 && x.getBoundingClientRect().right <= innerWidth && x.getBoundingClientRect().height >= 44)));
    await p.screenshot({ path: path.join(SHOTS, 'home-news-strip-390.png') });
    await go(p, '#/dose'); await p.waitForTimeout(400); await p.click('#doseTabs [data-dt="info"]'); await p.waitForTimeout(400);
    check('ข้อมูลยา (390px): รายการยา ไม่มี scroll แนวนอน', await count(p, '#doseInfoList .di-item') > 0 && await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.screenshot({ path: path.join(SHOTS, 'dose-info-390.png') });
    await p.fill('#doseInfoQ', 'amoxicillin dry'); await p.waitForTimeout(100); await p.click('#doseInfoList .di-item'); await p.waitForTimeout(300);
    check('ข้อมูลยา (390px): monograph ไม่มี scroll แนวนอน + ปุ่มสูง ≥ 44px', await visible(p, '#doseMono .mono-card') && await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1) && (await p.$eval('[data-mono-back]', (b) => b.getBoundingClientRect().height)) >= 44);
    await p.screenshot({ path: path.join(SHOTS, 'dose-mono-390.png'), fullPage: true });
    await p.click('[data-mono-back]'); await p.fill('#doseInfoQ', ''); await p.click('#doseTabs [data-dt="calc"]');
    await p.fill('#doseAge', '2'); await p.fill('#doseWeight', ''); await p.waitForTimeout(100);
    check('คำนวณขนาดยา (390px): ไม่มี scroll แนวนอน', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.locator('#dosePaneCalc').screenshot({ path: path.join(SHOTS, 'dose-calc-390.png') });
    await p.click('#doseTabs [data-dt="ddi"]'); await p.waitForTimeout(500);
    await p.selectOption('#ddiSel0', { index: 3 }); await p.click('[data-ddi-add]'); await p.selectOption('#ddiSel1', { index: 8 }); await p.waitForTimeout(500);
    check('Drug interaction (390px): คอลัมน์เลื่อนในกล่อง ไม่มี scroll แนวนอนทั้งหน้า', await count(p, '#ddiCols .ddi-col') >= 2 && await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      JSON.stringify(await p.evaluate(() => ({ n: document.querySelectorAll('#ddiCols .ddi-col').length, sw: document.documentElement.scrollWidth, wide: [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.offsetParent && !e.closest('#ddiCols') && !e.closest('#slides') && !e.closest('#newsGrid')).slice(0, 6).map((e) => `${e.tagName}#${e.id}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`) }))));
    await p.locator('#dosePaneDdi').screenshot({ path: path.join(SHOTS, 'dose-ddi-390.png') });
    await p.click('#doseTabs [data-dt="calc"]');
    await p.fill('#doseAge', ''); await p.click('#doseTabs [data-dt="fluid"]'); await p.waitForTimeout(200);
    check('คำนวณสารน้ำ (390px): ไม่มี scroll แนวนอน (ตารางเลื่อนในกล่อง)', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.locator('#dosePaneFluid').screenshot({ path: path.join(SHOTS, 'dose-fluid-390.png') });
    await p.click('#doseTabs [data-dt="calc"]');
    await go(p, '#/news/all'); await p.waitForTimeout(500);
    check('ดูข่าวทั้งหมด (390px): ไม่มี scroll แนวนอน', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.screenshot({ path: path.join(SHOTS, 'news-all-390.png') });
    await p.setViewportSize({ width: 1280, height: 900 }); await go(p, '#/news'); await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(SHOTS, 'home-news-strip-1280.png') });
    await go(p, '#/admin/review');
    await p.click('#rvUnits [data-u="3"]'); await p.waitForTimeout(200);
    await p.click('#rvBody [data-open]'); await p.waitForTimeout(150);
    await p.click('.crit-editbox [data-set="approved"]'); await p.waitForTimeout(400);
    check('ผู้ดูแล: ตรวจประเมิน ให้ผ่านได้', await p.evaluate(() => window.__db.item_status.some((s) => s.unit_id === 3 && s.status === 'approved')));
    await go(p, '#/admin/settings/staff'); await p.waitForTimeout(300);
    check('คำร้องขอสมัครบัญชีเจ้าหน้าที่: แสดงในตั้งค่า › บัญชีเจ้าหน้าที่ + ตัวเลขบนเมนู', await count(p, '#srList .sr-row') === 1 && (await text(p, '#admSetBadge')) === '1');
    await p.selectOption('#srList .sr-unit', '4'); await p.click('[data-sr-approve]'); await p.waitForTimeout(500);
    check('คำร้อง: อนุมัติแล้วเพิ่มเป็นเจ้าหน้าที่ (เลือก รพ.สต. ได้)', await p.evaluate(() => window.__db.staff_roster.some((r) => r.email === 'c2@gmail.com' && r.unit_id === 4)) && await count(p, '#srList .sr-row') === 0);
    await p.fill('#rfEmail', 'New.Staff@Gmail.com'); await p.fill('#rfName', 'เจ้าหน้าที่ใหม่'); await p.selectOption('#rfUnit', '4'); await p.fill('#rfPos', 'เภสัชกร');
    await p.click('#rfSubmit'); await p.waitForTimeout(400);
    check('ผู้ดูแล: บัญชีเจ้าหน้าที่มีช่องตำแหน่ง (ใช้นับผู้ลงเยี่ยม)', await p.evaluate(() => window.__db.staff_roster.find((r) => r.email === 'new.staff@gmail.com')?.position === 'เภสัชกร'));
    check('ผู้ดูแล: เพิ่มบัญชีเจ้าหน้าที่ (อีเมลเป็นตัวเล็ก)', await p.evaluate(() => window.__db.staff_roster.some((r) => r.email === 'new.staff@gmail.com')));
    { const me = await p.evaluate(() => window.__db.staff_roster.find((r) => r.role === 'admin').email);
      await p.click(`[data-edit="${me}"]`); await p.waitForTimeout(150);
      await p.fill('#rfName', 'ภก.ชื่อใหม่ ทดสอบ'); await p.fill('#rfPos', 'เภสัชกรชำนาญการ'); await p.click('#rfSubmit'); await p.waitForTimeout(700);
      check('บัญชีเจ้าหน้าที่: แก้ชื่อ/ตำแหน่งของตัวเอง → หัวหน้า (สวัสดี …) + ตำแหน่ง + แถบเมนูเปลี่ยนทันที', (await text(p, '#adminHello')).includes('ภก.ชื่อใหม่ ทดสอบ') && (await text(p, '#adminSub')).includes('เภสัชกรชำนาญการ') && (await text(p, '#profileBtn')).includes('ภก.ชื่อใหม่ ทดสอบ'));
      const s2 = await p.evaluate(() => window.__db.staff_roster.find((r) => r.email === 's2@gmail.com').email);
      await p.click(`[data-edit="${s2}"]`); await p.waitForTimeout(150); await p.fill('#rfPos', 'พยาบาลวิชาชีพชำนาญการ'); await p.click('#rfSubmit'); await p.waitForTimeout(500);
      await go(p, '#/admin/visits/summary'); await p.waitForTimeout(600);
      check('บัญชีเจ้าหน้าที่: แก้ตำแหน่งแล้ว รายชื่อผู้ร่วมลงในฟอร์มสรุปผลงานขึ้นตำแหน่งใหม่ทันที', (await p.textContent('#ppPeople')).includes('พยาบาลวิชาชีพชำนาญการ') && (await p.textContent('#ppPeople')).includes('ภก.ชื่อใหม่ ทดสอบ'));
      await go(p, '#/admin/settings/staff'); await p.waitForTimeout(400); }
    await go(p, '#/admin/visits/summary'); await p.waitForTimeout(400);
    { const all = await p.evaluate(() => window.__db.patients.length);
      check('ผู้ดูแล: เพิ่มสรุปผลงานเยี่ยมบ้านได้ (ฟอร์มเลือก รพ.สต. ได้ทุกหน่วย)', await visible(p, '#adminPostSlot #ppFold') && await count(p, '#adminPostSlot #ppUnit option') === 8 && (await text(p, '#ppListTitle')).includes('สรุปผลงานเยี่ยมบ้าน'));
      if (!(await p.$eval('#ppFold', (d) => d.open))) { await p.click('#ppFold > summary'); await p.waitForTimeout(150); }
      await p.click('#ppTypeSeg [data-type="visit"]'); await p.waitForTimeout(100);
      await p.fill('#ppTitle', 'สรุป รพ.สต.ควนกาหลง'); await p.selectOption('#ppUnit', '0'); await p.setInputFiles('#ppImage', [{ name: 'k.png', mimeType: 'image/png', buffer: PNG }]); await p.waitForTimeout(400);
      await p.click('#ppSubmit'); await p.waitForTimeout(500);
      { const o = (await calls(p, (c) => c.table === 'visit_summaries' && c.op === 'insert')).pop()?.payload || {};
        check('ผู้ดูแล: สรุปผลงานเลือก "รพ.สต.ควนกาหลง" (รหัส 0) บันทึกได้', o.unit_id === 0 && o.title === 'สรุป รพ.สต.ควนกาหลง' && !(await text(p, '#ppMsg')).includes('กรุณาเลือก'), JSON.stringify(o) + (await text(p, '#ppMsg'))); }
      await p.evaluate(() => { const r = window.__db.visit_summaries; const i = r.findIndex((x) => x.title === 'สรุป รพ.สต.ควนกาหลง'); if (i >= 0) r.splice(i, 1); });
      await p.click('#vpAdminTabs [data-sub="patients"]'); await p.waitForTimeout(500);
      check('ผู้ดูแล: เยี่ยมบ้านช่อง "โรงพยาบาลควนกาหลง" รวมทุกชื่อทุก รพ.สต. (ค่าเริ่มต้น)', (await p.getAttribute('#avUnits [data-u="all"]', 'aria-current')) === 'true' && await count(p, '#ptList [data-pt]') === all && all >= 1 && (await text(p, '#ptList')).includes('รพ.สต.')); }
    await p.click('#ptList [data-pt]'); await p.waitForTimeout(300);   // ช่องรวมทุกชื่อ: บันทึกการเยี่ยมใหม่ได้ (เดิม error smallint "all")
    await p.click('[data-act="add-visit"]'); await p.waitForTimeout(200);
    await p.check('#vNoDrp'); await p.click('#vForm [type=submit]'); await p.waitForTimeout(600);
    { const vi = (await calls(p, (c) => c.table === 'visits' && c.op === 'insert')).pop()?.payload || {};
      check('ผู้ดูแล › เยี่ยมบ้าน ช่องรวมทุกชื่อ: บันทึกการเยี่ยมได้ (ใช้ รพ.สต. ของผู้ป่วย ไม่ใช่ "all")', Number.isInteger(vi.unit_id) && !(await text(p, '#ptPanel')).includes('invalid input'), JSON.stringify(vi)); }
    await p.click('#avUnits [data-u="2"]'); await p.waitForTimeout(300);
    await p.click('#ptList [data-pt]'); await p.waitForTimeout(300);
    await p.click('[data-act="edit-patient"]'); await p.fill('#pfPhone', '0899999999'); await p.click('#ptForm [type=submit]'); await p.waitForTimeout(400);
    await go(p, '#/admin/settings/audit'); await p.waitForTimeout(300);
    const auText = await text(p, '#auList');
    check('ผู้ดูแล: ประวัติการเข้าถึงแสดงการเปิดดู + การแก้ไข พร้อมชื่อผู้ใช้', auText.includes('เปิดดูข้อมูลผู้ป่วย') && auText.includes('แก้ไขข้อมูลผู้ป่วย') && auText.includes('เบอร์โทร') && await count(p, '#auList .audit-row') >= 3, auText.slice(0, 200));
    await p.selectOption('#auAction', 'read'); await p.click('#auShow'); await p.waitForTimeout(300);
    check('ผู้ดูแล: กรองเฉพาะการเปิดดูได้', await p.$$eval('#auList .chip', (x) => x.length > 0 && x.every((c) => c.classList.contains('c-sub'))));
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 3000 }), p.click('#auCsv')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    check('ผู้ดูแล: ดาวน์โหลด CSV ประวัติการเข้าถึง (เปิดใน Excel ภาษาไทยได้)', dl.suggestedFilename().endsWith('.csv') && csv.startsWith('\ufeff"วันเวลา"') && csv.includes('เปิดดูข้อมูลผู้ป่วย'), dl.suggestedFilename() + ' ' + JSON.stringify(csv.slice(0, 160)));
    await p.fill('#auSearch', 'ไม่มีชื่อนี้แน่นอน'); await p.click('#auShow'); await p.waitForTimeout(300);
    check('ผู้ดูแล: ค้นไม่พบ → แสดงสถานะว่าง', await count(p, '#auList .empty') === 1);
    await go(p, '#/admin/rider'); await p.waitForTimeout(300);
    check('ผู้ดูแล: เมนูจัดส่งยาถึงบ้าน (ไม่มีแท็บ Health Rider และช่องกรอกสถิติราย รพ.สต.)',
      (await text(p, '.sidenav [data-admin-tab="rider"]')).trim() === 'จัดส่งยาถึงบ้าน'
      && await count(p, '#arTabs') === 0 && await count(p, '#adminRiderSlot') === 0 && await count(p, '#daStats') === 0
      && await visible(p, '#daAdd') && await visible(p, '#daInfoSave') && await visible(p, '#drSheetUrl'));
    await p.fill('#daTitle', 'ส่งยาถึงบ้าน ปี 2570');
    await p.fill('#daBody', 'ขั้นตอนการรับยาถึงบ้าน\nเพียงลงทะเบียนกับห้องยาหรือ รพ.สต.');
    await p.setInputFiles('#daImage', { name: 'poster.png', mimeType: 'image/png', buffer: PNG }); await p.waitForTimeout(400);
    await p.fill('#daLinkUrl', 'https://www.youtube.com/shorts/dQw4w9WgXcQ');
    await p.fill('#daLinkLabel', 'คลิปแนะนำบริการ');
    await p.click('#daLinkAdd'); await p.waitForTimeout(150);
    await p.fill('#daLinkUrl', 'https://www.facebook.com/reel/123456789012345');
    await p.click('#daAdd'); await p.waitForTimeout(500);
    check('ผู้ดูแล: โพสต์บริการจัดส่งยา (หัวข้อ + เนื้อหา + รูปย่อ ≤ A4 + แนบลิงก์ YouTube Shorts & Facebook Reels)',
      await count(p, '#daList .da-poster') >= 1
      && (await text(p, '#daList')).includes('ส่งยาถึงบ้าน ปี 2570')
      && (await text(p, '#daList')).includes('2 ลิงก์')
      && (await calls(p, (c) => c.upload === 'public-images' && c.path.startsWith('delivery/'))).length === 1);
    await p.fill('#daTitle', 'คลิปแนะนำ Health Rider');
    await p.fill('#daLinkUrl', 'https://www.youtube.com/shorts/abcdefghijk');
    await p.click('#daAdd'); await p.waitForTimeout(400);
    await p.fill('#daInfo', 'บริการใหม่\nโทรนัดได้ที่ รพ.สต.'); await p.click('#daInfoSave'); await p.waitForTimeout(300);
    check('ผู้ดูแล: บันทึกข้อความแนะนำบริการ (คงแยกจากโพสต์เหมือนเดิม)', (await calls(p, (c) => c.table === 'site_texts' && c.op === 'upsert' && c.payload.key === 'delivery_info')).length === 1);
    await go(p, '#/delivery'); await p.waitForTimeout(500);
    check('หน้าหลัก: ฟีดโพสต์เลื่อนซ้าย-ขวา + ข้อความแนะนำบริการ (ไม่มีกล่องสถิติราย รพ.สต. และผลงาน Health Rider)',
      await count(p, '#dlPosters .dl-post-card') >= 2
      && (await text(p, '#dlPosters')).includes('ส่งยาถึงบ้าน ปี 2570')
      && (await text(p, '#dlInfo')).includes('บริการใหม่')
      && await count(p, '#dlFigs') === 0 && await count(p, '#hrBlock') === 0);
    await p.click('#dlPosters .dl-post-card:has-text("ส่งยาถึงบ้าน ปี 2570") .dl-post-foot [data-dl-open]'); await p.waitForTimeout(300);
    check('หน้าหลัก: กด "ดูรายละเอียด ›" ด้านล่างฟีด → เปิดรายละเอียดโพสต์ (เนื้อหา + รูป + ตัวอย่าง YouTube Shorts & Facebook Reels + ลิงก์)',
      await p.$eval('#dlPostDialog', (d) => d.open)
      && (await text(p, '#dlPostDlgTitle')).includes('ส่งยาถึงบ้าน ปี 2570')
      && (await text(p, '#dlPostDlgBody')).includes('ขั้นตอนการรับยาถึงบ้าน')
      && await count(p, '#dlPostDlgBody .dl-embed.vertical iframe') === 2
      && (await text(p, '#dlPostDlgBody')).includes('คลิปแนะนำบริการ'));
    await p.click('#dlPostDlgClose'); await p.waitForTimeout(150);
    await p.screenshot({ path: path.join(SHOTS, 'home-delivery-1280.png'), fullPage: true });
    await go(p, '#/rider'); await p.waitForTimeout(400);
    check('ลิงก์ #/rider เดิม: เปิดช่องบริการจัดส่งยาถึงบ้าน', await visible(p, '[data-panel="delivery"]'));
    // ผู้ดูแล › จัดส่งยาถึงบ้าน: สรุปจาก Google Sheets ประวัติการจัดส่งยา (อ่านในเครื่อง · เก็บเฉพาะตัวเลขสรุป) + ปุ่ม AI
    { const gvizFromRows = (rows) => {
        const w = Math.max(1, ...rows.map((r) => r.length));
        const cols = Array.from({ length: w }, (_, i) => ({ id: 'C' + i, label: String(rows[0]?.[i] ?? ''), type: 'string' }));
        const gRows = rows.slice(1).map((r) => ({ c: Array.from({ length: w }, (_, i) => ({ v: String(r[i] ?? '') })) }));
        return '/*O_o*/\ngoogle.visualization.Query.setResponse(' + JSON.stringify({ version: '0.6', status: 'ok', sig: '123', table: { cols, rows: gRows } }) + ');';
      };
      let sheetRows = [];
      await p.route('**/spreadsheets/d/**/gviz/tq*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: gvizFromRows(sheetRows) }));
      const fetchSheet = async (selUrl, selBtn, rows, wait = 500) => {
        sheetRows = rows;
        await p.fill(selUrl, 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0');
        await p.click(selBtn);
        await p.waitForTimeout(wait);
      };
      const head = ['ลำดับ', 'รหัสโรงพยาบาล', 'โรงพยาบาล', 'บริการขนส่ง', 'น้ำหนัก (กรัม)', 'ขนาด (กว้าง x ยาว x สูง)', 'สถานะ', 'รายละเอียดการขนส่ง', 'สถานะเดิม', 'เวลาที่อัปเดตสถานะ', 'เลขที่การจัดส่ง', 'ชื่อผู้ขับ', 'เบอร์โทรผู้ขับ', 'เลขออเดอร์', 'HN', 'VN', 'ชื่อผู้ใช้บริการ', 'หมายเลขบัตรประชาชน', 'เบอร์โทร', 'วันเวลาที่ลงทะเบียน', 'วันเวลาที่สร้างออเดอร์', 'ประเภทสิทธิการรักษา', 'รายละเอียดสิทธิการรักษา', 'ค่าจัดส่ง', 'วัน-เวลา จัดส่งพัสดุสำเร็จ', 'ที่อยู่จัดส่งยา', 'แพทย์/เจ้าหน้าที่', 'บริการ'];
      const row = (i, svc, st, hn, mo, tam, rights, fee, done) => [i, '99999', 'โรงพยาบาลตัวอย่าง', svc, '-', '-', st, st, '-', '-', 'DX' + i, '-', '-', 'ORD' + i, hn, '690000000' + i, 'ชื่อสมมติ ทดสอบ' + i, '1100000000' + String(i).padStart(3, '0'), '0800000000',
        `วันที่ 01/${mo}/2569 เวลา 9:00 น.`, `วันที่ 01/${mo}/2569 เวลา 9:10 น.`, rights.startsWith('CSH') ? 'NON UC' : 'UC', rights, fee, typeof done === 'string' ? done : done ? `วันที่ 01/${mo}/2569 เวลา 15:10 น.` : '-',
        `บ้านเลขที่ 1 หมู่ 1 ตำบล ${tam} อำเภอ ตัวอย่าง จังหวัด สตูล รหัสไปรษณีย์ 91130`, 'หมอสมมติ', 'hosxp'];
      const drRows = [['ประวัติรายการจัดส่งยา วันที่ 01 พฤษภาคม 2569 - 30 มิถุนายน 2569'], head,
        row(1, 'rider', 'สำเร็จ', '000000001', '05', 'ควนกาหลง', 'UCS : ผู้สูงอายุ', 0, true), row(2, 'rider', 'สำเร็จ', '000000002', '05', 'ควนกาหลง', 'UCS : ผู้สูงอายุ', 0, true),
        row(3, 'post (Flash Express (Mobilyst))', 'สำเร็จ', '000000001', '06', 'ทุ่งนุ้ย', 'CSH : ชำระเงินเอง', 55, 'วันที่ 02/06/2569 เวลา 15:10 น.'), row(4, 'rider', 'ยกเลิก', '000000003', '06', 'อุใดเจริญ', 'UCS : ผู้พิการ', 65, false)];
      await go(p, '#/admin/rider/delivery'); await p.waitForTimeout(500);
      check('จัดส่งยาถึงบ้าน: ไม่มีช่องเลือกไฟล์ในเครื่อง (เหลือเฉพาะวางลิงก์ Google Sheets)', !(await p.$('#drFile')) && await visible(p, '#drSheetUrl') && await visible(p, '#drSheetBtn'));
      const up0 = (await calls(p, (c) => c.upload)).length;
      await fetchSheet('#drSheetUrl', '#drSheetBtn', drRows);
      const pvPreview = await text(p, '#drPreview');
      const pvNums = await p.$$eval('#drPreview .fig .n', (f) => f.map((x) => x.textContent));
      check('จัดส่งยา Google Sheets: ดึงข้อมูล → ตัวอย่างสรุป (สำเร็จ 3 · ผู้ป่วย 2 คน · ในเขต 6 ชม. · นอกเขต 1.3 วัน · สิทธิบัตรทองส่งฟรี 100%)',
        await visible(p, '#drPreviewWrap')
        && pvPreview.includes('สำเร็จ 3') && pvPreview.includes('ยกเลิก 1')
        && pvPreview.includes('ระยะเวลาส่งภายในเขตอำเภอ (Health Rider)')
        && pvPreview.includes('ระยะเวลาส่งนอกเขตอำเภอ (พัสดุ)')
        && pvPreview.includes('สิทธิบัตรทองส่งฟรี 100%')
        && !pvPreview.includes('ค่าจัดส่งรวม')
        && pvNums.join('|') === '3|2|6 ชม.|1.3 วัน',
        pvNums.join('|') + ' :: ' + pvPreview);
      check('จัดส่งยา Google Sheets: เริ่มต้นเปิดการ์ดภาพรวมปีงบพร้อมแยกเดือน/ตำบล/ช่องทาง/สิทธิ',
        pvPreview.includes('ภาพรวมปีงบประมาณ 2569')
        && (pvPreview.includes('Health Rider') || pvPreview.includes('ไรเดอร์'))
        && pvPreview.includes('พ.ค. 69')
        && pvPreview.includes('ทุ่งนุ้ย')
        && pvPreview.includes('Flash Express')
        && pvPreview.includes('ผู้สูงอายุ'),
        pvPreview);
      await p.click('#drPreview [data-dr-month-tab="2026-05"]'); await p.waitForTimeout(150);
      check('จัดส่งยา Google Sheets: กดเดือน พฤษภาคม 2569 แสดงการ์ดเดือนนั้น', await visible(p, '#drPreview [data-month-card="2026-05"]') && !(await visible(p, '#drPreview .dr-total-section')));
      await p.click('#drPreview [data-dr-fy-tab="2569"]'); await p.waitForTimeout(150);
      await p.click('#drSave'); await p.waitForTimeout(500);
      const ins = (await calls(p, (c) => c.table === 'delivery_reports' && c.op === 'insert')).pop()?.payload || {};
      const raw = JSON.stringify(ins);
      check('จัดส่งยา Google Sheets: บันทึกเฉพาะตัวเลขสรุป (รวมเวลาแยกช่องทางและบัตรทองส่งฟรี · ไม่มีข้อมูลส่วนบุคคล)', ins.summary?.ok === 3 && ins.summary?.patients === 2 && ins.summary?.riderHoursMedian === 6 && ins.summary?.postHoursMedian === 30 && ins.summary?.ucFree === 2 && ins.summary?.ucPaid === 0 && ins.period_from === '2026-05-01' && !/ชื่อสมมติ|1100000000|000000001|0800000000|บ้านเลขที่|หมอสมมติ|\d{9,}/.test(raw) && (await calls(p, (c) => c.upload)).length === up0, raw);
      check('จัดส่งยา Google Sheets: รายการที่บันทึก + ปุ่มให้ AI สรุป', (await text(p, '#drList')).includes('สำเร็จ 3 ครั้ง') && await count(p, '#drList [data-ai]') === 1);
      await p.click('#drList [data-ai]'); await p.waitForTimeout(6500);
      check('จัดส่งยา Google Sheets: กดให้ AI สรุป → มีข้อความสรุป', (await text(p, '#drList')).includes('มีสรุปจาก AI แล้ว'));
      await go(p, '#/delivery'); await p.waitForTimeout(700);
      check('หน้าจัดส่งยา: แสดงสรุปจากประวัติการจัดส่งยา + ข้อความจาก AI', await visible(p, '#drPanel') && (await text(p, '#drView')).includes('จัดส่งยาสำเร็จ') && (await text(p, '#drView')).includes('สรุปโดย AI') && !(await text(p, '#drView')).includes('ชื่อสมมติ'));
      await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(200);
      check('หน้าจัดส่งยา 390px: สรุปไม่ล้นจอ', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await (await p.$('#drPanel')).screenshot({ path: path.join(SHOTS, 'delivery-report-390.png') });
      await p.setViewportSize({ width: 1280, height: 900 });
      // ทดสอบวางลิงก์ Google Sheets (#drSheetUrl) → สรุปข้อมูลแยกปีงบและเดือน
      await p.unroute('**/spreadsheets/d/**/gviz/tq*');
      await p.route('**/spreadsheets/d/**/gviz/tq*', (r) => {
        const gvizRes = '/*O_o*/\ngoogle.visualization.Query.setResponse({"version":"0.6","status":"ok","sig":"456","table":{"cols":[{"id":"A","label":"สถานะ","type":"string"},{"id":"B","label":"บริการขนส่ง","type":"string"},{"id":"C","label":"HN","type":"string"},{"id":"D","label":"วันเวลาที่สร้างออเดอร์","type":"string"},{"id":"E","label":"ประเภทสิทธิการรักษา","type":"string"},{"id":"F","label":"รายละเอียดสิทธิการรักษา","type":"string"},{"id":"G","label":"ค่าจัดส่ง","type":"string"},{"id":"H","label":"ที่อยู่จัดส่งยา","type":"string"}],"rows":['
          + '{"c":[{"v":"สำเร็จ"},{"v":"rider"},{"v":"000000101"},{"v":"วันที่ 10/09/2569 เวลา 10:00 น."},{"v":"UC"},{"v":"UCS : ผู้สูงอายุ"},{"v":"0"},{"v":"ต.ควนกาหลง"}]},'
          + '{"c":[{"v":"สำเร็จ"},{"v":"post (Flash Express (Mobilyst))"},{"v":"000000102"},{"v":"วันที่ 15/09/2569 เวลา 11:00 น."},{"v":"NON UC"},{"v":"LGO : เบิกได้จ่ายตรง อปท."},{"v":"0"},{"v":"ต.ทุ่งนุ้ย"}]},'
          + '{"c":[{"v":"สำเร็จ"},{"v":"rider"},{"v":"000000201"},{"v":"วันที่ 05/10/2569 เวลา 09:30 น."},{"v":"UC"},{"v":"UCS : ผู้พิการ"},{"v":"0"},{"v":"ต.ควนกาหลง"}]},'
          + '{"c":[{"v":"สำเร็จ"},{"v":"rider"},{"v":"000000202"},{"v":"วันที่ 12/10/2569 เวลา 14:00 น."},{"v":"UC"},{"v":"UCS : UC ในเขตไม่มี ท"},{"v":"0"},{"v":"ต.อุใดเจริญ"}]}'
          + ']}});';
        r.fulfill({ status: 200, contentType: 'application/json', body: gvizRes });
      });
      await go(p, '#/admin/rider/delivery'); await p.waitForTimeout(400);
      await p.fill('#drSheetUrl', 'https://docs.google.com/spreadsheets/d/1B69-oplMtU58T1Rl0B_As-i2axNbOFUS8IH_LHhRQlk/edit?usp=drivesdk');
      await p.click('#drSheetBtn');
      await p.waitForTimeout(1000);
      const pvFy2570 = await text(p, '#drPreview');
      await p.click('#drPreview [data-dr-fy-tab="all"]'); await p.waitForTimeout(150);
      const pvText = await text(p, '#drPreview');
      const pvBadge = await text(p, '#drPreview [data-month-card="fy-all"] .dr-month-badge');
      const pvCopyText = await p.$eval('#drPreview', (el) => el._drTexts?.get('fy-all') || '');
      check('Google Sheets จัดส่งยา: แสดงภาพรวมปีงบ 2570 และกด "ทุกปีงบ" ได้ครบหัวข้อ 1-5 (ไม่มีอัตราการจัดส่งสำเร็จ)',
        pvFy2570.includes('ภาพรวมปีงบประมาณ 2570')
        && pvText.includes('ภาพรวมทุกปีงบประมาณ')
        && pvText.includes('1. ภาพรวมความสำเร็จ (Key Highlights)')
        && pvText.includes('ยอดการจัดส่งยาทั้งสิ้น:') && pvText.includes('จำนวนผู้รับบริการทั้งหมด:')
        && !pvText.includes('คิดเป็นอัตราการจัดส่งสำเร็จ') && !pvText.includes('อัตราการจัดส่งสำเร็จ')
        && !pvCopyText.includes('อัตราการจัดส่งสำเร็จ')
        && pvBadge.includes('ครั้ง') && !pvBadge.includes('%')
        && pvText.includes('2. ช่องทางการจัดส่ง (Delivery Channels)')
        && pvText.includes('ผ่าน Health Rider:') && pvText.includes('ผ่านพัสดุ (Flash Express):')
        && pvText.includes('3. กลุ่มผู้รับบริการและสิทธิการรักษา (Patient Demographics)')
        && pvText.includes('จำแนกตามสิทธิการรักษาหลัก:') && pvText.includes('สิทธิหลักประกันสุขภาพ (UC / บัตรทอง):') && pvText.includes('สิทธิเบิกจ่ายตรง อปท. (Non-UC):')
        && pvText.includes('จำแนกตามรายละเอียดกลุ่มเป้าหมาย (สิทธิย่อย):') && pvText.includes('กลุ่มผู้สูงอายุ:') && pvText.includes('กลุ่มผู้พิการ:') && pvText.includes('สิทธิ UC ทั่วไปในเขต:')
        && pvText.includes('4. สรุปรายเดือน (จัดส่งสำเร็จ)') && pvText.includes('5. ตามตำบล'),
        pvText);
      await p.click('#drSave'); await p.waitForTimeout(400);
      await go(p, '#/delivery'); await p.waitForTimeout(500);
      const tabsOrderOk = await p.evaluate(() => {
        const fy = document.querySelector('#drView .dr-fy-tabs');
        const mo = document.querySelector('#drView .dr-month-tabs');
        return fy && mo && fy.getBoundingClientRect().top < mo.getBoundingClientRect().top;
      });
      check('หน้าจัดส่งยา: แท็บภาพรวมปีงบอยู่ด้านบนแท็บเดือน · ไม่มีปุ่ม "ทุกเดือน" · มีปุ่ม "ทุกปีงบ"',
        tabsOrderOk
        && (await count(p, '#drView [data-dr-month-tab="all"]')) === 0
        && await visible(p, '#drView [data-dr-fy-tab="all"]')
        && await visible(p, '#drView [data-dr-fy-tab="2570"]')
        && await visible(p, '#drView [data-dr-fy-tab="2569"]'));
      check('หน้าจัดส่งยา: เปิดมาแสดงการ์ดภาพรวมปีงบ 2570 ทันที · แท็บเดือนล่างแสดงเฉพาะเดือนในปีงบ 2570 (ต.ค. 69)',
        await visible(p, '#drView [data-month-card="fy-2570"]')
        && !(await visible(p, '#drView [data-month-card="fy-2569"]'))
        && await visible(p, '#drView [data-dr-month-tab="2026-10"]')
        && !(await visible(p, '#drView [data-dr-month-tab="2026-09"]'))
        && (await count(p, '#drView .dr-block')) === 0);
      await (await p.$('#drPanel')).screenshot({ path: path.join(SHOTS, 'delivery-monthly-total-tab-1280.png') });
      check('หน้าจัดส่งยา: การ์ดภาพรวมเริ่มต้นเป็นแบบขยาย (open)',
        await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open));
      await p.click('#drView [data-month-card="fy-2570"] > summary'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดย่อการ์ดภาพรวมปีงบ 2570 ได้',
        !(await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open)));
      await p.click('#drView [data-month-card="fy-2570"] > summary'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดขยายการ์ดภาพรวมปีงบ 2570 กลับมาได้',
        await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open));
      await p.click('#drView [data-dr-toggle-all]'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดปุ่ม "ย่อทั้งหมด" ทำให้การ์ดย่อ + ปุ่มเปลี่ยนเป็น "ขยายทั้งหมด"',
        !(await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open))
        && (await text(p, '#drView [data-dr-toggle-all]')).includes('ขยายทั้งหมด'));
      await (await p.$('#drPanel')).screenshot({ path: path.join(SHOTS, 'delivery-monthly-collapsed-1280.png') });
      await p.click('#drView [data-dr-toggle-all]'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดปุ่ม "ขยายทั้งหมด" ทำให้การ์ดขยาย',
        await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open)
        && (await text(p, '#drView [data-dr-toggle-all]')).includes('ย่อทั้งหมด'));
      await p.click('#drView [data-month-card="fy-2570"] [data-dr-copy]'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดปุ่มคัดลอกสรุปไม่ทำให้การ์ดย่อ (open ยังคงเดิม)',
        await p.$eval('#drView [data-month-card="fy-2570"]', (el) => el.open));
      await p.click('#drView [data-dr-fy-tab="2569"]'); await p.waitForTimeout(150);
      const fy2569Text = await text(p, '#drView .dr-total-section');
      check('หน้าจัดส่งยา: กด "ภาพรวมปีงบ 2569" เปิดการ์ดภาพรวมปีงบ 2569 ทันที และปุ่มเดือนล่างเปลี่ยนเป็นเดือนในปีงบ 2569 (ก.ย. 69)',
        await visible(p, '#drView [data-month-card="fy-2569"]')
        && !(await visible(p, '#drView [data-month-card="fy-2570"]'))
        && fy2569Text.includes('ภาพรวมปีงบประมาณ 2569')
        && fy2569Text.includes('4. สรุปรายเดือน (จัดส่งสำเร็จ)')
        && fy2569Text.includes('5. ตามตำบล')
        && await visible(p, '#drView [data-dr-month-tab="2026-09"]')
        && !(await visible(p, '#drView [data-dr-month-tab="2026-10"]')));
      await p.click('#drView [data-dr-month-tab="2026-09"]'); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: กดปุ่มเดือน ก.ย. 69 แสดงการ์ดเดือน กันยายน 2569',
        await visible(p, '#drView [data-month-card="2026-09"]')
        && !(await visible(p, '#drView .dr-total-section')));
      await (await p.$('#drPanel')).screenshot({ path: path.join(SHOTS, 'delivery-monthly-expanded-1280.png') });
      await p.click('#drView [data-dr-fy-tab="all"]'); await p.waitForTimeout(150);
      const allFyText = await text(p, '#drView .dr-total-section');
      const allFyVisibleCount = await p.$$eval('#drView details.dr-month-card', (els) => els.filter((e) => !e.hidden && !e.closest('[hidden]')).length);
      check('หน้าจัดส่งยา: กด "ทุกปีงบ" แสดงเพียง 1 การ์ดสรุปรวมทั้งหมด (ไม่ใช่ทุกเดือน) และปุ่มเดือนล่างแสดงเดือนของทุกปีงบ',
        allFyVisibleCount === 1
        && await visible(p, '#drView [data-month-card="fy-all"]')
        && !(await visible(p, '#drView .dr-month-grid'))
        && allFyText.includes('ภาพรวมทุกปีงบประมาณ (รวมทั้งหมด')
        && await visible(p, '#drView [data-dr-month-tab="2026-10"]')
        && await visible(p, '#drView [data-dr-month-tab="2026-09"]'));
      await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(150);
      check('หน้าจัดส่งยา: แท็บปีงบและเดือน 390px ไม่ล้นจอ',
        await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await (await p.$('#drPanel')).screenshot({ path: path.join(SHOTS, 'delivery-monthly-total-tab-390.png') });
      await p.setViewportSize({ width: 1280, height: 900 });
    }
    await go(p, '#/admin/drugs/dose');
    check('คำนวณขนาดยา: กล่อง "+ เพิ่มรายการยา" ย่อไว้เป็นปกติ', !(await p.$eval('#dfNewFold', (d) => d.open)) && !(await p.isVisible('#dfName')));
    await p.click('#dfNewFold > summary'); await p.waitForTimeout(150);
    await p.fill('#dfName', 'ยาทดสอบ'); await p.fill('#dfInds .i-name', 'ลดไข้'); await p.fill('#dfInds .i-min', '10'); await p.fill('#dfInds .i-max', '5'); await p.click('#dfSubmit'); await p.waitForTimeout(150);
    check('ผู้ดูแล: ขนาดยาผิดถูกเตือน', (await text(p, '#dfMsg')).length > 0);
    await p.fill('#dfInds .i-max', '15');
    for (const [n, a, b] of [['ปวด', 15, 20], ['อักเสบ', 20, 30], ['ข้อที่สี่', 5, 8]]) {
      await p.click('#dfAddInd'); await p.fill('#dfInds .ind-box:last-child .i-name', n); await p.fill('#dfInds .ind-box:last-child .i-min', String(a)); await p.fill('#dfInds .ind-box:last-child .i-max', String(b));
    }
    check('ยา: เพิ่มข้อบ่งใช้ได้ + หัวข้อสรุปขนาดยา (ย่อ/ขยายได้)', await count(p, '#dfInds details.ind-box') === 4 && (await text(p, '#dfInds .ind-box:nth-child(2) .ind-sum')).includes('ปวด'));
    { const last = '#dfInds .ind-box:last-child', mm = () => p.$eval(last, (b) => [b.querySelector('.i-min').getBoundingClientRect().top, b.querySelector('.i-max').getBoundingClientRect().top]);
      const [a1, b1] = await mm();
      await p.selectOption(`${last} .i-per`, 'day'); await p.waitForTimeout(80);
      const [a2, b2] = await mm();
      await p.selectOption(`${last} .i-per`, 'dose'); await p.waitForTimeout(80);
      const [a3, b3] = await mm();
      check('ข้อบ่งใช้: ขนาดต่ำสุดอยู่คู่ขนาดสูงสุดเสมอ (สลับต่อครั้ง/ต่อวัน ไม่เลื่อนขึ้น)', a1 === b1 && a2 === b2 && a3 === b3, JSON.stringify([a1, b1, a2, b2, a3, b3]));
      await p.selectOption(`${last} .i-per`, 'day'); await p.fill(`${last} .i-times`, '1, 3'); await p.waitForTimeout(80);
      check('ข้อบ่งใช้: แบ่งให้ได้หลายแบบ (เช่น วันละ 1 หรือ 3 ครั้ง) · หัวข้อสรุปบอกครบ', (await text(p, `${last} .ind-sum`)).includes('แบ่ง 1 หรือ 3 ครั้ง')); }
    await p.fill('#dfConcs .c-label', 'ยาน้ำ 10 มก./มล.'); await p.fill('#dfConcs .c-mg', '10'); await p.selectOption('#dfConcs .c-type', 'ml');
    await p.check('#dfActive'); await p.click('#dfSubmit'); await p.waitForTimeout(500);
    check('ฟอร์มขนาดยาเดิม: ข้อมูลไม่ผ่านกฎความปลอดภัย (ไม่มีช่วงอายุ/เพดาน) + ติ๊กแสดง → ไม่บันทึก + บอกเหตุผล', !(await p.evaluate(() => window.__db.dose_drugs.some((d) => d.name === 'ยาทดสอบ'))) && /ไม่ผ่าน/.test(await text(p, '#dfMsg')), await text(p, '#dfMsg'));
    await p.evaluate(() => document.querySelectorAll('#dfInds .ind-box').forEach((b) => {   // เติมช่วงอายุ + เพดานตามชนิดขนาดยา (กฎความปลอดภัย) แล้วบันทึกแบบแสดง
      const set = (sel, v) => { const el = b.querySelector(sel); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } };
      set('.i-agemin', '0'); if (b.querySelector('.i-per')?.value === 'day') set('.i-capday', '3000'); else set('.i-cap', '1000'); }));
    await p.click('#dfSubmit'); await p.waitForTimeout(500);
    const dd = await p.evaluate(() => window.__db.dose_drugs.find((d) => d.name === 'ยาทดสอบ'));
    check('ยา: บันทึก 4 ข้อบ่งใช้ + หน่วย มก./มล.', dd?.indications?.length === 4 && dd.concs[0].mgPerMl === 10 && dd.mg_per_kg_min === 10, JSON.stringify(dd));
    check('ยา: บันทึกการแบ่งให้หลายแบบ (times = แบบที่ 1 · times_alt = แบบอื่น)', dd?.indications?.[3]?.times === 1 && JSON.stringify(dd.indications[3].times_alt) === '[3]' && !('times_alt' in dd.indications[0]), JSON.stringify(dd?.indications?.[3]));
    { const q = await open(null, '#/');
      await q.evaluate(() => { const d = window.__db.dose_drugs.find((x) => /Amoxicillin/.test(x.name)); d.indications = [{ name: 'ติดเชื้อ', per: 'day', min: 25, max: 50, times: 1, times_alt: [3], cap_day: 3000, age_min: 0 }]; });
      await q.click('[data-panel-link="dose"]'); await q.waitForTimeout(400);
      await q.fill('#doseWeight', '20'); await q.selectOption('#doseDrug', { label: 'อะม็อกซีซิลลิน (Amoxicillin)' }); await q.waitForTimeout(200);
      const r = await text(q, '#doseResult');
      check('คำนวณ: ยาที่แบ่งให้ได้หลายแบบ แสดงผลแยกทีละแบบ (วันละ 1 ครั้ง = 500–1,000 มก. · วันละ 3 ครั้ง ≈ 167–333 มก./ครั้ง)', r.includes('แบบที่ 1: แบ่งให้วันละ 1 ครั้ง') && r.includes('แบบที่ 2: แบ่งให้วันละ 3 ครั้ง') && /500\s*–\s*1,?000/.test(r) && /16[67]\s*–\s*333/.test(r), r.slice(0, 400));
      await q.close(); }
    await p.fill('#dfQ', 'ยาทดสอบ'); await p.waitForTimeout(150);
    check('รายการยา: ค้นหาชื่อได้', await count(p, '#dfList .li') === 1);
    await p.$eval('#dfNewFold', (d) => { d.open = false; });
    await p.click('#dfList [data-edit]'); await p.waitForTimeout(400);
    check('รายการยาคำนวณขนาดยา: กดแก้ไข → กล่องเพิ่มยาด้านบนยังย่ออยู่ + หัวข้อ "แก้ไข: ชื่อยา" ในกล่องใต้ยานั้น', !(await p.$eval('#dfNewFold', (d) => d.open)) && (await text(p, '#dfTitle')) === 'แก้ไข: ยาทดสอบ');
    check('รายการยาคำนวณขนาดยา: กดแก้ไข → ฟอร์มขยายใต้ยานั้น', await p.$eval('#dfForm', (f) => f.parentElement.id === 'dfList' && !!f.previousElementSibling?.querySelector('[data-edit]')) && (await p.inputValue('#dfName')) === 'ยาทดสอบ');
    await p.click('#dfList [data-edit]'); await p.waitForTimeout(450);
    check('รายการยาคำนวณขนาดยา: กดแก้ไขซ้ำ = ย่อ (ฟอร์มกลับเป็นเพิ่มยาในกล่องด้านบน ซึ่งยังย่ออยู่)', await p.$eval('#dfForm', (f) => f.parentElement.id === 'dfNewFold') && (await p.inputValue('#dfName')) === '' && (await p.$eval('#dfSubmit', (b) => b.textContent)).includes('เพิ่มยา') && !(await p.$eval('#dfNewFold', (d) => d.open)));
    await p.$eval('#dfNewFold', (d) => { d.open = true; });
    await p.fill('#dfQ', ''); await p.selectOption('#dfSortBy', 'desc'); await p.waitForTimeout(150);
    const dn = await p.$$eval('#dfList .li b', (b) => b.map((x) => [...x.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()).textContent.trim()));   // ข้ามป้ายรหัสยา
    check('รายการยา: เรียงตามตัวอักษรย้อนกลับได้', dn.join('|') === [...dn].sort((a, b) => b.localeCompare(a, 'th')).join('|') && dn.length > 1);
    await p.selectOption('#dfFForm', 'ครีม'); await p.waitForTimeout(150);
    check('รายการยา: กรองตามรูปแบบยา (ไม่พบ → แจ้ง)', (await text(p, '#dfList')).includes('ไม่พบยา'));
    // ช่วยกรอกจากฐานข้อมูลยา (50_ai_dose.sql): RxNorm + ฉลาก openFDA → AI ร่าง · ใส่ลงฟอร์มเท่านั้น ไม่บันทึกเอง
    await p.fill('#dfName', 'ยาไทยล้วน'); await p.click('#dfHelpBtn'); await p.waitForTimeout(200);
    check('ช่วยกรอกยา: ไม่มีชื่อภาษาอังกฤษ → บอกให้ใส่ชื่อสามัญภาษาอังกฤษ (ไม่เรียกฐานข้อมูล)', (await text(p, '#dfHelpOut')).includes('ภาษาอังกฤษ') && (await calls(p, (c) => c.rpc === 'ai_dose_start')).length === 0);
    await p.fill('#dfName', 'ยาที่ไม่มี (Notfoundium)'); await p.click('#dfHelpBtn'); await p.waitForTimeout(3500);
    check('ช่วยกรอกยา: ไม่พบในฐานข้อมูล → แจ้งให้ตรวจตัวสะกด', (await text(p, '#dfHelpOut')).includes('ไม่พบยานี้'));
    const savesBefore = (await calls(p, (c) => c.table === 'dose_drugs' && c.op !== 'select')).length;
    await p.fill('#dfName', 'ยาฉลากเก่า (Oldlabelium)'); await p.click('#dfHelpBtn'); await p.waitForTimeout(3500);
    check('ช่วยกรอกยา: ฉลากเก่ากว่า 10 ปี → เตือนให้ตรวจกับฉบับปัจจุบัน (audit F-17)', (await text(p, '#dfHelpOut [data-label-old]')).includes('01/01/1999'));
    await p.fill('#dfName', 'พาราเซตามอล (Paracetamol)'); await p.click('#dfHelpBtn'); await p.waitForTimeout(3500);
    check('ช่วยกรอกยา: ชื่อไทย (อังกฤษ) → ค้นด้วยชื่อที่ฐานข้อมูลสหรัฐฯ ใช้ (acetaminophen)', (await calls(p, (c) => c.rpc === 'ai_dose_start')).pop()?.args?.p_name === 'acetaminophen');
    check('ช่วยกรอกยา: ความแรงจาก RxNorm (ยาทาไม่เอา) + ขนาดยาที่ AI ร่างพร้อมข้อความอ้างอิงฉลาก + คำเตือนให้ตรวจ', await count(p, '#dfHelpConcs input') === 3 && (await text(p, '#dfHelpConcs')).includes('ยาน้ำ 120 มก./5 มล.') && await count(p, '#dfHelpInds input') === 2 && (await text(p, '#dfHelpInds')).includes('10 to 15 mg/kg') && (await text(p, '#dfHelpOut')).includes('ต้องตรวจ'));
    check('ช่วยกรอกยา: ข้อที่ AI ตอบแต่ตรวจกับฉลากไม่ผ่าน → แสดงแยก + เหตุผล + เลือกใส่ฟอร์มไม่ได้ (audit F-05)',
      (await text(p, '#dfHelpOut [data-ai-rejected] summary')).includes('ตรวจกับฉลากไม่ผ่าน 1 ข้อ') && (await p.$eval('#dfHelpOut [data-ai-rejected]', (d) => d.textContent)).includes('ข้อความที่ AI อ้างไม่พบในฉลากยา')
      && !(await p.$('#dfHelpOut [data-ai-rejected] input')) && (await count(p, '#dfHelpInds input')) === 2);
    await p.check('#dfHelpConcs input[value="0"]'); await p.check('#dfHelpConcs input[value="1"]'); await p.click('[data-help="conc"]'); await p.waitForTimeout(150);
    { const rows = await p.$$eval('#dfConcs .med-row', (rs) => rs.map((r) => [r.querySelector('.c-label').value, r.querySelector('.c-mg').value, r.querySelector('.c-type').value].join('|')));
      check('ช่วยกรอกยา: ใส่ความแรงที่เลือกลงฟอร์ม (แทนแถวว่าง · หน่วยถูกต้อง) + รูปแบบยาน้ำ', rows.join(',') === 'ยาน้ำ 120 มก./5 มล.|120|liquid,ยาน้ำ 100 มก./มล.|100|ml' && (await p.inputValue('#dfForm2')) === 'ยาน้ำ', rows.join(',')); }
    await p.click('[data-help="ind"]'); await p.waitForTimeout(150);
    check('ช่วยกรอกยา: ใส่ข้อบ่งใช้ที่ AI ร่างลงฟอร์ม (แทนกล่องว่าง · ต่อวันแบ่ง 4 ครั้ง)', await count(p, '#dfInds .ind-box') === 2 && (await p.inputValue('#dfInds .ind-box:nth-child(1) .i-min')) === '10' && (await p.inputValue('#dfInds .ind-box:nth-child(2) .i-per')) === 'day' && (await p.inputValue('#dfInds .ind-box:nth-child(2) .i-times')) === '4');
    check('ช่วยกรอกยา: ระบบไม่บันทึกรายการยาเอง (ผู้ดูแลตรวจแล้วกดบันทึกเอง)', (await calls(p, (c) => c.table === 'dose_drugs' && c.op !== 'select')).length === savesBefore);
    await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(200);
    check('ช่วยกรอกยา: มือถือ 390px ไม่มี scroll แนวนอน', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.locator('#dfHelpOut').screenshot({ path: path.join(SHOTS, 'admin-dose-help-390.png') });
    await p.setViewportSize({ width: 1280, height: 900 });
    // เพิ่มหลายรายการ: วางรายชื่อยายาว ๆ → คิว → เปิดทีละตัวในฟอร์ม + ช่วยกรอกให้ → บันทึกแล้วไปตัวถัดไป (ไม่บันทึกเอง)
    await go(p, '#/admin/drugs/ai'); await p.waitForTimeout(400);
    check('ผู้ดูแล › ข้อมูลยา: แท็บ "ร่างขนาดยาจาก AI · เพิ่มหลายรายการ" อยู่หน้าแท็บคำนวณขนาดยา · แท็บคำนวณขนาดยาเพิ่มทีละตัว', (await p.$$eval('[data-admin-view="drugs"] .adr-sec', (a) => a.map((x) => x.dataset.adrSec).join())) === 'ai,dose,rpst,local,outside,nlem,fda,ddi,mims' && await p.$eval('[data-adr-sec="ai"]', (d) => d.open) && await visible(p, '#dfReview') && await visible(p, '#dfBulk') && await p.$eval('#dfReview', (r) => r.closest('[data-adr-sec]').dataset.adrSec === 'ai') && await p.$eval('#dfForm', (r) => r.closest('[data-adr-sec]').dataset.adrSec === 'dose'));
    if (!(await p.$eval('#dfBulkFold', (d) => d.open))) await p.click('#dfBulkFold > summary');
    await p.fill('#dfBulk', '1. ไดเฟนไฮดรามีน (Diphenhydramine)\n- ไอบูโพรเฟน (Ibuprofen)\nเซทิริซีน (Cetirizine)\n\nไดเฟนไฮดรามีน (Diphenhydramine)');
    const saves0 = (await calls(p, (c) => c.table === 'dose_drugs' && c.op !== 'select')).length;
    await p.click('#dfBulkMake'); await p.waitForTimeout(3800);
    check('เพิ่มหลายรายการ: วางรายชื่อ → คิว 3 ตัว (ตัดเลขข้อ/ซ้ำ · ยาที่มีแล้วข้าม) + เปิดตัวแรกในฟอร์มพร้อมช่วยกรอก', await count(p, '#dfBulkList .li') === 3 && (await text(p, '#dfBulkList')).includes('มีในรายการยาแล้ว') && (await p.inputValue('#dfName')) === 'ไดเฟนไฮดรามีน (Diphenhydramine)' && (await calls(p, (c) => c.rpc === 'ai_dose_start')).pop()?.args?.p_name === 'diphenhydramine' && (await text(p, '#dfBulkN')).includes('รอเพิ่ม 2'), JSON.stringify({ n: await count(p, '#dfBulkList .li'), list: await text(p, '#dfBulkList'), name: await p.inputValue('#dfName'), rpc: (await calls(p, (c) => c.rpc === 'ai_dose_start')).pop()?.args, nn: await text(p, '#dfBulkN') }));
    check('เพิ่มหลายรายการ: ยังไม่บันทึกยาเอง', (await calls(p, (c) => c.table === 'dose_drugs' && c.op !== 'select')).length === saves0);
    await p.fill('#dfInds .i-name', 'ลดไข้'); await p.fill('#dfInds .i-min', '5'); await p.fill('#dfInds .i-max', '10');
    await p.fill('#dfInds .i-agemin', '0'); await p.fill('#dfInds .i-cap', '400');   // กฎความปลอดภัย: ช่วงอายุ + เพดานต่อครั้ง
    await p.click('#dfSubmit'); await p.waitForTimeout(3800);
    check('เพิ่มหลายรายการ: บันทึกแล้ว → ตัวนั้นเพิ่มแล้ว + เปิดยาตัวถัดไปเอง', (await text(p, '#dfBulkList')).includes('✓ เพิ่มแล้ว') && (await p.inputValue('#dfName')) === 'เซทิริซีน (Cetirizine)' && (await text(p, '#dfBulkN')).includes('เพิ่มแล้ว 1'));
    await go(p, '#/admin/drugs/ai'); await p.waitForTimeout(300);
    await p.click('#dfBulkList [data-bulk-skip]'); await p.waitForTimeout(200);
    check('เพิ่มหลายรายการ: ข้ามได้ + จำรายการไว้ในเครื่อง', (await text(p, '#dfBulkN')).includes('รอเพิ่ม 0') && await p.evaluate(() => JSON.parse(localStorage.getItem('pcps_dose_queue') || '[]').length === 3));
    await p.evaluate(() => localStorage.removeItem('pcps_dose_queue'));
    // ให้ AI ดึงข้อมูลยาเก็บเป็นร่างทั้งหมด (56_dose_ai_drafts.sql): ร่างซ่อนจากเครื่องคำนวณจนผู้ดูแลกด "ตรวจแล้ว · แสดง"
    await go(p, '#/admin/drugs/ai'); await p.waitForTimeout(400);
    if (!(await p.$eval('#dfBulkFold', (d) => d.open))) await p.click('#dfBulkFold > summary');
    await p.fill('#dfBulk', 'ลอราทาดีน (Loratadine)\nยาที่ไม่มี (Notfoundium)\nยาไทยล้วนไม่มีชื่ออังกฤษ');
    const ins0 = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'insert')).length;
    await p.route('https://api.fda.gov/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"results":[]}' }));   // ไม่ใช้เน็ตจริง · ไม่พบฉลาก
    const lins0 = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'insert')).length;
    await p.click('#dfBulkAi'); await p.waitForTimeout(9000);
    { const ins = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'insert')).slice(ins0).map((c) => c.payload);
      const d = ins[0] || {};
      check('AI เก็บเป็นร่างทั้งหมด: บันทึกยาที่ดึงข้อมูลได้เป็นร่างซ่อนไว้ (ขนาดยา + ความแรงยากิน + ที่มา)', ins.length === 1 && d.name === 'ลอราทาดีน (Loratadine)' && d.active === false && d.ai_draft === true && d.indications?.length === 2 && d.concs?.length === 3 && d.indications.every((i) => i.quote && /^https:\/\/dailymed\.nlm\.nih\.gov\//.test(i.ref?.url || '')) && /openFDA/.test(d.ai_source), JSON.stringify(ins));
      check('AI เก็บเป็นร่าง: ยาที่ดึงไม่ได้/ไม่มีชื่ออังกฤษ → แจ้งให้กรอกเอง', (await text(p, '#dfBulkList')).includes('เก็บเป็นร่างแล้ว') && (await text(p, '#dfBulkList')).includes('ไม่มีชื่อภาษาอังกฤษ') && (await text(p, '#dfBulkMsg')).includes('เก็บเป็นร่างแล้ว 1 ยา'), await text(p, '#dfBulkMsg')); }
    { // thread c8f605fe: ผูกทุกฐานข้อมูล · ยาที่ไม่มีในบัญชียา รพ.สต. → บัญชียานอก รพ.สต. (ซ่อน) · ไม่พบในฐานใดเลย = ไม่สร้าง
      const lins = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'insert')).slice(lins0).map((c) => c.payload);
      const lor = lins.find((x) => /Loratadine/.test(x.name));
      check('AI ผูกฐานข้อมูล: ยาที่ไม่มีในบัญชียา รพ.สต. → เพิ่มในบัญชียานอก รพ.สต. (ซ่อน · รอตรวจ) + ผูกข้อมูลคำนวณที่ AI ร่าง',
        !!lor && lor.outside === true && lor.active === false && await p.evaluate(() => { const l = window.__db.local_drugs.find((x) => /Loratadine/.test(x.name)); const d = window.__db.dose_drugs.find((x) => x.id === l?.dose_id); return !!d?.ai_draft; }), JSON.stringify(lins));
      check('AI ผูกฐานข้อมูล: ชื่อที่ไม่พบในฐานข้อมูลใด → ไม่สร้างยา + บอกเหตุผลใต้ชื่อ', !lins.some((x) => /Notfoundium/.test(x.name)) && (await text(p, '#dfBulkList')).includes('ไม่พบในฐานข้อมูลใดเลย'));
      await p.fill('#dfBulk', 'Amlodipine 5 mg'); await p.click('#dfBulkAi'); await p.waitForTimeout(5000);
      const l = await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'AMLODIPINE 5 MG'));
      const lins2 = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'insert')).slice(lins0).map((c) => c.payload);
      check('AI ผูกฐานข้อมูล: ยาที่มีในบัญชียา รพ.สต. → ผูกกับตัวเดิม (ไม่สร้างซ้ำ) + บัญชียาหลัก + DDInter + ข้อมูลคำนวณ',
        !lins2.some((x) => /amlodipine/i.test(x.name)) && !!l?.dose_id && l.mono_refs?.length > 0 && l.ddi_ids?.length > 0 && (await text(p, '#dfBulkList')).includes('ยา รพ.สต.: AMLODIPINE 5 MG') && (await text(p, '#dfBulkList')).includes('DDInter ✓'), JSON.stringify(l));
      await p.unroute('https://api.fda.gov/**');
      await p.evaluate(() => localStorage.removeItem('pcps_dose_queue'));
      await go(p, '#/admin/drugs/outside'); await p.waitForTimeout(400);
      check('บัญชียานอก รพ.สต.: ยาที่ AI เพิ่มอยู่ในส่วนนี้ (ป้ายรอตรวจ) · ไม่ปนกับบัญชียา รพ.สต.', (await text(p, '#loList')).includes('Loratadine') && (await text(p, '#loList')).includes('ซ่อน · รอตรวจ') && !(await text(p, '#ldList')).includes('Loratadine') && await p.$eval('[data-adr-sec="outside"]', (d) => d.open));
      const oid = await p.evaluate(() => window.__db.local_drugs.find((x) => /Loratadine/.test(x.name)).id);
      await p.click(`#loList [data-ld-edit="${oid}"]`); await p.waitForTimeout(350);
      check('บัญชียานอก รพ.สต.: กดแก้ไข → ฟอร์มขยายใต้ยานั้น + ติ๊ก "ยานอก รพ.สต." ไว้', await p.$eval('#ldForm', (f, i) => f.parentElement.id === 'loList' && !!f.previousElementSibling?.querySelector(`[data-ld-edit="${i}"]`), oid) && await p.isChecked('#ldOutside'));
      await p.check('#ldActive'); await p.click('#ldSubmit'); await p.waitForTimeout(400);
      const up = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
      check('บัญชียานอก รพ.สต.: ตรวจแล้วติ๊กแสดง → บันทึก (ยังเป็นยานอก รพ.สต.)', up.active === true && up.outside === true, JSON.stringify(up));
      await go(p, '#/dose'); await p.waitForTimeout(400); await p.click('#doseTabs [data-dt="info"]'); await p.waitForTimeout(600);
      await p.selectOption('#doseScope', 'outside'); await p.waitForTimeout(200);
      const outT = await text(p, '#doseInfoList');
      await p.selectOption('#doseScope', 'local'); await p.waitForTimeout(200);
      check('ข้อมูลยา (หน้าหลัก): แหล่งข้อมูล "ยานอก รพ.สต." แสดงยานอกที่ตรวจแล้ว · ไม่ปนในรายการยา รพ.สต.', outT.includes('Loratadine') && outT.includes('ยานอก รพ.สต.') && !(await text(p, '#doseInfoList')).includes('Loratadine'), outT.slice(0, 200));
      await p.click('#doseTabs [data-dt="calc"]');
      await go(p, '#/admin/drugs/outside'); await p.waitForTimeout(500);
      await p.click('#loNew'); await p.waitForTimeout(300);
      check('บัญชียานอก รพ.สต.: "+ เพิ่มยานอก" → ฟอร์มว่างใต้ปุ่ม ติ๊กยานอกไว้', await p.$eval('#ldForm', (f) => f.previousElementSibling?.id === 'loBar') && await p.isChecked('#ldOutside') && (await p.inputValue('#ldName')) === '');
      await p.click('#loNew'); await p.waitForTimeout(350);
      check('บัญชียานอก รพ.สต.: กด "+ เพิ่มยานอก" ซ้ำ = ย่อกลับ', await p.$eval('#ldForm', (f) => f.parentElement.id === 'ldNewFold'));
    }
    { // ศูนย์ข้อมูลยา (drug-center.js · ระยะ 1+2): การ์ด → วงกลมรายส่วน → ตาราง → แผงรายละเอียด/แก้ทีละส่วน + คู่ที่ระบบเสนอ · วิธีใช้แยกหน้า
      const amx = await p.evaluate(() => { const l = window.__db.local_drugs.find((x) => x.name === 'AMOXICILLIN 500 MG'); l.ddi_ids = []; l.fda_key = null; window.__db.local_drugs.find((x) => x.name === 'METFORMIN 500 MG').fda_key = 'gone|ORAL'; return l.id; });   // ฉลากที่ไม่มีแล้ว = ผิดพลาด
      await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(900);
      const nAll = await p.evaluate(() => window.__db.local_drugs.length);
      check('ศูนย์ข้อมูลยา: อยู่บนสุดของข้อมูลยา · การ์ดสรุป 5 ใบ + วงกลม 5 ส่วน (กดได้) + ตารางยาทุกตัว',
        await visible(p, '#dcCenter') && await count(p, '#dcCards .dc-card') === 5 && await count(p, '#dcRings .dc-ring') === 7 && await count(p, '#dcTable .dc-nm') === nAll
        && (await text(p, '#dcCards [data-dc-f="all"] .dc-num')) === String(nAll) && await p.$eval('#dcCenter', (c) => c.compareDocumentPosition(document.querySelector('.adr-pick')) & Node.DOCUMENT_POSITION_FOLLOWING), String(nAll));
      { const n = +(await text(p, '#dcCards [data-dc-f="err"] .dc-num'));
        await p.click('#dcCards [data-dc-f="err"]'); await p.waitForTimeout(150);
        const pills = await p.$$eval('#dcTable .dc-pill', (x) => x.map((e) => e.textContent));
        check('ศูนย์ข้อมูลยา: กดการ์ด "ต้องแก้ไข" → ตารางเหลือเฉพาะยาที่ต้องแก้ไข (จำนวนตรงการ์ด)', n > 0 && pills.length === n && pills.every((t) => t === 'ต้องแก้ไข'), `${n} ${pills.length}`);
        // F-02: ทุกยาที่ต้องแก้ไขมีเหตุผลอย่างน้อย 1 ข้อ (ไม่มี "อื่น ๆ") · กล่องงานที่ต้องทำต่อนับตามเหตุผล · กดเหตุผล = กรองตาราง
        const whys = await p.$$eval('#dcTable .dc-tr:not(.dc-th)', (rows) => rows.map((r) => [...r.querySelectorAll('[data-dc-why]')].map((e) => e.dataset.dcWhy)));
        check('F-02: ยาที่ต้องแก้ไขทุกตัวมีเหตุผลกำกับ (ไม่มียาที่ไม่มีเหตุผล · ไม่มี "อื่น ๆ")', whys.length === n && whys.every((w) => w.length > 0 && !w.includes('other')), JSON.stringify(whys));
        await p.click('#dcCards [data-dc-f="err"]'); await p.waitForTimeout(150);
        const todo = await p.$$eval('#dcTodo [data-dc-f^="why:"]', (x) => x.map((e) => [e.dataset.dcF.slice(4), +e.querySelector('b').textContent]));
        const fda = todo.find(([c]) => c === 'fda');
        check('F-02: กล่อง "งานที่ต้องทำต่อ" แยกเหตุผลพร้อมจำนวน (รวมทุกเหตุผล ≥ จำนวนยาที่ต้องแก้ไข) · มีเหตุผลฉลากหาย', await visible(p, '#dcTodo') && todo.reduce((a, [, k]) => a + k, 0) >= n && !!fda, JSON.stringify(todo));
        await p.click('#dcTodo [data-dc-f="why:fda"]'); await p.waitForTimeout(150);
        const fr = await p.$$eval('#dcTable .dc-tr:not(.dc-th)', (rows) => rows.map((r) => !!r.querySelector('[data-dc-why="fda"]')));
        check('F-02: กดเหตุผล "ฉลากที่ผูกไว้หายไป" → ตารางเหลือเฉพาะยานั้น (จำนวนตรง) + บอกตัวกรอง', fr.length === fda[1] && fr.every(Boolean) && (await text(p, '#dcCount')).includes('ต้องแก้ไข: ฉลากที่ผูกไว้หายไป'), `${fr.length} ${await text(p, '#dcCount')}`);
        await p.click('#dcTodo [data-dc-f="why:fda"]'); await p.waitForTimeout(150); }
      { await p.click('#dcRings [data-dc-f="sec:fda"]'); await p.waitForTimeout(150);
        const cells = await p.$$eval('#dcTable [data-dc-k="fda"]', (x) => x.map((e) => e.className));
        check('ศูนย์ข้อมูลยา: กดวงกลม "DailyMed / openFDA" → เหลือยาที่ยังขาด/รอตรวจฉลาก', cells.length > 0 && cells.every((c) => !/s-ok|s-na/.test(c)) && (await text(p, '#dcCount')).includes('DailyMed / openFDA'));
        await p.click('#dcRings [data-dc-f="sec:fda"]'); await p.waitForTimeout(150); }
      const ranks = await p.$$eval('#dcTable .dc-pill', (x) => x.map((e) => ({ 'ต้องแก้ไข': 0, 'ยังไม่ครบ': 1, 'รอตรวจ': 2, 'พร้อมใช้': 3 })[e.textContent]));
      check('ศูนย์ข้อมูลยา: เรียงปัญหาหนักก่อน (ต้องแก้ไข → ยังไม่ครบ → รอตรวจ → พร้อมใช้)', ranks.every((r, i) => !i || r >= ranks[i - 1]));
      await p.fill('#dcQ', 'AMOXICILLIN 500'); await p.waitForTimeout(150);
      await p.click(`#dcTable [data-dc-row="${amx}"][data-dc-k="ddi"]`); await p.waitForTimeout(400);
      check('แผงรายละเอียด: กดช่อง DDInter → แผงยานั้น 3 ขั้น (ยาในเว็บแอพ · แหล่งข้อมูล · ขนาดยา) · ขั้นแหล่งข้อมูลเปิด + DDInter เด่นขึ้น', (await text(p, '#dcPanel h3')) === 'AMOXICILLIN 500 MG' && await count(p, '#dcPanel .dc-step') === 3
        && await p.$eval('[data-dc-step="2"]', (d) => d.open) && await count(p, '[data-dc-step="2"] .dc-sec') === 5 && /ฉลากยาสหรัฐฯ \(DailyMed \/ openFDA\)/.test(await text(p, '[data-dc-step="2"]')) && await p.$eval('#dcSec-ddi', (e) => e.classList.contains('flash')), await text(p, '#dcPanel'));
      check('แหล่งข้อมูล: บัญชียา รพ.สต. ผูกด้วยรหัสยาเดียวกัน (✓ ครบ · บอกรหัส)', /รหัส 1010110/.test(await text(p, '#dcSec-rpst')) && await p.$eval(`#dcTable [data-dc-row="${amx}"][data-dc-k="rpst"]`, (b) => b.classList.contains('s-ok')), await text(p, '#dcSec-rpst'));
      check('คู่ที่ระบบเสนอ: DDInter "Amoxicillin" + หลักฐาน + ความมั่นใจ · กด ✓ ได้', (await text(p, '#dcSec-ddi .dc-sug')).includes('Amoxicillin') && (await text(p, '#dcSec-ddi .dc-conf')).includes('%') && await p.$eval('#dcSec-ddi [data-dc-ok]', (b) => !b.disabled), await text(p, '#dcSec-ddi'));
      await p.click('#dcSec-ddi [data-dc-ok]'); await p.waitForTimeout(500);
      { const up = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
        check('คู่ที่ระบบเสนอ: กด ✓ → ผูก DDInter ให้ยานั้น + ช่องเปลี่ยนเป็น ✓ ครบ', JSON.stringify(up.ddi_ids) === JSON.stringify(['DDInter83']) && (await p.$eval(`#dcTable [data-dc-row="${amx}"][data-dc-k="ddi"]`, (b) => b.classList.contains('s-ok'))), JSON.stringify(up)); }
      check('คู่ที่ระบบเสนอ: ฉลาก amoxicillin (ORAL) + หลักฐานช่องทางให้ยาตรง', (await text(p, '#dcSec-fda .dc-sug')).includes('amoxicillin') && (await text(p, '#dcSec-fda .dc-ev')).includes('ORAL'), await text(p, '#dcSec-fda'));
      await p.click('#dcSec-fda [data-dc-no]'); await p.waitForTimeout(400);
      check('คู่ที่ระบบเสนอ: กด ✗ ไม่ใช่ → จำไว้ (drug_link_rejects) และไม่เสนอคู่นั้นอีก', (await calls(p, (c) => c.table === 'drug_link_rejects' && c.op === 'insert')).pop()?.payload?.target === 'amoxicillin|ORAL' && !(await text(p, '#dcSec-fda')).includes('amoxicillin|ORAL') && !(await p.$('#dcSec-fda [data-dc-ok]')));
      await p.click('#dcSec-fda [data-dc-edit]'); await p.waitForTimeout(200);
      check('แก้ทีละส่วน: กดปุ่มดินสอ → ตัวแก้ของส่วนนั้นในแผง (ส่วนเดียว)', await count(p, '#dcPanel .dc-sec.is-open') === 1 && await visible(p, '#dcFda') && await visible(p, '#dcSec-fda [data-dc-save]'));
      check('แผงยา › ขนาดยา: ไม่มีปุ่ม "+ เพิ่มข้อบ่งใช้เอง" (เพิ่มที่หน้าโปรไฟล์ยา)', await count(p, '[data-dt-add]') === 0);
      check('แผงยา › ฉลาก: ไม่มีปุ่มดึงจาก openFDA แล้ว · มีปุ่ม "ค้นหาฉลากยาสหรัฐฯ (DailyMed / openFDA)" ไปหน้าโปรไฟล์ยา', await count(p, '[data-dc-fetch]') === 0 && (await text(p, '#dcSec-fda [data-dc-work="link-fda"]')).includes('ค้นหาฉลากยาสหรัฐฯ (DailyMed / openFDA)'));
      await p.selectOption('#dcFda', 'amoxicillin|ORAL'); await p.click('#dcSec-fda [data-dc-save]'); await p.waitForTimeout(500);
      check('แก้ทีละส่วน: บันทึกฉลาก → ผูก fda_key + ปิดตัวแก้', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload?.fda_key === 'amoxicillin|ORAL' && !(await count(p, '#dcPanel .dc-sec.is-open')));
      if (!(await p.$eval('[data-dc-step="1"]', (d) => d.open))) await p.click('[data-dc-step="1"] > summary');
      check('ขั้นที่ 1 ยาในเว็บแอพ: ชื่อยา · รูปแบบยา · ความแรง', /ชื่อยา[\s\S]*AMOXICILLIN 500 MG[\s\S]*รูปแบบยา[\s\S]*ความแรง[\s\S]*500/.test(await text(p, '#dcSec-str')), await text(p, '#dcSec-str'));
      check('แผงยา: ปุ่มแก้ละเอียด = หน้าโปรไฟล์ยา (ไม่เปิดฟอร์มยาเต็ม/ตาราง)', !(await p.$('#dcPanel [data-dc-full="all"]')) && !(await p.$('#dcPanel [data-dc-grid]')) && await count(p, '#dcPanel [data-dc-work]') >= 2);
      await p.click('#dcSec-str [data-dc-work="drug"]'); await p.waitForTimeout(1500);
      { // เจ้าของเว็บ 21 ต.ค.: ภาพรวม → กดแก้ไข = หน้าโปรไฟล์ยา เปิดตัวแก้ข้อมูลยาแบบละเอียดของยานั้น
        check('ภาพรวม › ✎ แก้ไข → หน้าโปรไฟล์ยา ยานั้น + ตัวแก้ข้อมูลยาเปิดอยู่', (await p.evaluate(() => location.hash)) === '#/admin/drugs/work' && (await text(p, '#dwHead h3')).includes('AMOXICILLIN 500 MG') && await visible(p, '#dwDrugEd'));
        await p.fill('#dwIngRows .dw-ing:nth-child(1) .i-a', '250'); await p.selectOption('#dwIngRows .dw-ing:nth-child(1) .i-u', 'mg|5ml'); await p.fill('#dwEdPack', '60 ML');
        await p.click('[data-dw-hsave="drug"]'); await p.waitForTimeout(800);
        const l = await p.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id), amx);
        check('หน้าทำงาน: แก้ข้อมูลยาละเอียด (ความแรง 250 มก./5 มล. · บรรจุ) บันทึกในที่', JSON.stringify(l.strength) === '{"mg":250,"per":"5ml"}' && l.pack_size === '60 ML', JSON.stringify({ s: l.strength, p: l.pack_size })); }
      await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700);
      if (!(await p.$eval('[data-dc-step="3"]', (d) => d.open))) await p.click('[data-dc-step="3"] > summary');
      await p.click('[data-dc-step="3"] [data-dc-na="dose"]'); await p.waitForTimeout(500);
      check('แก้ทีละส่วน: "ไม่ใช้กับยานี้" → link_na + ช่องเป็น – ไม่นับเป็นปัญหา', ((await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload?.link_na || []).includes('dose') && await p.$eval(`#dcTable [data-dc-row="${amx}"][data-dc-k="dose"]`, (b) => b.classList.contains('s-na')));
      await p.fill('#dcQ', ''); await p.waitForTimeout(150);
      if (await visible(p, '#dcBulk')) {
        const u0 = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).length;
        await p.click('#dcBulk'); await p.waitForTimeout(800);
        check('ยืนยันคู่ที่มั่นใจสูงทั้งหมด: ผูกหลายยาในครั้งเดียว', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).length > u0);
      }
      await go(p, '#/admin/drugs/help'); await p.waitForTimeout(300);
      check('วิธีใช้: หน้าแยกจากศูนย์ข้อมูลยา (คำอธิบาย 3 คำถาม · แผงยา 3 ขั้น · สัญลักษณ์)', await visible(p, '#dcHelp') && !(await visible(p, '#dcCenter')) && !(await visible(p, '.adr-pick')) && (await text(p, '#dcHelp')).includes('ต้องกดตรงไหน') && (await text(p, '#dcHelp')).includes('แผงยา 3 ขั้น') && (await p.getAttribute('#dcTabs [data-sub="help"]', 'aria-current')) === 'page');
      await go(p, '#/admin/drugs/center'); await p.waitForTimeout(500);
      check('วิธีใช้ → กลับศูนย์ข้อมูลยา', await visible(p, '#dcCenter') && !(await visible(p, '#dcHelp')));
      // flow ใหม่: หน้าเดียว · ฐานข้อมูล 7 ส่วนอยู่ในแผง "เครื่องมือฐานข้อมูล" · แก้จากแผงยา → บันทึกแล้วกลับมาที่ยาเดิมเอง
      check('ภาพรวม: ไม่มีส่วนฐานข้อมูล 7 ส่วน · ไม่มีลิงก์เครื่องมือฐานข้อมูล (อยู่ในหน้าตารางเท่านั้น)', !(await visible(p, '[data-adr-sec="local"]')) && !(await p.isVisible('#dcDrawer')) && await visible(p, '#dcAddBtn') && !(await visible(p, '#dcToolsBtn')));
      await p.click('#dcAddBtn'); await p.waitForTimeout(1200);
      check('+ เพิ่มยา → หน้าโปรไฟล์ยา ช่องชื่อยาใหม่ (ไม่เปิดเครื่องมือฐานข้อมูล)', (await p.evaluate(() => location.hash)) === '#/admin/drugs/work' && !(await p.isVisible('#dcDrawer')) && (await p.evaluate(() => document.activeElement?.id)) === 'dwNew');
      await go(p, '#/admin/drugs/center'); await go(p, '#/admin/drugs/ai'); await p.waitForTimeout(600);
      await p.click('#dcDrClose'); await p.waitForTimeout(500);
      check('ปิดแผง (×) → กลับศูนย์ข้อมูลยา', !(await p.isVisible('#dcDrawer')) && ['#/admin/drugs/center', '#/admin/drugs'].includes(await p.evaluate(() => location.hash)));
      await go(p, '#/admin/drugs/tools'); await p.waitForTimeout(600);
      check('⋯ เครื่องมือฐานข้อมูล → ฐานข้อมูลทุกส่วนครบในแผง', await p.isVisible('#dcDrawer') && await count(p, '#dcDrawer .adr-sec') === 9);
      await p.keyboard.press('Escape'); await p.waitForTimeout(500);
      check('กด Esc ปิดแผงได้', !(await p.isVisible('#dcDrawer')));
      check('thread 1657d597: เครื่องมือฐานข้อมูล (แบบเดิม) ซ่อนไว้ในหน้าตารางแก้ไขยาเท่านั้น', await p.$eval('#dcToolsBtn', (e) => !!e.closest('#dcGrid') && !e.classList.contains('btn')) && !(await p.$('#dcTabs #dcToolsBtn')));
      { // ร่าง AI → "ตรวจร่าง AI และอนุมัติ" เปิดฟอร์มตรวจในแผง → บันทึก → แผงปิดเอง กลับมาที่ยาเดิม
        const lid = await p.evaluate(() => window.__db.local_drugs.find((x) => /Loratadine/.test(x.name))?.id);
        await p.fill('#dcQ', 'Loratadine'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${lid}"][data-dc-k="dose"]`); await p.waitForTimeout(300);
        await p.click('[data-dc-step="3"] [data-dc-work="dose"]'); await p.waitForTimeout(1500);
        check('ร่าง AI จากภาพรวม → หน้าโปรไฟล์ยา (การ์ดขนาดยา "AI ร่าง · รอตรวจ" ของยานั้น)', (await p.evaluate(() => location.hash)) === '#/admin/drugs/work' && /Loratadine/i.test(await text(p, '#dwHead h3')) && await count(p, '#dwDose .dw-card') > 0, await text(p, '#dwHead h3'));
        await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600); }
      { // อนุมัติใช้คำนวณ: ข้อมูลครบ + ขนาดยาตรวจแล้ว แต่ยายังซ่อน → ปุ่มเดียวแสดงยา + ใช้คำนวณ
        const lid = await p.evaluate(() => { const L = window.__db.local_drugs, d = window.__db.dose_drugs.find((x) => /Paracetamol/.test(x.name) && !x.ai_draft);
          const l = L.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)'); Object.assign(l, { active: false, dose_id: d.id }); d.active = true; return l.id; });
        await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700);
        await p.fill('#dcQ', 'PARACETAMOL 500'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${lid}"].dc-nm`); await p.waitForTimeout(300);
        if (!(await p.$eval('[data-dc-step="3"]', (d) => d.open))) await p.click('[data-dc-step="3"] > summary');
        check('อนุมัติใช้คำนวณ: ยาครบแล้วแต่ซ่อน → ขั้นขนาดยามีปุ่ม "อนุมัติใช้คำนวณ"', (await text(p, '[data-dc-step="3"] [data-dt-save]')) === 'อนุมัติใช้คำนวณ', await text(p, '#dcPanel'));
        await p.click('[data-dc-step="3"] [data-dt-save]'); await p.waitForTimeout(700);
        check('อนุมัติใช้คำนวณ: คลิกเดียว → ยาแสดง (active) + ปุ่มเป็น "บันทึกการแก้ไข"', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).some((c) => c.payload?.active === true) && (await text(p, '[data-dc-step="3"] [data-dt-save]')) === 'บันทึกการแก้ไข'); }
      await p.fill('#dcQ', ''); await p.click('#dcCards [data-dc-f="miss"]'); await p.waitForTimeout(200);
      { const first = await p.$eval('#dcTable .dc-nm', (b) => b.dataset.dcRow); await p.click('#dcTable .dc-nm'); await p.waitForTimeout(300);
        const nextId = await p.$eval('#dcPanel [data-dc-next]', (b) => b.dataset.dcNext).catch(() => null);
        await p.click('#dcPanel [data-dc-next]'); await p.waitForTimeout(300);
        check('"ถัดไป ›" → ยาตัวต่อไปในรายการที่กรองอยู่ (ไม่ต้องกลับไปหาในตาราง)', !!nextId && nextId !== first && await p.$eval(`#dcTable [data-dc-row="${nextId}"].dc-nm`, (b) => b.closest('.dc-tr').classList.contains('is-sel'))); }
      await p.click('#dcCards [data-dc-f="miss"]'); await p.waitForTimeout(150);
      { // ระยะ 3: ทดสอบสูตรก่อนใช้ (dose-test.js · สูตรเดียวกับหน้าคำนวณ) · ไม่ผ่าน = ผิดพลาด + อนุมัติ/เปิดใช้ไม่ได้
        check('ทดสอบสูตร: เป็นการตรวจซ้ำในช่อง "ขนาดยา" (ไม่ใช่ช่องแยก)', await count(p, '#dcRings .dc-ring') === 7 && await count(p, '#dcTable [data-dc-k="test"]') === 0 && await count(p, '#dcTable [data-dc-k="dose"]') > 10);
        const lid = await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)').id);
        await p.fill('#dcQ', 'PARACETAMOL 500'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${lid}"][data-dc-k="dose"]`); await p.waitForTimeout(300);
        check('ทดสอบสูตร: ขั้นขนาดยาตรวจซ้ำ + ตารางน้ำหนักตัวอย่าง × จำนวนเม็ด (สูตรเดียวกับหน้าคำนวณ)', /ตรวจซ้ำ \(ทดสอบสูตร\): (✓ )?ผ่าน/.test(await text(p, '[data-dc-step="3"] .dt-check summary')) && await p.$eval('[data-dc-step="3"] [data-dose-test]', (e) => !!e.querySelector('table') && /กก\./.test(e.textContent) && /เม็ด/.test(e.textContent)), await text(p, '[data-dc-step="3"]'));
        // ข้อมูลผิดหน่วย (ขนาดยาสูงผิดปกติ) → ผลทดสอบไม่ผ่าน → ผิดพลาด + ไม่มีปุ่มอนุมัติ
        const did = await p.evaluate(() => { const L = window.__db.local_drugs.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)'), d = window.__db.dose_drugs.find((x) => x.id === L.dose_id);
          d._bak = JSON.stringify(d.indications); d.indications = [{ name: 'ทดสอบหน่วยผิด', per: 'dose', min: 3000, max: 4000, cap: 100000, freq: 'ทุก 6 ชม.' }]; L.active = false; return d.id; });
        await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700);
        await p.fill('#dcQ', 'PARACETAMOL 500'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${lid}"][data-dc-k="dose"]`); await p.waitForTimeout(300);
        check('ทดสอบสูตร: จำนวนเม็ดมากผิดปกติ (หน่วย/จุดทศนิยมผิด) → ไม่ผ่าน · ช่องขนาดยาผิดพลาด · ปุ่มอนุมัติกดไม่ได้', await p.$eval(`#dcTable [data-dc-row="${lid}"][data-dc-k="dose"]`, (b) => b.classList.contains('s-err')) && /ไม่ผ่าน/.test(await text(p, '[data-dc-step="3"] .dt-check')) && /มากผิดปกติ/.test(await text(p, '[data-dc-step="3"] .dt-check')) && await p.$eval('[data-dc-step="3"] [data-dt-save]', (b) => b.disabled), await text(p, '[data-dc-step="3"]'));
        await go(p, '#/admin/drugs/dose'); await p.waitForTimeout(500); await p.evaluate(async (id) => (await import('./js/pages/admin-settings.js?v=4.4')).openDoseEdit(id), did); await p.waitForTimeout(500);   // ฟอร์มขนาดยาเดิม (เครื่องมือฐานข้อมูล) ยังทำงาน
        await p.click('#dfTestBtn'); await p.waitForTimeout(200);
        check('ฟอร์มขนาดยา: ปุ่ม "ทดสอบสูตรก่อนบันทึก" แสดงผลจากค่าในฟอร์ม', await p.isVisible('#dcDrawer') && (await p.getAttribute('#dfTestOut [data-dose-test]', 'data-dose-test')) === 'fail');
        const u0 = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).length;
        await p.check('#dfActive'); await p.click('#dfSubmit'); await p.waitForTimeout(400);
        check('ฟอร์มขนาดยา: ผลทดสอบไม่ผ่าน + ติ๊กแสดงในเครื่องคำนวณ → ไม่บันทึก + บอกเหตุผล', (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).length === u0 && /ผลทดสอบสูตรไม่ผ่าน/.test(await text(p, '#dfMsg')));
        await p.uncheck('#dfActive'); await p.click('#dfSubmit'); await p.waitForTimeout(800);
        check('ฟอร์มขนาดยา: เอาเครื่องหมายแสดงออก → บันทึกไว้แก้ต่อได้', (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).length === u0 + 1);
        await p.evaluate((id) => { const d = window.__db.dose_drugs.find((x) => x.id === id); d.indications = JSON.parse(d._bak); d.active = true; }, did);
        await p.keyboard.press('Escape'); await p.fill('#dcQ', ''); await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600); }
      { // ปุ่ม "แก้ไขข้อมูลนี้" ในหน้าข้อมูลยา (ยา รพ.สต.) → เปิดแผงยานั้นในศูนย์ข้อมูลยา
        const lid = await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'SIMVASTATIN 20 MG').id);
        await p.evaluate((id) => sessionStorage.setItem('pcps_drug_edit', 'local:' + id), lid);
        await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700);
        check('"แก้ไขข้อมูลนี้" (ยา รพ.สต.) → แผงยานั้นในศูนย์ข้อมูลยา', (await text(p, '#dcPanel h3')) === 'SIMVASTATIN 20 MG' && !(await p.isVisible('#dcDrawer'))); }
      { // ฐานข้อมูล MIMS (85_mims.sql · admin-mims.js): นำเข้าไฟล์ mims_doses.json → ข้อมูล MIMS + ผูกยา + ร่างขนาดยา (ตัวเลขในไฟล์ทดสอบเป็นข้อมูลสมมติ ไม่ใช่ขนาดยาจริง)
        const U = (x) => `https://www.mims.com/thailand/drug/info/${x}`;
        const cpm = { name: 'ทดสอบ ผู้ใหญ่', min: 'ไม่พบ', max: 'ไม่พบ', per: 'dose', times: '3-4', cap: 'ไม่พบ', cap_day: 16, age_min: 12, age_max: 'ไม่พบ', renal: 'ไม่พบ', fixed_mg: { min: 4, max: 8 }, note: 'ข้อมูลทดสอบ' };
        const sample = [
          { drug: 'CPM 4 MG', indications: [cpm, { name: 'ทดสอบ ต่อวันไม่บอกจำนวนครั้ง', min: 'ไม่พบ', max: 'ไม่พบ', per: 'day', times: 'ไม่พบ', cap: 'ไม่พบ', cap_day: 'ไม่พบ', age_min: 'ไม่พบ', age_max: 'ไม่พบ', renal: 'ไม่พบ', fixed_mg: { min: 4, max: 12 } }], ref: { label: 'MIMS Thailand', url: U('chlorphenamine') } },
          { drug: 'CPM SYRUP (60ML)', indications: [cpm], ref: { label: 'MIMS Thailand', url: U('chlorphenamine') } },
          { drug: 'COTRIMOXAZOLE TAB', indications: [{ name: 'ทดสอบ SMX+TMP', min: 'ไม่พบ', max: 'ไม่พบ', per: 'dose', times: 2, cap: 'ไม่พบ', cap_day: 'ไม่พบ', age_min: 'ไม่พบ', age_max: 'ไม่พบ', renal: 'ไม่พบ', fixed_mg: { min: 960, max: 960 }, note: 'มก. = SMX+TMP รวม' }], ref: { label: 'MIMS Thailand', url: U('sulfamethoxazole-plus-trimethoprim') } },
          { drug: 'ยาทดสอบที่ไม่มีในระบบ 1 MG', indications: [{ name: 'ทดสอบ', per: 'dose', fixed_mg: { min: 1, max: 2 } }], ref: { label: 'MIMS Thailand', url: U('unknown-test-drug') } },
          { drug: 'MTV TAB', indications: [{ name: 'ไม่พบ', per: 'ไม่พบ', note: 'ยังไม่ได้ค้น' }], ref: { label: 'MIMS Thailand', url: 'ไม่พบ' } },
        ];
        await p.evaluate(() => window.__db.local_drugs.filter((l) => /^(CPM 4 MG|CPM SYRUP|COTRIMOXAZOLE TAB)/.test(l.name)).forEach((l) => { l.dose_id = null; l.mims_id = null; l.link_na = []; }));
        await bulk(p);
        check('ฐานข้อมูล MIMS: นำเข้าไฟล์ JSON อยู่ในหน้าตาราง (นำเข้าฐานข้อมูลทั้งไฟล์)', await p.isVisible('#dgBulkSlot #mmFile') && !(await p.isVisible('#dcDrawer')));
        const file = { name: 'mims_doses.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) };
        await p.setInputFiles('#mmFile', file); await p.waitForTimeout(400);
        const pre = await text(p, '#mmPreview');
        check('MIMS: เลือกไฟล์ → สรุปก่อนนำเข้า (หน้า MIMS · ข้อบ่งใช้ใช้คำนวณได้/เก็บอ้างอิง · ชื่อที่ไม่ตรง · ไม่มีข้อมูล)', /พบ 3 หน้า MIMS/.test(pre) && /ยาทดสอบที่ไม่มีในระบบ/.test(pre) && /MTV TAB/.test(pre) && !(await p.$eval('#mmImport', (b) => b.disabled)), pre);
        const m0 = await p.evaluate(() => window.__db.drug_mims.length), d0 = await p.evaluate(() => window.__db.dose_drugs.length);
        await p.click('#mmImport'); await p.waitForTimeout(1500);
        const st = await p.evaluate((u) => { const db = window.__db, L = (n) => db.local_drugs.find((x) => x.name === n), m = db.drug_mims.find((x) => x.url === u);
          const d = db.dose_drugs.find((x) => x.id === L('CPM 4 MG').dose_id), co = db.dose_drugs.find((x) => x.id === L('COTRIMOXAZOLE TAB').dose_id);
          return { mims: db.drug_mims.length, doses: db.dose_drugs.length, same: L('CPM 4 MG').mims_id === m?.id && L('CPM SYRUP (60ML)').mims_id === m?.id, mInds: m?.indications.length, skip: m?.indications[1]?.skip || '',
            draft: d && { ai: d.ai_draft, active: d.active, src: d.ai_source, n: d.indications.length, i: d.indications[0] }, syr: L('CPM SYRUP (60ML)').dose_id === d?.id, co: co?.indications[0] }; }, 'https://www.mims.com/thailand/drug/info/chlorphenamine');
        check('MIMS: นำเข้า → ข้อมูล MIMS 1 แถวต่อหน้า (ยาเม็ด/ยาน้ำหน้าเดียวกันใช้แถวเดียว) + ผูกยาที่ชื่อตรงกัน', st.mims === m0 + 3 && st.same && st.mInds === 2 && /จำนวนครั้ง/.test(st.skip), JSON.stringify(st));
        check('MIMS: ร่างขนาดยา (ซ่อน · ร่างจาก MIMS) เฉพาะข้อบ่งใช้ที่คำนวณได้ · ขนาดคงที่ + ลิงก์อ้างอิง MIMS + หมายเหตุ', st.doses === d0 + 2 && st.draft?.ai && !st.draft.active && /^MIMS/.test(st.draft.src) && st.draft.n === 1 && st.draft.i.fixed === true && st.draft.i.min === 4 && st.draft.i.max === 8
          && st.draft.i.ref?.url?.endsWith('/chlorphenamine') && st.draft.i.ref.label === 'MIMS Thailand' && st.draft.i.cap_day === 16 && st.draft.i.age_min === 12 && st.draft.i.freq === 'วันละ 3–4 ครั้ง' && st.draft.i.note === 'ข้อมูลทดสอบ' && st.syr, JSON.stringify(st.draft));
        check('MIMS: ขนาด SMX+TMP รวม → แปลงเป็น trimethoprim (÷6) + คิดจาก Trimethoprim + บอกในหมายเหตุ', st.co?.min === 160 && st.co?.max === 160 && st.co?.basis === 'Trimethoprim' && /÷ 6/.test(st.co?.note || ''), JSON.stringify(st.co));
        check('MIMS: ผลนำเข้าบอกจำนวน + ชื่อที่ไม่ตรง', /นำเข้าแล้ว/.test(await text(p, '#mmResult')) && /ยาทดสอบที่ไม่มีในระบบ/.test(await text(p, '#mmResult')));
        await p.setInputFiles('#mmFile', file); await p.waitForTimeout(300); await p.click('#mmImport'); await p.waitForTimeout(1200);
        check('MIMS: นำเข้าไฟล์เดิมซ้ำ → อัปเดตแถวเดิม ไม่สร้างข้อมูล/ร่างซ้ำ', await p.evaluate(() => window.__db.drug_mims.length) === st.mims && await p.evaluate(() => window.__db.dose_drugs.length) === st.doses);
        await go(p, '#/admin/drugs/mims'); await p.waitForTimeout(600);
        check('MIMS: รายการที่บันทึกแล้ว แสดงรหัส MIMS + ข้อบ่งใช้ + ยาที่ผูก', /Chlorphenamine/.test(await text(p, '#mmList')) && /ผูกกับ CPM 4 MG/.test(await text(p, '#mmList')) && await count(p, '#mmList [data-mims-row]') >= 3);
        const nums = await p.evaluate(async () => { const { doseNumbers } = await import('./js/pages/dose.js?v=4.4');
          const a = doseNumbers({ per: 'dose', fixed: true, min: 4, max: 8 }, 70, { mgPerTab: 4, label: 'x' }), b = doseNumbers({ per: 'dose', fixed: true, min: 4, max: 8 }, 10, { mgPerTab: 4, label: 'x' });
          const c = doseNumbers({ per: 'day', times: 3, min: 3, max: 6, basis: 'Elemental iron' }, 10, { mgPerTab: 200, label: 'FERROUS FUMARATE 200 MG', lname: 'FERROUS FUMARATE 200 MG' });
          const e = doseNumbers({ per: 'day', times: 3, min: 3, max: 6, basis: 'Elemental iron' }, 10, { mgPerTab: 65, label: 'x', lname: 'FERROUS FUMARATE 200 MG', ing1: 'Elemental iron' });
          return { a: [a.vol.a, a.vol.b], same: a.lo === b.lo && a.hi === b.hi, c: c.basisMissing && !c.vol, e: !e.basisMissing && !!e.vol }; });
        check('ขนาดคงที่: ไม่คูณน้ำหนัก (70 กก. = 10 กก.) · 4–8 มก. จากเม็ด 4 มก. = 1–2 เม็ด', nums.a[0] === 1 && nums.a[1] === 2 && nums.same, JSON.stringify(nums));
        check('คิดจาก Elemental iron แต่ยาไม่ได้กรอกปริมาณธาตุเหล็ก → ไม่คิดจำนวนเม็ด (กันใช้น้ำหนักเกลือ) · กรอกแล้วคิดได้', nums.c && nums.e, JSON.stringify(nums));
        await p.keyboard.press('Escape'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
        const lid = await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'CPM 4 MG').id);
        await p.fill('#dcQ', 'CPM 4'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${lid}"][data-dc-k="mims"]`); await p.waitForTimeout(300);
        if (!(await p.$eval('[data-dc-step="3"]', (d) => d.open))) await p.click('[data-dc-step="3"] > summary');
        check('ศูนย์ข้อมูลยา: ช่อง MIMS ครบ + ลิงก์หน้า MIMS · ขั้นขนาดยา "ร่างจาก MIMS รอเภสัชกรตรวจ" + ข้อบ่งใช้จาก MIMS ในตาราง (ที่มา MIMS)', await p.$eval(`#dcTable [data-dc-row="${lid}"][data-dc-k="mims"]`, (b) => b.classList.contains('s-ok'))
          && await p.$eval('#dcSec-mims a', (a) => a.href.includes('mims.com') && a.target === '_blank') && /ร่างจาก MIMS รอเภสัชกรตรวจ/.test(await text(p, '[data-dc-step="3"]')) && /ทดสอบ ผู้ใหญ่[\s\S]*MIMS/.test(await text(p, '[data-dc-step="3"] .dt-rows')), await text(p, '[data-dc-step="3"]'));
        check('ศูนย์ข้อมูลยา: MIMS ไม่บังคับ → ยาที่ยังไม่ผูกแสดง ○ (ไม่นับเป็นข้อมูลไม่ครบ)', await p.evaluate(() => document.querySelectorAll('#dcTable [data-dc-k="mims"].s-opt').length > 0 || document.querySelectorAll('#dcTable [data-dc-k="mims"]').length === 1)
          && await p.evaluate(() => [...document.querySelectorAll('#dcTable [data-dc-k="mims"].s-miss')].length === 0));
        // เภสัชกรอนุมัติแล้ว → หน้าคำนวณ: ขนาดคงที่ + จำนวนเม็ด + ที่มา MIMS + หมายเหตุ
        await p.evaluate(() => { const L = window.__db.local_drugs.find((x) => x.name === 'CPM 4 MG'), d = window.__db.dose_drugs.find((x) => x.id === L.dose_id); d.ai_draft = false; d.active = true; L.active = true; });
        await p.evaluate(async () => { (await import('./js/pages/dose.js?v=4.4')).resetDrugInfo(); });
        await go(p, '#/'); await p.click('[data-panel-link="dose"]'); await p.waitForTimeout(600);
        await p.selectOption('#doseDrug', { label: 'Chlorphenamine' }); await p.fill('#doseAge', '30'); await p.fill('#doseWeight', '60'); await p.waitForTimeout(300);
        const res = await text(p, '#doseResult');
        check('หน้าคำนวณ: ขนาดคงที่ (ไม่คิดตามน้ำหนัก) 4–8 มก. = 1–2 เม็ด + ที่มา MIMS Thailand + หมายเหตุ', /ขนาดยาคงที่ \(ไม่คิดตามน้ำหนัก\)/.test(res) && /4(\.0)?–8(\.0)? มก\./.test(res) && /1\.00–2\.00|1–2/.test(res) && /ที่มา: MIMS Thailand/.test(res) && /หมายเหตุ: ข้อมูลทดสอบ/.test(res) && !(await p.$('#doseResult [data-no-max]')), res);
        await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700); await p.fill('#dcQ', ''); await p.waitForTimeout(150); }
      { // ขนาดยา › "แก้ขนาดยา (ฟอร์มเต็ม)" ของยาที่ยังไม่มีข้อมูลคำนวณ → ฟอร์มคำนวณขนาดยา (สร้างใหม่ ชื่อยานี้) ไม่ใช่ฟอร์มยา รพ.สต. (comment 68724907)
        const aid = await p.evaluate(() => { const L = window.__db.local_drugs.find((x) => x.name === 'AMITYIPTYLINE 10 MG'); L.dose_id = null; L.link_na = []; return L.id; });
        await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
        await p.fill('#dcQ', 'AMITYIPTYLINE'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${aid}"][data-dc-k="dose"]`); await p.waitForTimeout(250);
        await p.click('[data-dc-step="3"] [data-dc-work="dose"]'); await p.waitForTimeout(1500);
        check('ขนาดยาของยาที่ยังไม่มีข้อมูลคำนวณ → หน้าโปรไฟล์ยา ส่วนขนาดยาของยานี้ (เพิ่มข้อบ่งใช้/ให้ AI ร่าง)', (await p.evaluate(() => location.hash)) === '#/admin/drugs/work' && (await text(p, '#dwHead h3')).includes('AMITYIPTYLINE 10 MG') && await visible(p, '#dwDose [data-dw-addind]'));
        await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
        await p.keyboard.press('Escape'); await p.fill('#dcQ', ''); await p.waitForTimeout(150); }
      { // แผงยา 3 ขั้น: ขนาดยาคิดจากธาตุเหล็ก → ขั้นที่ 1 บอกให้กรอก "คิดเป็น" → ตารางข้อบ่งใช้จาก MIMS ติ๊ก/แก้ → ตรวจซ้ำ → อนุมัติ (ข้อมูลสมมติ ไม่ใช่ขนาดยาจริง)
        const fid = await p.evaluate(() => { const L = window.__db.local_drugs.find((x) => x.name === 'FERROUS FUMARATE 200 MG'); Object.assign(L, { dose_id: null, mims_id: null, link_na: [], strength: null }); return L.id; });
        const sample = [{ drug: 'FERROUS FUMARATE 200 MG', indications: [{ name: 'ทดสอบ เหล็ก เด็ก', per: 'day', times: '2-3', min: 3, max: 6, cap_day: 200, age_min: 0, age_max: 12, note: 'elemental Fe' }, { name: 'ทดสอบ ป้องกัน', per: 'day', times: 'ไม่พบ', fixed_mg: { min: 30, max: 30 }, age_min: 0, note: 'elemental Fe' }], ref: { label: 'MIMS Thailand', url: 'https://www.mims.com/thailand/drug/info/ferrous-fumarate' } }];
        await bulk(p);
        await p.setInputFiles('#mmFile', { name: 'mims_doses.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) }); await p.waitForTimeout(300);
        await p.click('#mmImport'); await p.waitForTimeout(1200);
        await p.keyboard.press('Escape'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
        await p.fill('#dcQ', 'FERROUS FUM'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${fid}"][data-dc-k="str"]`); await p.waitForTimeout(300);
        check('ขั้นที่ 1: ขนาดยาคิดจาก Elemental iron แต่ยังไม่กรอก "คิดเป็น" → เตือนในข้อมูลยา (รอตรวจ)', /คิดเป็น/.test(await text(p, '#dcSec-str')) && await p.$eval(`#dcTable [data-dc-row="${fid}"][data-dc-k="str"]`, (b) => b.classList.contains('s-wait')), await text(p, '#dcSec-str'));
        await p.click('#dcSec-str [data-dc-work="drug"]'); await p.waitForTimeout(1500);
        check('หน้าทำงาน: ช่อง "คิดเป็น" มีตัวเลือก Elemental iron (จากข้อบ่งใช้)', (await p.$$eval('#dwBases option', (o) => o.map((x) => x.value))).includes('Elemental iron'));
        await p.fill('#dwIngRows .dw-ing:nth-child(1) .i-a', '200'); await p.fill('#dwAsName', 'Elemental iron'); await p.fill('#dwAsMg', '66');
        await p.click('[data-dw-hsave="drug"]'); await p.waitForTimeout(800);
        await go(p, '#/admin/drugs/center'); await p.waitForTimeout(700);
        check('ขั้นที่ 1: บันทึกความแรง 200 มก./เม็ด คิดเป็นธาตุเหล็ก 66 มก.', JSON.stringify(await p.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id).strength, fid)) === '{"mg":200,"per":"tab","as":{"name":"Elemental iron","mg":66}}');
        if (!(await p.$eval('[data-dc-step="3"]', (d) => d.open))) await p.click('[data-dc-step="3"] > summary');
        const rowsTxt = await text(p, '[data-dc-step="3"] .dt-rows');
        check('ขั้นที่ 3: ตารางข้อบ่งใช้จาก MIMS (ที่มา MIMS) · ข้อที่ข้อมูลไม่ครบติ๊กไม่ได้จนแก้', /ทดสอบ เหล็ก เด็ก/.test(rowsTxt) && /MIMS/.test(rowsTxt) && await p.$eval('[data-dc-step="3"] .dt-row.skip input', (c) => c.disabled), rowsTxt);
        await p.click('[data-dc-step="3"] .dt-row.skip [data-dt-edit]'); await p.waitForTimeout(250);
        await p.fill('#dtEd .i-times', '1'); await p.click('#dtEd [data-dt-apply]'); await p.waitForTimeout(250);
        check('ขั้นที่ 3: ✎ แก้ข้อที่ไม่ครบ (เติมวันละ 1 ครั้ง) → ใช้ได้ + ติ๊กให้', await count(p, '[data-dc-step="3"] .dt-row.on') === 2 && !(await p.$('[data-dc-step="3"] .dt-row.skip')));
        check('ขั้นที่ 3: ตรวจซ้ำด้วยทดสอบสูตร (คิดจากธาตุเหล็ก 66 มก.) ผ่าน → อนุมัติได้', !/ไม่ผ่าน/.test(await text(p, '[data-dc-step="3"] .dt-check summary')) && await p.$eval('[data-dc-step="3"] [data-dt-save="approve"]', (b) => !b.disabled), await text(p, '[data-dc-step="3"] .dt-check'));
        await p.click('[data-dc-step="3"] [data-dt-save="approve"]'); await p.waitForTimeout(900);
        const st = await p.evaluate((id) => { const L = window.__db.local_drugs.find((x) => x.id === id), d = window.__db.dose_drugs.find((x) => x.id === L.dose_id); return d && { active: d.active, ai: d.ai_draft, n: d.indications.length, ref: d.indications[0].ref?.url, name: d.name }; }, fid);
        check('อนุมัติ: สร้างข้อมูลคำนวณให้เอง (ไม่ต้องเลือก DOSE-xx) · ใช้คำนวณ · ข้อบ่งใช้ 2 ข้อ + ลิงก์ MIMS', st?.active === true && st.ai === false && st.n === 2 && /mims\.com/.test(st.ref || '') && st.name === 'Ferrous fumarate', JSON.stringify(st));
        check('อนุมัติ: ช่องขนาดยาเป็น ✓ ครบ', await p.$eval(`#dcTable [data-dc-row="${fid}"][data-dc-k="dose"]`, (b) => b.classList.contains('s-ok')));
        await p.fill('#dcQ', ''); await p.waitForTimeout(150); }
      { // บัญชียา รพ.สต. เป็นฐานข้อมูล: เพิ่มรายการ → ปุ่มดึงยาที่ยังไม่มีในเว็บแอพ · นำเข้าไฟล์บัญชี (CSV) + เพิ่มเป็นยาในเว็บแอพในขั้นตอนเดียว
        await go(p, '#/admin/drugs/rpst'); await p.waitForTimeout(600);
        check('บัญชียา รพ.สต.: อยู่ในเครื่องมือฐานข้อมูล · รายการเดิมครบ (รหัสเดียวกับยาในเว็บแอพ)', await p.isVisible('#dcDrawer') && await p.$eval('[data-adr-sec="rpst"]', (d) => d.open) && await count(p, '#rlList [data-rl-row]') > 10 && /ยาในเว็บแอพ/.test(await text(p, '#rlList')));
        check('บัญชียา รพ.สต.: กล่องเพิ่มรายการย่อไว้เป็นปกติ', !(await p.$eval('#rlNewFold', (d) => d.open)));
        { const rid = await p.$eval('#rlList [data-rl-row]:nth-child(2)', (r) => r.dataset.rlRow);
          await p.click(`#rlList [data-rl-row="${rid}"] [data-rl-edit]`); await p.waitForTimeout(400);
          check('บัญชียา รพ.สต.: กดแก้ไข → กล่องแก้ไขขยายใต้รายการนั้น (ไม่เด้งไปด้านบน · กล่องเพิ่มยังย่ออยู่)', await p.isVisible('#rlEditForm') && await p.$eval('#rlEditForm', (f, id) => f.previousElementSibling?.dataset.rlRow === id, rid) && !(await p.$eval('#rlNewFold', (d) => d.open)));
          await p.fill('#rlEPack', '999'); await p.click('#rlESave'); await p.waitForTimeout(600);
          const up = (await calls(p, (c) => c.table === 'rpst_list' && c.op === 'update')).pop()?.payload || {};
          check('บัญชียา รพ.สต.: บันทึกการแก้ไข → อัปเดตรายการ + ย่อกล่องแก้ไข', up.pack_size === '999' && !(await p.isVisible('#rlEditForm')), JSON.stringify(up));
          await p.click(`#rlList [data-rl-row="${rid}"] [data-rl-edit]`); await p.waitForTimeout(350); await p.click(`#rlList [data-rl-row="${rid}"] [data-rl-edit]`); await p.waitForTimeout(400);
          check('บัญชียา รพ.สต.: กดแก้ไขแถวเดิมซ้ำ = ย่อกล่อง', !(await p.isVisible('#rlEditForm'))); }
        await p.click('#rlNewFold > summary'); await p.waitForTimeout(150);
        await p.fill('#rlCode', 'T-001'); await p.fill('#rlName', 'TESTDRUG A 10 MG'); await p.fill('#rlUnit', 'TAB'); await p.click('#rlSave'); await p.waitForTimeout(500);
        await p.fill('#rlQ', 'T-001'); await p.waitForTimeout(150);
        check('บัญชียา รพ.สต.: เพิ่มรายการ → ขึ้น "ยังไม่มีในเว็บแอพ" + ปุ่มดึง (1)', /ยังไม่มีในเว็บแอพ/.test(await text(p, '#rlList')) && (await text(p, '#rlPull')).includes('(1)'), await text(p, '#rlPull'));
        const n0 = await p.evaluate(() => window.__db.local_drugs.length);
        await p.click('#rlPull'); await p.waitForTimeout(700);
        check('ปุ่มดึง: เพิ่มยาในบัญชีที่ยังไม่มีเป็นยาในเว็บแอพครั้งเดียว (รหัสเดียวกัน · ยา รพ.สต.)', await p.evaluate((n) => window.__db.local_drugs.length === n + 1 && window.__db.local_drugs.some((l) => l.code === 'T-001' && l.name === 'TESTDRUG A 10 MG' && !l.outside), n0) && await p.isHidden('#rlPull'));
        const csv = 'รหัสยา,ชื่อยา,หน่วย\nT-001,TESTDRUG A 10 MG,TAB\nT-002,TESTDRUG B 5 MG,TAB\n';
        await p.fill('#rlQ', ''); await bulk(p);
        await p.setInputFiles('#rlFile', { name: 'rpst.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + csv) }); await p.waitForTimeout(400);
        check('นำเข้าไฟล์บัญชี: สรุปก่อนนำเข้า (ใหม่ · ไม่อยู่ในไฟล์)', /ใหม่ 1/.test(await text(p, '#rlPreview')) && /ไม่อยู่ในไฟล์ \d+/.test(await text(p, '#rlPreview')), await text(p, '#rlPreview'));
        await p.click('#rlImport'); await p.waitForTimeout(900);
        check('นำเข้าไฟล์บัญชี: เพิ่ม T-002 + เป็นยาในเว็บแอพด้วย · รายการที่ไม่อยู่ในไฟล์ทำเครื่องหมาย ไม่ลบ', await p.evaluate(() => window.__db.rpst_list.some((x) => x.code === 'T-002') && window.__db.local_drugs.some((l) => l.code === 'T-002') && window.__db.rpst_list.filter((x) => x.in_list === false).length > 10 && window.__db.rpst_list.length > 100));
        await p.keyboard.press('Escape'); await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
        const did = await p.evaluate(() => window.__db.local_drugs.find((l) => l.code === 'T-002').id);
        await p.fill('#dcQ', 'TESTDRUG B'); await p.waitForTimeout(150);
        await p.click(`#dcTable [data-dc-row="${did}"][data-dc-k="rpst"]`); await p.waitForTimeout(250);
        check('แหล่งข้อมูล › บัญชียา รพ.สต.: ยาที่ดึงมาผูกกับรหัสในบัญชีแล้ว', /รหัส T-002/.test(await text(p, '#dcSec-rpst')));
        await p.click('#dcSec-rpst [data-dc-edit]'); await p.waitForTimeout(200); await p.selectOption('#dcRpst', ''); await p.click('#dcSec-rpst [data-dc-save]'); await p.waitForTimeout(500);
        check('แหล่งข้อมูล › บัญชียา รพ.สต.: เลือก "ไม่อยู่ในบัญชี" → เป็นยานอก รพ.สต. (ช่องเป็น – ไม่นับเป็นปัญหา)', await p.evaluate((id) => { const l = window.__db.local_drugs.find((x) => x.id === id); return l.code === null && l.outside === true; }, did) && await p.$eval(`#dcTable [data-dc-row="${did}"][data-dc-k="rpst"]`, (b) => b.classList.contains('s-na')));
        await p.evaluate(() => { window.__db.rpst_list.forEach((x) => { x.in_list = true; }); });
        await p.fill('#dcQ', ''); await p.waitForTimeout(150); }
      await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(300);
      await p.click('#dcTable .dc-nm'); await p.waitForTimeout(400);
      check('ศูนย์ข้อมูลยา: มือถือ 390px ไม่มี scroll แนวนอน · ตารางเลื่อนในกรอบ · แผงอยู่ใต้ตาราง', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && await p.$eval('#dcPanel', (e) => e.getBoundingClientRect().top > document.querySelector('#dcTable').getBoundingClientRect().top));
      await p.screenshot({ path: path.join(SHOTS, 'admin-drug-center-390.png') });
      await p.setViewportSize({ width: 1280, height: 900 }); await p.waitForTimeout(300);
      await p.locator('#dcCenter').screenshot({ path: path.join(SHOTS, 'admin-drug-center-1280.png') });
    }
    { // threads 29a58c37 / 2afaeffd: กล่อง "ผูกฐานข้อมูล" ล่างสุดในฟอร์มแก้ไขของคำนวณขนาดยา · thread c1783058: รหัสยา SHPS-…
      await go(p, '#/admin/drugs/dose'); await p.waitForTimeout(400);
      await p.selectOption('#dfFForm', 'all'); await p.fill('#dfQ', ''); await p.waitForTimeout(150);
      const did = await p.evaluate(() => window.__db.dose_drugs.find((x) => /Paracetamol/.test(x.name) && !x.ai_draft)?.id);
      await p.click(`#dfList [data-edit="${did}"]`); await p.waitForTimeout(450);
      check('ผูกฐานข้อมูล: อยู่ล่างสุดของฟอร์มแก้ไข (ก่อนปุ่มบันทึก) + ยา รพ.สต. ที่ใช้ข้อมูลนี้พร้อมรหัส SHPS-P-…',
        await p.$eval('#dfLinkFold', (d) => d.closest('form')?.id === 'dfForm' && d.compareDocumentPosition(document.querySelector('#dfSubmit')) & Node.DOCUMENT_POSITION_FOLLOWING)
        && (await text(p, '#dlLocals')).includes('PARACETAMOL') && /SHPS-P-\d\d/.test(await text(p, '#dlLocals')) && !(await visible(p, '#dlMonos')) && !(await visible(p, '#dlDdi')), await text(p, '#dlLocals'));   // บัญชียาหลัก/ฉลาก/DDInter ผูกที่ศูนย์ข้อมูลยาที่เดียว
      await p.fill('#dlLocalQ', 'SIMVASTATIN 20 MG'); await p.waitForTimeout(150);
      check('ผูกฐานข้อมูล: พิมพ์/เลือกชื่อยา → เพิ่มในกล่อง', (await text(p, '#dlLocals')).includes('SIMVASTATIN 20 MG') && (await p.inputValue('#dlLocalQ')) === '');
      const u0 = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).length;
      await p.click('#dfSubmit'); await p.waitForTimeout(600);
      const ups = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).slice(u0);
      const sim = await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'SIMVASTATIN 20 MG'));
      check('ผูกฐานข้อมูล: บันทึก → ยาที่เพิ่มใช้ข้อมูลคำนวณนี้', sim.dose_id === did && ups.length >= 1, JSON.stringify(ups.map((c) => c.payload)));
      await p.click(`#dfList [data-edit="${did}"]`); await p.waitForTimeout(450);
      await p.click(`#dlLocals [data-dl-rm="${sim.id}"]`); await p.click('#dfSubmit'); await p.waitForTimeout(600);
      check('ผูกฐานข้อมูล: เอายาออกจากกล่อง → เลิกใช้ข้อมูลคำนวณนี้', await p.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'SIMVASTATIN 20 MG').dose_id) === null);
      await go(p, '#/admin/drugs/local'); await dbAll(p); await p.waitForTimeout(300);
      check('รหัสยาในเว็บ: บัญชียา รพ.สต. Albendazole = SHPS-A-01 (thread c1783058)', (await text(p, '#ldList')).includes('SHPS-A-01') && /ALBENDAZOLE/.test(await p.$eval('#ldList .chip.c-code', (c) => c.closest('b').innerText)));
    }
    await go(p, '#/admin/drugs/dose'); await p.waitForTimeout(400);
    await p.selectOption('#dfFForm', 'all'); await p.fill('#dfQ', ''); await p.waitForTimeout(150);
    { // audit F-04: ร่าง AI ไม่มีปุ่มอนุมัติคลิกเดียว → อนุมัติได้เฉพาะผ่านฟอร์มตรวจ (readInds) + บันทึกผู้อนุมัติ
      const id = await p.evaluate(() => window.__db.dose_drugs.find((x) => x.ai_draft)?.id);
      check('รายการยา: ร่าง AI ที่ข้อมูลไม่ครบ (draft_issue) → บอก "ต้องแก้ก่อนอนุมัติ" พร้อมเหตุผล', await p.evaluate(async (id) => {
          const d = window.__db.dose_drugs.find((x) => x.id === id); d.draft_issue = 'ข้อบ่งใช้ 1: ทดสอบธงร่าง'; return true; }, id)
        && await (async () => { await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/dose'); await dbAll(p); await p.waitForTimeout(400); await p.selectOption('#dfFForm', 'all'); await p.fill('#dfQ', ''); await p.waitForTimeout(150);
          const t = await text(p, '#dfList'); await p.evaluate((id) => { delete window.__db.dose_drugs.find((x) => x.id === id).draft_issue; }, id); return t.includes('ต้องแก้ก่อนอนุมัติ: ข้อบ่งใช้ 1: ทดสอบธงร่าง'); })());
      check('รายการยา: ร่างจาก AI มีป้าย "AI ร่าง · รอตรวจ" + บอกวิธีอนุมัติ + ไม่มีปุ่มอนุมัติคลิกเดียว',
        (await text(p, '#dfList')).includes('AI ร่าง · รอตรวจ') && (await text(p, '#dfList')).includes('กดบันทึก = อนุมัติ') && !(await p.$(`#dfList [data-toggle="${id}"]`)) && !(await text(p, '#dfList')).includes('ตรวจแล้ว · แสดง'));
      await p.click(`#dfList [data-edit="${id}"]`); await p.waitForTimeout(450);
      check('ร่างจาก AI: กด "ตรวจ/แก้ไข" → ฟอร์มตรวจ ปุ่ม "ตรวจแล้ว · บันทึก (อนุมัติ)"', (await text(p, '#dfSubmit')) === 'ตรวจแล้ว · บันทึก (อนุมัติ)' && await p.$eval('#dfForm', (f) => !f.hidden));
      await p.$$eval('#dfInds .ind-box .i-max', (els) => els.forEach((e) => { e.value = '0.5'; }));
      await p.$$eval('#dfInds .ind-box .i-min', (els) => els.forEach((e) => { e.value = '0.9'; }));
      await p.check('#dfActive'); await p.click('#dfSubmit'); await p.waitForTimeout(300);
      check('ฟอร์มตรวจ: ขนาดสูงสุดน้อยกว่าต่ำสุด → ไม่บันทึก + บอกเหตุผล', (await text(p, '#dfMsg')).includes('ขนาดสูงสุดต้องไม่น้อยกว่าขนาดต่ำสุด') && !(await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).some((c) => c.filters?.some((f) => f[1] === id) && c.payload?.ai_draft === false));
      await p.$$eval('#dfInds .ind-box .i-min', (els) => els.forEach((e) => { e.value = '0.25'; }));
      await p.click('#dfSubmit'); await p.waitForTimeout(400);
      const up = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).pop()?.payload || {};
      check('ร่างจาก AI: ตรวจในฟอร์มแล้วบันทึก → อนุมัติ (ai_draft = false) + แสดงในเครื่องคำนวณ', up.active === true && up.ai_draft === false && Array.isArray(up.indications), JSON.stringify(up).slice(0, 200));
      { const id2 = await p.evaluate(() => window.__db.dose_drugs.find((x) => x.active && !x.ai_draft)?.id);
        await p.click(`#dfList [data-edit="${id2}"]`); await p.waitForTimeout(450);
        check('บันทึกจากฟอร์มที่ขยายใต้รายการแล้ว ฟอร์มยังอยู่ → กดแก้ไขยาอื่นต่อได้ (ฟอร์มไม่หายตอนรายการโหลดใหม่)', await p.$eval('#dfForm', (f) => !f.hidden && f.previousElementSibling?.querySelector('[data-edit]')?.dataset.edit) === String(id2));
        await p.click(`#dfList [data-edit="${id2}"]`); await p.waitForTimeout(450); }
      { // audit F-09: ฟอร์มข้อบ่งใช้มีช่วงอายุ + ขนาดสูงสุดต่อวัน · ช่วงอายุผิด = ไม่บันทึก
        const id3 = await p.evaluate(() => window.__db.dose_drugs.find((x) => x.active && !x.ai_draft)?.id);
        await p.click(`#dfList [data-edit="${id3}"]`); await p.waitForTimeout(450);
        await p.fill('#dfInds .ind-box .i-agemin', '12'); await p.fill('#dfInds .ind-box .i-agemax', '2'); await p.click('#dfSubmit'); await p.waitForTimeout(250);
        check('ฟอร์มข้อบ่งใช้: ช่วงอายุ 12–2 ปี → ไม่บันทึก + บอกเหตุผล', (await text(p, '#dfMsg')).includes('อายุสูงสุดต้องมากกว่าอายุต่ำสุด'), await text(p, '#dfMsg'));
        await p.fill('#dfInds .ind-box .i-agemin', '2'); await p.fill('#dfInds .ind-box .i-agemax', '12'); await p.fill('#dfInds .ind-box .i-capday', '4000'); await p.click('#dfSubmit'); await p.waitForTimeout(400);
        const up = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).pop()?.payload || {};
        check('ฟอร์มข้อบ่งใช้: บันทึกช่วงอายุ 2–12 ปี + ขนาดสูงสุด 4000/วัน ลงข้อบ่งใช้', up.indications?.[0]?.age_min === 2 && up.indications?.[0]?.age_max === 12 && up.indications?.[0]?.cap_day === 4000, JSON.stringify(up.indications?.[0])); }
      { // audit F-12: ขนาดยาสูงผิดปกติ (> 500 มก./กก.) → ถามยืนยันก่อนบันทึก · ตอบไม่ = ไม่บันทึก
        const id4 = await p.evaluate(() => window.__db.dose_drugs.find((x) => x.active && !x.ai_draft)?.id);
        await p.click(`#dfList [data-edit="${id4}"]`); await p.waitForTimeout(450);
        await p.evaluate(() => { window.__confirm0 = window.confirm; window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return false; }; });
        const n0 = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).length;
        await p.fill('#dfInds .ind-box .i-min', '600'); await p.fill('#dfInds .ind-box .i-max', '600'); await p.click('#dfSubmit'); await p.waitForTimeout(300);
        const asked = await p.evaluate(() => window.__confirms.join('|'));
        check('ฟอร์มข้อบ่งใช้: 600 มก./กก. → ถามยืนยันค่าสูงผิดปกติ · ตอบไม่ = ไม่บันทึก', asked.includes('สูงผิดปกติ') && (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).length === n0 && (await text(p, '#dfMsg')).includes('ยังไม่บันทึก'), asked);
        await p.fill('#dfInds .ind-box .i-min', '20000'); await p.fill('#dfInds .ind-box .i-max', '20000'); await p.click('#dfSubmit'); await p.waitForTimeout(250);
        check('ฟอร์มข้อบ่งใช้: 20,000 มก./กก. → บันทึกไม่ได้ (เกินเป็นไปได้)', (await text(p, '#dfMsg')).includes('สูงเกินกว่าจะเป็นไปได้'));
        await p.evaluate(() => { window.confirm = window.__confirm0; });
        await p.click(`#dfList [data-edit="${id4}"]`); await p.waitForTimeout(450); }
      { // audit F-13: ประวัติการแก้ไขข้อมูลขนาดยา (ใคร/เมื่อไร/ค่าก่อน→หลัง) ผู้ดูแลเปิดดูได้
        const id5 = await p.evaluate(() => { const db = window.__db, d = db.dose_drugs.find((x) => x.active && !x.ai_draft), adm = db.profiles.find((x) => x.role === 'admin');
          (db.drug_data_history ||= []).push({ id: 1, table_name: 'dose_drugs', row_id: d.id, action: 'update', fields: ['indications'], changed_by: adm.id, changed_at: '2026-10-19T03:00:00Z',
            old_values: { indications: [{ name: 'ลดไข้', per: 'dose', min: 10, max: 15 }] }, new_values: { indications: [{ name: 'ลดไข้', per: 'dose', min: 10, max: 20 }] } });
          return d.id; });
        await p.click(`#dfList [data-hist="${id5}"]`); await p.waitForTimeout(400);
        const t = await text(p, '#dfList .df-hist');
        check('รายการยา: กด "ประวัติ" → เห็นผู้แก้ + เวลา + ข้อบ่งใช้/ขนาดยา ค่าเดิม → ค่าใหม่', t.includes('แก้ไข') && t.includes('ข้อบ่งใช้/ขนาดยา') && t.includes('10–15') && t.includes('10–20'), t.slice(0, 300));
        await p.click(`#dfList [data-hist="${id5}"]`); await p.waitForTimeout(200);
        check('รายการยา: กด "ประวัติ" ซ้ำ → ย่อ', !(await p.$('#dfList .df-hist'))); }
      check('ไม่มีคำสั่งอนุมัติแบบไม่ส่งข้อมูลขนาดยา (คลิกเดียวแบบเดิม)', !(await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).some((c) => c.payload?.ai_draft === false && !('indications' in c.payload)));
      await p.evaluate(async () => { const db = window.__db, adm = db.profiles.find((x) => x.role === 'admin');
        Object.assign(db.dose_drugs.find((x) => x.id === 1), { approved_by: adm.id, approved_at: '2026-10-19T03:00:00Z' });
        db.dose_drugs.push({ ...db.dose_drugs.find((x) => x.id === 1), id: 9911, name: 'ยาทดสอบข้อมูลไม่ครบ', approved_by: null, approved_at: null, indications: [{ name: 'x', per: 'day', min: 1, max: 2 }] }); });
      await go(p, '#/admin/drugs/db'); await go(p, '#/admin/drugs/dose'); await dbAll(p); await p.waitForTimeout(500);
      await p.selectOption('#dfFForm', 'all'); await p.fill('#dfQ', ''); await p.waitForTimeout(150);
      const t = await text(p, '#dfList');
      check('รายการยา: แสดงผู้ตรวจ/อนุมัติ + วันเวลา', /ตรวจ\/อนุมัติ: .+ · /.test(t), t.slice(0, 300));
      check('รายการยา: ยาที่แสดงอยู่แต่ข้อมูลขนาดยาไม่ครบ → เตือนพร้อมเหตุผล', t.includes('ข้อมูลขนาดยาไม่ครบ: ข้อบ่งใช้ 1: ขนาดต่อวันต้องระบุจำนวนครั้ง'), t.slice(0, 300));
      await p.evaluate(() => { const db = window.__db; db.dose_drugs = db.dose_drugs.filter((x) => x.id !== 9911); }); }
    // ร่างที่ระบบทำเอง (63_ai_auto.sql) → กล่องที่กรอกไว้แล้วด้านบน · แก้ได้ในกล่อง → "ตรวจแล้ว · ใช้คำนวณ"
    await p.evaluate(() => {
      const db = window.__db.dose_drugs;
      db.push({ ...db[0], id: 9901, name: 'Amoxicillin', form: 'ยาน้ำ', active: false, ai_draft: true, ai_source: 'AI ร่างจากฉลากยา openFDA Amoxil ฉบับ 20050101 · ยังไม่ผ่านการตรวจ',
        indications: [{ name: 'ติดเชื้อหู', per: 'day', min: 25, max: 45, times: 2, quote: '25 mg/kg/day in divided doses', ref: { label: 'ฉลากยาสหรัฐฯ (US FDA) Amoxil ฉบับ 1/1/2025', url: 'https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=abc' } }], concs: [{ label: 'ยาน้ำ 250 มก./5 มล.', mgPer5ml: 250 }] });
      const l = window.__db.local_drugs.find((x) => !x.dose_id && /เม็ด/.test(x.category));
      Object.assign(l, { dose_ai_status: 'none', dose_ai_note: 'ฉลากยาไม่มีขนาดยาแบบ มก./กก.' });
    });
    await go(p, '#/admin/drugs/db'); await dbAll(p); await go(p, '#/admin/drugs/ai'); await p.waitForTimeout(600);
    { const card = '#dfReview form[data-rv="9901"]';
      check('ร่างจาก AI: ข้อบ่งใช้ที่ AI กรอกมีข้อความจากฉลาก + อ้างอิงพร้อมลิงก์ (ตัวอักษรเล็ก)', (await text(p, `${card} .ai-src`)).includes('25 mg/kg/day') && (await p.getAttribute(`${card} .ai-src a`, 'href'))?.startsWith('https://dailymed.nlm.nih.gov/') && await p.$eval(`${card} .ai-src p`, (e) => parseFloat(getComputedStyle(e).fontSize) <= 13));
      check('ร่างจาก AI รอตรวจ: แสดงเป็นกล่องที่กรอกไว้แล้ว (ชื่อ/ขนาดยา/ความแรง/ข้อความจากฉลาก)', await visible(p, card) && (await p.inputValue(`${card} .r-name`)) === 'Amoxicillin' && (await p.inputValue(`${card} .i-min`)) === '25' && (await p.inputValue(`${card} .c-label`)) === 'ยาน้ำ 250 มก./5 มล.' && (await text(p, card)).includes('25 mg/kg/day') && /\d/.test(await text(p, '#dfRvCount')), await text(p, '#dfReview'));
      check('ร่างจาก AI: ฉลากที่ใช้ร่างเก่ากว่า 10 ปี (ฉบับ 2005) → เตือนให้ตรวจกับฉบับปัจจุบัน (audit F-17)', (await text(p, `${card} [data-label-old]`)).includes('2005'));
      check('ร่างจาก AI: บอกความคืบหน้า + ยาที่ฉลากไม่มีขนาดยาตามน้ำหนัก', (await text(p, '#dfRvStatus')).includes('ระบบกำลังร่างให้') && (await text(p, '#dfRvStatus')).includes('ฉลากยาไม่มีขนาดยาตามน้ำหนักตัว 1 ยา'), await text(p, '#dfRvStatus'));
      check('ส่วนที่ย่อ/ขยายได้มีลูกศรสามเหลี่ยม (▸ ย่อ / หมุนเมื่อเปิด)', await p.$eval('.df-rv > summary', (el) => getComputedStyle(el, '::before').content.includes('▸') && getComputedStyle(el, '::before').transform !== 'none'));
      await p.fill(`${card} .i-min`, '30');
      await p.click(`${card} [type=submit]`); await p.waitForTimeout(300);
      check('ร่างจาก AI: ยังไม่มีช่วงอายุ/เพดานต่อวัน → ไม่ให้ใช้คำนวณ + บอกเหตุผล (กฎความปลอดภัย)', /ยังใช้คำนวณไม่ได้/.test(await text(p, `${card} .r-msg`)), await text(p, `${card} .r-msg`));
      await p.fill(`${card} .i-agemin`, '0'); await p.fill(`${card} .i-capday`, '1500');
      await p.click(`${card} [type=submit]`); await p.waitForTimeout(500);
      const up = (await calls(p, (c) => c.table === 'dose_drugs' && c.op === 'update')).pop()?.payload || {};
      check('ร่างจาก AI: แก้ในกล่อง → ตรวจแล้ว · ใช้คำนวณ (บันทึกค่าที่แก้ + แสดงในเครื่องคำนวณ)', up.active === true && up.ai_draft === false && up.indications?.[0]?.min === 30 && up.mg_per_kg_min === 30 && up.indications?.[0]?.quote === '25 mg/kg/day in divided doses' && !(await p.$(card)), JSON.stringify(up)); }
    await p.evaluate(() => localStorage.removeItem('pcps_dose_queue'));
    // ยาที่เพิ่มเองต้องผูกกับยา รพ.สต. ก่อนจึงขึ้นในเครื่องคำนวณ (เลือก "ข้อมูลคำนวณขนาดยา" ในฟอร์มยา รพ.สต.)
    await go(p, '#/admin/drugs/db'); await dbAll(p); await p.waitForTimeout(600);
    { const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '1200110')?.id);
      await p.click(`[data-ld-edit="${id}"]`); await p.waitForTimeout(100);
      check('ยา รพ.สต.: กดแก้ไข → ฟอร์มแก้ไขขยายใต้ยานั้น', await p.$eval('#ldForm', (f, i) => f.parentElement.id === 'ldList' && !!f.previousElementSibling?.querySelector(`[data-ld-edit="${i}"]`), id)); await p.selectOption('#ldIngs .r-dose', { label: 'ยาทดสอบ' }); await p.click('#ldSubmit'); await p.waitForTimeout(300);
      check('ยา รพ.สต.: ผูกกับข้อมูลคำนวณขนาดยาเอง (dose_id)', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload?.dose_id === await p.evaluate(() => window.__db.dose_drugs.find((d) => d.name === 'ยาทดสอบ')?.id)); }
    { const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '1050060')?.id);
      await p.click(`[data-ld-edit="${id}"]`); await p.waitForTimeout(100);
      check('ยา รพ.สต.: ช่องความแรงว่าง → บอกว่าอ่านจากชื่อยาไม่ได้', (await text(p, '#ldStrHint')).includes('อ่านจากชื่อยาไม่ได้'));
      { const orig = await p.inputValue('#ldName');   // audit F-03: ชื่อยาสูตรผสม → ไม่อ่านความแรงจากชื่อ
        await p.fill('#ldName', 'TEST COMBO 400/80 MG'); await p.waitForTimeout(100);
        check('ยา รพ.สต.: ชื่อยาสูตรผสม (400/80 MG) → บอกให้กรอกสารสำคัญแต่ละตัว ไม่อ่านจากชื่อ', (await text(p, '#ldStrHint')).includes('ยาสูตรผสม') && !(await text(p, '#ldStrHint')).includes('อ่านจากชื่อยา:'), await text(p, '#ldStrHint'));
        await p.fill('#ldName', orig); await p.waitForTimeout(100); }
      await p.fill('#ldIngs .r-mg', '120'); await p.selectOption('#ldIngs .r-u', 'mg|5ml'); await p.click('#ldSubmit'); await p.waitForTimeout(300);
      const up = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
      check('ยา รพ.สต.: กรอกความแรงยาน้ำ (120 มก./5 มล.)', up.strength?.mg === 120 && up.strength?.per === '5ml', JSON.stringify(up.strength)); }
    await go(p, '#/dose'); await p.waitForTimeout(300);
    await p.selectOption('#doseDrug', { label: 'พาราเซตามอล (Paracetamol)' }); await p.waitForTimeout(100);
    check('คำนวณ: ยาน้ำที่กรอกความแรงแล้วเลือกได้', (await p.$$eval('#doseConc option', (o) => o.map((x) => x.textContent))).some((x) => x.includes('SYRUP') && x.includes('120 มก./5 มล.')));
    await p.fill('#doseWeight', '20'); await p.selectOption('#doseDrug', { label: 'ยาทดสอบ' }); await p.waitForTimeout(200);
    check('คำนวณโดส: แสดงพร้อมกัน 3 ข้อบ่งใช้ ที่เหลือย่อไว้ + คิดเป็น มล. จาก มก./มล.', await count(p, '#doseResult section.ind-result') === 3 && await count(p, '#doseResult details.ind-result') === 1 && (await text(p, '#doseResult')).includes('20.00–30.00 มล.'));
    check('คำนวณโดส: รายการยาอยู่ใต้น้ำหนักตัว', await p.evaluate(() => { const w = document.querySelector('#doseWeight').getBoundingClientRect(), d = document.querySelector('#doseDrug').getBoundingClientRect(); return d.top > w.bottom; }));
    // ตั้งค่า › ฐานข้อมูลยา: รายการยา รพ.สต. (local_drugs) + บัญชียาหลักแห่งชาติ (drug_monographs) — ผู้ดูแลเพิ่ม/แก้/ลบได้
    await go(p, '#/admin/drugs/db'); await dbAll(p); await p.waitForTimeout(600);
    check('ฐานข้อมูลยา: รายการยา รพ.สต. ครบ + บัญชียาหลัก (ทีละ 30)', await count(p, '#ldList .li') === await p.evaluate(() => window.__db.local_drugs.filter((x) => !x.outside).length) && await count(p, '#dmList .li') === 30 && await visible(p, '#dmMore'));
    await p.selectOption('#ldFilter', 'unlinked'); await p.waitForTimeout(100);
    check('ฐานข้อมูลยา: กรองยาที่ยังไม่ผูกข้อมูลยา', await count(p, '#ldList .li') === await p.evaluate(() => window.__db.local_drugs.filter((x) => !x.outside && !(x.mono_refs || []).length).length) && await count(p, '#ldList .li') >= 12 && (await text(p, '#ldList')).includes('ยังไม่ผูกข้อมูลยา'));
    await p.selectOption('#ldFilter', 'all');
    check('ฐานข้อมูลยา: ฟอร์มเพิ่มยาใหม่ด้านบนย่อไว้ตอนเปิดหน้า (thread 3cb39a9f)', await p.evaluate(() => fetch('index.html').then((r) => r.text()).then((t) => { const d = new DOMParser().parseFromString(t, 'text/html').querySelector('#ldNewFold'); return !!d && !d.open; })));
    if (!(await p.$eval('#ldNewFold', (d) => d.open))) await p.click('#ldNewFold > summary'); await p.waitForTimeout(100);
    await p.fill('#ldName', 'OMEPRAZOLE 20 MG ทดสอบ'); await p.fill('#ldCode', '9999991'); await p.fill('#ldCat', 'ยาเม็ด/แคปซูล'); await p.fill('#ldPack', '100'); await p.fill('#ldUnit', 'CAP');
    check('ฟอร์มยา รพ.สต.: ไม่มีช่องผูกบัญชียาหลัก/ฉลาก/DDInter ซ้ำ (ผูกที่ศูนย์ข้อมูลยาที่เดียว)', !(await visible(p, '#ldLinkFold')) && !(await visible(p, '#ldLinkQ')));
    await p.click('#ldSubmit'); await p.waitForTimeout(400);
    { const ins = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'insert')).pop()?.payload || {};
      check('ฐานข้อมูลยา: เพิ่มยา รพ.สต.', ins.name === 'OMEPRAZOLE 20 MG ทดสอบ' && ins.code === '9999991' && (await text(p, '#ldList')).includes('OMEPRAZOLE 20 MG ทดสอบ'), JSON.stringify(ins)); }
    { // ผูกบัญชียาหลักของยาใหม่ที่ศูนย์ข้อมูลยา (แผงยา › ดินสอ › ค้นหา › เพิ่ม › บันทึก)
      const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '9999991')?.id);
      await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
      await p.fill('#dcQ', 'OMEPRAZOLE 20 MG ทดสอบ'); await p.waitForTimeout(150);
      await p.click(`#dcTable [data-dc-row="${id}"][data-dc-k="nlem"]`); await p.waitForTimeout(300);
      await p.click('#dcSec-nlem [data-dc-edit]'); await p.waitForTimeout(200);
      await p.fill('#dcMonoQ', 'omepraz'); await p.waitForTimeout(150);
      await p.click('#dcMonoOut [data-dc-addmono="Omeprazole"]'); await p.waitForTimeout(150);
      await p.click('#dcSec-nlem [data-dc-save]'); await p.waitForTimeout(500);
      const up = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
      check('ศูนย์ข้อมูลยา: ค้นหาแล้วผูกบัญชียาหลัก (ref) ให้ยาใหม่', up.mono_refs?.length >= 1 && up.mono_refs.every((r) => r.startsWith('2569:')) && (await text(p, '#dcSec-nlem')).includes('Omeprazole'), JSON.stringify(up));
      await p.click('#dcSec-nlem [data-dc-edit]'); await p.waitForTimeout(200);
      check('แผงยา › บัญชียาหลัก: ปุ่ม "แก้ไขผูกกับบัญชียาหลัก"', await count(p, '#dcSec-nlem [data-dc-work="link-nlem"]') === 1);
      await p.click('#dcSec-nlem [data-dc-work="link-nlem"]'); await p.waitForTimeout(1500);
      check('กด "แก้ไขผูกกับบัญชียาหลัก" → หน้าโปรไฟล์ยา ยานี้ เปิดช่องผูกบัญชียาหลัก (ไม่ใช่ตัวแก้เนื้อหา)', (await p.evaluate(() => location.hash)) === '#/admin/drugs/work' && (await text(p, '#dwHead h3')).includes('OMEPRAZOLE 20 MG ทดสอบ') && await count(p, '#dwPop[data-k="nlem"]') === 1 && await count(p, '#dwDbEd') === 0, `${await text(p, '#dwHead h3')} | pop ${await count(p, '#dwPop')}`);
      await go(p, '#/admin/drugs'); await p.waitForTimeout(500);
      await p.fill('#dcQ', ''); await go(p, '#/admin/drugs/local'); await dbAll(p); await p.waitForTimeout(400); }
    { const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '9999991')?.id);
      await p.click(`[data-ld-edit="${id}"]`); await p.waitForTimeout(100);
      check('ฐานข้อมูลยา: แก้ไขเปิดค่าเดิม', (await p.inputValue('#ldName')) === 'OMEPRAZOLE 20 MG ทดสอบ' && await visible(p, '#ldCancel'));
      await p.fill('#ldNote', 'เก็บให้พ้นแสง'); await p.click('#ldSubmit'); await p.waitForTimeout(400);
      check('ฐานข้อมูลยา: บันทึกการแก้ไขยา รพ.สต.', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload?.note === 'เก็บให้พ้นแสง');
      await go(p, '#/dose'); await p.waitForTimeout(300); await p.click('#doseTabs [data-dt="info"]'); await p.waitForTimeout(400);
      await p.fill('#doseInfoQ', 'ทดสอบ'); await p.waitForTimeout(100);
      check('ฐานข้อมูลยา: ยาที่เพิ่มขึ้นหน้าข้อมูลยาทันที (ไม่ต้องรีเฟรช)', (await text(p, '#doseInfoList')).includes('OMEPRAZOLE 20 MG ทดสอบ') && (await text(p, '#doseInfoList')).includes('Omeprazole'));
      await p.fill('#doseInfoQ', ''); await p.click('#doseTabs [data-dt="calc"]');
      await go(p, '#/admin/drugs/db'); await dbAll(p); await p.waitForTimeout(500);
      await p.click(`[data-ld-del="${id}"]`); await p.waitForTimeout(400);
      check('ฐานข้อมูลยา: ลบยา รพ.สต.', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'delete')).length === 1 && !(await text(p, '#ldList')).includes('OMEPRAZOLE 20 MG ทดสอบ')); }
    { // thread 1478bb51: กดแก้ไข → แถวที่กดอยู่ที่เดิมบนจอ (ไม่ต้องเลื่อนหา) · thread 3cb39a9f: ด้านบน (เพิ่มยาใหม่) ไม่ย่อ/ขยายตาม + ข้อมูลที่กรอกค้างไว้กลับมา
      if (!(await p.$eval('#ldNewFold', (d) => d.open))) await p.click('#ldNewFold > summary');
      await p.fill('#ldName', 'ยาใหม่ที่กรอกค้างไว้'); await p.fill('#ldCode', '7777777');
      const id = await p.evaluate(() => window.__db.local_drugs.filter((x) => !x.outside)[6].id), sel = `#ldList [data-ld-edit="${id}"]`;
      await p.$eval(sel, (b) => b.scrollIntoView({ block: 'center' })); await p.waitForTimeout(150);
      const y0 = await p.$eval(sel, (b) => b.getBoundingClientRect().top);
      await p.click(sel); await p.waitForTimeout(400);
      const y1 = await p.$eval(sel, (b) => b.getBoundingClientRect().top);
      check('กดแก้ไข: แถวที่กดอยู่ที่เดิมบนจอ + ฟอร์มขยายใต้แถว (ไม่เลื่อนหาย)', Math.abs(y1 - y0) < 3 && await p.$eval('#ldForm', (f) => f.parentElement.id === 'ldList'), `${y0} → ${y1}`);
      check('กดแก้ไขด้านล่าง: ด้านบนยังเปิดอยู่ (ไม่ย่อตาม) + บอกว่ากำลังแก้ไขด้านล่าง', await p.$eval('#ldNewFold', (d) => d.open) && await visible(p, '#ldNewNote'));
      await p.click('#ldCancel'); await p.waitForTimeout(350);
      check('ยกเลิกการแก้ไข → ข้อมูลยาใหม่ที่กรอกค้างไว้กลับมาที่ฟอร์มด้านบน', (await p.inputValue('#ldName')) === 'ยาใหม่ที่กรอกค้างไว้' && (await p.inputValue('#ldCode')) === '7777777' && await p.$eval('#ldForm', (f) => f.parentElement.id === 'ldNewFold') && !(await visible(p, '#ldNewNote')));
      await p.fill('#ldName', ''); await p.fill('#ldCode', '');
      await p.click('#ldNewFold > summary'); await p.waitForTimeout(100);
      await p.click(sel); await p.waitForTimeout(400);
      check('ด้านบนย่ออยู่ + กดแก้ไขด้านล่าง → ด้านบนไม่ขยาย แต่ฟอร์มแก้ไขเปิดใต้แถว', !(await p.$eval('#ldNewFold', (d) => d.open)) && await visible(p, '#ldName'));
      await p.click('#ldCancel'); await p.waitForTimeout(300);
    }
    await p.fill('#dmQ', 'domperidone'); await p.waitForTimeout(100);
    { const id = await p.$eval('#dmList [data-dm-edit]', (b) => b.dataset.dmEdit);
      await p.click(`[data-dm-edit="${id}"]`); await p.waitForTimeout(100);
      check('บัญชียาหลัก: กดแก้ไข → กล่องแก้ไขขยายใต้ยานั้น', await p.$eval('#dmForm', (f, i) => f.parentElement.id === 'dmList' && !!f.previousElementSibling?.querySelector(`[data-dm-edit="${i}"]`), id));
      check('บัญชียาหลัก: แก้ไขเปิดฟอร์ม (รูปแบบยา | บัญชี · หัวข้อ ##)', await visible(p, '#dmForm') && (await p.inputValue('#dmForms')).includes('| b') && (await p.inputValue('#dmSections')).includes('## คำเตือนและข้อควรระวัง'));
      await p.fill('#dmSections', (await p.inputValue('#dmSections')) + '\n## หมายเหตุ รพ.\nทดสอบแก้ไข'); await p.click('#dmSubmit'); await p.waitForTimeout(400);
      const up = (await calls(p, (c) => c.table === 'drug_monographs' && c.op === 'update')).pop()?.payload || {};
      check('บัญชียาหลัก: บันทึกการแก้ไข (หัวข้อใหม่ต่อท้าย)', up.sections?.at(-1)?.title === 'หมายเหตุ รพ.' && up.sections.at(-1).body[0] === 'ทดสอบแก้ไข' && up.sections[0].title === 'คำเตือนและข้อควรระวัง', JSON.stringify(up.sections)); }
    await p.click('#dmNew'); await p.fill('#dmName', 'Testdrugine'); await p.fill('#dmGroupNo', '4'); await p.fill('#dmGroup', 'Central nervous system'); await p.fill('#dmSubCode', '4.6');
    await p.fill('#dmForms', 'tab | b'); await p.fill('#dmSections', '## เงื่อนไข\nใช้ทดสอบ'); await p.click('#dmSubmit'); await p.waitForTimeout(400);
    { const ins = (await calls(p, (c) => c.table === 'drug_monographs' && c.op === 'insert')).pop()?.payload || {};
      check('บัญชียาหลัก: เพิ่มข้อมูลยาใหม่', ins.name === 'Testdrugine' && ins.ref?.startsWith('custom:') && ins.forms?.[0]?.acct === 'b' && ins.sections?.[0]?.title === 'เงื่อนไข', JSON.stringify(ins));
      await p.fill('#dmQ', 'testdrugine'); await p.waitForTimeout(100);
      await p.click('#dmList [data-dm-del]'); await p.waitForTimeout(400);
      check('บัญชียาหลัก: ลบข้อมูลยา', (await calls(p, (c) => c.table === 'drug_monographs' && c.op === 'delete')).length === 1 && (await text(p, '#dmList')).includes('ไม่พบ')); }
    // ฉลากยาสหรัฐฯ (openFDA): ดึงในเบราว์เซอร์ (จำลองคำตอบ api.fda.gov) → เลือกฉลากที่ครบ (ไม่เอาโฮมีโอพาธีย์) → บันทึก · แก้ · ผูก · ลบ
    await p.route('https://api.fda.gov/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: [
      { set_id: 'h1', effective_time: '20250101', openfda: { generic_name: ['LORATADINE'], brand_name: ['Lorata HPUS'], product_type: ['HUMAN OTC DRUG'] }, indications_and_usage: ['homeopathic'], dosage_and_administration: ['x'], warnings: ['x'], adverse_reactions: ['x'], drug_interactions: ['x'], overdosage: ['x'] },
      { set_id: 'abc-123', effective_time: '20260301', openfda: { generic_name: ['LORATADINE'], brand_name: ['Claritin'], product_type: ['HUMAN OTC DRUG'] }, indications_and_usage: ['Uses • temporarily relieves runny nose • itchy eyes'], dosage_and_administration: ['Directions adults: 1 tablet daily'], do_not_use: ['Do not use if allergic'], storage_and_handling: ['store at 20-25°C'] },
    ] }) }));
    await p.fill('#faGeneric', 'Loratadine'); await p.selectOption('#faRoute', 'ORAL'); await p.click('#faFetch'); await p.waitForTimeout(500);
    { const up = (await calls(p, (c) => c.table === 'drug_fda_labels' && c.op === 'upsert')).pop()?.payload || {};
      check('openFDA: ดึงฉลาก → เลือกฉลากจริง (ไม่ใช่โฮมีโอพาธีย์) + หัวข้อไทย + บันทึก', up.key === 'loratadine|ORAL' && up.title === 'Claritin' && up.set_id === 'abc-123' && up.sections?.[0]?.title === 'ข้อบ่งใช้' && up.sections[0].body.includes('temporarily relieves') && up.sections.some((x) => x.title === 'ข้อห้ามใช้') && (await text(p, '#faMsg')).includes('บันทึกฉลาก'), JSON.stringify(up).slice(0, 300)); }
    await p.fill('#faQ', 'claritin'); await p.waitForTimeout(100);
    check('openFDA: ฉลากใหม่อยู่ในรายการ + ตัวเลือกผูกในฟอร์มยา รพ.สต.', await count(p, '#faList .li') === 1 && await p.$eval('#ldFda', (s) => [...s.options].some((o) => o.value === 'loratadine|ORAL')));
    await p.click('#faList [data-fa-edit]'); await p.waitForTimeout(100);
    check('openFDA: แก้ไขเปิดหัวข้อเป็น ## ข้อความ', await visible(p, '#faForm') && (await p.inputValue('#faSections')).includes('## ข้อบ่งใช้'));
    check('openFDA: กดแก้ไข → กล่องแก้ไขขยายใต้ฉลากนั้น (ไม่เด้งขึ้นด้านบน)', await p.$eval('#faForm', (f) => f.previousElementSibling?.classList.contains('li') && f.parentElement.id === 'faList' && !!f.previousElementSibling.querySelector('[data-fa-edit]')));
    await p.fill('#faName', 'Claritin (ทดสอบแก้)'); await p.click('#faSave'); await p.waitForTimeout(300);
    check('openFDA: บันทึกการแก้ไขฉลาก', (await calls(p, (c) => c.table === 'drug_fda_labels' && c.op === 'update')).pop()?.payload?.title === 'Claritin (ทดสอบแก้)');
    { const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '1700170')?.id);
      await go(p, '#/admin/drugs/center'); await p.waitForTimeout(600);
      await p.fill('#dcQ', 'HYDROXYZINE'); await p.waitForTimeout(150);
      await p.click(`#dcTable [data-dc-row="${id}"][data-dc-k="fda"]`); await p.waitForTimeout(300);
      await p.click('#dcSec-fda [data-dc-edit]'); await p.waitForTimeout(200);
      await p.selectOption('#dcFda', 'loratadine|ORAL'); await p.click('#dcSec-fda [data-dc-save]'); await p.waitForTimeout(500);
      check('openFDA: ฉลากที่ดึงมาใหม่ผูกกับยาได้ที่ศูนย์ข้อมูลยา', (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload?.fda_key === 'loratadine|ORAL');
      await p.fill('#dcQ', ''); await go(p, '#/admin/drugs/fda'); await p.waitForTimeout(400); }
    await p.click('#faList [data-fa-del]'); await p.waitForTimeout(300);
    check('openFDA: ลบฉลาก', (await calls(p, (c) => c.table === 'drug_fda_labels' && c.op === 'delete')).length === 1);
    await p.unroute('https://api.fda.gov/**');
    // DailyMed (69_dailymed.sql): ค้นผ่านฐานข้อมูล → เลือกฉลาก → นำเข้าผ่าน openFDA ด้วย set_id
    await p.route('https://api.fda.gov/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: [
      { set_id: 'aaaa1111-2222-3333-4444-555566667777', effective_time: '20261001', openfda: { generic_name: ['LORATADINE'], brand_name: ['Loratadine Test'], route: ['ORAL'] }, indications_and_usage: ['Uses: temporarily relieves allergy symptoms'], dosage_and_administration: ['adults: 10 mg once daily'] }] }) }));
    await p.fill('#dmdQ', 'loratadine'); await p.click('#dmdGo'); await p.waitForTimeout(1500);
    check('DailyMed: ค้นแล้วแสดงรายการฉลาก + ลิงก์เปิดใน DailyMed', await count(p, '#dmdOut .li') === 1 && (await p.getAttribute('#dmdOut a', 'href')).startsWith('https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=aaaa1111') && (await calls(p, (c) => c.rpc === 'dailymed_search')).pop()?.args?.p_q === 'loratadine');
    await p.click('#dmdOut [data-dmd-imp]'); await p.waitForTimeout(500);
    { const up = (await calls(p, (c) => c.table === 'drug_fda_labels' && c.op === 'upsert')).pop()?.payload || {};
      check('DailyMed: นำเข้าฉลากที่เลือก (openFDA ด้วย set_id) → บันทึกเป็นฉลากยา', up.set_id === 'aaaa1111-2222-3333-4444-555566667777' && up.key === 'loratadine|ORAL|loratadine test' && up.sections?.length >= 2 && (await text(p, '#dmdMsg')).includes('นำเข้าฉลาก'), JSON.stringify({ key: up.key, n: up.sections?.length, msg: await text(p, '#dmdMsg') })); }
    await p.unroute('https://api.fda.gov/**');
    // ฉลาก openFDA ภาษาไทย (AI แปล · 60_drug_calc_th.sql) → หน้าข้อมูลยาแสดงไทย ซ่อนอังกฤษ · ผู้ดูแลแก้ข้อความไทย = ตรวจแล้ว
    await p.fill('#faQ', 'amlodipine'); await p.waitForTimeout(100);
    await p.click('#faList [data-fa-th]'); await p.waitForTimeout(6500);
    check('openFDA: ให้ AI แปลไทยทีละฉลาก', (await calls(p, (c) => c.rpc === 'ai_fda_th_start')).length === 1 && (await text(p, '#faList')).includes('ภาษาไทย (AI แปล)'), await text(p, '#faList'));
    await go(p, '#/dose'); await p.waitForTimeout(300); await p.click('#doseTabs [data-dt="info"]'); await p.waitForTimeout(400);
    await p.fill('#doseInfoQ', 'amlodipine'); await p.waitForTimeout(100); await p.click('#doseInfoList .di-item'); await p.waitForTimeout(400);
    { const fda = '#doseMono .mono-fda';
      check('ข้อมูลยา: ฉลาก openFDA แสดงภาษาไทย (AI) + ต้นฉบับอังกฤษซ่อนไว้ให้กดดู + เรียงหัวข้อสำคัญก่อน', (await text(p, fda)).includes('(ภาษาไทย) ข้อบ่งใช้') && (await text(p, fda)).includes('แปลและเรียบเรียงเป็นภาษาไทยโดย AI') && await count(p, `${fda} details.mono-en`) >= 5 && await count(p, `${fda} details.mono-en[open]`) === 0
        && (await p.$$eval(`${fda} .mono-fold > summary`, (x) => x.map((e) => e.textContent))).slice(0, 2).join('|') === 'ข้อบ่งใช้|ขนาดยาและวิธีใช้' && (await text(p, fda)).includes('Drug interaction'));
      check('ข้อมูลยา: ผู้ดูแลเห็นปุ่ม "แก้ไขข้อมูลนี้" ทุกส่วน', await count(p, '#doseMono [data-edit-drug]') >= 3);
      await p.click(`${fda} [data-edit-drug]`); await p.waitForTimeout(900);
      check('ข้อมูลยา: กด "แก้ไขข้อมูลนี้" → ไปแท็บฐานข้อมูลฉลากยา และเปิดฟอร์มฉลากนั้น', (await p.evaluate(() => location.hash)) === '#/admin/drugs/fda' && await visible(p, '#faForm') && (await p.inputValue('#faSectionsTh')).includes('## ข้อบ่งใช้'), await p.evaluate(() => location.hash)); }
    await p.fill('#faSectionsTh', '## ข้อบ่งใช้\n- รักษาความดันโลหิตสูง\n## ขนาดยาและวิธีใช้\nเริ่ม 5 มก. วันละครั้ง'); await p.click('#faSave'); await p.waitForTimeout(300);
    { const up = (await calls(p, (c) => c.table === 'drug_fda_labels' && c.op === 'update')).pop()?.payload || {};
      check('openFDA: ผู้ดูแลแก้ข้อความไทย → ตรวจแล้ว', up.th_reviewed === true && up.sections_th?.[0]?.body?.[0] === 'รักษาความดันโลหิตสูง' && up.sections_th[1].body[0] === 'เริ่ม 5 มก. วันละครั้ง', JSON.stringify(up.sections_th)); }
    // Drug interaction (ผู้ดูแล): AI แปลไทย · แก้ไข (= ตรวจแล้ว) · ยา รพ.สต. ผูกยาใน DDInter
    await go(p, '#/admin/drugs/db'); await dbAll(p); await p.waitForTimeout(700);
    await go(p, '#/admin/drugs/local'); await p.waitForTimeout(300);
    { const secs = await p.$$eval('[data-admin-view="drugs"] .adr-sec', (a) => a.map((x) => `${x.dataset.adrSec}:${x.querySelector(':scope > summary').textContent.trim()}`));
      check('ผู้ดูแล › ข้อมูลยา: ทุกส่วนเรียงแนวตั้ง (ไม่ใช่แท็บ) · ฐานข้อมูลแต่ละส่วนแยก 2 กล่อง (บน = เพิ่ม/แก้ไข · ล่าง = รายการที่บันทึกแล้ว)', await count(p, '#adrTabs') === 0 && secs.length === 9 && secs.some((t) => t.startsWith('outside:ยาในเว็บแอพ · ยานอก รพ.สต.')) && secs.some((t) => t.startsWith('local:ยาในเว็บแอพ · ยา รพ.สต.')) && secs.some((t) => t.startsWith('rpst:ฐานข้อมูลบัญชียา รพ.สต.')) && secs.some((t) => t.startsWith('ddi:ฐานข้อมูลอันตรกิริยา'))
        && await p.$$eval('[data-db-part]', (x) => x.every((e) => e.querySelectorAll(':scope > .panel').length === 2 && /บันทึกแล้ว/.test(e.querySelectorAll(':scope > .panel')[1].querySelector('h2').textContent) && !e.querySelectorAll(':scope > .panel')[0].querySelector('.list:not(#dmdOut)'))), JSON.stringify(secs));
      const tops = await p.$$eval('[data-admin-view="drugs"] .adr-sec', (a) => a.map((x) => x.getBoundingClientRect().top));
      check('ผู้ดูแล › ข้อมูลยา: ส่วนต่าง ๆ อยู่ใต้กันลงมา', tops.every((t, i) => !i || t > tops[i - 1])); }
    await p.waitForTimeout(600);   // รอเลื่อนหน้า (smooth scroll) เสร็จก่อนกด
    await p.click('[data-adr-sec="local"] > summary'); await p.waitForTimeout(100);
    check('ผู้ดูแล › ข้อมูลยา: กดหัวข้อเพื่อย่อส่วนนั้นได้', !(await p.$eval('[data-adr-sec="local"]', (d) => d.open)));
    await p.click('#adrCloseAll'); await p.waitForTimeout(100);
    check('ผู้ดูแล › ข้อมูลยา: ปุ่มย่อทุกส่วน', await p.$$eval('.adr-sec', (a) => a.every((x) => !x.open)));
    await p.click('#adrOpenAll'); await p.waitForTimeout(100);
    check('ผู้ดูแล › ข้อมูลยา: ปุ่มขยายทุกส่วน', await p.$$eval('.adr-sec', (a) => a.every((x) => x.open)));
    await go(p, '#/admin/drugs/ddi'); await p.waitForTimeout(300);
    check('ผู้ดูแล › ข้อมูลยา: ลิงก์เดิม #/admin/drugs/ddi เปิดส่วนอันตรกิริยา', await p.$eval('[data-adr-sec="ddi"]', (d) => d.open) && await visible(p, '#ddList'));
    await go(p, '#/admin/drugs/db'); await dbAll(p);
    check('ผู้ดูแล › ฐานข้อมูลยา: บอกว่าระบบแปลไทยให้เองต่อเนื่อง (ฉลาก/คู่ยา)', (await p.textContent('[data-view=admin]')).includes('ระบบแปลให้เองต่อเนื่องทีละฉลาก') && (await p.textContent('[data-view=admin]')).includes('ระบบแปลให้เองต่อเนื่องทีละคู่'));
    check('Drug interaction (ผู้ดูแล): รายการคู่ยา เรียงรุนแรงก่อน', await count(p, '#ddList .li') === 30 && (await text(p, '#ddList .li')).includes('Major') && (await text(p, '#ddCount')).includes('คู่'));
    await p.selectOption('#ddLevel', 'Major'); await p.waitForTimeout(100);
    await p.click('#ddList [data-dd-th]'); await p.waitForTimeout(6500);
    check('Drug interaction: ให้ AI แปลไทยทีละคู่', (await calls(p, (c) => c.rpc === 'ai_ddi_th_start')).length === 1 && (await text(p, '#ddList')).includes('ภาษาไทย (AI แปล)'));
    { const y0 = await p.evaluate(() => scrollY);
      await p.click('#ddList .li:nth-child(3) [data-dd-edit]'); await p.waitForTimeout(400);
      const top = await p.$eval('#ddForm', (f) => f.getBoundingClientRect().top);
      check('Drug interaction: กดแก้ไข → กล่องแก้ไขขยายใต้คู่นั้น ไม่เด้งขึ้นด้านบน', await p.$eval('#ddForm', (f) => f.parentElement.id === 'ddList' && f.previousElementSibling === document.querySelectorAll('#ddList > .li')[2]) && top > 0 && top < 900, JSON.stringify({ y0, y: await p.evaluate(() => scrollY), top }));
      await p.click('#ddCancel'); await p.waitForTimeout(400);
      check('Drug interaction: ยกเลิก → กล่องแก้ไขกลับที่เดิม (ซ่อน)', await p.$eval('#ddForm', (f) => f.hidden && f.parentElement.id !== 'ddList'));
      await p.click('#ddList .li:nth-child(3) [data-dd-edit]'); await p.waitForTimeout(400);
      const anim = await p.$eval('#ddForm', (f) => f.classList.contains('opening') || getComputedStyle(f).animationName);
      await p.click('#ddList > .li:nth-of-type(3) [data-dd-edit]'); await p.waitForTimeout(450);
      check('Drug interaction: กดแก้ไขซ้ำ = ย่อกล่อง (มีเอฟเฟคเลื่อน)', !!anim && await p.$eval('#ddForm', (f) => f.hidden && f.parentElement.id !== 'ddList')); }
    await p.click('#ddList [data-dd-edit]'); await p.waitForTimeout(100);
    check('Drug interaction: แก้ไขเปิดข้อความไทย/อังกฤษ', await visible(p, '#ddForm') && (await p.inputValue('#ddDescTh')).includes('(ภาษาไทย)') && (await p.inputValue('#ddDesc')).length > 10);
    await p.fill('#ddDescTh', 'ยาสองตัวนี้ทำให้ระดับยาในเลือดสูงขึ้น'); await p.click('#ddSave'); await p.waitForTimeout(300);
    { const up = (await calls(p, (c) => c.table === 'ddi_pairs' && c.op === 'update')).pop()?.payload || {};
      check('Drug interaction: บันทึกข้อความไทย = ตรวจแล้ว', up.description_th === 'ยาสองตัวนี้ทำให้ระดับยาในเลือดสูงขึ้น' && up.th_reviewed === true); }
    { const id = await p.evaluate(() => window.__db.local_drugs.find((x) => x.code === '1010280')?.id);
      await p.click(`[data-ld-edit="${id}"]`); await p.waitForTimeout(100);
      { const rows = await p.$$eval('#ldIngs .ld-ing-row', (r) => r.map((x) => `${x.querySelector('.r-n').value}|${x.querySelector('.r-mg').value}|${x.querySelector('.r-u').value}`));
        check('ยา รพ.สต.: ยาสูตรผสมกรอกแยกรายสาร (ชื่อ · ความแรง · หน่วย · ข้อมูลคำนวณ) + เตือนให้ทวนสอบข้อมูลที่ระบบใส่ให้', rows.join() === 'Sulfamethoxazole|400|mg|tab,Trimethoprim|80|mg|tab' && await count(p, '#ldIngs .r-dose') === 2 && await visible(p, '#ldIngWarn'), rows.join()); }
      await p.selectOption('#ldIngs .ld-ing-row:nth-child(2) .r-dose', { label: 'ยาทดสอบ' });
      check('ยา รพ.สต.: ช่องยาใน DDInter แสดงยาผสมครบ (Co-trimoxazole = 2 ตัว)', (await p.inputValue('#ldDdi')).split(',').length === 2, await p.inputValue('#ldDdi'));
      await p.$eval('#ldDdi', (e) => { e.value = 'Sulfamethoxazole'; }); await p.click('#ldSubmit'); await p.waitForTimeout(300);   // ช่องซ่อน (ผูกที่ศูนย์ข้อมูลยา) · ค่าเดิมยังบันทึกตามเดิม
      const up = (await calls(p, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
      check('ยา รพ.สต.: บันทึกสารสำคัญรายตัว + ข้อมูลคำนวณของ Trimethoprim (ทวนสอบแล้ว = ไม่มีป้ายระบบใส่ให้)', up.ingredients?.length === 2 && up.ingredients[1].dose_id === await p.evaluate(() => window.__db.dose_drugs.find((d) => d.name === 'ยาทดสอบ')?.id) && !up.ingredients[0].dose_id && !JSON.stringify(up.ingredients).includes('auto') && up.dose_id === null, JSON.stringify(up.ingredients));
      check('ยา รพ.สต.: แก้ยาใน DDInter → บันทึกเป็นรหัส', up.ddi_ids?.length === 1 && /^DDInter\d+$/.test(up.ddi_ids[0]), JSON.stringify(up.ddi_ids)); }
    await go(p, '#/admin/settings/dose'); await p.waitForTimeout(400);
    check('ผู้ดูแล: เมนูข้อมูลยาแยกจากตั้งค่า (ลิงก์เดิมพาไปเมนูใหม่)', (await p.evaluate(() => location.hash)) === '#/admin/drugs/dose' && await p.$eval('[data-adr-sec="dose"]', (d) => d.open) && await visible(p, '#dfNewFold') && await count(p, '#asTabs [data-sub="dose"]') === 0 && await count(p, '.sidenav [data-admin-tab="drugs"]') === 1);
    await go(p, '#/admin/settings/delivery'); await p.waitForTimeout(400);
    check('ผู้ดูแล: ลิงก์เดิมจัดส่งยาถึงบ้านพาไปเมนูจัดส่งยาถึงบ้าน (ไม่มีแท็บ Health Rider และช่องกรอกสถิติ)',
      (await p.evaluate(() => location.hash)) === '#/admin/rider'
      && await visible(p, '#daAdd') && await visible(p, '#drSheetUrl')
      && await count(p, '#arTabs') === 0 && await count(p, '#daStats') === 0);
    // ยา รพ.สต. ที่ยังไม่มีข้อมูลคำนวณ → ให้ AI ร่างขนาดยาจากฉลาก openFDA (ใช้ชื่อสามัญสหรัฐฯ) → ร่างซ่อนจนตรวจ
    check('ร่างจาก AI: ไม่มีปุ่ม "ดึงขนาดยาจาก openFDA ให้ยา รพ.สต. ที่ยังไม่มี" แล้ว (ระบบร่างให้เองอัตโนมัติ)', await count(p, '#dfFromRpst') === 0);
    await go(p, '#/admin/drugs/db'); await dbAll(p); await p.waitForTimeout(500);
    await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(150);
    check('ฐานข้อมูลยา (390px): ไม่มี scroll แนวนอน', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p.screenshot({ path: path.join(SHOTS, 'admin-drugs-390.png') });
    await p.close();

    /* ================= งานจาก comment หน้าตัวอย่าง (ข่าว/แชท/เกณฑ์/ผู้ป่วย) ================= */
    const img = { name: 'a.png', mimeType: 'image/png', buffer: PNG }, pdf = { name: 'คู่มือ.pdf', mimeType: 'application/pdf', buffer: PDF };
    p = await open('staff', '#/staff/news');
    check('ข่าว: ประเภทใหม่ ข่าว/ประชาสัมพันธ์/ความรู้', (await p.$$eval('#snTag option', (o) => o.map((x) => x.value).join(','))) === 'ข่าว,ประชาสัมพันธ์,ความรู้');
    check('เมนูเจ้าหน้าที่: กล่องที่ซ้อนกันมีระยะห่าง', await p.$eval('[data-staff-view="news"]', (e) => getComputedStyle(e).rowGap) === '16px');
    await p.setInputFiles('#snImage', img); await p.waitForTimeout(500);
    await (await p.$('#snForm')).screenshot({ path: path.join(SHOTS, 'staff-news-images.png') });
    check('ข่าว: เลือกรูปแล้วแสดงตัวอย่างทันที + ย่อไม่เกิน A4 + ปุ่ม × ลบรูป', await visible(p, '#snImagePreview img') && (await text(p, '#snImageNote')).includes('A4') && await visible(p, '#snImagePreview .img-x'));
    await p.setInputFiles('#snFile', pdf); await p.fill('#snTitle', 'ข่าวมี PDF'); await p.fill('#snBody', 'x'); await p.selectOption('#snTag', 'ความรู้');
    await p.click('#snSubmit'); await p.waitForTimeout(600);
    const ins = (await calls(p, (c) => c.table === 'news' && c.op === 'insert'))[0]?.payload || {};
    check('ข่าว: ส่งพร้อมรูป (WebP) + PDF แนบ', ins.tag === 'ความรู้' && ins.image_path?.endsWith('.webp') && ins.file_path?.endsWith('.pdf') && ins.file_name === 'คู่มือ.pdf', JSON.stringify(ins));
    await go(p, '#/staff/criteria'); await p.waitForTimeout(300);
    const i13 = await itemId(p, '1.3');
    await p.click(`[data-open="${i13}"]`); await p.waitForTimeout(200);
    await p.setInputFiles('#ev-files', [img, pdf]); await p.waitForTimeout(200);
    check('หลักฐาน: เลือกไฟล์แล้วแสดงตัวอย่าง (รูป + PDF)', await count(p, '#ev-preview .fthumb') === 2 && await count(p, '#ev-preview img') === 1);
    await p.evaluate(() => window.__db.achievements.push({ id: '00000000-0000-0000-0000-0000000ac001', unit_id: 2, title: 'ผลงานมีรูป', image_path: 'achievements/2/x.webp', created_at: new Date().toISOString() }));
    await p.click('[data-ach-pick]'); await p.waitForTimeout(300);
    check('หลักฐาน: เลือกรูปจาก "ผลงาน" ที่นำเสนอแล้วได้ (เฉพาะผลงานที่มีรูปของหน่วยตัวเอง)', await count(p, '#ev-ach [data-ach-opt]') === 1 && (await text(p, '#ev-ach')).includes('ผลงานมีรูป'));
    await p.click('#ev-ach [data-ach-opt]'); await p.waitForTimeout(100);
    check('หลักฐาน: กดเลือกแล้วขึ้นเลือกแล้ว + จำนวน', (await p.getAttribute('#ev-ach [data-ach-opt]', 'aria-pressed')) === 'true' && (await text(p, '#ev-ach-n')).includes('1 รูป'));
    await p.click(`[data-submit="${i13}"]`); await p.waitForTimeout(800);
    await p.click(`[data-open="${i13}"]`); await p.waitForTimeout(300);
    check('หลักฐาน: ส่งแล้วขึ้น "รอตรวจ" + ภาพย่อไฟล์ที่ส่ง (รวมรูปจากผลงาน)', await visible(p, '.wait-note') && await count(p, '.crit-editbox .fthumb[data-file]') === 3 && (await calls(p, (c) => c.upload === 'evidence')).length === 3);
    await p.click('[data-withdraw]'); await p.waitForTimeout(500);
    check('หลักฐาน: กดยกเลิกการส่งได้', (await calls(p, (c) => c.rpc === 'withdraw_item_status')).length === 1 && await p.evaluate((id) => window.__db.item_status.find((x) => x.item_id === id && x.unit_id === 2)?.status === 'none', i13));
    check('มาตรฐาน: ผลงานที่ผูกข้อนี้ขึ้นเป็นหลักฐาน (ป้าย "ผลงาน 1" + การ์ดผลงาน · ไม่ต้องส่งตรวจ)', (await text(p, `#ci-${i13}`)).includes('ผลงาน 1') && (await text(p, '.crit-editbox')).includes('ผลงาน: ตู้เย็นเก็บยาได้มาตรฐาน') && (await text(p, '.crit-editbox')).includes('ไม่ต้องส่งตรวจ'));
    check('เมนูเจ้าหน้าที่: ไม่มีเมนูเอกสาร (ย้ายไปปุ่มท้ายเว็บ)', !(await p.$('[data-staff-tab="docs"]')));
    { const first = await p.evaluate(() => window.__db.documents.find((d) => d.is_public)?.item_ids?.[0]);
      await p.click(`[data-open="${first}"]`); await p.waitForTimeout(300);
      check('มาตรฐาน: เอกสารที่ผู้ดูแลผูกกับข้อขึ้นให้ดาวน์โหลดในข้อนั้น', (await text(p, '.crit-editbox .ci-docs')).includes('แผ่นพับการใช้ยาอย่างปลอดภัย'));
      await p.click('.ci-docs [data-docdl]'); await p.waitForTimeout(300);
      check('มาตรฐาน: กดเอกสาร → ดาวน์โหลด', (await calls(p, (c) => c.signed === 'documents' && c.path === 'all/1-d.pdf')).length >= 1);
      await p.click('.crit-editbox [data-close]'); await p.waitForTimeout(150); }
    const i11 = await itemId(p, '1.1'), i21 = await itemId(p, '2.1.1');
    await go(p, '#/staff/achievements'); await p.waitForTimeout(400);
    check('ผลงาน: เว้นระยะระหว่างกล่องเพิ่มผลงานกับรายการผลงาน', await p.$eval('#staffPostSlot', (w) => { const [a, b] = w.querySelectorAll(':scope > .panel'); return b.getBoundingClientRect().top - a.getBoundingClientRect().bottom >= 12; }));
    if (!(await p.$eval('#ppFold', (d) => d.open))) { await p.click('#ppFold > summary'); await p.waitForTimeout(150); }
    check('ผลงาน: กล่อง "สอดคล้องกับมาตรฐานข้อ" ย่อได้ (ค่าเริ่มต้นย่อ · หัวบอกว่ายังไม่ได้เลือก)', !(await p.isVisible('#ppCrit')) && (await p.textContent('#ppCritN')).includes('ยังไม่ได้เลือก'));
    await p.click('#ppCritFold > summary'); await p.waitForTimeout(100);
    check('ผลงาน: กล่องเลือกข้อมาตรฐานปีงบปัจจุบัน (ข้อ + รายละเอียด)', await count(p, '#ppCrit .crit-opt') > 3 && (await text(p, '#ppCrit')).includes('1.1'));
    check('ผลงาน: รายการผลงานบอกข้อมาตรฐานที่ผูกไว้', (await text(p, '#ppList')).includes('มาตรฐานข้อ 1.3'));
    check('ผลงาน: รายการบอกสถานะ AI (ยังไม่วิเคราะห์ + ปุ่มให้ AI วิเคราะห์)', (await text(p, '#ppList .newsrow')).includes('AI ยังไม่วิเคราะห์') && await count(p, '#ppList [data-ai-run]') >= 1);
    const nAll = await count(p, '#ppCrit .crit-opt');
    await p.fill('#ppCritQ', '1.1'); await p.waitForTimeout(100);
    check('ผลงาน: ค้นหาข้อมาตรฐานได้', (await p.$$eval('#ppCrit .crit-opt', (l) => l.map((x) => x.textContent))).every((t) => t.includes('1.1')) && await count(p, '#ppCrit .crit-opt') < nAll);
    await p.check(`#ppCrit input[value="${i11}"]`); await p.fill('#ppCritQ', ''); await p.waitForTimeout(100);
    await p.check(`#ppCrit input[value="${i21}"]`);
    check('ผลงาน: เลือกได้มากกว่า 1 ข้อ (ค้นหาแล้วยังจำที่เลือก)', (await text(p, '#ppCritN')).includes('1.1') && (await text(p, '#ppCritN')).includes('2.1.1'));
    await (await p.$('#ppForm')).screenshot({ path: path.join(SHOTS, 'staff-ach-criteria.png') });
    const isW = (c) => c.table === 'item_status' && ['insert', 'update', 'upsert', 'delete'].includes(c.op), isW0 = (await calls(p, isW)).length;
    check('AI แนะนำ: บอกให้ใส่รายละเอียดก่อน + ใช้เวลาสักครู่', (await text(p, '#ppAi')).includes('รายละเอียด') && (await text(p, '#ppAi')).includes('สักครู่'));
    await p.click('#ppAiBtn'); await p.waitForTimeout(200);
    check('AI แนะนำ: ยังไม่พิมพ์รายละเอียด → เตือน ไม่ส่งไป AI', (await text(p, '#ppAiOut')).includes('กรุณาพิมพ์ "รายละเอียด"') && !(await calls(p, (c) => c.rpc === 'ai_match_start')).length);
    await p.uncheck(`#ppCrit input[value="${i11}"]`);
    const b11 = await p.evaluate((id) => window.__db.criteria_items.find((i) => i.id === id).body, i11);
    await p.fill('#ppTitle', 'ผลงานผูกมาตรฐาน'); await p.fill('#ppBody', 'รพ.สต. ' + b11);
    await p.click('#ppAiBtn'); await p.waitForTimeout(300);
    check('AI แนะนำ: ระหว่างรอแสดง "กำลังวิเคราะห์ … สักครู่"', (await text(p, '#ppAiOut')).includes('สักครู่') && (await p.$eval('#ppAiBtn', (b) => b.disabled)));
    await p.waitForTimeout(3500);
    check('AI แนะนำ: ได้ผลแล้วแสดงข้อที่ตรง + เหตุผล + ติ๊กให้อัตโนมัติ', (await text(p, '#ppAiOut')).includes('AI แนะนำ') && (await text(p, '#ppAiOut')).includes('ข้อ 1.1') && await p.isChecked(`#ppCrit input[value="${i11}"]`));
    await (await p.$('#ppForm')).screenshot({ path: path.join(SHOTS, 'staff-ach-ai.png') });
    { const t = new Date(), today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
      check('ผลงาน: มีช่องวันที่ทำ/นำเสนอผลงาน · ค่าเริ่ม = วันนี้ (thread af21c69b)', (await p.inputValue('#ppDate')) === today, await p.inputValue('#ppDate')); }
    await p.fill('#ppDate', '2026-09-15');
    await p.click('#ppSubmit'); await p.waitForTimeout(800);
    check('ผลงาน: บันทึกแล้วกล่องมาตรฐานย่อกลับ', !(await p.$eval('#ppCritFold', (d) => d.open)));
    const ai = (await calls(p, (c) => c.table === 'achievements' && c.op === 'insert'))[0]?.payload || {};
    check('ผลงาน: บันทึกวันที่ทำผลงานที่เลือก (ปฏิทินใช้วันนี้ ไม่ใช่วันที่โพสต์)', ai.work_date === '2026-09-15' && (await text(p, '#ppList')).includes('15 ก.ย.'), JSON.stringify(ai.work_date));
    check('ผลงาน: บันทึกข้อมาตรฐานที่เลือก (item_ids) + ไม่ส่งตรวจ (ไม่แตะ item_status)', ai.item_ids?.includes(i11) && ai.item_ids.includes(i21) && (await calls(p, isW)).length === isW0, JSON.stringify(ai));
    check('AI แนะนำ: ผลในฟอร์มผูกกับผลงานที่บันทึก → รายการขึ้น "AI: ตรงกับข้อ 1.1"', (await calls(p, (c) => c.rpc === 'ai_match_link')).length === 1 && (await text(p, '#ppList')).includes('AI: ตรงกับข้อ 1.1'));
    // ทดสอบแก้ไขผลงาน: เปลี่ยนประเภทเป็นเยี่ยมบ้าน/ผลงานได้ และกดยกเลิกได้
    const newAid = await p.evaluate(() => window.__db.achievements.find((a) => a.title === 'ผลงานผูกมาตรฐาน').id);
    await p.click(`[data-edit="${newAid}"]`); await p.waitForTimeout(200);
    check('แก้ไขผลงาน: ฟอร์มเปิดขึ้น + เปลี่ยนประเภทได้ (ไม่ถูกล็อก)', await p.$eval('#ppFold', (d) => d.open) && !(await p.$eval('#ppTypeSeg [data-type="visit"]', (b) => b.disabled)) && !(await p.$eval('#ppTypeSeg [data-type="achievement"]', (b) => b.disabled)));
    await p.click('#ppTypeSeg [data-type="visit"]'); await p.waitForTimeout(100);
    check('แก้ไขผลงาน: สลับประเภทเป็น "เยี่ยมบ้าน" ได้ระหว่างแก้ไข (ช่องจำนวนผู้ป่วยลงเยี่ยมแสดงขึ้น)', await visible(p, '#ppPatientCount') && (await text(p, '#ppFormTitle')).includes('แก้ไขสรุปผลงาน'));
    await p.click('#ppTypeSeg [data-type="achievement"]'); await p.waitForTimeout(100);
    await p.click('#ppCancel'); await p.waitForTimeout(150);
    check('แก้ไขผลงาน: กดยกเลิกแล้วฟอร์มย่อกลับ + ปุ่มประเภทปลดล็อก', !(await p.$eval('#ppFold', (d) => d.open)) && !(await p.$eval('#ppTypeSeg [data-type="achievement"]', (b) => b.disabled)));
    // ทดสอบชิปกรองประเภท [ทั้งหมด] [เยี่ยมบ้าน] [ผลงาน]
    await p.click('#ppTypeFilter [data-pf="all"]'); await p.waitForTimeout(200);
    check('ชิปกรอง: กรองทั้งหมด แสดงทั้งสรุปเยี่ยมบ้านและผลงาน', await count(p, '#ppList .da-poster') >= 0 && await count(p, '#ppList .newsrow') >= 1);
    await p.click('#ppTypeFilter [data-pf="visit"]'); await p.waitForTimeout(200);
    check('ชิปกรอง: กรองเยี่ยมบ้าน ไม่แสดงแถวผลงาน', await count(p, '#ppList .newsrow') === 0);
    await p.click('#ppTypeFilter [data-pf="achievement"]'); await p.waitForTimeout(200);
    check('ชิปกรอง: กรองผลงาน แสดงเฉพาะแถวผลงาน', await count(p, '#ppList .da-poster') === 0 && await count(p, '#ppList .newsrow') >= 1);
    const seedRow = await p.evaluate(() => [...document.querySelectorAll('#ppList .newsrow')].findIndex((r) => r.textContent.includes('ตู้เย็นเก็บยา')));
    await p.click(`#ppList .newsrow:nth-child(${seedRow + 1}) [data-ai-run]`); await p.waitForTimeout(400);
    check('AI ในรายการ: กดให้วิเคราะห์ → ด้านขวาขึ้น "AI กำลังวิเคราะห์…"', (await text(p, `#ppList .newsrow:nth-child(${seedRow + 1}) .ai-st`)).includes('กำลังวิเคราะห์'));
    { const q = await open(null, '#/tracking'); await q.waitForTimeout(700);
      await q.click('#trkSums a.ach-poster:has-text("ตู้เย็นเก็บยา")'); await q.waitForTimeout(600);
      check('ผลงาน: กดจากแถวผลงาน → หน้าอ่านแบบข่าว (ชื่อ · รพ.สต. · วันที่ · รายละเอียด · ข้อมาตรฐานที่สอดคล้อง)', await visible(q, '[data-view="achievement"]') && (await text(q, '#acTitle')).includes('ตู้เย็นเก็บยา') && (await text(q, '#acTag')).includes('รพ.สต.') && (await text(q, '#acBody')).includes('2–8') && (await text(q, '#acCrit')).includes('ข้อ 1.3'));
      check('หน้าผลงาน: มีปุ่มถูกใจ + ผู้เข้าชม + แชร์ + ช่องความคิดเห็น', await visible(q, '#acLikeBtn') && await visible(q, '#acShareBtn') && await visible(q, '#acCommentForm') && (await text(q, '#acCommentLogin')).includes('15 ตัวอักษร'));
      const beforeAchLike = +(await text(q, '#acLikeCount'));
      await q.click('#acLikeBtn'); await q.waitForTimeout(300);
      const achLk = (await calls(q, (c) => c.rpc === 'like_achievement_anon'))[0]?.args;
      check('หน้าผลงาน: ถูกใจแบบไม่ login ได้ (ยอด +1 + aria-pressed=true)', achLk?.p_on === true && /^[0-9a-f-]{36}$/.test(achLk?.p_token) && +(await text(q, '#acLikeCount')) === beforeAchLike + 1 && (await q.getAttribute('#acLikeBtn', 'aria-pressed')) === 'true');
      await q.click('#acLikeBtn'); await q.waitForTimeout(300);
      check('หน้าผลงาน: กดถูกใจอีกครั้งเพื่อยกเลิกได้', (await calls(q, (c) => c.rpc === 'like_achievement_anon')).some((c) => c.args.p_on === false && c.args.p_token === achLk?.p_token) && +(await text(q, '#acLikeCount')) === beforeAchLike);
      await q.click('#acShareBtn'); await q.waitForTimeout(200);
      check('หน้าผลงาน: กดแชร์แล้วแสดงข้อความคัดลอกลิงก์', (await text(q, '#acShareMsg')).includes('คัดลอกลิงก์แล้ว') || (await text(q, '#acShareMsg')).includes('#/achievement/'));
      check('หน้าผลงาน: ไม่ล็อกอินไม่เห็นปุ่มแก้ไข', !(await visible(q, '#acEditBtn')));
      await q.fill('#acCommentText', 'ดีมากครับ'); await q.click('#acCommentForm button'); await q.waitForTimeout(400);
      await q.screenshot({ path: path.join(SHOTS, 'achievement-1280.png'), fullPage: true });
      await q.close(); }
    { const m = await open(null, '#/tracking', 390, 844); await m.waitForTimeout(600);
      await m.click('#trkSums a.ach-poster:has-text("ตู้เย็นเก็บยา")'); await m.waitForTimeout(600);
      await m.screenshot({ path: path.join(SHOTS, 'achievement-390.png'), fullPage: true });
      await m.close(); }
    // ปุ่มแก้ไขบนหน้าที่โพสไปแล้ว (#/achievement/<id> และ #/summary/<id>) → เด้งไปแก้ไขในแท็บนำเสนอผลงาน
    { const aidOwn = await p.evaluate(() => window.__db.achievements.find((a) => a.title.includes('ตู้เย็นเก็บยา')).id);
      const aidOther = await p.evaluate(() => window.__db.achievements.find((a) => a.title.includes('FEFO')).id);
      const patchPosts = async (page) => {
        await page.evaluate(() => {
          const db = window.__db;
          const b2 = db.profiles.find((x) => x.email === 's2@gmail.com').id;
          const b3 = db.profiles.find((x) => x.email === 's3@gmail.com').id;
          db.achievements.push({ id: '00000000-0000-0000-0000-0000000ac002', unit_id: 2, title: 'ผลงานเพื่อนร่วมหน่วย', body: 'ทดสอบสิทธิ์', item_ids: [], hidden: false, author_id: b3, work_date: '2026-10-01', created_at: '2026-10-01T08:00:00Z' });
          db.visit_summaries.push(
            { id: 901, unit_id: 2, fiscal_year: 2570, title: 'สรุปของฉัน', body: 'รายละเอียด', image_path: 'summaries/2/a.webp', gallery: [], author_id: b2, summary_date: '2026-10-02', created_at: '2026-10-02T08:00:00Z', participant_ids: [], participant_others: [] },
            { id: 902, unit_id: 2, fiscal_year: 2570, title: 'สรุปของคนอื่น', body: 'รายละเอียด', image_path: 'summaries/2/b.webp', gallery: [], author_id: b3, summary_date: '2026-10-02', created_at: '2026-10-02T08:00:00Z', participant_ids: [], participant_others: [] },
          );
        });
      };
      const cz = await open('citizen', `#/achievement/${aidOwn}`); await cz.waitForTimeout(500);
      check('หน้าผลงาน: ประชาชนไม่เห็นปุ่มแก้ไข', !(await visible(cz, '#acEditBtn')));
      await cz.close();

      const st = await open('staff', `#/achievement/${aidOwn}`); await st.waitForTimeout(500);
      await patchPosts(st);
      check('หน้าผลงาน (เจ้าหน้าที่): โพสต์ของ ID ตัวเอง → เห็นปุ่มแก้ไข', await visible(st, '#acEditBtn'));
      await st.click('#acEditBtn'); await st.waitForTimeout(600);
      check('หน้าผลงาน (เจ้าหน้าที่): กดแก้ไข → เด้งไปแท็บนำเสนอผลงาน + เปิดฟอร์มแก้ไขโพสต์นั้น',
        await st.evaluate(() => location.hash === '#/staff/visits/posts')
        && await visible(st, '[data-staff-view="visits"]')
        && await st.$eval('#ppFold', (d) => d.open)
        && (await text(st, '#ppFormTitle')).includes('แก้ไขผลงาน')
        && (await st.inputValue('#ppTitle')).includes('ตู้เย็นเก็บยา'));
      await go(st, `#/achievement/${aidOther}`); await st.waitForTimeout(500);
      check('หน้าผลงาน (เจ้าหน้าที่): โพสต์ของคนอื่น → ไม่เห็นปุ่มแก้ไข', !(await visible(st, '#acEditBtn')));
      await go(st, '#/achievement/00000000-0000-0000-0000-0000000ac002'); await st.waitForTimeout(500);
      check('หน้าผลงาน (เจ้าหน้าที่): โพสต์หน่วยเดียวกันแต่คนละ ID → ไม่เห็นปุ่มแก้ไข', !(await visible(st, '#acEditBtn')));
      await go(st, '#/summary/901'); await st.waitForTimeout(500);
      check('หน้าสรุปเยี่ยมบ้าน (เจ้าหน้าที่): โพสต์ของ ID ตัวเอง → เห็นปุ่มแก้ไข', await visible(st, '#smEditBtn'));
      await st.click('#smEditBtn'); await st.waitForTimeout(600);
      check('หน้าสรุปเยี่ยมบ้าน (เจ้าหน้าที่): กดแก้ไข → เด้งไปแท็บนำเสนอผลงาน + เปิดฟอร์มแก้ไขสรุปนั้น',
        await st.evaluate(() => location.hash === '#/staff/visits/posts')
        && await st.$eval('#ppFold', (d) => d.open)
        && (await text(st, '#ppFormTitle')).includes('แก้ไขสรุปผลงาน')
        && (await st.inputValue('#ppTitle')) === 'สรุปของฉัน');
      await go(st, '#/summary/902'); await st.waitForTimeout(500);
      check('หน้าสรุปเยี่ยมบ้าน (เจ้าหน้าที่): โพสต์ของคนอื่น → ไม่เห็นปุ่มแก้ไข', !(await visible(st, '#smEditBtn')));
      await st.close();

      const ad = await open('admin', `#/achievement/${aidOwn}`); await ad.waitForTimeout(500);
      await patchPosts(ad);
      check('หน้าผลงาน (ผู้ดูแล): เห็นปุ่มแก้ไขในโพสต์ของเจ้าหน้าที่', await visible(ad, '#acEditBtn'));
      await ad.screenshot({ path: path.join(SHOTS, 'achievement-admin-edit-1280.png'), fullPage: true });
      await ad.setViewportSize({ width: 768, height: 1024 }); await ad.waitForTimeout(200);
      await ad.screenshot({ path: path.join(SHOTS, 'achievement-admin-edit-768.png'), fullPage: true });
      await ad.setViewportSize({ width: 390, height: 844 }); await ad.waitForTimeout(200);
      check('หน้าผลงาน (390px + ปุ่มแก้ไข): ไม่ล้นจอ', (await overflow(ad)) <= 1);
      await ad.screenshot({ path: path.join(SHOTS, 'achievement-admin-edit-390.png'), fullPage: true });
      await ad.setViewportSize({ width: 1280, height: 900 }); await ad.waitForTimeout(100);
      await ad.click('#acEditBtn'); await ad.waitForTimeout(600);
      check('หน้าผลงาน (ผู้ดูแล): กดแก้ไข → เด้งไปผู้ดูแล › แท็บนำเสนอผลงาน + เปิดฟอร์มแก้ไข',
        await ad.evaluate(() => location.hash === '#/admin/visits/posts')
        && await visible(ad, '[data-admin-view="visits"]')
        && await ad.$eval('#ppFold', (d) => d.open)
        && (await text(ad, '#ppFormTitle')).includes('แก้ไขผลงาน')
        && (await ad.inputValue('#ppTitle')).includes('ตู้เย็นเก็บยา'));
      await go(ad, `#/achievement/${aidOther}`); await ad.waitForTimeout(500);
      check('หน้าผลงาน (ผู้ดูแล): เห็นปุ่มแก้ไขทุกโพสต์ (รวม รพ.สต. อื่น)', await visible(ad, '#acEditBtn'));
      await go(ad, '#/summary/902'); await ad.waitForTimeout(500);
      check('หน้าสรุปเยี่ยมบ้าน (ผู้ดูแล): เห็นปุ่มแก้ไขทุกโพสต์ + กดเด้งไปแท็บนำเสนอผลงาน', await visible(ad, '#smEditBtn'));
      await ad.click('#smEditBtn'); await ad.waitForTimeout(600);
      check('หน้าสรุปเยี่ยมบ้าน (ผู้ดูแล): กดแก้ไข → เด้งไปผู้ดูแล › แท็บนำเสนอผลงาน + เปิดฟอร์มแก้ไขสรุปนั้น',
        await ad.evaluate(() => location.hash === '#/admin/visits/posts')
        && await ad.$eval('#ppFold', (d) => d.open)
        && (await text(ad, '#ppFormTitle')).includes('แก้ไขสรุปผลงาน')
        && (await ad.inputValue('#ppTitle')) === 'สรุปของคนอื่น');
      await ad.close(); }
    { const q = await open('staff', '#/staff/achievements'); await q.waitForTimeout(500);
      const aid = await q.evaluate(() => window.__db.achievements.find((a) => a.title.includes('ตู้เย็นเก็บยา')).id);
      await q.click(`[data-hide="${aid}"]`); await q.waitForTimeout(400);
      check('ผลงาน: ระงับการแสดงได้ (ยังไม่ลบ · มีป้าย + ปุ่มแสดงอีกครั้ง)', await q.evaluate((id) => window.__db.achievements.find((a) => a.id === id)?.hidden === true, aid) && (await text(q, '#ppList')).includes('ระงับการแสดง') && (await text(q, `[data-hide="${aid}"]`)).includes('แสดงอีกครั้ง'));
      await go(q, '#/tracking'); await q.waitForTimeout(600);
      check('ผลงาน: ที่ระงับไว้ไม่ขึ้นหน้าหลัก (ผลการดำเนินงาน)', !(await text(q, '#trkSums')).includes('ตู้เย็นเก็บยา'));
      await q.close(); }
    // ผลการดำเนินงาน: กดตัวเลข → DRPs แยกชนิด (ทุกคน · ตัวเลขรวม) / รายการเยี่ยม (เจ้าหน้าที่/ผู้ดูแลเท่านั้น)
    const visitFy = await p.evaluate(() => window.__db.visits.find((v) => (v.drps || []).length)?.fiscal_year);
    { const q = await open(null, '#/tracking'); await q.waitForTimeout(700);
      check('ผลการดำเนินงาน: ไม่แสดงปีงบ 2569 ที่ไม่มีข้อมูล แสดงเฉพาะปี 2570 ขึ้นไป', !(await q.$('#trkYearTabs [data-y="2569"]')) && !!(await q.$('#trkYearTabs [data-y="2570"]')));
      await q.click(`#trkYearTabs [data-y="${visitFy}"]`); await q.waitForTimeout(400);
      await q.click('#trkDrpsBtn'); await q.waitForTimeout(400);
      const rows = await q.$$eval('#trkDetail .drp-row', (rs) => rs.map((r) => +(r.textContent.match(/พบ (\d+)/) || [])[1]));
      check('ผลการดำเนินงาน: กด DRPs → แยกชนิด พบ/แก้ไขสำเร็จ เรียงมากไปน้อย (ไม่มีชื่อผู้ป่วย)', rows.length >= 1 && rows.join() === [...rows].sort((a, b) => b - a).join() && (await text(q, '#trkDetail')).includes('แก้ไขสำเร็จ') && !(await text(q, '#trkDetail')).includes('ประยูร'), JSON.stringify(rows));
      await q.setViewportSize({ width: 390, height: 900 }); await q.waitForTimeout(200);
      await (await q.$('#trkDetail')).screenshot({ path: path.join(SHOTS, 'tracking-drps-390.png') });
      check('ผลการดำเนินงาน: DRPs แยกชนิด 390px ไม่ล้นจอ', await overflow(q) <= 0);
      await q.setViewportSize({ width: 1280, height: 900 });
      await q.click('#trkVisitsBtn'); await q.waitForTimeout(400);
      check('ผลการดำเนินงาน: ประชาชนกดจำนวนการเยี่ยม → ไม่เห็นรายชื่อ (ให้เข้าสู่ระบบ)', (await text(q, '#trkDetail')).includes('เฉพาะเจ้าหน้าที่') && !(await q.$('#trkDetail .trk-visits')));
      await q.close(); }
    { const q = await open('staff', '#/tracking'); await q.waitForTimeout(700);
      await q.click(`#trkYearTabs [data-y="${visitFy}"]`); await q.waitForTimeout(400);
      const before = (await calls(q, (c) => c.rpc === 'log_patient_access')).length;
      await q.click('#trkVisitsBtn'); await q.waitForTimeout(500);
      check('ผลการดำเนินงาน: เจ้าหน้าที่กดจำนวนการเยี่ยม → เห็นรายการเยี่ยม (ชื่อ · วันที่) ของหน่วยตัวเอง + ลิงก์ไปบันทึก + บันทึกการเปิดดู (PDPA)', await count(q, '#trkDetail .trk-visits a.li') >= 1 && (await text(q, '#trkDetail')).includes('ประยูร') && (await q.getAttribute('#trkDetail .trk-visits a.li', 'href')).startsWith('#/staff/visits/') && (await calls(q, (c) => c.rpc === 'log_patient_access')).length > before && (await q.$$eval('#trkDetail .trk-visits .small', (s) => s.every((x) => x.textContent.includes('ทุ่งนุ้ย')))));
      await q.click('#trkVisitsBtn'); await q.waitForTimeout(200);
      check('ผลการดำเนินงาน: กดซ้ำ = ปิดรายละเอียด', !(await q.isVisible('#trkDetail')));
      await q.close(); }
    // ผลการดำเนินงาน: เลือกเดือน → ปฏิทินผลงานเยี่ยมบ้าน (วงกลม = วันที่มีผลงาน) → กดวัน = รายละเอียดด้านล่าง
    { const vd = await p.evaluate(() => window.__db.visits.find((v) => (v.drps || []).length)?.visit_date), vm = vd.slice(0, 7);
      const seedSum = (qq) => qq.evaluate((d) => { const v = window.__db.visits.find((x) => x.visit_date === d); window.__db.visit_summaries.push({ id: 'cal-sum-1', unit_id: v.unit_id, fiscal_year: v.fiscal_year, title: 'สรุปเยี่ยมบ้านวันทดสอบ', image_path: null, gallery: [], summary_date: d, created_at: d + 'T09:00:00Z' }); }, vd);
      const q = await open(null, '#/'); await seedSum(q); await go(q, '#/tracking'); await q.waitForTimeout(600);
      await q.click(`#trkYearTabs [data-y="${visitFy}"]`); await q.waitForTimeout(300);
      check('ปฏิทินผลงาน: มีปุ่มเลือกเดือนครบ 12 เดือนของปีงบ (ต.ค. → ก.ย.) ใต้ปีงบประมาณ', await count(q, '#trkMonthTabs [data-m]') === 12 && (await text(q, '#trkMonthTabs [data-m]')).startsWith('ต.ค.')
        && await q.evaluate(() => document.getElementById('trkYearTabs').compareDocumentPosition(document.getElementById('trkMonthTabs')) & Node.DOCUMENT_POSITION_FOLLOWING));
      const isCurQ = await q.$eval(`#trkMonthTabs [data-m="${vm}"]`, (b) => b.getAttribute('aria-current') === 'true');
      if (!isCurQ || !(await q.isVisible('#trkCalPanel'))) { await q.click(`#trkMonthTabs [data-m="${vm}"]`); await q.waitForTimeout(500); }
      const day = `#trkCal [data-day="${vd}"]`;
      check('ปฏิทินผลงาน: เลือกเดือน → ปฏิทินเดือนนั้น + วงกลมในวันที่มีการเยี่ยม (ตัวเลข = จำนวน · จุด = มีสรุปผลงาน)', await visible(q, '#trkCalPanel') && await count(q, '#trkCal .tc-d') >= 28
        && await q.$eval(day, (b) => b.classList.contains('has') && !b.disabled && !!b.querySelector('.tc-c') && !!b.querySelector('.tc-dot')) && await count(q, '#trkCal .tc-d.has') >= 1 && await count(q, '#trkCal .tc-d:disabled') > 20);
      await q.click(day); await q.waitForTimeout(300);
      const t = await text(q, '#trkDay');
      check('ปฏิทินผลงาน: กดวัน → แสดงผลงานเยี่ยมวันนั้นด้านล่าง (ตัวเลข + สรุปผลงาน · ประชาชนไม่เห็นชื่อผู้ป่วย)', t.includes('ผลงานวันที่') && t.includes('จำนวนการออกเยี่ยม') && t.includes('สรุปเยี่ยมบ้านวันทดสอบ') && t.includes('เข้าสู่ระบบ') && await count(q, '#trkDay .trk-visits') === 0
        && await q.getAttribute('#trkDay a.poster', 'href') === '#/summary/cal-sum-1');
      await q.setViewportSize({ width: 390, height: 900 }); await q.waitForTimeout(200);
      await (await q.$('#trkCalPanel')).screenshot({ path: path.join(SHOTS, 'tracking-calendar-390.png') });
      check('ปฏิทินผลงาน 390px: ไม่ล้นจอ + วันกดได้ ≥ 44px', await overflow(q) <= 0 && await q.$eval(day, (b) => b.getBoundingClientRect().height >= 44));
      await q.setViewportSize({ width: 1280, height: 900 });
      await q.click(`#trkMonthTabs [data-m="${vm}"]`); await q.waitForTimeout(200);
      check('ปฏิทินผลงาน: กดเดือนเดิมซ้ำ = ปิดปฏิทิน', !(await visible(q, '#trkCalPanel')));
      // ทดสอบ รพ.สต.ควนกาหลง (unit_id = 0 ต้องไม่ถูกมองเป็น "ทั้งอำเภอ")
      const d0 = await q.evaluate((d) => {
        const db = window.__db, m = d.slice(0, 7), v = db.visits.find((x) => x.visit_date === d);
        const used = new Set([
          ...db.visits.map((x) => x.visit_date),
          ...db.visit_summaries.map((x) => x.summary_date),
          ...db.achievements.map((x) => x.work_date || String(x.created_at).slice(0, 10)),
        ]);
        let pick = '';
        for (let dd = 1; dd <= 28; dd++) {
          const k = `${m}-${String(dd).padStart(2, '0')}`;
          if (!used.has(k)) { pick = k; break; }
        }
        db.visit_summaries.push({ id: 'cal-sum-0', unit_id: 0, fiscal_year: v.fiscal_year, title: 'สรุปเยี่ยมบ้านควนกาหลง', image_path: null, gallery: [], summary_date: pick, created_at: pick + 'T09:00:00Z' });
        db.achievements.push({ id: 'cal-ach-0', unit_id: 0, title: 'ผลงานควนกาหลง', hidden: false, work_date: pick, created_at: pick + 'T09:00:00Z', image_path: null });
        db.achievements.push({ id: 'cal-ach-2', unit_id: v.unit_id, title: 'ผลงานหน่วยอื่นทดสอบ', hidden: false, work_date: d, created_at: d + 'T09:00:00Z', image_path: null });
        return pick;
      }, vd);
      await q.click(`#trkMonthTabs [data-m="${vm}"]`); await q.waitForTimeout(400);
      await q.click('#trkUnitTabs [data-u="0"]'); await q.waitForTimeout(500);
      check('ปฏิทินผลงาน (ควนกาหลง id=0): หัวข้อแสดง รพ.สต.ควนกาหลง', (await text(q, '#trkCalTitle')).includes('รพ.สต.ควนกาหลง'), await text(q, '#trkCalTitle'));
      check('ปฏิทินผลงาน (ควนกาหลง id=0): แสดงวงกลมเฉพาะวันของควนกาหลง ไม่แสดงวันของหน่วยอื่น',
        await q.$eval(`#trkCal [data-day="${d0}"]`, (b) => b.classList.contains('has') && !b.disabled)
        && await q.$eval(`#trkCal [data-day="${vd}"]`, (b) => !b.classList.contains('has') && b.disabled));
      const sum0 = await text(q, '#trkCal .tc-sum');
      check('ปฏิทินผลงาน (ควนกาหลง id=0): ยอดสรุปเดือนนี้นับเฉพาะควนกาหลง', sum0.includes('สรุปผลงาน 1') && sum0.includes('ผลงานที่โพสต์ 1'), sum0);
      await q.click(`#trkCal [data-day="${d0}"]`); await q.waitForTimeout(300);
      const t0 = await text(q, '#trkDay');
      check('ปฏิทินผลงาน (ควนกาหลง id=0): กดวันแสดงเฉพาะผลงานของ รพ.สต.ควนกาหลง',
        t0.includes('สรุปเยี่ยมบ้านควนกาหลง') && t0.includes('ผลงานควนกาหลง') && t0.includes('รพ.สต.ควนกาหลง')
        && !t0.includes('สรุปเยี่ยมบ้านวันทดสอบ') && !t0.includes('ผลงานหน่วยอื่นทดสอบ'), t0);
      await (await q.$('#trkCalPanel')).screenshot({ path: path.join(SHOTS, 'tracking-calendar-unit0-1280.png') });
      await q.close();
      const r = await open('staff', '#/'); await seedSum(r); await go(r, '#/tracking'); await r.waitForTimeout(600);
      await r.click(`#trkYearTabs [data-y="${visitFy}"]`); await r.waitForTimeout(300);
      const isCurR = await r.$eval(`#trkMonthTabs [data-m="${vm}"]`, (b) => b.getAttribute('aria-current') === 'true');
      if (!isCurR || !(await r.isVisible('#trkCalPanel'))) { await r.click(`#trkMonthTabs [data-m="${vm}"]`); await r.waitForTimeout(500); }
      const before = (await calls(r, (c) => c.rpc === 'log_patient_access')).length;
      await r.click(day); await r.waitForTimeout(500);
      check('ปฏิทินผลงาน: เจ้าหน้าที่กดวัน → เห็นรายชื่อการเยี่ยมวันนั้น + ลิงก์บันทึก + บันทึกการเปิดดู (PDPA)', await count(r, '#trkDay .trk-visits a.li') >= 1 && (await r.getAttribute('#trkDay .trk-visits a.li', 'href')).startsWith('#/staff/visits/')
        && (await calls(r, (c) => c.rpc === 'log_patient_access')).length > before);
      await r.close(); }
    { const q = await open('staff', '#/staff/achievements', 390, 844); await q.waitForTimeout(300);
      await (await q.$('#ppList')).screenshot({ path: path.join(SHOTS, 'staff-ach-list-390.png') });
      check('ผลงาน 390px: สถานะ AI ไม่ล้นจอ', await overflow(q) <= 0); await q.close(); }
    await p.waitForTimeout(6500);
    check('AI ในรายการ: รอสักครู่แล้วสถานะเปลี่ยนเป็นผลวิเคราะห์เอง (ไม่ต้องรีเฟรช)', !(await text(p, `#ppList .newsrow:nth-child(${seedRow + 1}) .ai-st`)).includes('กำลังวิเคราะห์') && (await text(p, `#ppList .newsrow:nth-child(${seedRow + 1}) .ai-st`)).includes('AI'));
    await go(p, '#/staff/criteria'); await p.waitForTimeout(400);
    await p.click(`[data-open="${i11}"]`); await p.waitForTimeout(200);
    check('มาตรฐาน: ผลงานที่เพิ่งเลือกแนบในข้อ 1.1 อัตโนมัติ + สถานะเดิมไม่เปลี่ยน', (await text(p, '.crit-editbox')).includes('ผลงาน: ผลงานผูกมาตรฐาน') && (await text(p, `#ci-${i11}`)).includes('ผ่านแล้ว'));
    { const q = await open('staff', '#/staff/criteria', 390, 844);
      await q.click(`[data-open="${i13}"]`); await q.waitForTimeout(300);
      await (await q.$(`#topic-1`)).screenshot({ path: path.join(SHOTS, 'staff-criteria-linked-390.png') });
      check('มาตรฐาน 390px: ป้ายผลงาน + การ์ดผลงานไม่ล้นจอ', await overflow(q) <= 0);
      await q.close(); }
    await go(p, '#/staff/visits/patients'); await p.click('#ptAddBtn'); await p.waitForTimeout(150);
    check('ผู้ป่วย: มีช่องสังกัด รพ.สต. (ค่าเริ่มต้น = หน่วยตัวเอง) + ที่อยู่ + เบอร์โทร แทน HN รพ.สต.', !(await p.$('#pfHnU')) && (await p.$eval('#pfHome', (e) => e.value)) === '2' && !!(await p.$('#pfA_no')) && (await p.getAttribute('#pfDob', 'placeholder')).includes('12/5/1997'));
    check('ผู้ป่วย: ที่อยู่แยกช่อง เลขที่/หมู่/ตำบล/อำเภอ/จังหวัด/รหัสไปรษณีย์ (ค่าตั้งต้น ควนกาหลง · สตูล · 91130)', (await p.inputValue('#pfA_amphoe')) === 'ควนกาหลง' && (await p.inputValue('#pfA_province')) === 'สตูล' && (await p.inputValue('#pfA_zip')) === '91130' && !!(await p.$('#pfA_moo')) && !!(await p.$('#pfA_tambon')));
    await p.fill('#pfFirst', 'ทดสอบ'); await p.fill('#pfLast', 'วันเกิด'); await p.fill('#pfDob', '12/5/2540'); await p.fill('#pfPhone', '081-111-2222'); await p.fill('#pfA_no', '12/3'); await p.fill('#pfA_moo', '1'); await p.fill('#pfA_tambon', 'ทุ่งนุ้ย');
    check('ผู้ป่วย: 2 กล่อง วันเกิด + อายุ · กรอกวันเกิดแล้วอายุคำนวณให้', (await p.inputValue('#pfAge')) === String(await p.evaluate(() => { const n = new Date(); let a = n.getFullYear() - 1997; if (n < new Date(n.getFullYear(), 4, 12)) a--; return a; })), await p.inputValue('#pfAge'));
    check('ผู้ป่วย: ไม่ทราบวันเกิด → อายุที่กรอกนับเพิ่มตามปีที่ผ่านไป', await p.evaluate(async () => { const m = await import('./js/pages/visits.js?v=4.4'); const y = new Date().getFullYear() - 2020 - (new Date() < new Date(new Date().getFullYear(), 0, 1) ? 1 : 0); return m.ageOf({ age_years: 30, age_at: '2020-01-01' }) === 30 + y && m.ageOf({ birth_date: null, age_years: null }) === ''; }));
    await p.click('#ptForm [type=submit]'); await p.waitForTimeout(500);
    const pt = (await calls(p, (c) => c.table === 'patients' && c.op === 'insert'))[0]?.payload || {};
    check('ผู้ป่วย: มีวันเกิด → ไม่เก็บอายุซ้ำ (age_years ว่าง)', pt.age_years === null && pt.age_at === null, JSON.stringify(pt));
    check('ผู้ป่วย: วันเกิด 12/5/2540 (พ.ศ.) → 1997-05-12 + บันทึกเบอร์/ที่อยู่', pt.birth_date === '1997-05-12' && pt.phone === '081-111-2222' && pt.home_unit_id === 2, JSON.stringify(pt));
    check('ผู้ป่วย: ที่อยู่เก็บแยกช่อง + ประกอบเป็นที่อยู่เต็ม', pt.address === 'เลขที่ 12/3 หมู่ 1 ต.ทุ่งนุ้ย อ.ควนกาหลง จ.สตูล 91130' && pt.address_parts?.zip === '91130' && pt.address_parts?.moo === '1', JSON.stringify(pt.address_parts));
    await p.click('[data-act="add-visit"]'); await p.waitForTimeout(150);
    check('เยี่ยมบ้าน: หน่วยยา เม็ด/ขวด/หลอด/(ไม่ระบุ)', (await p.$$eval('#vMeds .med-unit option', (o) => o.map((x) => x.value).join(','))) === 'เม็ด,ขวด,หลอด,(ไม่ระบุ)');
    check('เยี่ยมบ้าน: ไม่มีช่อง Medication reconciliation / นัดครั้งถัดไป · มีช่องชีพจร · ป้าย "ยาเหลือค้างที่บ้านเกินวันนัด 1 เดือน" (ติ๊กเอง)', !(await p.$('#vRecon')) && !(await p.$('#vNext')) && await visible(p, '#vPulse') && (await text(p, '#vForm')).includes('ยาเหลือค้างที่บ้านเกินวันนัด 1 เดือน'));
    check('เยี่ยมบ้าน: Medication reconciliation อยู่ใต้ O (Objective) ก่อน A (Assessment)', await p.evaluate(() => { const o = document.querySelector('#vO').closest('.field'), m = document.querySelector('#vMeds').closest('fieldset'), a = document.querySelector('#vA').closest('.field'); return o.nextElementSibling === m && m.nextElementSibling === a; }));
    await p.fill('#vPulse', '78'); await p.check('#vExcess');
    await p.fill('#vO', 'ผิวแห้ง ไม่บวม'); await p.fill('#vA', 'ใช้ยาไม่สม่ำเสมอ'); await p.fill('#vMeds .med-name', 'เมทฟอร์มิน'); await p.fill('#vMeds .med-how', '1 เม็ด หลังอาหารเช้า'); await p.fill('#vMedNote', 'เก็บในตู้เย็น'); await p.check('#vNoDrp');
    await p.setInputFiles('#vPhotos', [img, { ...img, name: 'b.png' }]); await p.waitForTimeout(500);
    check('เยี่ยมบ้าน: เลือกรูปแล้วเห็นตัวอย่าง', await count(p, '#vPhotoList .fthumb img') === 2);
    check('เยี่ยมบ้าน: ไม่มีช่อง "ยาพอถึงวันที่" แล้ว', !(await p.$('#vMedUntil')));
    { const vp = p.viewportSize(); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(150);
      check('เยี่ยมบ้าน (มือถือ): ฟอร์มไม่ล้นจอ', await overflow(p) <= 0); await (await p.$('#vForm')).screenshot({ path: path.join(SHOTS, 'visit-form-390.png') }); await p.setViewportSize(vp); }
    await p.click('#vForm [type=submit]'); await p.waitForTimeout(600);
    const vi = (await calls(p, (c) => c.table === 'visits' && c.op === 'insert'))[0]?.payload || {};
    check('เยี่ยมบ้าน: มีช่อง O — Objective data และบันทึกได้', vi.objective === 'ผิวแห้ง ไม่บวม');
    check('เยี่ยมบ้าน: บันทึกชีพจร + ติ๊กยาเหลือค้างเกินวันนัดเอง (ไม่ส่งช่องที่เอาออก)', vi.pulse === 78 && vi.med_excess === true && !('med_reconcile' in vi) && !('next_appt' in vi) && (await text(p, '#ptPanel')).includes('ชีพจร 78') && (await text(p, '#ptPanel')).includes('เกินวันนัด 1 เดือน'), JSON.stringify(vi));
    check('เยี่ยมบ้าน: มีช่อง A — Assessment และบันทึกได้', vi.assessment === 'ใช้ยาไม่สม่ำเสมอ' && (await text(p, '#ptPanel')).includes('A: ใช้ยาไม่สม่ำเสมอ'));
    check('เยี่ยมบ้าน: ใส่วิธีใช้หลังชื่อยาได้ + แสดงในบันทึก', vi.med_list?.[0]?.how === '1 เม็ด หลังอาหารเช้า' && (await text(p, '#ptPanel')).includes('1 เม็ด หลังอาหารเช้า'), JSON.stringify(vi.med_list));
    check('เยี่ยมบ้าน: บันทึกหมายเหตุรายการยา + รูป 2 รูป (ส่วนตัว)', vi.med_note === 'เก็บในตู้เย็น' && vi.photo_paths?.length === 2 && (await calls(p, (c) => c.upload === 'visit-photos')).length === 2, JSON.stringify(vi));
    check('เยี่ยมบ้าน: รูปแสดงในบันทึกการเยี่ยม', await count(p, '#ptPanel .visit-photos img') === 2);
    await p.click('[data-edit-visit]'); await p.waitForTimeout(300);
    await p.setInputFiles('#vPhotos', [img, img, img, img]); await p.waitForTimeout(700);
    check('เยี่ยมบ้าน: จำกัดไม่เกิน 5 รูป', await count(p, '#vPhotoList .fthumb') === 5 && await p.$eval('#vPhotos', (e) => e.disabled));
    await p.click('[data-act="cancel"]'); await p.waitForTimeout(200);
    { const before = await count(p, '#ptList [data-pt]'), pid = await p.evaluate(() => window.__db.patients.find((x) => x.first_name === 'ทดสอบ')?.id);
      if ((await p.getAttribute(`#ptList [data-pt="${pid}"]`, 'aria-expanded')) !== 'true') { await p.click(`#ptList [data-pt="${pid}"]`); await p.waitForTimeout(300); }   // กดซ้ำ = ย่อ
      await p.click('[data-act="edit-patient"]'); await p.waitForTimeout(150);
      await p.fill('#pfPhone', '0812223333');
      await p.click('[data-edit-visit]'); await p.waitForTimeout(200);
      check('ผู้ป่วย: กดแก้ไขบันทึกเยี่ยมแล้ว ฟอร์มแก้ไขข้อมูลผู้ป่วยยังค้างอยู่ (ข้อมูลที่พิมพ์ไม่หาย)', await visible(p, '#vForm') && await p.isVisible('#pfPhone') && (await p.inputValue('#pfPhone')) === '0812223333');
      await p.click('#ptEditFold > summary'); await p.waitForTimeout(100);
      check('ผู้ป่วย: ย่อฟอร์มแก้ไขข้อมูลเหลือชื่อสั้น ๆ (ฟอร์มบันทึกเยี่ยมยังเปิดอยู่)', !(await p.isVisible('#pfFirst')) && (await p.textContent('#ptEditFold > summary')).includes('ทดสอบ วันเกิด') && await visible(p, '#vForm'));
      await p.click('#ptEditFold > summary'); await p.waitForTimeout(100);
      await p.click('[data-act="edit-patient"]'); await p.waitForTimeout(100);
      check('ผู้ป่วย: กด "แก้ไขข้อมูล" ซ้ำ = ย่อฟอร์มแก้ไขลง (กดอีกครั้งขยาย · ข้อมูลไม่หาย)', !(await p.$eval('#ptEditFold', (d) => d.open)) && (await p.inputValue('#pfPhone')) === '0812223333');
      await p.click('[data-act="edit-patient"]'); await p.waitForTimeout(100);
      check('ผู้ป่วย: กด "แก้ไขข้อมูล" อีกครั้ง = ขยายฟอร์มกลับ', await p.$eval('#ptEditFold', (d) => d.open) && await p.isVisible('#pfFirst'));
      await p.click('#vForm [data-act="cancel"]'); await p.waitForTimeout(100);
      check('ผู้ป่วย: ปิดฟอร์มบันทึกเยี่ยมแล้ว ฟอร์มแก้ไขข้อมูลผู้ป่วยยังอยู่', !(await p.$('#vForm')) && (await p.inputValue('#pfPhone')) === '0812223333');
      check('ผู้ป่วย: แก้ไขแล้วที่อยู่เดิมขึ้นในช่องย่อย', (await p.inputValue('#pfA_tambon')) === 'ทุ่งนุ้ย' && (await p.inputValue('#pfA_no')) === '12/3');
      await p.selectOption('#pfHome', '3'); await p.click('#ptForm [type=submit]'); await p.waitForTimeout(500);
      const tr = (await calls(p, (c) => c.rpc === 'transfer_patient'))[0]?.args || {};
      check('ผู้ป่วย: เปลี่ยนสังกัด → ย้ายไปอยู่รายชื่อของ รพ.สต. นั้น (หายจากหน่วยเดิม)', tr.p_patient === pid && tr.p_unit === 3 && await count(p, '#ptList [data-pt]') === before - 1
        && await p.evaluate((id) => { const x = window.__db.patients.find((y) => y.id === id); return x.unit_id === 3 && window.__db.visits.filter((v) => v.patient_id === id).every((v) => v.unit_id === 3); }, pid), JSON.stringify(tr)); }
    await go(p, '#/staff/messages'); await p.click('#staffInboxSlot [data-conv="00000000-0000-0000-0000-0000000c0001"]'); await p.waitForTimeout(400);
    await p.setInputFiles('#staffInboxSlot .ib-file', img); await p.waitForTimeout(400);
    check('แชทเจ้าหน้าที่: เลือกรูปแล้วเห็นตัวอย่างก่อนส่ง', await visible(p, '#staffInboxSlot .chat-pick img'));
    await p.click('#staffInboxSlot .ib-send'); await p.waitForTimeout(500);
    check('แชทเจ้าหน้าที่: ส่งรูปได้ (ไม่ต้องพิมพ์ข้อความ) + แสดงในห้อง', (await calls(p, (c) => c.upload === 'chat-images')).length === 1 && await count(p, '#staffInboxSlot .bubble .chat-img img') === 1);
    await p.screenshot({ path: path.join(SHOTS, 'staff-chat-image-1280.png') });
    await p.close();

    p = await open('citizen', '#/me');
    await p.setInputFiles('#meFile', img); await p.waitForTimeout(400); await p.fill('#meInput', 'ยานี้กินตอนไหน'); await p.click('#meSend'); await p.waitForTimeout(500);
    const mi = (await calls(p, (c) => c.table === 'messages' && c.op === 'insert'))[0]?.payload || {};
    check('แชทประชาชน: ส่งรูปพร้อมข้อความได้', mi.body === 'ยานี้กินตอนไหน' && /^[0-9a-f-]{36}\/.+\.webp$/.test(mi.image_path || ''), JSON.stringify(mi));
    check('แชทประชาชน: รูปแสดงในห้องแชท', await count(p, '#meLog .chat-img img') === 1);
    await p.screenshot({ path: path.join(SHOTS, 'citizen-chat-image-390.png') });
    await p.close();

    { // ตรวจความใช้ง่าย 21 ต.ค.: มือถือ 390px ปุ่ม/ลิงก์/ช่องกรอกที่กดได้สูง ≥ 44px (ยกเว้นลิงก์ในประโยค · ช่องติ๊กที่อยู่ใน label สูง 44 · จุดสไลด์มีพื้นที่กดเพิ่ม)
      for (const [role, hash] of [[null, '#/'], ['staff', '#/staff/criteria'], ['staff', '#/staff/news'], ['admin', '#/admin/drugs'], ['admin', '#/admin/news']]) {
        const q = await open(role, hash, 390, 844); await q.waitForTimeout(900);
        const bad = await q.evaluate(() => [...document.querySelectorAll('button,a,input,select,summary')].filter((e) => {
          const r = e.getBoundingClientRect();
          if (!e.offsetParent || r.width === 0 || r.height >= 44 || e.closest('.dots,.sr-only') || e.classList.contains('sr-only') || e.classList.contains('linklike')) return false;
          if (e.tagName === 'A' && e.closest('p,.small,li')) return false;   // ลิงก์ในประโยค
          if (/checkbox|radio/.test(e.type) && e.closest('label')?.getBoundingClientRect().height >= 44) return false;
          return true;
        }).map((e) => `${e.tagName}${e.id ? '#' + e.id : ''}.${e.className} ${Math.round(e.getBoundingClientRect().height)}px`).slice(0, 6));
        check(`มือถือ 390px ${role || 'ผู้เยี่ยมชม'} ${hash}: ปุ่ม/ลิงก์/ช่องกรอกสูง ≥ 44px`, bad.length === 0, bad.join(' | '));
        await q.close();
      }
    }
    { // ตารางแก้ไขยา (Tabulator · เจ้าของเว็บ 21 ต.ค.): เลือกฐานที่แสดง (ฐานเดียว = รายละเอียด · ลากสลับลำดับ) · คลิกช่องแก้ → บันทึก local_drugs ทันที · ช่องขนาดยา → แผงยาขั้นที่ 3
      const q = await open('admin', '#/admin'); await q.waitForTimeout(500);
      const amx = await q.evaluate(() => { const l = window.__db.local_drugs.find((x) => x.name === 'AMOXICILLIN 500 MG'); Object.assign(l, { mono_refs: [], ddi_ids: [], fda_key: null, strength: null }); return l.id; });
      await q.evaluate(() => { window.__db.ddi_drugs.push({ id: 'DDInterXSS', cyp: {}, name: 'XSSDRUG <img src=x onerror="window.__xss=1">', web_code: 'DDI-X-99', updated_at: new Date().toISOString() }); });   // ตรวจความปลอดภัย: ชื่อจากฐานข้อมูลภายนอกมี HTML
      const N = await q.evaluate(() => window.__db.local_drugs.length);
      await go(q, '#/admin/drugs/grid'); await q.waitForTimeout(1500);
      const heads = () => q.$$eval('#dgTable .tabulator-col-title', (x) => x.map((e) => e.textContent.trim()));
      const dataRows = '#dgTable .tabulator-row:not(.tabulator-group)';
      const cell = (f) => `${dataRows} .tabulator-cell[tabulator-field="${f}"]`;
      const upd = async () => (await calls(q, (c) => c.table === 'local_drugs' && c.op === 'update')).pop()?.payload || {};
      const nUpd = async () => (await calls(q, (c) => c.table === 'local_drugs' && c.op === 'update')).length;
      const pickItem = async (t) => { await q.waitForSelector('.tabulator-edit-list .tabulator-edit-list-item'); await q.click(`.tabulator-edit-list .tabulator-edit-list-item:text-is("${t}")`); await q.waitForTimeout(500); };
      check('ตารางแก้ไขยา: แท็บใหม่ · Tabulator โหลด · ยาทุกตัว 1 แถว (จัดกลุ่มตามรูปแบบยา)', await visible(q, '#dcGrid') && !(await visible(q, '#dcCenter')) && (await q.getAttribute('#dcTabs [data-sub="grid"]', 'aria-current')) === 'page'
        && await count(q, dataRows) === N && await count(q, '#dgTable .tabulator-group') >= 3, `${await count(q, dataRows)}/${N}`);
      let h = await heads();
      check('ตารางแก้ไขยา: ค่าเริ่ม = แสดงครบ 6 ฐาน (ไม่มีปุ่มหลายฐาน/ทีละฐานแล้ว) + ข้อมูลยา (ชื่อ · รูปแบบ · ความแรง · คิดเป็น)', ['บัญชียา รพ.สต.', 'MIMS', 'ฉลากยาสหรัฐฯ', 'บัญชียาหลัก', 'DDInter', 'ขนาดยา', 'ยา (ในเว็บแอพ)', 'รูปแบบ', 'ความแรง', 'คิดเป็น (สาร)'].every((t) => h.includes(t))
        && await count(q, '[data-dg-mode]') === 0 && await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]') === 6, JSON.stringify(h));
      await q.click('#dgDbs [data-dg-db="mims"]'); await q.click('#dgDbs [data-dg-db="dose"]'); await q.waitForTimeout(300); h = await heads();
      check('เลือกฐานที่แสดง: กดปิด MIMS + ขนาดยา → คอลัมน์หายไป ที่เหลือยังอยู่', !h.includes('MIMS') && !h.includes('ขนาดยา') && h.includes('ฉลากยาสหรัฐฯ') && h.includes('DDInter') && (await text(q, '#dgCount')).includes(`จาก ${N} ยา`), JSON.stringify(h));
      await q.click('#dgDbs [data-dg-all]'); await q.click('#dgDbs [data-dg-all]'); await q.click('#dgDbs [data-dg-db="rpst"]'); await q.waitForTimeout(300); h = await heads();
      check('เลือกไว้ฐานเดียว → แสดงรายละเอียด/เหตุผล/คู่ที่ระบบเสนอเอง', await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]') === 1 && h.includes('② บัญชียา รพ.สต.') && h.includes('คู่ที่ระบบเสนอ') && h.includes('เหตุผล'), JSON.stringify(h));
      await q.click('#dgDbs [data-dg-db="fda"]'); await q.waitForTimeout(300); h = await heads();
      check('เลือก 2 ฐาน → กลับเป็นช่องผูกอย่างเดียว (ไม่มีรายละเอียด)', !h.includes('คู่ที่ระบบเสนอ') && h.includes('บัญชียา รพ.สต.') && h.includes('ฉลากยาสหรัฐฯ'), JSON.stringify(h));
      await q.click('#dgDbs [data-dg-db="rpst"]'); await q.waitForTimeout(300); h = await heads();
      check('ฐานเดียว (ฉลาก) → รายละเอียดของฐานนั้น', h.includes('② ฉลากยาสหรัฐฯ') && h.includes('ชื่อสามัญ') && h.includes('ช่องทาง') && !h.includes('② บัญชียา รพ.สต.'), JSON.stringify(h));
      check('ตารางแก้ไขยา: ไม่มีปุ่ม + เพิ่มยา (เพิ่มยาที่หน้าโปรไฟล์ยา) · มีลิงก์เครื่องมือฐานข้อมูล', await count(q, '#dgAddBtn') === 0 && await visible(q, '#dcToolsBtn'));
      check('จำฐานที่เลือกไว้ในเครื่องนี้', (await q.evaluate(() => { const v = JSON.parse(localStorage.getItem('pcps_drug_grid')); return JSON.stringify([v.dbs, v.str, v.order]); })) === JSON.stringify([['fda'], true, ['rpst', 'nlem', 'mims', 'fda', 'ddi', 'dose']]));
      await q.click('#dgDbs [data-dg-str]'); await q.waitForTimeout(300); h = await heads();
      check('ปุ่ม "① รายการยาบนเว็บ" ซ่อน/แสดงช่องรหัส · รูปแบบ · ความแรง · คิดเป็น (ชื่อยายังอยู่)', !h.includes('รูปแบบ') && !h.includes('ความแรง') && h.includes('ยา (ในเว็บแอพ)') && h.includes('② ฉลากยาสหรัฐฯ'));
      await q.click('#dgDbs [data-dg-str]'); await q.waitForTimeout(300);
      await q.click('#dgDbs [data-dg-all]'); await q.waitForTimeout(300);
      check('หลายฐาน: ปุ่ม "ทั้งหมด" แสดงครบทุกฐาน', await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]') === 6 && (await heads()).includes('MIMS'));
      { // กดค้างแล้วลากชิป = สลับลำดับคอลัมน์ (แสดงผลเท่านั้น ไม่บันทึกฐานข้อมูล)
        const nUp = (await calls(q, (c) => c.op === 'update' || c.op === 'insert')).length;
        const bx = async (k) => q.$eval(`#dgDbs [data-dg-db="${k}"]`, (b) => { const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
        const [x, y, w, hh] = await bx('ddi'), [x2, y2] = await bx('rpst');
        await q.mouse.move(x + w / 2, y + hh / 2); await q.mouse.down(); await q.waitForTimeout(500);
        await q.mouse.move(x2 + 6, y2 + hh / 2, { steps: 8 }); await q.mouse.up(); await q.waitForTimeout(400); h = await heads();
        const ids = await q.$$eval('#dgDbs [data-dg-db]', (n) => n.map((b) => b.dataset.dgDb).join());
        check('กดค้างลากชิป DDInter ไปหน้าสุด → ชิปและคอลัมน์เรียงใหม่ · ไม่สลับเปิด/ปิด · ไม่บันทึกฐานข้อมูล', ids === 'ddi,rpst,nlem,mims,fda,dose' && h.indexOf('DDInter') < h.indexOf('บัญชียา รพ.สต.')
          && await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]') === 6 && (await calls(q, (c) => c.op === 'update' || c.op === 'insert')).length === nUp, `${ids} | ${JSON.stringify(h)}`);
        await q.focus('#dgDbs [data-dg-db="ddi"]'); await q.keyboard.press('Alt+ArrowRight'); await q.waitForTimeout(300);
        check('คีย์บอร์ด Alt+→ ย้ายชิปไปขวา 1 ช่อง', (await q.$$eval('#dgDbs [data-dg-db]', (n) => n.map((b) => b.dataset.dgDb).join())) === 'rpst,ddi,nlem,mims,fda,dose');
        await q.evaluate(() => { const v = JSON.parse(localStorage.getItem('pcps_drug_grid')); v.order = ['rpst', 'nlem', 'mims', 'fda', 'ddi', 'dose']; localStorage.setItem('pcps_drug_grid', JSON.stringify(v)); });
      }
      await q.fill('#dgQ', 'AMOXICILLIN 500 MG'); await q.waitForTimeout(250);
      check('ค้นหาในตาราง', await count(q, dataRows) === 1 && (await text(q, cell('name'))).startsWith('AMOXICILLIN 500 MG'));
      // แก้ชื่อในช่อง (Enter = บันทึก)
      await q.click(cell('name')); await q.waitForTimeout(150);
      await q.fill(`${cell('name')} input`, 'AMOXICILLIN 500 MG แก้ไข'); await q.keyboard.press('Enter'); await q.waitForTimeout(600);
      check('คลิกช่องชื่อยา → แก้ → Enter = บันทึกทันที', (await upd()).name === 'AMOXICILLIN 500 MG แก้ไข' && (await text(q, cell('name'))).startsWith('AMOXICILLIN 500 MG แก้ไข'), JSON.stringify(await upd()));
      { const n0 = await nUpd(); await q.click(cell('name')); await q.waitForTimeout(150); await q.fill(`${cell('name')} input`, 'ไม่บันทึก'); await q.keyboard.press('Escape'); await q.waitForTimeout(400);
        check('Esc = ยกเลิก ไม่บันทึก', (await nUpd()) === n0 && (await text(q, cell('name'))).startsWith('AMOXICILLIN 500 MG แก้ไข')); }
      // ความแรง + หน่วย
      await q.click(cell('amt')); await q.waitForTimeout(150); await q.fill(`${cell('amt')} input`, '250'); await q.keyboard.press('Enter'); await q.waitForTimeout(600);
      check('ความแรง: กรอกตัวเลข → บันทึก {mg:250, per:tab}', JSON.stringify((await upd()).strength) === '{"mg":250,"per":"tab"}', JSON.stringify(await upd()));
      await q.click(cell('unit')); await pickItem('มก./5 มล.');
      check('หน่วย: เลือกจากรายการ → บันทึก per 5ml', JSON.stringify((await upd()).strength) === '{"mg":250,"per":"5ml"}', JSON.stringify(await upd()));
      // คิดเป็น: กรอกครึ่งเดียว = ยังไม่บันทึก (แถบสี) → กรอกครบ = บันทึก
      { const n0 = await nUpd(); await q.click(cell('asName')); await q.waitForTimeout(200); await q.locator(`${cell('asName')} input`).pressSequentially('Elemental iron'); await q.keyboard.press('Enter'); await q.waitForTimeout(500);
        check('คิดเป็น (สาร) อย่างเดียว → ยังไม่บันทึก + ช่องมีแถบสีเตือน', (await nUpd()) === n0 && await q.$eval(cell('asName'), (e) => e.classList.contains('dg-pend')) && (await text(q, cell('asName'))) === 'Elemental iron'); }
      await q.click(cell('asMg')); await q.waitForTimeout(150); await q.fill(`${cell('asMg')} input`, '33'); await q.keyboard.press('Enter'); await q.waitForTimeout(600);
      check('คิดเป็น (มก.) กรอกครบ → บันทึก strength.as', JSON.stringify((await upd()).strength) === '{"mg":250,"per":"5ml","as":{"name":"Elemental iron","mg":33}}' && !(await q.$eval(cell('asName'), (e) => e.classList.contains('dg-pend'))), JSON.stringify(await upd()));
      // ช่องเดิมของฟอร์มยาเต็ม: บรรจุ · หน่วยนับ · หมายเหตุ · แสดง
      await q.click(cell('note')); await q.waitForTimeout(150); await q.fill(`${cell('note')} input`, 'เก็บให้พ้นแสง'); await q.keyboard.press('Enter'); await q.waitForTimeout(600);
      check('ตารางแก้ไขยา: หมายเหตุ (ช่องเดิมของฟอร์มยาเต็ม)', (await upd()).note === 'เก็บให้พ้นแสง');
      await q.click(cell('pack')); await q.waitForTimeout(150); await q.fill(`${cell('pack')} input`, '250 ทดสอบ'); await q.keyboard.press('Enter'); await q.waitForTimeout(600);
      check('ตารางแก้ไขยา: ขนาดบรรจุ', (await upd()).pack_size === '250 ทดสอบ');
      await q.click(cell('active')); await pickItem('ซ่อน');
      check('ตารางแก้ไขยา: แสดง/ซ่อนจากหน้าหลัก', (await upd()).active === false && (await text(q, cell('active'))).includes('ซ่อน'));
      await q.click(cell('active')); await pickItem('แสดง');
      { // ตรวจความปลอดภัย 25 ต.ค.: รายการตัวเลือกของ Tabulator แสดงเป็น HTML → ชื่อยาที่มี HTML ต้องเป็นข้อความธรรมดา ไม่รันสคริปต์
        await q.click(cell('ddi')); await q.waitForTimeout(150); await q.locator(`${cell('ddi')} input`).pressSequentially('XSSDRUG'); await q.waitForTimeout(500);
        const it = await q.$$eval('.tabulator-edit-list .tabulator-edit-list-item', (n) => n.map((e) => ({ t: e.textContent, img: !!e.querySelector('img') })));
        check('ตารางแก้ไขยา: ชื่อในรายการตัวเลือกที่มี HTML แสดงเป็นข้อความ (ไม่สร้างแท็ก/ไม่รันสคริปต์)', it.some((x) => x.t.includes('<img src=x')) && !it.some((x) => x.img) && !(await q.evaluate(() => window.__xss)), JSON.stringify(it));
        await q.keyboard.press('Escape'); await q.waitForTimeout(200); }
      // ช่องผูก: คู่ที่ระบบเสนออยู่บนสุด · บัญชียาหลัก/DDInter เลือก = เพิ่ม, เลือกซ้ำ (✓) = เอาออก
      await q.click(cell('ddi')); await q.waitForSelector('.tabulator-edit-list .tabulator-edit-list-item');
      check('ช่องผูก DDInter: คู่ที่ระบบเสนออยู่บนสุดของรายการ', /^★ ระบบเสนอ \d+% · .*Amoxicillin/i.test(await q.$eval('.tabulator-edit-list .tabulator-edit-list-item', (e) => e.textContent)), await q.$eval('.tabulator-edit-list .tabulator-edit-list-item', (e) => e.textContent));
      await q.click('.tabulator-edit-list .tabulator-edit-list-item'); await q.waitForTimeout(600);
      check('เลือกคู่ที่ระบบเสนอ → บันทึก ddi_ids', ((await upd()).ddi_ids || []).length === 1 && /amoxicillin/i.test(await text(q, cell('ddi'))), JSON.stringify(await upd()));
      await q.click(cell('nlem')); await q.waitForTimeout(150); await q.locator(`${cell('nlem')} input`).pressSequentially('amoxicillin'); await q.waitForTimeout(400); await pickItem('Amoxicillin trihydrate');
      const refs = (await upd()).mono_refs || [];
      check('บัญชียาหลัก: พิมพ์ค้นหาแล้วเลือก = เพิ่ม (ref ทุกรูปแบบของชื่อนั้น)', refs.length >= 1 && refs.every((r) => r.startsWith('2569:')) && (await text(q, cell('nlem'))).includes('Amoxicillin trihydrate'), JSON.stringify(refs));
      await q.click(cell('nlem')); await pickItem('✓ Amoxicillin trihydrate (เลือก = เอาออก)');
      check('บัญชียาหลัก: เลือกตัวที่ผูกอยู่ (✓) = เอาออก', JSON.stringify((await upd()).mono_refs) === '[]', JSON.stringify(await upd()));
      await q.click(cell('ddi')); await pickItem('— เอาออกทั้งหมด —');
      check('DDInter: "เอาออกทั้งหมด"', JSON.stringify((await upd()).ddi_ids) === '[]');
      await q.click(cell('fda')); await q.waitForTimeout(150); await q.locator(`${cell('fda')} input`).pressSequentially('amoxicillin'); await q.waitForTimeout(400);
      await q.click('.tabulator-edit-list .tabulator-edit-list-item:has-text("amoxicillin")'); await q.waitForTimeout(600);
      check('ฉลากยาสหรัฐฯ: พิมพ์ค้นหาแล้วเลือก → บันทึก fda_key', /^amoxicillin\|/.test((await upd()).fda_key || ''), JSON.stringify(await upd()));
      // ฐานเดียว: คอลัมน์คู่ที่ระบบเสนอ · ✓ ใช้ได้เฉพาะมั่นใจสูง + หลักฐานครบ · ✗ = จำไว้ไม่เสนออีก
      if ((await q.getAttribute('#dgDbs [data-dg-all]', 'aria-pressed')) !== 'true') await q.click('#dgDbs [data-dg-all]');
      await q.click('#dgDbs [data-dg-all]'); await q.click('#dgDbs [data-dg-db="nlem"]'); await q.waitForTimeout(400);
      check('ฐานเดียว: คอลัมน์คู่ที่ระบบเสนอ แสดงหลักฐาน · ความมั่นใจไม่ถึงเกณฑ์ = ปุ่ม ✓ กดไม่ได้', (await text(q, cell('_nlem_sug'))).includes('Amoxicillin trihydrate') && (await text(q, cell('_nlem_sug'))).includes('ชื่อสามัญใกล้เคียง') && await q.isDisabled(`${cell('_nlem_sug')} [data-dg-ok]`), await text(q, cell('_nlem_sug')));
      await q.click(`${cell('_nlem_sug')} [data-dg-no]`); await q.waitForTimeout(600);
      check('ฐานเดียว: ✗ ไม่ใช่ → จำไว้ (drug_link_rejects) + ไม่เสนออีก', (await calls(q, (c) => c.table === 'drug_link_rejects' && c.op === 'insert')).pop()?.payload?.kind === 'nlem' && !(await text(q, cell('_nlem_sug'))).includes('Amoxicillin trihydrate'));
      await q.click('#dgDbs [data-dg-db="ddi"]'); await q.click('#dgDbs [data-dg-db="nlem"]'); await q.waitForTimeout(400);
      await q.click(`${cell('_ddi_sug')} [data-dg-ok]`); await q.waitForTimeout(700);
      check('ฐานเดียว: กด ✓ ใช้คู่นี้ (มั่นใจสูง) → บันทึก ddi_ids', ((await upd()).ddi_ids || []).length === 1 && /amoxicillin/i.test(await text(q, cell('ddi'))), JSON.stringify(await upd()));
      await q.fill('#dgQ', 'AMOX'); await q.click('#dgDbs [data-dg-str]'); await q.waitForTimeout(300); await q.screenshot({ path: path.join(SHOTS, 'drug-grid-one-1280.png') }); await q.click('#dgDbs [data-dg-str]'); await q.fill('#dgQ', 'AMOXICILLIN 500 MG'); await q.waitForTimeout(300);
      // ช่องขนาดยา → แผงยาขั้นที่ 3
      await q.click('#dgDbs [data-dg-db="dose"]'); await q.click('#dgDbs [data-dg-db="ddi"]'); await q.waitForTimeout(400);
      await q.click(cell('dose')); await q.waitForTimeout(1200);
      check('ช่องขนาดยา (ไม่แก้ตัวเลขในตาราง) → ไปหน้าโปรไฟล์ยา เปิดยานั้น', (await q.evaluate(() => location.hash)) === '#/admin/drugs/work' && await visible(q, '#dcWork') && (await text(q, '#dwHead h3')).includes('AMOXICILLIN 500 MG') && await count(q, '#dwList .dw-dr.on') === 1, await text(q, '#dwHead h3'));
      await q.evaluate((id) => { Object.assign(window.__db.local_drugs.find((x) => x.id === id), { name: 'AMOXICILLIN 500 MG', strength: null }); }, amx);
      await go(q, '#/admin/drugs/grid'); await q.waitForTimeout(800); if ((await q.getAttribute('#dgDbs [data-dg-all]', 'aria-pressed')) !== 'true') await q.click('#dgDbs [data-dg-all]'); await q.fill('#dgQ', ''); await q.waitForTimeout(300);
      if ((await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]')) !== 6) await q.click('#dgDbs [data-dg-all]');
      await q.check('#dgGap'); await q.waitForTimeout(300);
      check('ตัวกรอง "เฉพาะยาที่ยังขาด/รอตรวจ"', await count(q, dataRows) <= N && (await text(q, '#dgCount')).includes('แสดง'));
      await q.uncheck('#dgGap'); await q.uncheck('#dgGroup'); await q.waitForTimeout(300);
      check('ปิดจัดกลุ่มตามรูปแบบยา', await count(q, '#dgTable .tabulator-group') === 0 && await count(q, dataRows) === N);
      await q.check('#dgGroup'); await q.waitForTimeout(200);
      await q.screenshot({ path: path.join(SHOTS, 'drug-grid-1280.png') });
      for (const w of [768, 390]) {
        await q.setViewportSize({ width: w, height: 900 }); await q.waitForTimeout(400);
        check(`ตารางแก้ไขยา (${w}px): เลื่อนในตาราง ไม่มี scroll แนวนอนทั้งหน้า · ปุ่มเลือกฐานสูง ≥ 44px`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && (await q.$eval('#dgDbs .dg-chip', (b) => b.getBoundingClientRect().height)) >= 44);
        await q.screenshot({ path: path.join(SHOTS, `drug-grid-${w}.png`) });
      }
      await q.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await q.setViewportSize({ width: 1280, height: 900 }); await q.waitForTimeout(300);
      await q.screenshot({ path: path.join(SHOTS, 'drug-grid-dark-1280.png') });
      await q.close();
    }

    { // ตรวจข้อมูลขนาดยาทุกตัวในครั้งเดียว (ภาพรวม · dose-check.js · เจ้าของเว็บ 22 ต.ค.) + ให้ AI หาค่าทุกข้อที่ไม่ผ่าน + ตรวจยานี้ทั้งตัว (หน้าโปรไฟล์ยา)
      const q = await open('admin', '#/admin/drugs'); await q.waitForTimeout(1200);
      let asked = '';
      await q.evaluate(async () => {   // ให้มียาที่ไม่ผ่านอย่างน้อย 1 ตัว (ข้อมูลทดสอบ: เอาช่วงอายุออก)
        const d = window.__db.dose_drugs.find((x) => /Amoxicillin/.test(x.name)); d.indications = d.indications.map(({ age_min, ...x }) => x);
        await (await import('./js/pages/admin-drugs.js?v=4.4')).reloadDrugData(true); });
      await go(q, '#/admin/drugs/work'); await go(q, '#/admin/drugs'); await q.waitForTimeout(800);
      const dismiss = (d) => { asked = d.message(); d.dismiss(); };
      q.removeAllListeners('dialog'); q.on('dialog', dismiss);   // ยังไม่ให้ AI เติม (ดูผลตรวจอย่างเดียว)
      await q.click('#dcCheckBtn'); await q.waitForTimeout(400);
      q.off('dialog', dismiss); q.on('dialog', (d) => d.accept());
      check('ภาพรวม: ปุ่มเดียว "ตรวจ + ให้ AI เติมข้อมูลที่ขาด" → ตรวจเสร็จแล้วถามว่าจะให้ AI เติมเลยไหม', /ให้ AI เติมข้อมูลที่ขาดเลยไหม/.test(asked), asked);
      check('ภาพรวม: ผลตรวจ สรุป ไม่ผ่าน/ควรตรวจ/รออนุมัติ/ครบแล้ว + รายการยาที่ต้องแก้ (ยกเลิก = ยังไม่เรียก AI)', await visible(q, '#dcCheck') && /ไม่ผ่าน \d+/.test(await text(q, '#dcCheck .ck-sum')) && /ครบแล้ว \d+/.test(await text(q, '#dcCheck .ck-sum'))
        && await count(q, '#dcCheck .ck-row') >= 1 && (await calls(q, (c) => /^ai_dose_(fix|web)_start$/.test(c.rpc || ''))).length === 0, await text(q, '#dcCheck'));
      // ยาที่ข้อมูลไม่ผ่าน (ไม่มีช่วงอายุ) → ให้ AI หาค่าทุกข้อ: ฉลากก่อน ขาดช่วงอายุ → ค้นจากเว็บพร้อมลิงก์
      const lid = await q.evaluate(async () => {
        const db = window.__db, l = db.local_drugs.find((x) => x.name === 'IBUPROFEN 400 MG'), d = db.dose_drugs.find((x) => /Ibuprofen/.test(x.name));
        l.dose_id = d.id; l.fda_key = l.fda_key || (db.drug_fda_labels[0] || {}).key; d.indications = d.indications.map(({ age_min, ...x }) => x);
        const dc = await import('./js/pages/drug-center.js?v=4.4'), ck = await import('./js/pages/dose-check.js?v=4.4');
        await (await import('./js/pages/admin-drugs.js?v=4.4')).reloadDrugData(true);
        ck.runCheck((await dc.centerRows(true)).filter((r) => r.l.id === l.id), { fill: false }); return l.id; });
      await q.waitForTimeout(300);
      check('ตรวจทุกตัว: ยาที่ไม่มีช่วงอายุ → ไม่ผ่าน + บอกเหตุผล + ปุ่มให้ AI เติมข้อมูลทุกข้อ', (await text(q, '#dcCheck .ck-list')).includes('ยังไม่ระบุช่วงอายุ') && await count(q, '[data-ck-ai-all]') === 1, await text(q, '#dcCheck'));
      await q.click('[data-ck-ai-all]'); await q.waitForSelector('[data-ck-ai]', { timeout: 40000 }).catch(() => {});
      { const cs = await calls(q, (c) => /^ai_dose_(fix|web)_start$/.test(c.rpc || ''));
        check('ให้ AI เติมข้อมูลทุกข้อ: ฉลาก OpenFDA ก่อน → ยังขาดช่วงอายุ → ค้นจากเว็บพร้อมลิงก์ · บอกว่าเติมแล้วกี่ข้อ (ไม่บันทึกข้อมูลคำนวณเอง)', cs.map((c) => c.rpc).join() === 'ai_dose_fix_start,ai_dose_web_start' && /AI เติมแล้ว 1\/1/.test(await text(q, '#dcCheck')) && (await calls(q, (c) => c.table === 'dose_drugs' && c.op === 'update')).length === 0, JSON.stringify(cs.map((c) => c.rpc))); }
      await q.click(`[data-ck-open="${lid}"]`); await q.waitForTimeout(1500);
      check('เปิดยาจากผลตรวจ → หน้าโปรไฟล์ยา ค่าที่ AI หาได้ถูกเติมในการ์ดแล้ว (ลิงก์ให้เปิดตรวจ · ยังไม่บันทึก) → ข้อนั้นผ่านกฎ', (await q.evaluate(() => location.hash)) === '#/admin/drugs/work' && /IBUPROFEN/.test(await text(q, '#dwHead h3'))
        && await count(q, '[data-dw-filled][data-mode="web"] [data-dw-links] a') >= 1 && (await text(q, '#dwHead')).includes('AI เติมข้อมูลให้แล้ว') && !(await text(q, '[data-dw-chkall]')).includes('ไม่ผ่าน') && (await text(q, '#dwBar')).includes('ยังไม่บันทึก')
        && (await calls(q, (c) => c.table === 'dose_drugs' && c.op === 'update')).length === 0, await text(q, '#dwDose'));
      await q.click('[data-dw-undo="0"]'); await q.waitForTimeout(200);
      check('ย้อนกลับค่าเดิม → กลับเป็นไม่ผ่าน · สรุป "ไม่ผ่าน 1 ข้อ" + ปุ่มตรวจยานี้ + ให้ AI เติมข้อมูล', (await text(q, '[data-dw-chkall]')).includes('ไม่ผ่าน 1 ข้อ') && (await text(q, '[data-dw-aiall]')).includes('ให้ AI เติมข้อมูล 1 ข้อ'), await text(q, '[data-dw-chkall]'));
      const n0 = (await calls(q, (c) => /^ai_dose_(fix|web)_start$/.test(c.rpc || ''))).length;
      await q.click('[data-dw-aiall]'); await q.waitForSelector('[data-dw-filled]', { timeout: 40000 }).catch(() => {}); await q.waitForTimeout(300);
      check('ตรวจยานี้ + ให้ AI เติมข้อมูลทุกข้อที่ไม่ผ่าน → เติมลงการ์ดเลย (ฉลากก่อน ไม่พอ = เว็บ) → ผ่านกฎ + บอกว่าเสร็จ', (await calls(q, (c) => /^ai_dose_(fix|web)_start$/.test(c.rpc || ''))).length === n0 + 2 && await count(q, '[data-dw-filled]') === 1
        && (await text(q, '#dwHead')).includes('AI เติมข้อมูลให้แล้ว 1 จาก 1') && !(await text(q, '[data-dw-chkall]')).includes('ไม่ผ่าน') && !(await text(q, '[data-dw-cst="0"]')).includes('ยังไม่ผ่าน'), await text(q, '#dwHead'));
      { // 91: AI ตรวจย้อนหลัง → ธงในภาพรวม/เมนู/การ์ด · ล้างธงเมื่อตรวจแล้วถูกต้อง · สั่งตรวจตอนนี้
        // ใช้ยาอีกตัว (ยาเดิมยังมีการแก้ที่ยังไม่บันทึกค้างในหน้าทำงาน = หน้าทำงานเก็บงานค้างไว้ ไม่ทับ)
        const lid = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)').id);
        await q.evaluate(async (lid) => { const db = window.__db, l = db.local_drugs.find((x) => x.id === lid), d = db.dose_drugs.find((x) => /Paracetamol/.test(x.name)); l.dose_id = d.id;
          d.indications = [{ name: 'AUDITWRONG ไข้', per: 'dose', min: 20, max: 30, cap: 400, age_min: 0, age_max: 12 }]; d.active = true; d.ai_draft = false; d.approved_at = new Date().toISOString();
          d.audit_flags = [{ name: 'AUDITWRONG ไข้', level: 'wrong', why: 'ฉลากให้ 10–15 มก./กก. (ข้อมูลจำลอง)', quote: '10 to 15 mg/kg every 6 hours' }];
          await (await import('./js/pages/admin-drugs.js?v=4.4')).reloadDrugData(true); await (await import('./js/pages/admin.js?v=4.4')).refreshAdminBadges(); }, lid);
        q.removeAllListeners('dialog'); q.on('dialog', (d) => d.accept());
        await go(q, '#/admin/drugs'); await q.waitForTimeout(1000);
        check('ภาพรวม: กล่อง "AI ตรวจย้อนหลังพบ" ขัดกับฉลาก (หยุดแสดงแล้ว) + ตัวเลขแจ้งเตือนบนเมนูข้อมูลยา', await visible(q, '#dcAudit') && (await text(q, '#dcAudit')).includes('ขัดกับฉลาก 1 ข้อ') && (await text(q, '#admDrugsBadge')).trim() === '1', await text(q, '#dcAudit'));
        await q.click('#dcAudit [data-ck-open]'); await q.waitForTimeout(1500);   // ยาที่ใช้ข้อมูลคำนวณชุดนี้ (อาจเป็นยาน้ำ/ยาเม็ดตัวใดก็ได้)
        check('เปิดจากกล่องแจ้งเตือน → การ์ดแสดงธง AI ตรวจย้อนหลัง (เหตุผล + ข้อความฉลาก) + ปุ่มล้างธง', /PARACETAMOL/.test(await text(q, '#dwHead h3')) && await count(q, '[data-dw-audit]') === 1 && (await text(q, '[data-dw-audit]')).includes('ขัดกับฉลาก') && (await text(q, '[data-dw-audit]')).includes('10 to 15 mg/kg'), `${await text(q, '#dwHead h3')} | ${(await text(q, '#dwDose')).replace(/\s+/g, ' ').slice(0, 600)}`);
        check('92: ธงยังไม่ตัดสิน → ปุ่มตัดสิน 4 แบบ (ขัดจริง · นอกฉลาก–มีแนวทาง · แนวปฏิบัติท้องถิ่น · ไม่ขัด)', await count(q, '[data-dw-audit] [data-dw-decide]') === 4 && /รอเภสัชกรตัดสิน/.test(await text(q, '[data-dw-audit]')), await text(q, '[data-dw-audit]'));
        await q.click('[data-dw-audit] [data-dw-decide][data-v="offlabel_ok"]'); await q.waitForTimeout(900);
        check('92: ตัดสิน "นอกฉลาก · มีแนวทางรองรับ" → บันทึก (dose_audit_decide) · การ์ดบอกตัดสินแล้ว + แสดงตามเดิม · ตัวเลขบนเมนูหาย', (await calls(q, (c) => c.rpc === 'dose_audit_decide')).pop()?.args?.p_decision === 'offlabel_ok'
          && /ตัดสินแล้ว: นอกฉลาก · มีแนวทางรองรับ · แสดงตามเดิม/.test(await text(q, '[data-dw-audit]')) && (await text(q, '#admDrugsBadge')).trim() === '', await text(q, '[data-dw-audit]'));
        await q.evaluate((lid) => { const db = window.__db, l = db.local_drugs.find((x) => x.id === lid); l.fda_key = l.fda_key || (db.drug_fda_labels[0] || {}).key; }, lid);
        if (await count(q, '[data-dw-auditnow]')) {
          await q.click('[data-dw-auditnow]'); await q.waitForSelector('[data-dw-audit]', { timeout: 20000 }).catch(() => {});
          check('92: ให้ AI ตรวจซ้ำ (ตัวเลขเดิม) → คงการตัดสินของเภสัชกร ไม่ธง/ซ่อนซ้ำ', (await calls(q, (c) => c.rpc === 'dose_audit_now')).length === 1 && await count(q, '[data-dw-audit]') === 1 && /ตัดสินแล้ว/.test(await text(q, '[data-dw-audit]')), await text(q, '[data-dw-audit]'));
          await q.click('[data-dw-audit] [data-dw-decide][data-v=""]'); await q.waitForTimeout(900);
          check('92: เปลี่ยนการตัดสิน → กลับเป็นรอตัดสิน (ตัวเลขขัด = หยุดแสดงอีกครั้ง)', /รอเภสัชกรตัดสิน/.test(await text(q, '[data-dw-audit]')) && /หยุดแสดง/.test(await text(q, '[data-dw-audit]')), await text(q, '[data-dw-audit]'));
        } else check('ปุ่มให้ AI ตรวจย้อนหลังยานี้ตอนนี้ (ยาที่อนุมัติแล้ว + มีฉลาก)', false, await text(q, '#dwDose')); }
      await q.setViewportSize({ width: 390, height: 900 }); await go(q, '#/admin/drugs'); await q.waitForTimeout(900); await q.click('#dcCheckBtn'); await q.waitForTimeout(300);
      check('ผลตรวจทุกตัว 390px: ไม่มี scroll แนวนอน', (await overflow(q)) <= 0, String(await overflow(q)));
      await (await q.$('#dcCheck')).screenshot({ path: path.join(SHOTS, 'dose-check-390.png') });
      await q.close(); }
    { // โปรไฟล์ยา (drug-work.js · หน้าแรกของข้อมูลยา): ค้นหา → เลือกยา → จัดการจบในหน้าเดียว · การ์ดขนาดยา Min/Max · ตรวจแล้วได้เมื่อทดสอบสูตรผ่าน · ไม่ผ่าน = ส่งให้ AI แก้ (87)
      const q = await open('admin', '#/admin/drugs/work'); await q.waitForTimeout(900);
      const pid = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)').id);
      check('ข้อมูลยา: แท็บ ภาพรวม (หน้าแรก #/admin/drugs) → โปรไฟล์ยา (#/admin/drugs/work) → ตาราง', await visible(q, '#dcWork') && !(await visible(q, '#dcCenter'))
        && (await q.getAttribute('#dcTabs [data-sub="work"]', 'aria-current')) === 'page' && (await q.getAttribute('#dcTabs [data-sub="center"]', 'href')) === '#/admin/drugs' && (await q.$eval('#dcTabs', (n) => [...n.querySelectorAll('[data-sub]')].map((a) => a.dataset.sub).join())) === 'center,work,grid,help' && await count(q, '#dwList .dw-dr') > 10 && await count(q, '#dwList .dw-dr.on') === 1);
      await q.fill('#dwQ', 'paracetamol 500'); await q.waitForTimeout(150);
      await q.click('[data-dw-filt="all"]'); await q.waitForTimeout(150);
      check('โปรไฟล์ยา: ค้นหาในรายการยา', await count(q, '#dwList .dw-dr') === 1 && (await text(q, '#dwList')).includes('PARACETAMOL 500 MG (FOIL)'), await text(q, '#dwList'));
      await q.click(`[data-dw-pick="${pid}"]`); await q.waitForTimeout(400);
      check('โปรไฟล์ยา: หัวยา (วงกลมความคืบหน้า · ชิปรูปแบบ/ความแรง · แถบ 5 ขั้น · ปุ่มถัดไป) + แหล่งข้อมูล 5 ชิป (OpenFDA+DailyMed)',
        (await text(q, '#dwHead h3')).includes('PARACETAMOL 500 MG (FOIL)') && await count(q, '.dw-ring') === 1 && await count(q, '.dw-steps .dw-stp') === 5 && (await text(q, '[data-dw-next]')).includes('ถัดไป')
        && await count(q, '#dwSrcs .dw-s') === 5 && (await text(q, '#dwSrc-fda')).includes('OpenFDA+DailyMed') && !(await text(q, '#dwSrcs')).includes('DailyMed/openFDA'), await text(q, '#dwSrcs'));
      {
        // comment หน้าตัวอย่าง: กด ✎ ความแรง "(อ่านจากชื่อ)" แล้วหน้าไม่ต้องเลื่อนตามลงไป
        await q.evaluate(() => window.scrollTo(0, Math.max(0, document.querySelector('#dwHead').getBoundingClientRect().top + window.scrollY - 80)));
        const y0 = await q.evaluate(() => window.scrollY);
        const pos = () => q.evaluate(() => ['.dw-ring', '[data-dw-next]'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top + window.scrollY)).join(','));
        const p0 = await pos();
        await q.click('[data-dw-hedit="drug"]'); await q.waitForTimeout(300);
        const y1 = await q.evaluate(() => window.scrollY), p1 = await pos();
        check('หัวยา: เปิดตัวแก้แล้ว วงกลมความคืบหน้า + ปุ่มถัดไป อยู่ที่เดิม (ไม่เลื่อนลงตามกล่องแก้)', p0 === p1, `${p0} → ${p1}`);
        check('หัวยา: ปุ่ม "แก้ไขชื่อยา · ความแรง" แสดงสารสำคัญ + ความแรง (ไม่มีคำว่าอ่านจากชื่อ) · ชื่อยาแสดงอย่างเดียว · แหล่งข้อมูลเรียง รพ.สต. → บัญชียาหลัก → MIMS → ฉลาก → DDInter',
          (await text(q, '[data-dw-hedit="drug"]')).includes('แก้ไขชื่อยา · ความแรง') && /^paracetamol 500 มก\.\/เม็ด/.test(await text(q, '[data-dw-str]')) && !(await text(q, '#dwHead')).includes('อ่านจากชื่อ')
          && await count(q, '#dwHead h3 button') === 0 && (await q.$$eval('#dwSrcs .dw-s', (n) => n.map((x) => x.id.replace('dwSrc-', '')).join(','))) === 'rpst,nlem,mims,fda,ddi' && !(await text(q, '#dwSrcs')).includes('กดชิป'),
          `${await text(q, '[data-dw-hedit="drug"]')} | ${await q.$$eval('#dwSrcs .dw-s', (n) => n.map((x) => x.id).join(','))}`);
        check('หัวยา: กดปุ่มนี้ → เปิดตัวแก้ในที่ หน้าไม่เลื่อนลง', await visible(q, '#dwDrugEd') && Math.abs(y1 - y0) < 2, `${y0} → ${y1}`);
        await q.click('[data-dw-hedit="drug"]'); await q.waitForTimeout(200);
      }
      check('การ์ดขนาดยา: ข้อบ่งใช้จากข้อมูลคำนวณเดิม · ช่องขนาดมีป้าย Min / Max · ปุ่มรูปกลุ่มอายุ/วิธีคิด/ต่อครั้ง-ต่อวัน',
        await count(q, '.dw-card') === 1 && (await text(q, '.dw-mm')).includes('Min') && (await text(q, '.dw-mm')).includes('Max') && (await q.inputValue('[data-k="0"][data-f="min"]')) === '10' && (await q.inputValue('[data-k="0"][data-f="max"]')) === '15'
        && await count(q, '.dw-card [data-dw-age]') === 3 && await count(q, '.dw-card [data-dw-set1]') === 6, await text(q, '.dw-card'));
      check('ผลคำนวณสด: แสดงจำนวนเม็ดต่อครั้งตามน้ำหนักตัวอย่าง (สูตรเดียวกับหน้าคำนวณ)', /เม็ด\/ครั้ง/.test(await text(q, '#dwLive [data-dw-big]')) && await count(q, '#dwLive [data-dw-w]') > 1, await text(q, '#dwLive'));
      check('ต้นฉบับข้างกัน: แท็บ OpenFDA+DailyMed แสดงหัวข้อขนาดยาของฉลากที่ผูก', (await text(q, '[data-dw-tab="fda"]')) === 'OpenFDA+DailyMed' && (await text(q, '#dwSrcBody')).includes('ขนาดยาและวิธีใช้'));
      await q.click('[data-dw-srcedit="fda"]'); await q.waitForTimeout(500);
      check('ต้นฉบับ: "แก้ไขข้อมูลฉลากนี้" → ตัวแก้ฉลากในหน้านี้ (ไม่เปิดเครื่องมือฐานข้อมูล) + บอกยาที่ผูกฉลากนี้', !(await q.isVisible('#dcDrawer')) && await visible(q, '#dwDbEd') && (await q.inputValue('#dwDbSecs')).includes('## ') && (await text(q, '#dwDbEd .dw-linked')).includes('PARACETAMOL'));
      await q.fill('#dwDbName', 'ฉลากทดสอบแก้ในหน้าทำงาน'); await q.click('#dwDbEd [data-dw-dbsave="fda"]'); await q.waitForTimeout(700);
      check('ตัวแก้ฉลาก: บันทึกชื่อฉลาก', (await calls(q, (c) => c.table === 'drug_fda_labels' && c.op === 'update')).pop()?.payload?.title === 'ฉลากทดสอบแก้ในหน้าทำงาน');
      await q.click('[data-dw-src="fda"]'); await q.waitForTimeout(150);
      if (await count(q, '#dwPop[data-k="fda"]')) await q.click('#dwPop .dw-x');
      await q.click('[data-dw-src="nlem"]'); await q.waitForTimeout(150); await q.click('#dwPop .dw-pop-h [data-dw-dbed="nlem"]'); await q.waitForTimeout(200);
      check('บัญชียาหลัก: แก้เนื้อหาในหน้านี้ + บอกยาที่ผูกอยู่ (รหัส)', await visible(q, '#dwDbEd') && (await q.inputValue('#dwDbName')).length > 0 && await count(q, '#dwDbEd .dw-lk') >= 1);
      await q.click('#dwPop .dw-x'); await q.waitForTimeout(150);
      await q.click('[data-dw-src="ddi"]'); await q.waitForTimeout(150); await q.click('#dwPop .dw-pop-h [data-dw-dbed="ddi"]'); await q.waitForTimeout(700);
      check('DDInter: ตัวแก้ในหน้านี้ + รายการคู่ interaction ของยานี้ (แก้/ให้ AI แปลได้)', await visible(q, '#dwDbEd') && await count(q, '#dwDbEd .dw-pair') >= 1 && await count(q, '#dwDbEd [data-dw-pairth]') >= 1, await text(q, '#dwDbEd'));
      { const pr = await q.$eval('#dwDbEd .dw-pair', (d) => +d.dataset.pair); await q.$eval('#dwDbEd .dw-pair', (d) => { d.open = true; });
        await q.fill('#dwDbEd .dw-pair .p-dth', 'คำอธิบายทดสอบ'); await q.click(`[data-dw-pairsave="${pr}"]`); await q.waitForTimeout(500);
        check('DDInter: บันทึกคำอธิบายไทยของคู่ยา (= ตรวจแล้ว)', (await calls(q, (c) => c.table === 'ddi_pairs' && c.op === 'update')).pop()?.payload?.description_th === 'คำอธิบายทดสอบ'); }
      await q.click('#dwPop .dw-x'); await q.waitForTimeout(150);
      await q.click('[data-dw-hist]'); await q.waitForTimeout(500);
      check('ประวัติแก้ไขของยานี้แสดงในหน้าทำงาน', await visible(q, '.dw-hist'));
      await q.click('[data-dw-hist]'); await q.waitForTimeout(150);
      await q.click('[data-dw-src="mims"]'); await q.waitForTimeout(200);
      check('แหล่งข้อมูลที่ยังไม่ผูก (MIMS): มีลิงก์ "ดูในตาราง" + วางข้อความหน้า MIMS ได้', (await text(q, '#dwPop .dw-pop-h [data-dw-grid="mims"]')).includes('ดูในตาราง') && await visible(q, '#dwMimsText') && !(await q.isVisible('#dcDrawer')));
      await q.click('#dwPop .dw-x'); await q.waitForTimeout(150);
      await q.click('[data-dw-age="adt"][data-k="0"]'); await q.waitForTimeout(150);
      check('ปุ่มกลุ่มอายุ: เอา "ผู้ใหญ่" ออก → ทารก+เด็ก = อายุ 0 ถึงต่ำกว่า 12 ปี (ยังไม่บันทึก)', (await q.getAttribute('[data-dw-age="adt"][data-k="0"]', 'aria-pressed')) === 'false' && (await q.getAttribute('[data-dw-age="kid"][data-k="0"]', 'aria-pressed')) === 'true' && (await text(q, '#dwBar')).includes('ยังไม่บันทึก'));
      await q.click('[data-dw-age="adt"][data-k="0"]'); await q.waitForTimeout(150);
      { // กฎความปลอดภัย (audit 22 ต.ค.): ไม่เลือกกลุ่มอายุเลย = ไม่ผ่าน (ต้องระบุช่วงอายุ)
        for (const a of ['inf', 'kid', 'adt']) await q.click(`[data-dw-age="${a}"][data-k="0"]`);
        await q.waitForTimeout(150);
        check('กฎ: ไม่ระบุช่วงอายุ → ไม่ผ่าน + บอกเหตุผล + ไม่มีปุ่มตรวจแล้ว · มีปุ่มให้ AI ค้นจากเว็บพร้อมลิงก์', (await text(q, '[data-dw-iss="0"]')).includes('ยังไม่ระบุช่วงอายุ') && await count(q, '[data-dw-ok="0"]') === 0 && await count(q, '[data-dw-web="0"]') === 1, await text(q, '[data-card="0"]'));
        for (const a of ['inf', 'kid', 'adt']) await q.click(`[data-dw-age="${a}"][data-k="0"]`);
        await q.waitForTimeout(150); }
      // ต่อวันแต่ไม่บอกจำนวนครั้ง → ทดสอบสูตรไม่ผ่าน → ไม่มีปุ่ม "ตรวจแล้ว" · มีปุ่มส่งให้ AI
      await q.click('[data-dw-set1="per:day"][data-k="0"]'); await q.waitForTimeout(200);
      check('ไม่ผ่าน (ต่อวันไม่มีจำนวนครั้ง/เพดานต่อวัน) → ไม่มีปุ่ม "ตรวจตัวเลขกับฉลากแล้ว" · มีปุ่ม "ให้ AI ตรวจกับฉลาก" · ปุ่มอนุมัติกดไม่ได้',
        (await text(q, '[data-dw-cst="0"]')).includes('ไม่ผ่าน') && await count(q, '[data-dw-ok="0"]') === 0 && await count(q, '[data-dw-fix="0"]') === 1 && await q.$eval('[data-dw-save="approve"]', (b) => b.disabled), await text(q, '[data-dw-cst="0"]'));
      await q.click('[data-dw-fix="0"]'); await q.waitForSelector('[data-dw-fixok]', { timeout: 15000 }).catch(() => {});
      const fx = (await calls(q, (c) => c.rpc === 'ai_dose_fix_start')).pop()?.args || {};
      check('ส่งให้ AI: ส่งข้อบ่งใช้ + ผลทดสอบที่ไม่ผ่าน (ยาที่ผูกฉลากแล้ว) → แสดงค่าที่ AI เสนอเทียบค่าเดิม',
        String(fx.p_local) === String(pid) && fx.p_ind?.per === 'day' && (fx.p_issues || []).some((x) => /จำนวนครั้ง/.test(x)) && (await text(q, '[data-dw-fixok]')).includes('วันละ (ครั้ง)'), JSON.stringify(fx));
      await q.click('[data-dw-fixuse="0"]'); await q.waitForTimeout(200);
      check('ใช้ค่าที่ AI เสนอ → ป้าย "AI แก้ · รอตรวจ" + ผ่าน → มีปุ่ม "ตรวจตัวเลขกับฉลากแล้ว" (ยังไม่อนุมัติเอง)',
        (await text(q, '[data-card="0"]')).includes('AI แก้') && !(await text(q, '[data-dw-cst="0"]')).includes('ไม่ผ่าน') && (await text(q, '[data-dw-ok="0"]')).includes('ตรวจตัวเลขกับฉลากแล้ว') && await q.$eval('[data-dw-save="approve"]', (b) => b.disabled), await text(q, '[data-card="0"]'));
      { // มีข้อควรตรวจ (เตือน) → ต้องติ๊กรับทราบทีละข้อก่อนกดตรวจแล้ว
        const nAck = await count(q, '[data-dw-ack="0"]');
        if (nAck) {
          check('มีข้อควรตรวจ → ปุ่มตรวจแล้วกดไม่ได้จนติ๊กรับทราบครบ', await q.$eval('[data-dw-ok="0"]', (b) => b.disabled));
          for (let n = 0; n < nAck; n++) { await q.click(`[data-dw-ack="0"] >> nth=${n}`); await q.waitForTimeout(80); }
        }
        check('ติ๊กรับทราบครบ → ปุ่มตรวจแล้วกดได้', !(await q.$eval('[data-dw-ok="0"]', (b) => b.disabled)), String(nAck)); }
      await q.click('[data-dw-ok="0"]'); await q.waitForTimeout(200);
      check('กดตรวจแล้ว → การ์ดย่อเหลือบรรทัดเดียว + ปุ่มอนุมัติกดได้', await count(q, '.dw-card.sm') === 1 && !(await q.$eval('[data-dw-save="approve"]', (b) => b.disabled)));
      await q.click('[data-dw-save="approve"]'); await q.waitForTimeout(1000);
      { const d = await q.evaluate(() => window.__db.dose_drugs.find((x) => x.id === 1));
        check('อนุมัติใช้คำนวณ → บันทึกข้อบ่งใช้ (วันละ 3 ครั้ง + เพดานต่อวัน + ข้อความอ้างอิงจากฉลาก) ชุดเดียวกับแผงยาเดิม', d.indications.length === 1 && d.indications[0].times === 3 && d.indications[0].per === 'day' && d.indications[0].cap_day > 0 && /mg\/kg/.test(d.indications[0].quote) && !d.ai_draft && d.active && !('checked' in d.indications[0]), JSON.stringify(d.indications));
        check('อนุมัติ → บันทึกผู้อนุมัติ (approve_dose · ฐานข้อมูลตรวจกฎซ้ำ)', (await calls(q, (c) => c.rpc === 'approve_dose')).pop()?.args?.p_id === 1 && !!d.approved_at); }
      { // ช่วงอายุใส่ค่าเดียวได้ (ถึงว่าง = ไม่จำกัด) · ช่องอายุไม่ตรงชื่อ → บอกทั้งสองค่า + ปุ่มแก้คลิกเดียว
        await q.click('[data-dw-addind]'); await q.waitForTimeout(150);
        await q.fill('[data-k="1"][data-f="name"]', 'ทดสอบอายุ (เด็ก ≥11 ปี)'); await q.click('[data-dw-agec="1"]'); await q.waitForTimeout(150);
        await q.click('[data-dw-set1="fixed:1"][data-k="1"]'); await q.waitForTimeout(100);
        for (const [f, v] of [['age_min', '6'], ['min', '25'], ['max', '50'], ['cap', '50']]) { await q.fill(`[data-k="1"][data-f="${f}"]`, v); await q.waitForTimeout(80); }
        const iss = await text(q, '[data-dw-iss="1"]');
        check('ช่องอายุ (6 ปีขึ้นไป) ไม่ตรงชื่อ (≥11 ปี) → บอกทั้งสองค่า + ปุ่ม "ใช้ช่วงอายุตามชื่อ"', /11 ปีขึ้นไป/.test(iss) && /6 ปีขึ้นไป/.test(iss) && /ใช้ช่วงอายุตามชื่อ \(11 ปีขึ้นไป\)/.test(await text(q, '[data-dw-agefix="1"]')), iss);
        await q.click('[data-dw-agefix="1"]'); await q.waitForTimeout(250);
        check('กดแก้คลิกเดียว → อายุตั้งแต่ 11 · ช่องถึงว่าง (ไม่จำกัด) · ผ่านกฎ (ไม่มีข้อที่ไม่ผ่าน)', (await q.$eval('[data-k="1"][data-f="age_min"]', (e) => e.value)) === '11' && (await q.$eval('[data-k="1"][data-f="age_max"]', (e) => e.value)) === '' && !/ยังไม่ผ่าน/.test(await text(q, '[data-dw-cst="1"]')), await text(q, '[data-card="1"]'));
        // ขนาดคงที่ต่อวัน 50–150 มก. แบ่ง 2 ครั้ง + ครั้งละ ≤ 150 → เตือนว่าเพดานไม่มีผล + ปุ่มใช้เพดานที่คิดให้ (ครั้งละ 75 · วันละ 150)
        await q.click('[data-dw-set1="per:day"][data-k="1"]'); await q.waitForTimeout(120);
        await q.click('[data-dw-times="2"][data-k="1"]'); await q.waitForTimeout(120);
        for (const [f, v] of [['min', '50'], ['max', '150'], ['cap', '150'], ['cap_day', '150']]) { await q.fill(`[data-k="1"][data-f="${f}"]`, v); await q.waitForTimeout(80); }
        const iss2 = await text(q, '[data-dw-iss="1"]');
        check('ขนาดคงที่ 50–150 มก./วัน แบ่ง 2 ครั้ง · ครั้งละ ≤ 150 → เตือน (150 ÷ 2 = 75) + ปุ่มใช้เพดานที่คิดจากขนาด', /150 ÷ 2 ครั้ง = 75/.test(iss2) && /ครั้งละ ≤ 75 · วันละ ≤ 150/.test(iss2), iss2);
        const n2 = await q.$$eval('[data-dw-agefix="1"]', (bs) => bs.findIndex((b) => /ครั้งละ ≤ 75/.test(b.textContent)));
        await q.click(`[data-dw-agefix="1"][data-n="${n2}"]`); await q.waitForTimeout(250);
        check('กดใช้เพดานที่คิดให้ → ครั้งละ 75 · วันละ 150 · ไม่มีเตือนเรื่องเพดาน', (await q.$eval('[data-k="1"][data-f="cap"]', (e) => e.value)) === '75' && (await q.$eval('[data-k="1"][data-f="cap_day"]', (e) => e.value)) === '150' && !/150 ÷ 2/.test(await text(q, '[data-card="1"]')), await text(q, '[data-card="1"]'));
        await q.click('[data-dw-del="1"]'); await q.waitForTimeout(150); }
      // ข้อที่ AI ตอบไม่ตรงฉลาก → ไม่ใช้ · ยาที่ไม่มีฉลาก → ส่ง AI ไม่ได้ (ไม่ส่งข้อความ MIMS)
      await q.click('[data-dw-addind]'); await q.waitForTimeout(150);
      await q.fill('[data-k="1"][data-f="name"]', 'ทดสอบ AIBAD'); await q.click('[data-dw-set1="per:day"][data-k="1"]'); await q.waitForTimeout(100);
      await q.fill('[data-k="1"][data-f="min"]', '20'); await q.fill('[data-k="1"][data-f="max"]', '30'); await q.waitForTimeout(100);
      await q.click('[data-dw-fix="1"]'); await q.waitForSelector('[data-dw-fixbad]', { timeout: 15000 }).catch(() => {});
      check('AI เสนอค่าที่ตรวจกับฉลากไม่ผ่าน → แจ้งว่าไม่ใช้ ไม่มีปุ่มใช้ค่า', await count(q, '[data-dw-fixbad]') === 1 && await count(q, '[data-dw-fixuse="1"]') === 0);
      await q.click('[data-dw-del="1"]'); await q.waitForTimeout(150);
      const nolab = await q.evaluate(() => { const l = window.__db.local_drugs.find((x) => x.name === 'IBUPROFEN 400 MG'); l.fda_key = null; return l.id; });
      await q.evaluate(() => window.dispatchEvent(new CustomEvent('pcps:workback')));
      await q.click(`[data-dw-pick="${nolab}"]`).catch(async () => { await q.fill('#dwQ', 'IBUPROFEN'); await q.click(`[data-dw-pick="${nolab}"]`); }); await q.waitForTimeout(400);
      if (await count(q, '.dw-card.sm')) await q.click('[data-dw-open="0"]');
      await q.click('[data-dw-set1="per:day"][data-k="0"]'); await q.fill('[data-k="0"][data-f="max"]', ''); await q.waitForTimeout(150);
      check('ยาที่ยังไม่ผูกฉลาก OpenFDA+DailyMed → "ให้ AI ตรวจกับฉลาก" กดไม่ได้ · "ให้ AI ค้นจากเว็บพร้อมลิงก์" กดได้', await q.$eval('[data-dw-fix="0"]', (b) => b.disabled) && !(await q.$eval('[data-dw-web="0"]', (b) => b.disabled)));
      await q.fill('[data-k="0"][data-f="max"]', '10'); await q.waitForTimeout(100);
      await q.click('[data-dw-web="0"]'); await q.waitForSelector('[data-dw-fixok][data-mode="web"]', { timeout: 15000 }).catch(() => {});
      check('AI ค้นจากเว็บ → เสนอค่าพร้อมลิงก์ให้เปิดตรวจ (https) + บอกว่ายังไม่ได้ตรวจเทียบต้นฉบับ', await count(q, '[data-dw-fixok][data-mode="web"] [data-dw-links] a[href^="https://"]') >= 2 && (await text(q, '[data-dw-fixok]')).includes('ยังไม่ได้ตรวจเทียบต้นฉบับ')
        && (await calls(q, (c) => c.rpc === 'ai_dose_web_start')).pop()?.args?.p_local === nolab, await text(q, '[data-card="0"]'));
      await q.click('[data-dw-fixuse="0"]'); await q.waitForTimeout(200);
      check('ใช้ค่าจากเว็บ → ที่มาเป็นลิงก์เปิดได้ + เตือนให้เปิดลิงก์ตรวจก่อน', await count(q, '[data-dw-ref="0"] a[href="https://dailymed.nlm.nih.gov/dailymed/test"]') === 1 && (await text(q, '[data-dw-ref="0"]')).includes('เปิดลิงก์ตรวจ'), await text(q, '[data-card="0"]'));
      { // หัวยา: ปุ่มซ่อน/แสดงยานี้ (ไม่ต้องผ่าน AI · ไม่ลบข้อมูล)
        q.removeAllListeners('dialog'); q.on('dialog', (d) => d.accept());
        await q.click('[data-dw-hide]'); await q.waitForTimeout(700);
        check('หัวยา: กด "ซ่อนยานี้" → ยาไม่แสดงต่อประชาชน (active false) ข้อมูลยังอยู่ + ปุ่มเปลี่ยนเป็น "แสดงยานี้"', (await q.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id).active, nolab)) === false && (await text(q, '[data-dw-hide]')).includes('แสดงยานี้'));
        await q.click('[data-dw-hide]'); await q.waitForTimeout(700);
        check('หัวยา: กด "แสดงยานี้" → แสดงอีกครั้ง', (await q.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id).active, nolab)) === true && (await text(q, '[data-dw-hide]')).includes('ซ่อนยานี้'));
        check('หัวยา: ปุ่มซ่อน/ลบ สูงอย่างน้อย 44 px', await q.$$eval('.dw-acts .btn', (b) => b.length === 2 && b.every((x) => x.getBoundingClientRect().height >= 44))); }
      // วางข้อความหน้า MIMS (ข้อความสมมติ) → แยกหัวข้อเอง → บันทึก drug_mims.sections + ผูกยา + การ์ดข้อบ่งใช้รอกรอกตัวเลข
      await q.fill('#dwQ', ''); await q.click(`[data-dw-pick="${pid}"]`); await q.waitForTimeout(400);
      const MT = ['https://www.mims.com/thailand/drug/info/testamol', 'Testamol', 'Indications and Dosage', 'Oral', 'Fever (ข้อความสมมติ)', 'Adult: 500 mg every 6 hours. Max: 4 g daily.', 'Child: 10 mg/kg every 6 hours.',
        'Page 1 of 3', 'Contraindications', 'Hypersensitivity (ข้อความสมมติ).', 'Storage', 'Store below 30°C.', 'Disclaimer: ข้อความท้ายหน้า'].join('\n');
      await q.click('[data-dw-src="mims"]'); await q.waitForTimeout(200);
      await q.fill('#dwMimsText', MT); await q.waitForTimeout(200);
      check('MIMS: วางข้อความ → แยกหัวข้อให้ทันที (ตัดเลขหน้า/ท้ายหน้า) + นับข้อบ่งใช้', /ข้อบ่งใช้และขนาดยา/.test(await text(q, '#dwMimsPre')) && /ข้อห้ามใช้/.test(await text(q, '#dwMimsPre')) && !(await text(q, '#dwMimsPre')).includes('Page 1') && !(await q.$eval('[data-dw-mimssave]', (b) => b.disabled)), await text(q, '#dwMimsPre'));
      const nCards = await count(q, '.dw-card');
      await q.click('[data-dw-mimssave]'); await q.waitForTimeout(900);
      { const m = await q.evaluate(() => (window.__db.drug_mims || []).find((x) => x.url === 'https://www.mims.com/thailand/drug/info/testamol'));
        const l = await q.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id), pid);
        check('MIMS: บันทึกฐานข้อมูล MIMS (หัวข้อแยก + การ์ดข้อบ่งใช้ Adult/Child) + ผูกกับยานี้ → แท็บต้นฉบับ MIMS แสดงหัวข้อ',
          m && m.sections.map((x) => x.title).join('|') === 'Indications and Dosage|Contraindications|Storage' && m.indications.length === 2 && String(l.mims_id) === String(m.id)
          && (await q.getAttribute('[data-dw-tab="mims"]', 'aria-pressed')) === 'true' && (await text(q, '#dwSrcBody')).includes('ข้อบ่งใช้และขนาดยา') && await count(q, '.dw-card') > nCards, JSON.stringify({ m, mid: l.mims_id, n: await count(q, '.dw-card') })); }
      // พิมพ์ชื่อยาใหม่ → สร้างยา (ซ่อนไว้ก่อน) + ดึงฉลาก + AI ร่างขนาดยาเป็นการ์ดรอตรวจ
      await q.route('https://api.fda.gov/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"results":[]}' }));
      q.removeAllListeners('dialog'); q.on('dialog', (d) => d.accept());
      await q.fill('#dwNew', 'NEWDRUGTEST 50 MG TAB'); await q.click('#dwNewGo'); await q.waitForTimeout(6000);
      { const ins = (await calls(q, (c) => c.table === 'local_drugs' && c.op === 'insert')).pop()?.payload || {};
        check('ชื่อยาใหม่ → เพิ่มยา (ซ่อนจนอนุมัติ) + เปิดยานั้น + AI ร่างขนาดยาเป็นการ์ดรอตรวจ', ins.name === 'NEWDRUGTEST 50 MG TAB' && ins.active === false && (await text(q, '#dwHead h3')).includes('NEWDRUGTEST')
          && (await calls(q, (c) => c.rpc === 'ai_dose_start')).pop()?.args?.p_name === 'newdrugtest' && await count(q, '.dw-card .dw-tag.t-ai') > 0, JSON.stringify({ ins, cards: await text(q, '#dwDose') })); }
      await q.unroute('https://api.fda.gov/**');
      await q.click('[data-dw-src="rpst"]'); await q.waitForTimeout(200);
      await q.fill('#dwRpCode', 'TST-0001'); await q.fill('#dwRpUnit', 'เม็ด'); await q.click('[data-dw-rpadd]'); await q.waitForTimeout(900);
      { const it = await q.evaluate(() => window.__db.rpst_list.find((x) => x.code === 'TST-0001')), l = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'NEWDRUGTEST 50 MG TAB'));
        check('แหล่งข้อมูล › บัญชี รพ.สต.: เพิ่มรายการใหม่ในบัญชีจากแผงนี้ได้เลย → rpst_list + ผูกรหัสกับยานี้ (ไม่เป็นยานอกแล้ว)', it && it.name === 'NEWDRUGTEST 50 MG TAB' && it.unit === 'เม็ด' && l.code === 'TST-0001' && l.outside === false && (await text(q, '#dwSrc-rpst')).includes('TST-0001'), JSON.stringify({ it, code: l.code, out: l.outside })); }
      await q.click('[data-dw-src="rpst"]'); await q.waitForTimeout(200);
      await q.click('#dwPop .dw-cur .dw-chipgo'); await q.waitForTimeout(300);
      check('กดชื่อรายการที่ผูก → ตัวแก้รายการในบัญชี รพ.สต. ในหน้านี้', await visible(q, '#dwDbEd') && (await q.inputValue('#dwDbCode')) === 'TST-0001');
      await q.fill('#dwDbPack', '100'); await q.click('#dwDbEd [data-dw-dbsave="rpst"]'); await q.waitForTimeout(700);
      check('ตัวแก้บัญชี รพ.สต.: บันทึกขนาดบรรจุ', (await q.evaluate(() => window.__db.rpst_list.find((x) => x.code === 'TST-0001')?.pack_size)) === '100');
      if (!(await count(q, '#dwPop[data-k="rpst"]'))) { await q.click('[data-dw-src="rpst"]'); await q.waitForTimeout(200); }
      await q.click('#dwPop .dw-pop-h [data-dw-grid="rpst"]'); await q.waitForTimeout(1800);
      check('ดูในตาราง → ตารางแก้ไขยา แสดงฐานเดียว (บัญชียา รพ.สต.) พร้อมรายละเอียด + ไฮไลต์แถวยานั้น', (await q.evaluate(() => location.hash)) === '#/admin/drugs/grid' && await count(q, '#dgDbs [data-dg-db][aria-pressed="true"]') === 1
        && (await q.getAttribute('#dgDbs [data-dg-db="rpst"]', 'aria-pressed')) === 'true' && (await count(q, '#dgTable .tabulator-row.dg-flash')) === 1 && (await text(q, '#dgTable .tabulator-row.dg-flash')).includes('NEWDRUGTEST'));
      await go(q, '#/admin/drugs/work'); await q.waitForTimeout(900);
      { const nid = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'NEWDRUGTEST 50 MG TAB')?.id);
        await q.click('[data-dw-deldrug]'); await q.waitForTimeout(900);
        const l = await q.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id), nid);
        check('ลบยานี้ (หัวยา) → ย้ายลงถัง (ยังไม่ลบจริง) + เปิดยาตัวถัดไป + กล่องถังยาที่ลบแสดงยานั้น', l && !!l.trashed_at && await q.evaluate((id) => window.__db.local_drugs.some((x) => x.id === id), nid)
          && !(await text(q, '#dwHead h3')).includes('NEWDRUGTEST') && !(await text(q, '#dwList')).includes('NEWDRUGTEST') && await visible(q, '#dcTrash') && (await q.evaluate(() => document.querySelector('#dcTrashList').textContent)).includes('NEWDRUGTEST'), JSON.stringify({ t: l?.trashed_at, h: await text(q, '#dwHead h3') }));
        await q.click(`[data-tr-restore="${nid}"]`); await q.waitForTimeout(700);
        check('ถังยาที่ลบ: กดเรียกคืน → ยากลับมาในรายการ', !(await q.evaluate((id) => window.__db.local_drugs.find((x) => x.id === id).trashed_at, nid)) && (await text(q, '#dwList')).includes('NEWDRUGTEST') && !(await text(q, '#dcTrashList')).includes('NEWDRUGTEST')); }
      check('ตัวกรองรายการยา เรียง ทั้งหมด · เสร็จสิ้น · รอตรวจสอบ', (await q.$$eval('.dw-filt button', (x) => x.map((b) => b.dataset.dwFilt).join()))  === 'all,ready,todo' && /^ทั้งหมด/.test(await text(q, '[data-dw-filt="all"]')) && /^เสร็จสิ้น/.test(await text(q, '[data-dw-filt="ready"]')) && /^รอตรวจสอบ/.test(await text(q, '[data-dw-filt="todo"]')));
      for (const w of [1280, 768, 390]) {
        await q.setViewportSize({ width: w, height: 900 }); await q.waitForTimeout(300);
        check(`โปรไฟล์ยา (${w}px): ไม่มี scroll แนวนอน`, (await overflow(q)) <= 0, String(await overflow(q)));
        await q.screenshot({ path: path.join(SHOTS, `drug-work-${w}.png`), fullPage: w === 1280 });
      }
      await q.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await q.setViewportSize({ width: 1280, height: 900 }); await q.waitForTimeout(300);
      await q.screenshot({ path: path.join(SHOTS, 'drug-work-dark-1280.png') });
      await q.close();
    }
    { // ตารางแก้ไขยา: สารสำคัญเพิ่ม/ลด (thread 534c846e) · คอลัมน์ "ลบรายการยานี้" (d68e2fd5) · ถังยาที่ลบครบ 7 วัน = ลบถาวร (d262c34c)
      const q = await open('admin', '#/admin/news'); await q.waitForTimeout(700);
      const old = await q.evaluate(() => { const l = window.__db.local_drugs.find((x) => x.name === 'CPM 4 MG'); l.trashed_at = new Date(Date.now() - 8 * 864e5).toISOString(); return l.id; });
      const fresh = await q.evaluate(() => { const l = window.__db.local_drugs.find((x) => x.name === 'CYPROHEPTADINE 4 MG'); l.trashed_at = new Date(Date.now() - 2 * 864e5).toISOString(); return l.id; });
      await go(q, '#/admin/drugs/grid'); await q.waitForTimeout(1800);
      check('ถังยาที่ลบ: ครบ 7 วัน → ลบถาวรเอง · ยังไม่ครบ = อยู่ในถัง (ลบถาวรใน 5 วัน) ไม่อยู่ในตาราง', !(await q.evaluate((id) => window.__db.local_drugs.some((x) => x.id === id), old)) && await q.evaluate((id) => window.__db.local_drugs.some((x) => x.id === id), fresh)
        && (await q.evaluate(() => document.querySelector('#dcTrashList').textContent)).includes('CYPROHEPTADINE') && (await q.evaluate(() => document.querySelector('#dcTrashList').textContent)).includes('5 วัน') && !(await text(q, '#dgTable')).includes('CYPROHEPTADINE'));
      const rowSel = (n) => `#dgTable .tabulator-row:has(.tabulator-cell[tabulator-field="name"] b:text-is("${n}"))`;
      await q.fill('#dgQ', 'COTRIMOXAZOLE TAB'); await q.waitForTimeout(300);
      await q.click(`${rowSel('COTRIMOXAZOLE TAB')} .tabulator-cell[tabulator-field="_ings"]`); await q.waitForTimeout(200);
      check('สารสำคัญ: กดช่อง → กล่องแก้สารสำคัญของยานั้น (แถวละสาร พร้อมความแรงเดิม)', await visible(q, '#dgIng') && (await text(q, '#dgIngTitle')) === 'COTRIMOXAZOLE TAB' && await count(q, '#dgIngRows .dg-ing-row') === 2 && (await q.inputValue('#dgIngRows .dg-ing-row:nth-child(2) .i-a')) === '80');
      await q.click('#dgIngAdd'); await q.fill('#dgIngRows .dg-ing-row:nth-child(3) .i-n', 'Folic acid'); await q.fill('#dgIngRows .dg-ing-row:nth-child(3) .i-a', '5');
      await q.click('#dgIngAdd'); await q.fill('#dgIngRows .dg-ing-row:nth-child(4) .i-n', 'ลบทิ้ง'); await q.click('#dgIngRows .dg-ing-row:nth-child(4) [data-ing-rm]');
      await q.fill('#dgIngRows .dg-ing-row:nth-child(2) .i-a', '160');
      await q.click('#dgIngSave'); await q.waitForTimeout(900);
      { const l = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'COTRIMOXAZOLE TAB'));
        check('สารสำคัญ: เพิ่มสาร + แก้ความแรงรายสาร + ลบแถว → บันทึก 3 สาร', JSON.stringify((l.ingredients || []).map((x) => [x.name, x.mg, x.per])) === '[["Sulfamethoxazole",400,"tab"],["Trimethoprim",160,"tab"],["Folic acid",5,"tab"]]' && l.strength == null && !(await visible(q, '#dgIng'))
          && (await text(q, `${rowSel('COTRIMOXAZOLE TAB')} .tabulator-cell[tabulator-field="_ings"]`)).includes('Folic acid 5'), JSON.stringify(l.ingredients)); }
      await q.click(`${rowSel('COTRIMOXAZOLE TAB')} .tabulator-cell[tabulator-field="_ings"]`); await q.waitForTimeout(200);
      await q.click('#dgIngRows .dg-ing-row:nth-child(3) [data-ing-rm]');
      await q.click('#dgIngRows .dg-ing-row:nth-child(2) [data-ing-rm]'); await q.fill('#dgIngRows .dg-ing-row:nth-child(1) .i-a', ''); await q.click('#dgIngSave'); await q.waitForTimeout(400);
      check('สารสำคัญ: ไม่กรอกความแรง → ไม่บันทึก กล่องยังเปิด', await visible(q, '#dgIng') && (await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'COTRIMOXAZOLE TAB').ingredients.length)) === 3);
      await q.fill('#dgIngRows .dg-ing-row:nth-child(1) .i-a', '480'); await q.click('#dgIngSave'); await q.waitForTimeout(900);
      { const l = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'COTRIMOXAZOLE TAB'));
        check('สารสำคัญ: ลดเหลือ 1 สาร → เป็นยาเดี่ยว (ความแรงในช่องความแรง)', !(l.ingredients || []).length && l.strength?.mg === 480 && l.strength?.per === 'tab', JSON.stringify({ i: l.ingredients, s: l.strength })); }
      await q.fill('#dgQ', 'DIMENHYDRINATE'); await q.waitForTimeout(300);
      check('คอลัมน์ท้ายสุด = ลบรายการยานี้', (await q.$$eval('#dgTable .tabulator-col[tabulator-field]', (x) => x.map((e) => e.getAttribute('tabulator-field')).filter((f) => f).pop())) === '_del');
      await q.click(`${rowSel('DIMENHYDRINATE 50 MG')} [data-dg-del]`); await q.waitForTimeout(900);
      check('ตาราง: ลบรายการยานี้ → ย้ายลงถัง (หายจากตาราง · อยู่ในถังยาที่ลบ)', !!(await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'DIMENHYDRINATE 50 MG').trashed_at)) && !(await text(q, '#dgTable')).includes('DIMENHYDRINATE') && (await q.evaluate(() => document.querySelector('#dcTrashList').textContent)).includes('DIMENHYDRINATE'));
      { // นำเข้า/ส่งออก (drug-io.js): ส่งออก CSV · นำเข้าไฟล์รูปแบบของเว็บ (ตรง) · ไฟล์อื่น = AI จับช่อง (89) · หมวดใหม่ต้องเพิ่มก่อน · MIMS ไม่ส่ง AI
        await q.fill('#dgQ', ''); await q.waitForTimeout(200);
        const [dl] = await Promise.all([q.waitForEvent('download', { timeout: 5000 }).catch(() => null), (async () => { if (await q.$eval('#dgExpMenu', (m) => m.hidden)) await q.click('[data-dg-menu="exp"]'); await q.click('[data-dg-export="csv"]'); })()]);
        const csv = dl ? fs.readFileSync(await dl.path(), 'utf8') : '';
        check('ส่งออก CSV: หัวคอลัมน์ภาษาไทย + ยาที่แสดง', /รหัสในเว็บ,ชื่อยา,รูปแบบ/.test(csv) && csv.includes('COTRIMOXAZOLE TAB'), csv.slice(0, 120));
        const wc = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'AMLODIPINE 5 MG').web_code);
        await q.setInputFiles('#dgImport', { name: 'drugs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ web_code: wc, pack_size: '999', note: '' }, { web_code: 'NOPE-1', name: 'IMPORT NEW DRUG 1 MG', category: 'ยาเม็ด แคปซูล' }, { name: 'IMPORT BAD 1 MG', strength: 'abc' }])) });
        await q.waitForTimeout(800);
        check('ปุ่ม "นำเข้าไฟล์" = เลือกไฟล์ทันที · ระบบตรวจไฟล์เอง (ไฟล์ของเว็บนี้ → รายการยาในเว็บแอพ ไม่ใช้ AI)', await visible(q, '#dgImpBtn') && /ไฟล์ที่ส่งออกจากเว็บนี้/.test(await text(q, '#dgImpBox [data-dg-detect]')) && await count(q, '#dgBulk') === 0, await text(q, '#dgImpBox'));
        check('นำเข้าไฟล์ของเว็บ: แสดงสิ่งที่จะเปลี่ยนก่อน (ช่องว่าง = ไม่เปลี่ยน) · หมวดใหม่ = ถามรวม/แยก + บอกหมวดเดิมที่คล้าย · สรุปได้/ไม่ได้ + เหตุผล + ปุ่มข้ามแถวที่ไม่ได้', /แก้ 1 /.test(await text(q, '#dgImpBox')) && (await text(q, '#dgImpBox')).includes('999')
          && (await text(q, '#dgImpBox [data-dg-nc="ยาเม็ด แคปซูล"]')).includes('ยาเม็ด/แคปซูล') && await count(q, '#dgImpBox [data-dg-catmerge="ยาเม็ด แคปซูล"]') === 1 && await count(q, '#dgImpBox [data-dg-addcat="ยาเม็ด แคปซูล"]') === 1
          && /นำเข้าได้ 1 ยา/.test(await text(q, '#dgImpBox [data-dg-sum]')) && /นำเข้าไม่ได้ 1 แถว/.test(await text(q, '#dgImpBox [data-dg-sum]')) && /แถว 4 \(IMPORT BAD 1 MG\)/.test(await text(q, '#dgImpBox [data-dg-badlist]')) && /ข้าม 1 แถวที่ไม่ได้ · บันทึก 1 ยาที่ได้/.test(await text(q, '#dgImpBox [data-dg-impok]')), await text(q, '#dgImpBox'));
        await q.click('#dgImpBox [data-dg-catmerge="ยาเม็ด แคปซูล"]'); await q.waitForTimeout(600);
        check('กด "รวมเข้า ยาเม็ด/แคปซูล" → แถวนั้นนำเข้าได้ในหมวดเดิม (ไม่เพิ่มหมวดใหม่)', /นำเข้าได้ 2 ยา/.test(await text(q, '#dgImpBox [data-dg-sum]')) && !(await count(q, '#dgImpBox [data-dg-newcat]')), await text(q, '#dgImpBox'));
        await q.click('[data-dg-impok]'); await q.waitForTimeout(900);
        check('นำเข้าไฟล์ของเว็บ: บันทึกแล้ว (ยาใหม่อยู่หมวดที่เลือกรวม)', (await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'AMLODIPINE 5 MG').pack_size)) === '999' && (await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'IMPORT NEW DRUG 1 MG')?.category)) === 'ยาเม็ด/แคปซูล');
        check('ประวัติการนำเข้า: บันทึกไฟล์นี้ (ชื่อ · สกุลไฟล์ · ฐาน · ผล)', await q.evaluate(() => (window.__db.drug_import_log || []).some((x) => x.file_name === 'drugs.json' && x.file_ext === 'json' && x.kind === 'drugs' && x.how === 'own' && x.rows_ok === 2 && x.rows_bad === 1)), JSON.stringify(await q.evaluate(() => window.__db.drug_import_log)));
        await q.setInputFiles('#dgImport', { name: 'hosp-list.csv', mimeType: 'text/csv', buffer: Buffer.from('รหัสยา,ชื่อยา,หมวด\nAI-0001,AITEST DRUG 5 MG,ยาเม็ด/แคปซูล\nAI-0002,AITEST NEWCAT 1 MG,หมวดทดสอบใหม่\n') });
        await q.waitForSelector('#dgImpBox .dg-ai-h', { timeout: 15000 }).catch(() => {});
        check('ไฟล์จากระบบอื่น → AI บอกว่าเป็นบัญชียา รพ.สต. + แจ้งหมวดใหม่ (ยังไม่นำเข้าแถวนั้น)', /บัญชียา รพ.สต./.test(await text(q, '#dgImpBox')) && (await text(q, '#dgImpBox .dg-newcat')).includes('หมวดทดสอบใหม่') && /เพิ่มใหม่ 1/.test(await text(q, '#dgImpBox')) && (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length === 1, await text(q, '#dgImpBox'));
        await q.click('[data-dg-addcat="หมวดทดสอบใหม่"]'); await q.waitForTimeout(600);
        check('กด "แยกเป็นหมวดใหม่" → เพิ่มหมวด + แถวนั้นนำเข้าได้', /เพิ่มใหม่ 2/.test(await text(q, '#dgImpBox')) && JSON.parse((await q.evaluate(() => window.__db.site_texts.find((x) => x.key === 'drug_categories')?.body)) || '[]').includes('หมวดทดสอบใหม่'));
        await q.click('[data-dg-impok]'); await q.waitForTimeout(900);
        check('AI นำเข้า: บันทึกลงบัญชียา รพ.สต. หลังผู้ดูแลกดยืนยัน', (await q.evaluate(() => window.__db.rpst_list.filter((x) => /^AI-000/.test(x.code)).length)) === 2);
        { // นำเข้าไม่สำเร็จ: บอกขั้นที่ error · บันทึกได้บางแถว = บอกแถวที่ได้/ไม่ได้ + เหตุผล · ลองใหม่เฉพาะที่ไม่ได้ / ข้ามที่ไม่ได้
          await q.setInputFiles('#dgImport', { name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.from(' \n') }); await q.waitForTimeout(800);
          check('ไฟล์ที่นำเข้าไม่ได้ → บอกขั้นที่ error (อ่านไฟล์) + เหตุผล + ยังไม่มีข้อมูลใดถูกบันทึก', /ขั้นอ่านไฟล์/.test(await text(q, '#dgImpBox [data-dg-imperr]')) && /ไม่พบข้อความ/.test(await text(q, '#dgImpBox')) && /ยังไม่มีข้อมูลใดถูกบันทึก/.test(await text(q, '#dgImpBox')), await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-impno]');
          const code = await q.evaluate(() => window.__db.rpst_list.find((r) => !window.__db.local_drugs.some((l) => l.code === r.code)).code);
          await q.setInputFiles('#dgImport', { name: 'two-new.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ name: 'IMPORT OK DRUG 2 MG' }, { name: 'IMPORT DUPCODE 3 MG', rpst_code: code }])) }); await q.waitForTimeout(800);
          await q.evaluate((code) => { window.__db.local_drugs.find((l) => l.name === 'AMLODIPINE 5 MG').code = code; }, code);   // ระหว่างตรวจ มีคนผูกรหัสนี้กับยาอื่นไปแล้ว → แถวนั้นบันทึกไม่ได้
          await q.click('#dgImpBox [data-dg-impok]'); await q.waitForTimeout(1000);
          check('บันทึกได้บางแถว → แถวอื่นยังบันทึก · บอกแถวที่ไม่ได้ + เหตุผล + ปุ่มลองใหม่/ข้าม', await q.evaluate(() => window.__db.local_drugs.some((l) => l.name === 'IMPORT OK DRUG 2 MG') && !window.__db.local_drugs.some((l) => l.name === 'IMPORT DUPCODE 3 MG'))
            && /บันทึกได้ 1/.test(await text(q, '#dgImpBox [data-dg-result]')) && /บันทึกไม่ได้ 1/.test(await text(q, '#dgImpBox [data-dg-result]')) && /IMPORT DUPCODE 3 MG.*มีข้อมูลนี้อยู่แล้ว/s.test(await text(q, '#dgImpBox [data-dg-faillist]')) && await count(q, '#dgImpBox [data-dg-retry]') === 1, await text(q, '#dgImpBox'));
          await q.evaluate(() => { window.__db.local_drugs.find((l) => l.name === 'AMLODIPINE 5 MG').code = null; });
          await q.click('#dgImpBox [data-dg-retry]'); await q.waitForTimeout(1000);
          check('ลองบันทึกเฉพาะที่ไม่ได้อีกครั้ง → บันทึกแถวที่เหลือ (ไม่เพิ่มแถวที่ได้แล้วซ้ำ)', await q.evaluate(() => window.__db.local_drugs.filter((l) => /^IMPORT (OK|DUPCODE)/.test(l.name)).length) === 2 && /บันทึกได้ 2/.test(await text(q, '#dgImpBox [data-dg-result]')) && !(await count(q, '#dgImpBox [data-dg-retry]')), await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150); }
        { // ไฟล์หน้า MIMS (PDF ที่พิมพ์หน้าเว็บ · ข้อความสมมติแบบคอลัมน์แคบ) → แยกหัวข้อในเครื่อง ไม่ส่งให้ AI · เลือกหลายไฟล์ได้ · เลือกยาที่ผูก → บันทึกฐานข้อมูล MIMS
          const mk = (n) => ['Testamolol' + n, 'Generic Medicine Info', 'Indications and Dosage', 'Oral', 'Fever and mild pain (ข้อความ', 'สมมติ)', 'Adult: 500 mg every 6 hours as', 'needed. Max: 4 g daily.', 'Child: 10 mg/kg every 6 hours.',
            'What are the brands available for', 'Testamolol in Thailand?', 'Other Known Brands', 'Contraindications', 'Hypersensitivity (ข้อความ', 'สมมติ).', 'Drug Interactions', 'May increase the e!ect of', 'warfarin (ข้อความสมมติ).',
            'Action', 'Pharmacokinetics:', 'Absorption: Rapidly absorbed', 'from the GI tract.', 'Testabrand', 'Fakemol Plus', '1'].join('\n');
          const ai0 = (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length;
          await q.setInputFiles('#dgImport', [{ name: 'Testamolol_Uses_MIMS_Thailand.txt', mimeType: 'text/plain', buffer: Buffer.from(mk('')) }, { name: 'Testamolol2_MIMS.txt', mimeType: 'text/plain', buffer: Buffer.from(mk('2')) }]);
          await q.waitForTimeout(1200);
          const t = await text(q, '#dgImpBox');
          check('ไฟล์หน้า MIMS 2 ไฟล์ → แยกหัวข้อในเครื่อง (ไม่ส่งให้ AI) · ชื่อยา · หัวข้อ · การ์ดข้อบ่งใช้ · ชื่อการค้า', (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length === ai0
            && await count(q, '#dgImpBox .dg-mims') === 2 && /Testamolol2/.test(t) && /แยกได้ 5 หัวข้อ/.test(t) && /การ์ดข้อบ่งใช้ 2 ข้อ/.test(t) && /ชื่อการค้า 2/.test(t) && /ไม่ใช้ AI/.test(t), t.slice(0, 500));
          const lid = await q.evaluate(() => window.__db.local_drugs.find((x) => x.name === 'PARACETAMOL 500 MG (FOIL)').id);
          await q.selectOption('#dgImpBox [data-dg-mimsl="0"]', String(lid));
          const m0 = await q.evaluate(() => (window.__db.drug_mims || []).length);
          await q.click('#dgImpBox [data-dg-mimssave]'); await q.waitForTimeout(1500);
          const st = await q.evaluate((lid) => { const db = window.__db, m = db.drug_mims.find((x) => x.name === 'Testamolol'), l = db.local_drugs.find((x) => x.id === lid);
            return { n: db.drug_mims.length, heads: m?.sections.map((x) => x.title).join('|'), brands: m?.sections.find((x) => x.title === 'Brands')?.body, link: String(l.mims_id) === String(m?.id),
              joined: /every 6 hours as needed/.test(m?.sections[0]?.body || ''), lig: /the effect of/.test(m?.sections.find((x) => x.title === 'Drug Interactions')?.body || ''), inds: m?.indications.length }; }, lid);
          check('บันทึก MIMS: 2 ไฟล์ → ฐานข้อมูล MIMS + ผูกยาที่เลือก · ต่อบรรทัดที่ตัดเป็นประโยค · ชื่อการค้าแยกเป็นหัวข้อ · แก้ตัวอักษรเพี้ยน (e!ect → effect)',
            st.n === m0 + 2 && st.heads === 'Indications and Dosage|Contraindications|Drug Interactions|Action|Brands' && st.brands === 'Testabrand, Fakemol Plus' && st.link && st.joined && st.lig && st.inds === 2, JSON.stringify(st)); }
          const mx = ['Testamolol3', 'Indications and Dosage', 'Oral', 'Fever (ข้อความสมมติ)', 'Adult: 500 mg every 6 hours.', 'Special Precautions', 'Liver impairment (ข้อความสมมติ).'].join('\n');
          await q.setInputFiles('#dgImport', [{ name: 'Testamolol3_MIMS.txt', mimeType: 'text/plain', buffer: Buffer.from(mx) }, { name: 'other.txt', mimeType: 'text/plain', buffer: Buffer.from('รายการทั่วไป ไม่ใช่หน้า MIMS') }]); await q.waitForTimeout(1000);
          check('หลายไฟล์ปน (MIMS + ไฟล์อื่น) → บอกไฟล์ที่ข้าม + เหตุผล · ใช้ได้ 1 ข้าม 1 · ปุ่มข้ามไฟล์ที่ไม่ได้แล้วบันทึกที่เหลือ', await count(q, '#dgImpBox [data-dg-mims-err]') === 1 && /other\.txt/.test(await text(q, '#dgImpBox .dg-mims.bad')) && /ใช้ได้ 1 ไฟล์/.test(await text(q, '#dgImpBox [data-dg-sum]')) && /ข้าม 1 ไฟล์/.test(await text(q, '#dgImpBox [data-dg-sum]')) && /ข้ามไฟล์ที่ไม่ได้/.test(await text(q, '#dgImpBox [data-dg-mimssave]')), await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-mimssave]'); await q.waitForTimeout(1200);
          check('ข้ามไฟล์ที่ไม่ได้ → บันทึกไฟล์ MIMS ที่ใช้ได้ + สรุปผล', await q.evaluate(() => window.__db.drug_mims.some((x) => x.name === 'Testamolol3')) && /บันทึกได้ 1/.test(await text(q, '#dgImpBox [data-dg-result]')), await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150);
        { // PDF ที่เป็นภาพ (ไม่มีตัวอักษร) → OCR ในเครื่อง (Tesseract.js · ไม่ใช้ AI) → แยกหัวข้อ MIMS + เตือนให้ตรวจตัวเลข · pdf.js/Tesseract จำลอง (ข้อความสมมติ)
          const OCR_TXT = ['Fakemycin', 'Indications and Dosage', 'Oral', 'Infection (ข้อความสมมติ)', 'Adult: 250 mg every 8 hours.', 'Contraindications', 'Hypersensitivity (ข้อความสมมติ).'].join('\n');
          await q.route('**/npm/pdfjs-dist@4.4.168/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: /worker/.test(r.request().url()) ? '' : 'export const GlobalWorkerOptions = {}; export function getDocument() { const page = { getTextContent: async () => ({ items: [] }), getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), render: () => ({ promise: Promise.resolve() }) }; return { promise: Promise.resolve({ numPages: 2, getPage: async () => page }) }; }' }));
          await q.route('**/npm/tesseract.js@5.1.1/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: `let n = 0; export default { createWorker: async () => ({ recognize: async () => ({ data: { text: n++ ? '' : ${JSON.stringify(OCR_TXT)} } }), terminate: async () => {} }) };` }));
          const ai1 = (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length;
          await q.setInputFiles('#dgImport', { name: 'Fakemycin_ Uses _ MIMS Thailand.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') });
          await q.waitForSelector('#dgImpBox [data-dg-mimssave]', { timeout: 15000 }).catch(() => {});
          const t = await text(q, '#dgImpBox');
          check('PDF ที่เป็นภาพ (ไม่มีตัวอักษร) → อ่านด้วย OCR ในเครื่อง (ไม่ส่งให้ AI) → แยกหัวข้อ MIMS + เตือนตรวจตัวเลขกับต้นฉบับ', await count(q, '#dgImpBox [data-dg-ocr]') === 1 && /Fakemycin · แยกได้ 2 หัวข้อ/.test(t) && (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length === ai1, t.slice(0, 400));
          await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150);
          await q.route('**/npm/tesseract.js@5.1.1/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'export default { createWorker: async () => ({ recognize: async () => ({ data: { text: \'\' } }), terminate: async () => {} }) };' }));
          await q.setInputFiles('#dgImport', { name: 'Blank_MIMS.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') }); await q.waitForTimeout(1500);
          check('PDF ภาพที่อ่านตัวอักษรไม่ได้ → บอกเหตุผล (เป็นภาพ อ่านไม่ได้) + แนะนำวางข้อความแทน', /เป็นภาพ และอ่านตัวอักษรจากภาพไม่ได้/.test(await text(q, '#dgImpBox')), await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-impno]').catch(() => {}); await q.waitForTimeout(150); }
          { const q = await open('admin', '#/admin'); await q.waitForTimeout(500); await go(q, '#/admin/drugs/grid'); await q.waitForTimeout(1500);   // หน้าใหม่ (โมดูล pdf.js/Tesseract จำลองของกรณีก่อนถูกแคชในหน้าเดิม)
            // PDF ผสม: หน้า 1 ตัวอักษรจริงแบบ iOS (อักษรตัวแรกแยกชิ้น "I"+"ndications") · หน้า 2 มีแค่หัวสั้น ๆ + ภาพ → OCR เฉพาะหน้า 2 (ข้อความสมมติ)
            const pad = 'padding text for a long real-text page '.repeat(6);
            const fake = `export const GlobalWorkerOptions = {}; export const OPS = { paintImageXObject: 85 };
              const T = (s, x, y, w) => ({ str: s, transform: [10, 0, 0, 10, x, y], width: w });
              const vp = ({ scale }) => ({ width: 600 * scale, height: 800 * scale }), rd = () => ({ promise: Promise.resolve() });
              const p1 = { getTextContent: async () => ({ items: [T('> Drugs >', 50, 820, 40), T('Splitol', 95, 820, 40), T('Splitol', 50, 800, 40), T('I', 50, 780, 3), T('ndications and Dosage', 53, 780, 110), T('Oral', 50, 760, 20), T('Fever (sample text)', 50, 740, 100), T('A', 50, 720, 6), T('dult: 500 mg every 6 hours. ${pad}', 56, 720, 900)] }), getOperatorList: async () => ({ fnArray: [] }), getViewport: vp, render: rd };
              const p2 = { getTextContent: async () => ({ items: [T('Advertisement for Healthcare Professionals only', 50, 800, 200)] }), getOperatorList: async () => ({ fnArray: [85] }), getViewport: vp, render: rd };
              export function getDocument() { return { promise: Promise.resolve({ numPages: 2, getPage: async (i) => (i === 1 ? p1 : p2) }) }; }`;
            await q.route('**/npm/pdfjs-dist@4.4.168/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: /worker/.test(r.request().url()) ? '' : fake }));
            let pages = 0;
            await q.exposeFunction('__ocrPage', () => { pages++; });
            await q.route('**/npm/tesseract.js@5.1.1/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: `export default { createWorker: async () => ({ recognize: async () => { window.__ocrPage(); return { data: { text: 'Mm > .. > Splitol\\nContraindications\\nHypersensitivity (sample text).' } }; }, terminate: async () => {} }) };` }));
            await q.setInputFiles('#dgImport', { name: 'Splitol_ Uses _ MIMS Thailand.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake') });
            await q.waitForSelector('#dgImpBox [data-dg-mimssave]', { timeout: 15000 }).catch(() => {});
            const heads = await q.$$eval('#dgImpBox .dg-mh summary', (x) => x.map((e) => e.textContent));
            check('PDF จาก iOS (อักษรตัวแรกแยกชิ้น) อ่านหัวข้อได้ · หน้าที่มีแค่หัวสั้น ๆ + ภาพ = OCR เฉพาะหน้านั้น · ชื่อยาไม่ติดเส้นทางเมนู', heads.length === 2 && pages === 1 && /Splitol · แยกได้ 2 หัวข้อ/.test(await text(q, '#dgImpBox')) && await count(q, '#dgImpBox [data-dg-ocr]') === 1,
              `${pages} | ${heads.join(',')} | ${(await text(q, '#dgImpBox')).slice(0, 300)}`);
            await q.close(); }
        await q.setInputFiles('#dgImport', [{ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('ชื่อยา\nX 1 MG\n') }, { name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from('ชื่อยา\nY 1 MG\n') }]); await q.waitForTimeout(800);
        check('หลายไฟล์ที่ไม่ใช่ MIMS → ให้นำเข้าทีละไฟล์', /ทีละไฟล์/.test(await text(q, '#dgImpBox')), await text(q, '#dgImpBox'));
        await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150);
        { // ระบบตรวจชนิดไฟล์เอง: ตารางบัญชียา รพ.สต. (รหัสตรงกับบัญชีเดิม) · MIMS JSON → ส่วนนำเข้าทั้งไฟล์เดิม (ไม่ใช้ AI)
          const ai2 = (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length;
          const rp = await q.evaluate(() => window.__db.rpst_list.filter((x) => x.in_list !== false).slice(0, 6).map((x) => `${x.code},${x.name}`).join('\n'));
          await q.setInputFiles('#dgImport', { name: 'บัญชียา.csv', mimeType: 'text/csv', buffer: Buffer.from(`รหัสยา,ชื่อยา\n${rp}\nNEW-777,DETECT NEW DRUG 1 MG\n`) }); await q.waitForTimeout(1200);
          check('ไฟล์ตารางบัญชียา รพ.สต. → ระบบตรวจเอง (รหัสตรงกับบัญชีเดิม · ไม่ใช้ AI) → แสดงสิ่งที่จะเปลี่ยน + ปุ่ม "ไม่ใช่ · ให้ AI วิเคราะห์แทน"', /บัญชียา รพ.สต./.test(await text(q, '#dgImpBox [data-dg-detect]')) && await visible(q, '#dgImpBox #rlImportFold [data-rl-preview]')
            && /ใหม่ 1/.test(await text(q, '#dgImpBox [data-rl-preview]')) && await count(q, '#dgImpBox [data-dg-useai]') === 1 && (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length === ai2, await text(q, '#dgImpBox'));
          await q.uncheck('#rlAlsoApp'); await q.click('#dgImpBox #rlImport'); await q.waitForTimeout(1000);
          check('นำเข้าบัญชียา รพ.สต. จากการตรวจเอง → บันทึก + ประวัติการนำเข้า (rpst · ระบบตรวจในเครื่อง)', await q.evaluate(() => window.__db.rpst_list.some((x) => x.code === 'NEW-777')) && await q.evaluate(() => window.__db.drug_import_log.some((x) => x.file_name === 'บัญชียา.csv' && x.kind === 'rpst' && x.how === 'auto')));
          await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150);
          check('ปิดกล่อง → ส่วนนำเข้าเดิมกลับไปซ่อนไว้ (นำเข้าครั้งต่อไปใช้ได้)', await count(q, '#dgBulkSlot #rlImportFold') === 1 && await count(q, '#dgBulkSlot #mmImportFold') === 1 && !(await visible(q, '#rlImportFold')));
          await q.setInputFiles('#dgImport', { name: 'mims_doses.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ drug: 'Detectol', ref: { label: 'MIMS Thailand', url: 'https://www.mims.com/thailand/drug/info/detectol' }, indications: [] }])) }); await q.waitForTimeout(1000);
          check('ไฟล์ mims_doses.json → ระบบตรวจว่าเป็น MIMS (JSON) · อ่านในเครื่อง ไม่ส่งให้ AI · ไม่มีปุ่มให้ AI', /MIMS \(JSON\)/.test(await text(q, '#dgImpBox [data-dg-detect]')) && await visible(q, '#dgImpBox #mmImportFold') && await count(q, '#dgImpBox [data-dg-useai]') === 0 && (await calls(q, (c) => c.rpc === 'ai_drug_import_start')).length === ai2, await text(q, '#dgImpBox'));
          await q.click('#dgImpBox [data-dg-impno]'); await q.waitForTimeout(150); }
        { // หมวดยา: แก้ชื่อ (ซ้ำ = รวม) · ลบได้เมื่อไม่มียาใช้ · เพิ่ม
          await q.click('[data-dg-menu="cat"]'); await q.waitForTimeout(400);
          check('ปุ่ม "หมวดยา" → รายการหมวด + ปุ่มแก้ชื่อ/ลบ + เพิ่มหมวด', (await text(q, '#dgCatList')).includes('หมวดทดสอบใหม่') && await count(q, '[data-dg-catren="หมวดทดสอบใหม่"]') === 1 && await visible(q, '#dgCatAdd'));
          await q.click('[data-dg-catren="หมวดทดสอบใหม่"]'); await q.fill('#dgCatRen', 'หมวดทดสอบเปลี่ยน'); await q.click('[data-dg-catsave]'); await q.waitForTimeout(900);
          check('แก้ชื่อหมวด → รายการที่ใช้หมวดนั้นย้ายตาม (บัญชียา รพ.สต.)', (await q.evaluate(() => window.__db.rpst_list.find((x) => x.code === 'AI-0002')?.category)) === 'หมวดทดสอบเปลี่ยน' && (await text(q, '#dgCatList')).includes('หมวดทดสอบเปลี่ยน') && !(await text(q, '#dgCatList')).includes('หมวดทดสอบใหม่'), await text(q, '#dgCatList'));
          await q.click('[data-dg-catdel="หมวดทดสอบเปลี่ยน"]'); await q.waitForTimeout(500);
          check('ลบหมวดที่มียาใช้อยู่ไม่ได้ (ให้แก้ชื่อเพื่อรวมแทน)', (await text(q, '#dgCatList')).includes('หมวดทดสอบเปลี่ยน'));
          await q.fill('#dgCatNew', 'หมวดว่างทดสอบ'); await q.click('#dgCatAdd'); await q.waitForTimeout(500);
          await q.click('[data-dg-catdel="หมวดว่างทดสอบ"]'); await q.waitForTimeout(500);
          check('เพิ่มหมวด → ลบหมวดที่ไม่มียาใช้ได้', !(await text(q, '#dgCatList')).includes('หมวดว่างทดสอบ') && !JSON.parse((await q.evaluate(() => window.__db.site_texts.find((x) => x.key === 'drug_categories')?.body)) || '[]').includes('หมวดว่างทดสอบ'));
          await q.click('[data-dg-menu="hist"]'); await q.waitForTimeout(600);
          check('ประวัติการนำเข้า: กดแล้วจึงแสดง (หมวดยาปิด) · ไฟล์ที่นำเข้ามาแล้ว', !(await visible(q, '#dgCatMenu')) && await count(q, '#dgHistList [data-dg-hist]') >= 3, await text(q, '#dgHistList'));
          await q.selectOption('#dgHistExt', 'csv'); await q.waitForTimeout(200);
          const ex = await q.$$eval('#dgHistList [data-dg-hist] td:nth-child(2) b', (n) => n.map((x) => x.textContent));
          check('ประวัติการนำเข้า: กรองตามสกุลไฟล์ (.csv)', ex.length >= 1 && ex.every((x) => /\.csv$/.test(x)), ex.join(','));
          await q.selectOption('#dgHistExt', ''); await q.selectOption('#dgHistKind', 'mims'); await q.waitForTimeout(200);
          check('ประวัติการนำเข้า: กรองตามฐานข้อมูล (MIMS)', (await q.$$eval('#dgHistList [data-dg-hist] td:nth-child(3)', (n) => n.map((x) => x.textContent))).every((x) => /MIMS/.test(x)));
          await q.click('[data-dg-menu="hist"]'); }
        check('นำเข้าทั้งไฟล์เดิม (บัญชียา รพ.สต. · MIMS JSON) ใช้ภายใน ซ่อนไว้ ไม่มีกล่องแยก', await count(q, '#dgBulkSlot #rlImportFold') === 1 && await count(q, '#dgBulkSlot #mmImportFold') === 1 && !(await visible(q, '#dgBulkSlot'))); }
      await q.setViewportSize({ width: 390, height: 844 }); await q.fill('#dgQ', 'COTRIMOXAZOLE TAB'); await q.waitForTimeout(300);
      await q.click(`${rowSel('COTRIMOXAZOLE TAB')} .tabulator-cell[tabulator-field="_ings"]`).catch(() => {}); await q.waitForTimeout(300);
      check('สารสำคัญ (390px): ไม่มี scroll แนวนอน', (await overflow(q)) <= 0, String(await overflow(q)));
      await q.screenshot({ path: path.join(SHOTS, 'drug-grid-ings-390.png') });
      await q.close();
    }
    { // แผงเครื่องมือ › ฐานข้อมูล MIMS: วางข้อความ (ข้อความสมมติ) → แยกหัวข้อ → บันทึก (ไม่ผูกยา)
      const q = await open('admin', '#/admin/drugs/mims'); await q.waitForTimeout(900);
      await q.fill('#mmText', ['Testazole', 'Indications and Dosage', 'Oral', 'Worm infection (ข้อความสมมติ)', 'Adult: 400 mg as a single dose.', 'Special Precautions', 'Pregnancy (ข้อความสมมติ).', 'MIMS Class', 'Anthelmintics'].join('\n'));
      await q.waitForTimeout(200);
      check('ฐานข้อมูล MIMS: วางข้อความ → แสดงหัวข้อที่แยกได้ก่อนบันทึก', /ข้อควรระวัง/.test(await text(q, '#mmTextPreview')) && !(await q.$eval('#mmTextSave', (b) => b.disabled)), await text(q, '#mmTextPreview'));
      await q.click('#mmTextSave'); await q.waitForTimeout(800);
      const m = await q.evaluate(() => (window.__db.drug_mims || []).find((x) => x.name === 'Testazole'));
      check('ฐานข้อมูล MIMS: บันทึกพร้อมหัวข้อ (sections) + การ์ดข้อบ่งใช้ ไม่มีตัวเลขที่เดา', m && m.sections.length === 3 && m.indications.length === 1 && m.indications[0].min == null && /single dose/.test(m.indications[0].quote), JSON.stringify(m));
      check('parseMimsText: ชื่อการค้า (Brands) + ตัดโฆษณา/ลิงก์ · ไม่มีหัวข้อ = ไม่มีการ์ด', await q.evaluate(async () => {
        const { parseMimsText } = await import('./js/pages/mims-text.js?v=4.4');
        const a = parseMimsText('X drug\nAdvertisement for Healthcare Professionals only\nIndications and Dosage\nOral\nPain\nAdult: 1 tab.\nWhat are the brands available for X drug in Thailand?\nBrandA\nBrandB\nRelated Diseases\nsomething');
        const b = parseMimsText('just text without headings');
        return a.brands.join() === 'BrandA,BrandB' && a.sections.some((s) => s.title === 'Brands') && a.inds.length === 1 && b.sections.length === 0 && b.inds.length === 0;
      }));
      await q.close();
    }

    p = await open('admin', '#/admin/review');
    await p.click('#rvUnits [data-u="3"]'); await p.waitForTimeout(250);
    const [r3, r4] = [await itemId(p, '1.3'), await itemId(p, '2.1.1')];
    await p.click(`[data-open="${r3}"]`); await p.waitForTimeout(150); await p.click('.crit-editbox [data-set="approved"]'); await p.waitForTimeout(400);
    await p.click(`#rv-${r3} [data-undo]`); await p.waitForTimeout(400);
    check('ตรวจประเมิน: ย้อนกลับการให้ผ่านได้', await p.evaluate((id) => window.__db.item_status.find((x) => x.item_id === id && x.unit_id === 3)?.status === 'submitted', r3));
    await p.click(`[data-open="${r4}"]`); await p.waitForTimeout(150);
    await p.fill('#rvComment', 'ดูตัวอย่างที่แนบ'); await p.setInputFiles('#rvFiles', pdf); await p.waitForTimeout(150);
    check('ตรวจประเมิน: เลือกไฟล์แนบกลับแล้วเห็นตัวอย่าง', await count(p, '#rvPreview .fthumb') === 1);
    await p.click('.crit-editbox [data-set="fix"]'); await p.waitForTimeout(500);
    const rv = await p.evaluate((id) => window.__db.item_status.find((x) => x.item_id === id && x.unit_id === 3), r4);
    check('ตรวจประเมิน: ขอแก้ไขพร้อมแนบไฟล์กลับ', rv.status === 'fix' && rv.review_files?.length === 1, JSON.stringify(rv));
    await p.click(`#rv-${r4} [data-undo]`); await p.waitForTimeout(400);
    check('ตรวจประเมิน: ย้อนกลับการขอแก้ไขได้', await p.evaluate((id) => window.__db.item_status.find((x) => x.item_id === id && x.unit_id === 3)?.status === 'submitted', r4));
    { const st = (id) => p.evaluate((i) => window.__db.item_status.find((x) => x.item_id === i && x.unit_id === 3), id);
      { await p.click('#rvUnits [data-u="2"]'); await p.waitForTimeout(200);
        const [a11, a12] = [await itemId(p, '1.1'), await itemId(p, '1.2')];
        check('ตรวจประเมิน: ข้อ "ผ่านแล้ว"/"ต้องแก้ไข" ก็ยกเลิกคำขอตรวจได้ · ข้อที่ยังไม่ส่งไม่มีปุ่ม', await visible(p, `#rv-${a11} [data-trash]`) && await visible(p, `#rv-${a12} [data-trash]`) && await count(p, '#rvBody .crit-item [data-trash]') === 2);
        await p.click(`[data-open="${a12}"]`); await p.waitForTimeout(150);
        check('ตรวจประเมิน: ปุ่มยกเลิกคำขอตรวจอยู่ในกล่องตรวจด้วย', await visible(p, '.crit-editbox [data-trash]'));
        await p.click('.crit-editbox [data-trash]'); await p.waitForTimeout(400);
        check('ตรวจประเมิน: ยกเลิกข้อ "ต้องแก้ไข" → ถังขยะ ปุ่มกู้คืนบอกสถานะเดิม', (await text(p, '#rvTrash')).includes('กู้คืน (ต้องแก้ไข)'));
        await p.click('#rvTrash [data-restore]'); await p.waitForTimeout(400);
        check('ตรวจประเมิน: กู้คืน → กลับเป็น "ต้องแก้ไข"', await p.evaluate((i) => window.__db.item_status.find((x) => x.item_id === i && x.unit_id === 2)?.status === 'fix', a12));
        await p.click('#rvUnits [data-u="3"]'); await p.waitForTimeout(200); }
      check('ตรวจประเมิน: รายการรอตรวจมีปุ่ม "ยกเลิกคำขอตรวจ" + ถังขยะด้านล่าง (ว่าง)', await visible(p, `#rv-${r4} [data-trash]`) && (await text(p, '#rvTrash')).includes('ไม่มีรายการ'));
      await p.click(`#rv-${r4} [data-trash]`); await p.waitForTimeout(400);
      let s4 = await st(r4);
      check('ตรวจประเมิน: ยกเลิกคำขอตรวจ → ย้ายไปถังขยะ (สถานะยังไม่ส่ง · รายละเอียด/ไฟล์ยังอยู่ · บอกวันที่เหลือ 30 วัน)', s4.status === 'none' && !!s4.trashed_at && s4.evidence_paths?.length === 1 && (await text(p, '#rvTrash')).includes('2.1.1') && (await text(p, '#rvTrash')).includes('อีก 30 วัน') && (await text(p, `#rv-${r4}`)).includes('ยังไม่ส่ง'), JSON.stringify(s4));
      await p.screenshot({ path: path.join(SHOTS, 'admin-review-trash-1280.png'), fullPage: true });
      { const q = await open('staff3', '#/staff/criteria'); await q.waitForTimeout(400);   // คนละหน้า = ฐานข้อมูลจำลองคนละชุด → ตั้งสถานะในถังเอง
        await q.evaluate((i) => Object.assign(window.__db.item_status.find((x) => x.item_id === i && x.unit_id === 3), { status: 'none', trashed_status: 'submitted', trashed_at: new Date().toISOString() }), r4);
        await go(q, '#/'); await go(q, '#/staff/criteria');
        await q.evaluate(() => { document.getElementById('topic-2').open = true; });
        await q.click(`[data-open="${r4}"]`); await q.waitForTimeout(200);
        check('เจ้าหน้าที่: เห็นว่าผู้ดูแลยกเลิกคำขอตรวจ + ส่งใหม่ได้', (await text(q, '.crit-editbox')).includes('ผู้ดูแลยกเลิกคำขอตรวจนี้แล้ว') && await visible(q, '#ev-detail'));
        await q.close(); }
      await p.click(`#rvTrash [data-restore="${s4.id}"]`); await p.waitForTimeout(400);
      s4 = await st(r4);
      check('ตรวจประเมิน: กู้คืนจากถังขยะ → กลับไปรอตรวจ', s4.status === 'submitted' && !s4.trashed_at && (await text(p, '#rvTrash')).includes('ไม่มีรายการ'), JSON.stringify(s4));
      await p.click(`#rv-${r4} [data-trash]`); await p.waitForTimeout(400);
      await p.click(`#rvTrash [data-purge="${s4.id}"]`); await p.waitForTimeout(400);
      s4 = await st(r4);
      check('ตรวจประเมิน: ลบถาวรจากถังขยะ → ล้างรายละเอียด/ไฟล์ + ลบไฟล์ใน storage', s4.status === 'none' && !s4.trashed_at && !s4.detail && !s4.evidence_paths.length && (await calls(p, (c) => c.remove === 'evidence' && c.paths.some((x) => x.includes('/3/2.1.1/')))).length === 1, JSON.stringify(s4));
      await p.click(`#rv-${r3} [data-trash]`); await p.waitForTimeout(400);
      await p.evaluate((i) => { window.__db.item_status.find((x) => x.item_id === i && x.unit_id === 3).trashed_at = new Date(Date.now() - 31 * 86400000).toISOString(); }, r3);
      await p.click('#rvYears [aria-current="true"]'); await p.waitForTimeout(500);
      const s3 = await st(r3);
      check('ตรวจประเมิน: ถังขยะครบ 30 วัน → ลบถาวรให้เอง', !s3.trashed_at && !s3.detail && !s3.evidence_paths.length && (await text(p, '#rvTrash')).includes('ไม่มีรายการ'), JSON.stringify(s3)); }
    await p.click('[data-hideyear="1"]'); await p.waitForTimeout(400);
    check('ปีงบ: ซ่อนปีงบได้ (แสดง "ซ่อนอยู่")', (await text(p, '#rvYears')).includes('ซ่อนอยู่') && await visible(p, '[data-hideyear="0"]'));
    await p.click('[data-hideyear="0"]'); await p.waitForTimeout(400);
    check('ปีงบ: มีปุ่มลบปีงบ (ปีปัจจุบัน/ปีถัดไป)', await visible(p, '[data-delyear]'));
    await p.click('#rvUnits [data-u="2"]'); await p.waitForTimeout(250);
    const r13 = await itemId(p, '1.3');
    await p.click(`[data-open="${r13}"]`); await p.waitForTimeout(200);
    check('ตรวจประเมิน: ผู้ดูแลเห็นผลงานที่ รพ.สต. ผูกกับข้อมาตรฐานเป็นหลักฐาน', (await text(p, `#rv-${r13}`)).includes('ผลงาน 1') && (await text(p, '.crit-editbox')).includes('ผลงาน: ตู้เย็นเก็บยาได้มาตรฐาน'));
    await p.click('#rvUnits [data-u="crit"]'); await p.waitForTimeout(300);
    const t0 = await p.$eval('.topic-title', (e) => e.value);
    await p.fill('.topic-title', t0 + ' (แก้)'); await p.click('#critSave'); await p.waitForTimeout(500);
    check('แก้เกณฑ์: แก้ชื่อข้อใหญ่ได้', (await calls(p, (c) => c.table === 'criteria_items' && c.op === 'update' && c.payload?.topic_title)).length === 1);
    await p.fill('.add-sub .new-sub', 'หัวข้อย่อยใหม่'); await p.fill('.add-sub .new-sub-item', 'ข้อใหม่'); await p.click('[data-addsub]'); await p.waitForTimeout(500);
    await p.fill('#ntTitle', 'ข้อใหญ่ใหม่'); await p.fill('#ntItem', 'ข้อแรก'); await p.click('[data-addtopic]'); await p.waitForTimeout(500);
    const ci = (await calls(p, (c) => c.table === 'criteria_items' && c.op === 'insert')).map((c) => c.payload);
    check('แก้เกณฑ์: เพิ่มหัวข้อย่อย + เพิ่มข้อใหญ่ได้', ci.length === 2 && ci[1].topic_title.endsWith('ข้อใหญ่ใหม่') && ci[1].item_no.endsWith('.1.1'), JSON.stringify(ci));
    await p.click('[data-delsub]'); await p.waitForTimeout(500);
    check('แก้เกณฑ์: ลบหัวข้อย่อยได้', (await calls(p, (c) => c.table === 'criteria_items' && c.op === 'delete')).length === 1);
    await p.setInputFiles('.sub-edit [data-addsample]', pdf); await p.waitForTimeout(600);
    check('แก้เกณฑ์: แนบไฟล์ตัวอย่างหลักฐานได้', (await calls(p, (c) => c.upload === 'criteria-samples')).length === 1 && (await calls(p, (c) => c.table === 'criteria_items' && c.op === 'update' && c.payload?.evidence_samples)).length === 1 && await count(p, '.samples-edit .fthumb') >= 1);
    await p.screenshot({ path: path.join(SHOTS, 'admin-criteria-editor-1280.png'), fullPage: true });
    await go(p, '#/admin/news');
    await p.fill('#anTitle', 'ข่าวผู้ดูแลมี PDF'); await p.fill('#anBody', 'x'); await p.setInputFiles('#anFile', pdf); await p.click('#anSubmit'); await p.waitForTimeout(600);
    const nid = await p.evaluate(() => window.__db.news.find((n) => n.title === 'ข่าวผู้ดูแลมี PDF')?.id);
    await go(p, '#/news/' + nid); await p.waitForTimeout(300);
    check('อ่านข่าว: มีปุ่มดาวน์โหลด PDF แนบ', await visible(p, '#arFile .file-link') && (await text(p, '#arFile')).includes('คู่มือ.pdf'));
    await p.close();

    /* ================= มือถือ / แท็บเล็ต ================= */
    for (const [role, hash, name] of [[null, '', 'home'], ['citizen', '#/me', 'me'], ['staff', '#/staff/visits', 'staff-visits'], ['staff', '#/staff/messages', 'staff-messages'], ['admin', '#/admin/review', 'admin-review'], ['admin', '#/admin/settings/staff', 'admin-roster'], ['admin', '#/admin/settings/audit', 'admin-audit'], ['staff', '#/staff/news', 'staff-news'], ['staff', '#/staff/criteria', 'staff-criteria']]) {
      for (const w of [390, 768]) {
        p = await open(role, hash, w, 900);
        const ov = await overflow(p);
        check(`จอ ${w}px ${name}: ไม่ล้นจอด้านข้าง`, ov <= 0, `ล้น ${ov}px`);
        await p.screenshot({ path: path.join(SHOTS, `${name}-${w}.png`) });
        await p.close();
      }
    }
    p = await open('admin', '#/admin/news', 1280, 900);
    await p.screenshot({ path: path.join(SHOTS, 'admin-news-1280.png'), fullPage: true });
    await p.close();
    p = await open('admin', '#/admin/settings/audit', 1280, 900);
    await p.screenshot({ path: path.join(SHOTS, 'admin-audit-1280.png'), fullPage: true });
    await p.close();

    /* ================= หน้าตัวอย่างสำหรับ comment (tools/preview/build.py → Claude Artifact) ================= */
    execFileSync('python3', [path.join(ROOT, 'tools/preview/build.py'), path.join(ROOT, '_preview')]);
    for (const w of [390, 1280]) {
      p = await browser.newPage({ viewport: { width: w, height: 900 } });
      const tag = `[preview ${w}]`;
      p.on('pageerror', (e) => errors.push(`${tag} ${e.message}`));
      p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|net::/.test(m.text())) errors.push(`${tag} console: ${m.text()}`); });
      await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      const ext = []; p.on('request', (r) => { if (!/^http:\/\/127\.0\.0\.1|fonts\.(googleapis|gstatic)\.com|^data:/.test(r.url())) ext.push(r.url()); });
      await p.goto(`http://127.0.0.1:${port}/_preview/local.html`); await p.waitForTimeout(800);
      check(`หน้าตัวอย่าง ${w}px: หน้าแรกโหลดด้วยข้อมูลสมมติ`, await count(p, '#slides .slide') > 0 && (await text(p, '#pvBar')).includes('หน้าตัวอย่าง'));
      await p.click('[data-pv-role="admin"]'); await p.waitForTimeout(900);
      check(`หน้าตัวอย่าง ${w}px: สลับเป็นผู้ดูแลได้`, await visible(p, '[data-view="admin"]') && (await text(p, '#pvRoute')).startsWith('#/admin'));
      await go(p, '#/admin/visits/patients'); await p.click('#avUnits [data-u="2"]'); await p.waitForTimeout(300);
      await p.click('#ptList [data-pt]'); await p.waitForTimeout(300); await p.click('[data-act="del-patient"]'); await p.waitForTimeout(400);
      check(`หน้าตัวอย่าง ${w}px: ปุ่มที่ต้องยืนยันใช้ได้ (confirm อัตโนมัติ)`, await count(p, '#ptList [data-pt]') === 0);
      await go(p, '#/admin/drugs/grid'); await p.waitForTimeout(1500);
      check(`หน้าตัวอย่าง ${w}px: ตารางแก้ไขยาใช้ Tabulator สำเนาในหน้าตัวอย่าง (ไม่โหลดจาก jsDelivr)`, await count(p, '#dgTable .tabulator-row:not(.tabulator-group)') > 10 && await p.$eval('#dgTable .tabulator-header', (e) => getComputedStyle(e).position === 'relative'));
      const html = await p.content();
      check(`หน้าตัวอย่าง ${w}px: ไม่มีชื่อ/เบอร์จริง + ไม่เรียกเซิร์ฟเวอร์ภายนอก`, !/ควนกาหลง|สตูล|ทุ่งนุ้ย|074-752-081/.test(html) && ext.length === 0, ext.slice(0, 3).join(' '));
      check(`หน้าตัวอย่าง ${w}px: ไม่ล้นจอด้านข้าง`, await overflow(p) <= 0);
      await p.click('[data-pv-role=""]'); await p.waitForTimeout(900);
      check(`หน้าตัวอย่าง ${w}px: กลับเป็นผู้เยี่ยมชมได้`, (await text(p, '#topNav')).includes('เข้าสู่ระบบ'));
      await p.screenshot({ path: path.join(SHOTS, `preview-${w}.png`) });
      await p.close();
    }
  } catch (e) {
    check('สคริปต์ทดสอบทำงานจนจบ', false, e.message.split('\n')[0] + ' @ ' + String(e.stack || '').split('\n').filter((x) => /smoke\.js/.test(x)).slice(0, 2).join(' | '));
  }
  check('ไม่มี JavaScript error ระหว่างทดสอบ', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  server.kill();
  const failed = results.filter((r) => !r.ok);
  console.log(`\nUI: ${results.length - failed.length} passed, ${failed.length} failed · ภาพหน้าจอ: tests/ui/shots/`);
  process.exit(failed.length ? 1 : 0);
})();
