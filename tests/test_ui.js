// 浏览器冒烟测试：在临时目录启动服务器，用 Playwright 走一遍主要页面。
// 需要 Node 和 Playwright（含 Chromium）。用法：node tests/test_ui.js
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { spawn } = require('child_process');
const { chromium, devices } = require('playwright');

const ROOT = path.join(__dirname, '..');
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && !ok ? '  ' + detail : ''));
}
function freePort() {
  return new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}
async function waitUp(url) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url + '/api/state'); if (r.ok) return true; } catch (e) { /* 还没起来 */ }
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
}
// 默认字号下页面上可见文字的大小：正文不小于 12px；快捷键、时钟、栏目小标题、底部标签栏、徽章、图表刻度与数值这类不小于 11px
// （手机统计图 24 根小时柱下的刻度为 9.5px，排得下才这么小）
async function smallText(page) {
  return page.evaluate(() => {
    const SMALL_OK = 'kbd, .clock-label, .eyebrow, .sec-label, .tool-gh, .tab, .badge, .col-v, .col-k, .prov .pn, .tag, .mini-tag, .cb-src, .qso-table th, .combo-group, .qsl, .worked, .flt-badge, .wf-scale, .swr-scale, .net-chip, .saved-chip, .bcn-cell i, .tl-table thead th em';
    const bad = new Set();
    document.querySelectorAll('body *').forEach(el => {
      if (!el.getClientRects().length || el.closest('svg, [hidden], [aria-hidden="true"]')) return;
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return;
      const fs = parseFloat(cs.fontSize), ok = el.closest(SMALL_OK);
      if (fs < 12 && !(ok && (fs >= 11 || (el.closest('.col-k') && fs >= 9.5)))) bad.add(el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' ' + fs + 'px');
    });
    return [...bad].slice(0, 8);
  });
}
// 手机（粗指针）上小按钮、图标按钮、分段按钮、文字按钮的可点范围：从中心往上、往下找到不再点中它的位置，高、宽都要 ≥ 40px
async function smallTargets(page) {
  return page.evaluate(async () => {
    const out = [], els = [...document.querySelectorAll('.btn-sm, .icon-btn, .seg-sm button, .segmented button, .link-btn')].filter(e => e.getClientRects().length && !e.closest('[hidden]')).slice(0, 30);
    for (const el of els) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise(r => requestAnimationFrame(r));
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = (x, y) => { const h = document.elementFromPoint(x, y); return h && (h === el || el.contains(h)); };
      if (!hit(cx, cy)) continue;   // 被别的东西盖着（固定栏等），不算
      let up = 0, dn = 0, lf = 0, rt = 0;
      while (up < 40 && hit(cx, cy - up - 1)) up++;
      while (dn < 40 && hit(cx, cy + dn + 1)) dn++;
      while (lf < 40 && hit(cx - lf - 1, cy)) lf++;
      while (rt < 40 && hit(cx + rt + 1, cy)) rt++;
      const h = up + dn + 1, w = lf + rt + 1;
      if (h < 39.5 || w < 39.5) out.push((el.textContent.trim().slice(0, 10) || el.getAttribute('aria-label') || el.className) + ' ' + w + '×' + h);
    }
    return out.slice(0, 8);
  });
}
function pdfPages(buf) { return (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length; }

(async () => {
  const port = await freePort(), U = 'http://127.0.0.1:' + port;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qsolog-ui-'));
  const env = Object.assign({}, process.env, { DATA_DIR: data, PORT: String(port), HOST: '127.0.0.1', WSJTX_PORT: '0' });
  delete env.ADMIN_PASSWORD;
  const srv = spawn('python3', [path.join(ROOT, 'app', 'server.py')], { env, stdio: 'ignore' });
  let browser;
  try {
    if (!await waitUp(U)) throw new Error('服务器没有启动');
    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));

    // ---- 首次设置
    await p.goto(U);
    await p.waitForSelector('#auth-call-wrap:not([hidden])');
    check('首次打开显示初始化表单', true);
    await p.fill('#auth-call', 'BG1TST');
    await p.fill('#auth-password', 'testpass123');
    await p.fill('#auth-confirm', 'testpass123');
    await p.evaluate(() => localStorage.setItem('qsolog.onboarded', 'true'));
    await p.click('#auth-submit');
    await p.waitForSelector('#shell:not([hidden])');
    check('初始化后进入主界面', true);

    // ---- 表单报错：读屏要能知道哪个框错了、错在哪（aria-invalid + aria-describedby 指向报错文字，聚焦时就念出原因）
    await p.goto(U + '/#log');
    await p.fill('#f-call', ''); await p.fill('[name=freq]', 'abc');
    await p.click('#log-save'); await p.waitForTimeout(200);
    const fe = await p.evaluate(() => { const a = document.activeElement, box = document.getElementById('log-error');
      return { name: a && a.name, inv: a && a.getAttribute('aria-invalid'), desc: a && a.getAttribute('aria-describedby'), msg: box.textContent, role: box.getAttribute('role') }; });
    check('表单报错：焦点到出错的框，标为 aria-invalid', fe.name === 'call' && fe.inv === 'true', fe);
    check('表单报错：框的说明指向报错文字（聚焦时念出原因），不另作 alert 重复播报', (fe.desc || '').split(' ').indexOf('log-error') >= 0 && /呼号/.test(fe.msg) && fe.role === null, fe);
    await p.fill('#f-call', 'JA1UI'); await p.waitForTimeout(100);
    const fe2 = await p.evaluate(() => { const c = document.getElementById('f-call'); return { inv: c.getAttribute('aria-invalid'), desc: c.getAttribute('aria-describedby') || '', msg: document.getElementById('log-error').textContent, role: document.getElementById('log-error').getAttribute('role') }; });
    check('表单报错：改了这个框，红框、说明和报错文字一起清掉', fe2.inv === null && fe2.desc.indexOf('log-error') < 0 && !fe2.msg && fe2.role === 'alert', fe2);
    await p.click('#log-save'); await p.waitForTimeout(200);
    const fe3 = await p.evaluate(() => { const a = document.activeElement; return { name: a && a.name, inv: a && a.getAttribute('aria-invalid'), msg: document.getElementById('log-error').textContent }; });
    check('表单报错：下一个出错的框（频率）接着标出来', fe3.name === 'freq' && fe3.inv === 'true' && /频率/.test(fe3.msg), fe3);
    await p.fill('[name=freq]', '');

    // ---- 记一条通联
    await p.goto(U + '/#log');
    await p.fill('#f-call', 'JA1UI');
    await p.fill('[name=freq]', '14.074');
    await p.waitForTimeout(300);
    await p.click('#log-save');
    await p.waitForTimeout(400);
    if (await p.isVisible('#dialog-ok')) { await p.click('#dialog-ok'); await p.waitForTimeout(400); }
    const list = await p.evaluate(() => fetch('/api/qso?limit=5', { headers: { 'X-Requested-With': 'QSOLog' } }).then(r => r.json()));
    check('表单保存通联', list.items.some(q => q.call === 'JA1UI' && q.band === '20m'), JSON.stringify(list.items.map(q => q.call)));

    // 再塞一些不同波段的记录
    await p.evaluate(async () => {
      const rows = [['BY1AA', '7.05', 'SSB'], ['BH4BB', '145.5', 'FM'], ['BD7CC', '438.5', 'FM'], ['K1DD', '28.074', 'FT8'], ['VK2EE', '50.313', 'FT8']];
      for (let i = 0; i < 60; i++) {
        const r = rows[i % rows.length];
        await fetch('/api/qso', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'QSOLog' },
          body: JSON.stringify({ call: r[0], freq: r[1], mode: r[2], ts: '2026-11-' + String(1 + (i % 28)).padStart(2, '0') + ' 0' + (i % 10) + ':00', comment: i % 7 ? '' : '这是一条比较长的备注，用来检查打印时多行备注的分页是否正确，'.repeat(3) }) });
      }
    });

    // ---- 统计：波段大类
    await p.goto(U + '/#stats');
    await p.waitForSelector('#chart-bands .bg-head');
    const groups = await p.$$eval('#chart-bands .bg-head', a => a.map(x => x.getAttribute('data-bgroup')));
    check('统计：波段按大类分组', ['hf', 'vhf', 'uhf'].every(g => groups.includes(g)), groups.join(','));
    await p.click('[data-bgroup="vhf"]');
    const sub = await p.$$eval('#bg-vhf .bar-row .k', a => a.map(x => x.textContent));
    check('统计：点开 V 段看到具体波段', await p.getAttribute('[data-bgroup="vhf"]', 'aria-expanded') === 'true' && sub.join() === '6m,2m', sub.join());
    await p.click('[data-bgroup="vhf"]');
    check('统计：再点收起', await p.isHidden('#bg-vhf'));

    // ---- 工具页逐个打开
    await p.goto(U + '/#tools');
    await p.waitForSelector('#tool-nav [data-tool]');
    const tools = await p.$$eval('#tool-nav [data-tool]', a => a.map(x => x.getAttribute('data-tool')));
    for (const t of tools) { await p.click('[data-tool="' + t + '"]'); await p.waitForTimeout(150); }
    check('工具页：' + tools.length + ' 个工具都能打开', tools.length >= 10 && !errs.length, errs.join(' | '));
    check('工具页：分组显示', (await p.$$eval('#tool-nav .tool-gh', a => a.map(x => x.textContent))).join() === '计算,速查,传播,CW 电报,图像与数据');
    check('工具页：地址跟随当前工具', (await p.evaluate(() => location.hash)) === '#tools/' + tools[tools.length - 1]);
    await p.goto(U + '/#tools/aprs');
    await p.waitForSelector('#tool-panel h2');
    check('工具页：独立地址直接打开', (await p.textContent('#tool-panel h2')) === 'APRS 解码' && (await p.getAttribute('[data-tool="aprs"]', 'aria-current')) === 'page');
    await p.fill('#tool-search', 'ctcss');
    const found = await p.$$eval('#tool-nav [data-tool]', a => a.map(x => x.getAttribute('data-tool')));
    check('工具页：搜索关键词', found.join() === 'tones', found.join());
    await p.press('#tool-search', 'Enter');
    await p.waitForTimeout(200);
    check('工具页：搜索后回车打开', (await p.textContent('#tool-panel h2')) === '亚音速查' && (await p.evaluate(() => location.hash)) === '#tools/tones');
    await p.fill('#tool-search', 'zzzz');
    check('工具页：没有匹配时提示', (await p.textContent('#tool-nav')).includes('没有找到'));
    await p.fill('#tool-search', '');

    // ---- 打印 / PDF
    await p.goto(U + '/#book');
    await p.click('#print-open');
    await p.click('[data-pv-preset] [data-v="all"]');
    await p.waitForTimeout(800);
    for (const orient of ['landscape', 'portrait']) {
      await p.click('[data-pv-orient] [data-v="' + orient + '"]');
      await p.waitForTimeout(400);
      const n = await p.$$eval('.pv-pages .pg', a => a.length);
      const label = await p.textContent('.pv-pages .pg .pg-no');
      const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
      check('打印 ' + orient + '：预览页数与 PDF 一致', n >= 2 && pdfPages(pdf) === n && label.includes('/ ' + n), 'preview ' + n + ' pdf ' + pdfPages(pdf) + ' ' + label);
    }
    // 打印时：页面不带屏幕预览的缩放；纸张是 A4、方向与所选一致（页面本身宽度跟随纸张、高度跟随内容，每页一张纸由上面的页数检查保证）
    for (const orient of ['landscape', 'portrait']) {
      await p.click('[data-pv-orient] [data-v="' + orient + '"]');
      await p.waitForTimeout(300);
      // 模拟打印时“纸张方向”按窗口算：量纵向版面时把窗口设成竖的（真实打印按纸张算，纸张方向由样式表指定）
      if (orient === 'portrait') await p.setViewportSize({ width: 900, height: 1300 });
      await p.emulateMedia({ media: 'print' });
      const tf = await p.$eval('.pv-pages .pg', el => { const s = getComputedStyle(el); return s.transform + ' zoom ' + s.zoom; });
      await p.emulateMedia({ media: 'screen' });
      if (orient === 'portrait') await p.setViewportSize({ width: 1366, height: 900 });
      const mb = (await p.pdf({ preferCSSPageSize: true })).toString('latin1').match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/);
      const mm = mb ? [Math.round(mb[1] / 72 * 25.4), Math.round(mb[2] / 72 * 25.4)] : [0, 0];
      const want = orient === 'landscape' ? [297, 210] : [210, 297];
      check('打印 ' + orient + '：A4 纸张方向正确、页面不缩放', tf === 'none zoom 1' && Math.abs(mm[0] - want[0]) <= 1 && Math.abs(mm[1] - want[1]) <= 1, tf + ' ' + mm.join('×') + ' mm');
    }
    const blank = await p.$$eval('.pv-pages .pg-void', a => a.length);
    check('打印：末页标注“以下空白”', blank >= 1, blank);
    const sign = await p.$$eval('.pv-pages .pg', a => a.map(x => !!x.querySelector('.pg-sign')));
    check('打印：签名栏与数据摘要只在最后一页', sign[sign.length - 1] && sign.filter(Boolean).length === 1);
    await p.keyboard.press('Escape');
    check('打印：Esc 关闭预览', await p.isHidden('#print-view'));

    // ---- 日志表格在各种桌面宽度下不溢出
    await p.goto(U + '/#book');
    await p.waitForSelector('.qso-table tbody tr');
    const bad = [];
    for (const w of [1920, 1440, 1391, 1280, 1200, 1100, 1024, 961, 900, 800]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.waitForTimeout(150);
      const r = await p.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        table: document.querySelector('.qso-table').getBoundingClientRect().width, card: document.querySelector('.table-card').clientWidth }));
      if (r.page > 0 || (w > 960 && r.table > r.card + 1)) bad.push(w + ':' + JSON.stringify(r));
    }
    check('日志表格：桌面各宽度下页面不横向滚动、表格不被截断', !bad.length, bad.join(' '));
    await p.setViewportSize({ width: 1366, height: 900 });

    // ---- 色盲友好模式：切换后语义色改变、刷新后保持，外观里的胶囊不被拉长
    await p.goto(U + '/#settings');
    await p.click('[data-tab="system"]');
    const capsule = await p.evaluate(() => { const e = document.getElementById('theme-switch'); return e.getBoundingClientRect().width - [...e.children].reduce((s, c) => s + c.getBoundingClientRect().width, 0); });
    const good0 = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--good').trim());
    await p.click('[data-cvd-opt="on"]');
    await p.reload(); await p.waitForSelector('#shell:not([hidden])');
    const cv = await p.evaluate(() => ({ attr: document.documentElement.getAttribute('data-cvd'), good: getComputedStyle(document.documentElement).getPropertyValue('--good').trim(), bad: getComputedStyle(document.documentElement).getPropertyValue('--bad').trim(), accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }));
    await p.click('[data-tab="system"]'); await p.click('[data-cvd-opt="off"]');
    const off = await p.evaluate(() => document.documentElement.getAttribute('data-cvd'));
    check('外观胶囊按内容自适应，色盲友好模式切换生效并保存', capsule < 20 && cv.attr === 'on' && cv.good === '#0964c4' && cv.good !== good0 && cv.bad === '#c00c5c' && cv.accent === '#8b6110' && off === null, JSON.stringify({ capsule, good0, cv, off }));

    // ---- 读屏与键盘：换页更新标题并把焦点放到页标题；单选组可用方向键
    await p.goto(U + '/#log'); await p.waitForTimeout(300);
    await p.evaluate(() => { location.hash = 'stats'; }); await p.waitForTimeout(500);
    const nav = await p.evaluate(() => ({ title: document.title, focus: document.activeElement.tagName + ' ' + document.activeElement.textContent.trim() }));
    await p.goto(U + '/#log'); await p.waitForTimeout(400);
    await p.focus('[role=radiogroup][aria-label="记录类型"] [role=radio][aria-checked="true"]');
    const r0 = await p.evaluate(() => document.activeElement.textContent.trim());
    await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150);
    const r1 = await p.evaluate(() => document.activeElement.textContent.trim() + ':' + document.activeElement.getAttribute('aria-checked'));
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150);
    check('读屏：换页念出标题、焦点到页标题；单选组方向键切换', nav.title === '统计 · QSO Log' && nav.focus === 'H1 统计' && r1 !== r0 + ':true' && /:true$/.test(r1), JSON.stringify({ nav, r0, r1 }));

    // ---- 系统“增强对比度”自动生效
    const hc = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN', contrast: 'more', storageState: await ctx.storageState() });
    const hp = await hc.newPage();
    await hp.goto(U + '/#log'); await hp.waitForSelector('#shell:not([hidden])');
    const hv = await hp.evaluate(() => ({ attr: document.documentElement.getAttribute('data-contrast'), ink3: getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim() }));
    await hc.close();
    check('系统打开“增强对比度”时自动加深文字和边框', hv.attr === 'more' && hv.ink3 === '#3d3b35', JSON.stringify(hv));

    // ---- SSTV 实时收听（后台线程解码）：用假麦克风播放现场合成的 Robot 36 测试图，看能否收下整幅图、页面主线程不卡
    {
      require(path.join(ROOT, 'app', 'static', 'dsp.js')); const D = globalThis.QSODSP;
      const W = 320, H = 240, img = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; img[o] = x * 255 / W; img[o + 1] = y * 255 / H; img[o + 2] = ((x >> 4) + (y >> 4)) % 2 ? 230 : 40; img[o + 3] = 255; }
      const enc = D.encodeSSTV({ width: W, height: H, data: img }, 8, { fs: 48000, level: 0.5 }), sm = enc.samples || enc;
      const n = 48000 * 2 + sm.length + 48000 * 8, buf = Buffer.alloc(44 + n * 2);
      buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
      buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
      for (let i = 0; i < sm.length; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sm[i] * 32767))), 44 + (48000 * 2 + i) * 2);
      const wav = path.join(data, 'sstv-test.wav'); fs.writeFileSync(wav, buf);
      const b2 = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav] });
      try {
        const sc = await b2.newContext({ viewport: { width: 1200, height: 900 }, locale: 'zh-CN', permissions: ['microphone'], storageState: await ctx.storageState() });
        const sp = await sc.newPage(); const serr = []; sp.on('pageerror', e => serr.push(e.message));
        await sp.goto(U + '/#tools/sstv'); await sp.waitForSelector('[data-live-start]');
        await sp.evaluate(() => { window.__long = 0; try { new PerformanceObserver(l => l.getEntries().forEach(e => { if (e.duration > 100) window.__long++; })).observe({ entryTypes: ['longtask'] }); } catch (e) { /* 不支持 */ } });
        await sp.click('[data-live-start]');
        await sp.waitForSelector('.dec-thumb:not(.rx)', { timeout: 75000 });   // 收完的那一幅（接收中的缩略图开始收就有）
        const sv = await sp.evaluate(() => ({ st: document.querySelector('[data-status]').textContent, long: window.__long }));
        check('SSTV 实时收听在后台线程解出整幅图、页面不卡', /Robot 36 · 240 行/.test(sv.st) && sv.long === 0 && !serr.length, JSON.stringify(sv) + serr.join(' | '));
      } finally { await b2.close(); }
    }

    // ---- 能用、但缺少部分排版功能的浏览器（iOS 12–14 Safari、Android 旧 WebView 等）：探测后补丁、类名、提示卡；新浏览器什么都不加
    {
      const lc = await browser.newContext({ locale: 'zh-CN', storageState: await ctx.storageState() }), lp = await lc.newPage(), lerr = [];
      lp.on('pageerror', e => lerr.push(e.message));
      await lp.addInitScript(() => {
        window.QSO_LITE_TEST = true;   // 当作不支持弹性布局的 gap
        const orig = CSS.supports.bind(CSS);
        CSS.supports = function (p, v) { const t = String(p) + ' ' + String(v || ''); if (/:has|min\(|zoom/.test(t)) return false; return orig.apply(null, arguments); };
      });
      await lp.goto(U + '/#log'); await lp.waitForTimeout(1500);
      const lite = await lp.evaluate(() => ({ cls: document.documentElement.className, fix: document.querySelectorAll('script[src*="edgefix"]').length, ready: !!window.QSO_EDGEFIX,
        card: !!document.querySelector('.obw-toast'), shell: !document.querySelector('#shell').hidden, mode: window.QSO_OLD_BROWSER }));
      const np = await (await browser.newContext({ locale: 'zh-CN', storageState: await ctx.storageState() })).newPage();
      await np.goto(U + '/#log'); await np.waitForTimeout(1200);
      const modern = await np.evaluate(() => ({ cls: document.documentElement.className, fix: document.querySelectorAll('script[src*="edgefix"]').length, card: !!document.querySelector('.obw-toast') }));
      await lc.close(); await np.context().close();
      check('缺部分排版功能的浏览器：加载补丁、加类名、提示卡，应用照常可用；新浏览器不加载不提示',
        /obw-nominmax/.test(lite.cls) && /obw-nozoom/.test(lite.cls) && lite.fix === 1 && lite.ready && lite.card && lite.shell && lite.mode === 'lite' && !lerr.length &&
        !/obw-/.test(modern.cls) && modern.fix === 0 && !modern.card, JSON.stringify({ lite, modern, lerr }));
    }

    // ---- CW 解码 + 智能校正：Farnsworth 慢速开头会触发“开头重断”，校正打开时显示的文字不能丢掉开头（曾经只剩 BG1UX BG1UX K）
    {
      require(path.join(ROOT, 'app', 'static', 'dsp.js')); const D = globalThis.QSODSP;
      const mk = (txt, o) => { const e = D.encodeCW(txt, Object.assign({ fs: 8000, hz: 700, level: 0.5, leadMs: 1500, tailMs: 2500 }, o)), x = e.samples;
        if (o.noise) { let sd = 7; for (let i = 0; i < x.length; i++) { sd = (sd * 1664525 + 1013904223) >>> 0; x[i] += ((sd / 4294967296) - 0.5) * o.noise; } }
        const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
        b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
        for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 30000))), 44 + i * 2);
        const f = path.join(data, 'cw-' + o.wpm + '-' + (o.eff || 0) + '.wav'); fs.writeFileSync(f, b); return f; };
      const cc = await browser.newContext({ locale: 'zh-CN', storageState: await ctx.storageState() }), cp = await cc.newPage(), cerr = []; cp.on('pageerror', e => cerr.push(e.message));
      await cp.addInitScript(() => localStorage.setItem('qsolog.cwFix', 'true'));
      const got = []; let cwLive = null;
      for (const [txt, o] of [['CQ CQ DE BG1UX BG1UX K', { wpm: 18, eff: 8 }], ['CQ CQ DE BG1UX BG1UX K', { wpm: 15, eff: 5, noise: 0.15 }], ['CQ CQ CQ DE BA4ALC BA4ALC PSE K', { wpm: 20 }]]) {
        await cp.goto(U + '/#tools/cwdec'); await cp.waitForSelector('[data-d-fix]'); await cp.click('[data-src="file"]');
        await cp.setInputFiles('[data-file]', mk(txt, o)); await cp.waitForTimeout(3500);
        const on = (await cp.textContent('[data-d-out]')).trim(), fixOn = await cp.isChecked('[data-d-fix]');
        if (!cwLive) cwLive = await cp.evaluate(() => { const o = document.querySelector('[data-d-out]'), say = document.querySelector('[data-d-say]'); return { live: o.getAttribute('aria-live'), role: o.getAttribute('role'), say: say && say.getAttribute('aria-live') }; });
        got.push({ want: txt, on, fixOn });
      }
      await cc.close();
      check('CW 解码：智能校正打开时 Farnsworth 慢速开头不丢字', got.every(g => g.fixOn && g.on === g.want) && !cerr.length, JSON.stringify(got) + cerr.join(' | '));
      check('CW 解码：显示区不是 live 区（逐字重画不会让读屏反复整段重读），另有播报区只念收完的词', cwLive && !cwLive.live && cwLive.role === 'region' && cwLive.say === 'polite', cwLive);
    }

    // ---- 老浏览器提示：IE、缺必需功能的旧浏览器只显示提示页；旧版 Edge 右下角卡片、应用照常可用；新版 Edge 不提示；关掉脚本显示“请开启 JavaScript”
    {
      const UAS = { ie: 'Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko',
        edge18: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19582',
        edgeNew: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        old: null, nojs: null };
      const got = {};
      for (const k of Object.keys(UAS)) {
        const opt = { locale: 'zh-CN', storageState: await ctx.storageState() };
        if (UAS[k]) opt.userAgent = UAS[k];
        if (k === 'nojs') opt.javaScriptEnabled = false;
        const oc = await browser.newContext(opt); const op = await oc.newPage();
        if (k === 'old') await op.addInitScript(() => { delete Element.prototype.closest; });   // 模拟缺少必需功能的旧浏览器
        op.on('pageerror', e => errs.push('old-' + k + ': ' + e.message));
        await op.goto(U + '/#log'); await op.waitForTimeout(1200);
        const vis = sel => op.$eval(sel, e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? 1 : 0; }).catch(() => 0);
        got[k] = '' + await vis('#obw-legacy') + await vis('.obw-toast') + await vis('#shell') + await vis('.obw-ns');
        if (k === 'edge18') got.edgeFix = await op.evaluate(() => document.documentElement.classList.contains('obw-edge') + '|' + !!window.QSO_EDGEFIX + '|' + document.querySelectorAll('script[src*="edgefix"]').length);
        if (k === 'edgeNew') got.newFix = await op.evaluate(() => document.querySelectorAll('script[src*="edgefix"]').length);
        if (k === 'ie') got.ieText = await op.$eval('#obw-lead', e => e.textContent) + '|' + await op.$$eval('.obw-url-in', l => l.length);
        await oc.close();
      }
      check('老浏览器提示：IE / 旧浏览器提示页、旧版 Edge 卡片、新版 Edge 不提示、关脚本提示', got.ie === '1000' && got.edge18 === '0110' && got.edgeNew === '0010' &&
        got.old === '1000' && got.nojs === '0001' && got.ieText === 'QSO Log 不支持 Internet Explorer|1' && got.edgeFix === 'true|true|1' && got.newFix === 0, JSON.stringify(got));
    }

    // ---- 手机
    const m = await browser.newContext(Object.assign({}, devices['iPhone 13'], { locale: 'zh-CN', storageState: await ctx.storageState() }));
    const mp = await m.newPage();
    mp.on('pageerror', e => errs.push('mobile: ' + e.message));
    for (const v of ['log', 'book', 'stats', 'tools', 'settings']) {
      await mp.goto(U + '/#' + v);
      await mp.waitForSelector('#shell:not([hidden])');
      await mp.waitForTimeout(300);
      const over = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check('手机 ' + v + ' 页没有横向溢出', over <= 1, over + 'px');
      check('手机 ' + v + ' 页默认字号下正文不小于 12px', !(await smallText(mp)).length, await smallText(mp));
      if (v === 'log' || v === 'tools' || v === 'settings') { const t = await smallTargets(mp); check('手机 ' + v + ' 页小按钮的可点范围不小于 40px', !t.length, t); }
    }
    for (const v of ['log', 'book', 'stats', 'tools', 'settings', 'tools/cw', 'tools/cwdec']) {
      await p.goto(U + '/#' + v); await p.waitForSelector('#shell:not([hidden])'); await p.waitForTimeout(300);
      check('桌面 ' + v + ' 页默认字号下正文不小于 12px', !(await smallText(p)).length, await smallText(p));
    }
    // ---- 其他界面语言：手机宽度下各页不横向溢出、没有漏翻的文字、<html lang> 正确
    // 菜单里只有一个 English：拼写跟浏览器地区（英国浏览器选 English → 英式拼写）
    for (const [loc, lang, pick, bl] of [['zh-Hant-TW', 'zh-Hant-TW'], ['zh-Hant-HK', 'zh-Hant-HK'], ['en', 'en', 'en', 'en-US'], ['en-GB', 'en-GB', 'en', 'en-GB'], ['ja', 'ja']]) {
      const lc = await browser.newContext(Object.assign({}, devices['iPhone 13'], { locale: bl || 'zh-CN', storageState: await ctx.storageState() }));
      await lc.addInitScript(l => localStorage.setItem('qsolog.locale', JSON.stringify(l)), pick || loc);
      const lp = await lc.newPage();
      lp.on('pageerror', e => errs.push(loc + ': ' + e.message));
      const over = [], small = [];
      for (const v of ['log', 'book', 'stats', 'tools', 'settings', 'tools/cwdec']) {
        await lp.goto(U + '/#' + v); await lp.waitForSelector('#shell:not([hidden])'); await lp.waitForTimeout(300);
        const o = await lp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (o > 1) over.push(v + ' ' + o + 'px');
        if ((await smallText(lp)).length) small.push(v);
      }
      if (loc === 'en') {
        // 自动识别的国家 / 省份：框里显示英文名，但程序读到的仍是原值（省份联动、存档都靠它）
        await lp.goto(U + '/#log'); await lp.waitForSelector('#shell:not([hidden])');
        await lp.fill('#f-call', 'VR2XMT'); await lp.waitForTimeout(1200);
        const au = await lp.evaluate(() => { const f = document.querySelector('#log-form') || document.getElementById('f-call').form, e = f.elements;
          return { cph: e.country.placeholder, cv: e.country.getAttribute('data-auto-v'), pph: e.province.placeholder, pv: e.province.getAttribute('data-auto-v'), pro: e.province.readOnly }; });
        check('en：自动识别的地区显示英文名、内部仍是原值，省份按它联动', au.cph === 'Hong Kong, China' && au.cv === '中国香港' && au.pph === 'Hong Kong SAR' && au.pv === '香港特别行政区' && au.pro, au);
        // 编辑弹窗里的地名框：显示英文，读出、存档仍是简体；输入英文名按地名表换回，国家名不会被当成省份
        const qid = await lp.evaluate(async () => (await (await fetch('/api/qso', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'QSOLog' },
          body: JSON.stringify({ call: 'BG1PLC', freq: '14.074', mode: 'FT8', ts: '2026-12-01 10:00', country: '中国', province: '北京市', district: '海淀区' }) })).json()).id);
        await lp.goto(U + '/#book'); await lp.waitForTimeout(800);
        await lp.click('.qso-table tbody tr[data-id="' + qid + '"]'); await lp.waitForTimeout(700);
        const pe = await lp.evaluate(() => { const f = document.getElementById('edit-form'), d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
          const r = { shown: [d.get.call(f.elements.country), d.get.call(f.elements.province), d.get.call(f.elements.district)], read: [f.elements.country.value, f.elements.province.value, f.elements.district.value] };
          d.set.call(f.elements.province, 'Georgia'); r.geo = f.elements.province.value; d.set.call(f.elements.province, 'Beijing');
          d.set.call(f.elements.district, 'Chaoyang District'); r.typed = f.elements.district.value; return r; });
        check('en：编辑弹窗地名显示英文、读出简体', pe.shown.join('|') === 'China|Beijing|Haidian District' && pe.read.join('|') === '中国|北京市|海淀区', JSON.stringify(pe));
        check('en：输入英文地名按地名表换回简体；省份栏不认国家名', pe.typed === '朝阳区' && pe.geo === 'Georgia', pe);
        const sv = await lp.$('#edit-form button[type=submit], #edit-form .btn-primary'); if (sv) { await sv.click(); await lp.waitForTimeout(900); }
        const stored = await lp.evaluate(async id => (await (await fetch('/api/qso/' + id, { headers: { 'X-Requested-With': 'QSOLog' } })).json()), qid);
        check('en：保存后存的仍是简体地名', stored.country === '中国' && /^北京/.test(stored.province) && stored.district === '朝阳区', [stored.country, stored.province, stored.district]);
      }
      const st = await lp.evaluate(() => ({ lang: document.documentElement.lang, loc: document.documentElement.getAttribute('data-locale'), miss: Object.keys(QSOI18n.missing()) }));
      check(loc + '：<html lang> 与 data-locale 正确', st.lang === lang && st.loc === loc, st);
      if (loc === 'en') {
        await lp.goto(U + '/#settings'); await lp.waitForTimeout(400);
        const sys = await lp.$('button[data-tab="system"]'); if (sys) { await sys.click(); await lp.waitForTimeout(300); }
        const w = await lp.evaluate(() => { const a = document.getElementById('locale-select'), b = document.getElementById('reg-select'); return [a ? a.getBoundingClientRect().width : 0, b ? b.getBoundingClientRect().width : 0, [...(a ? a.options : [])].map(o => o.textContent).join('|')]; });
        check('语言与地区：两个下拉宽度正常，菜单只有一个 English', w[0] >= 120 && w[1] >= 120 && w[2].split('|').filter(t => t === 'English').length === 1, w);
      }
      check(loc + '：手机各页没有横向溢出', !over.length, over);
      check(loc + '：手机各页正文不小于 12px', !small.length, small);
      check(loc + '：各页没有缺译文的文字', !st.miss.length, st.miss.slice(0, 5));
      await lc.close();
    }
    check('全程没有脚本错误', !errs.length, errs.join(' | '));
  } catch (e) {
    check('运行', false, e.stack);
  } finally {
    if (browser) await browser.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
  }
  const pass = results.filter(Boolean).length;
  console.log('\n' + pass + ' / ' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
