// 前端 XSS 扫描：把 HTML 片段写进所有可输入的文字字段，逐页打开界面，
// 检查页面里有没有出现被“执行”的元素，以及有没有触发内容安全策略（CSP）拦截。
// 用法：node tests/test_xss.js
'use strict';
const path = require('path');
const { stopTestServer } = require('./browser_helper');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const P = '"><img src=x id=xss1><b id=xss2>x</b><svg id=xss3></svg>\'&amp;';
const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && !ok ? '  ' + detail : ''));
}
function freePort() {
  return new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

(async () => {
  const port = await freePort();
  let U = 'http://127.0.0.1:' + port;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qsolog-xss-'));
  const env = Object.assign({}, process.env, { DATA_DIR: data, PORT: String(port), HOST: '127.0.0.1', WSJTX_PORT: '0', ADMIN_PASSWORD: 'testpass123' });
  const srv = spawn(process.env.QSO_TEST_PYTHON || 'python3', [path.join(ROOT, 'app', 'server.py')], { env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(U + '/api/state')).ok) break; } catch (e) { /* 等待启动 */ } await new Promise(r => setTimeout(r, 100)); }
    browser = await chromium.launch({ executablePath: process.env.QSO_TEST_CHROMIUM });
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const violations = [], errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
      localStorage.setItem('qsolog.onboarded', 'true');
    });
    await p.goto(U);
    await p.fill('#auth-password', 'testpass123');
    await p.click('#auth-submit');
    await p.waitForSelector('#shell:not([hidden])');

    // ---- 写入带 HTML 的数据
    const seeded = await p.evaluate(async P => {
      const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'QSOLog' };
      const out = {};
      const s = await (await fetch('/api/settings', { headers: H })).json();
      const body = {
        me: Object.assign({}, s.me, { name: P }),
        operators: [{ name: P, call: '', trainee: true, note: P, license: {}, calls: [] }],
        rigs: [{ name: P, sn: P, approval: P, note: P, power: {} }],
        antennas: [{ name: P, note: P }],
        addresses: [{ name: P, home: true, province: '', city: '', district: '', landmark: P, grid: '' }],
        licenses: [{ number: P, call: '', kind: 'fixed', site: P, freqs: P, note: P, primary: true, authority: P }],
        repeaters: [{ name: P, freq_rx: 439.46, freq: 434.46, ctcss: '88.5', mode: 'FM', note: P }],
        profiles: [{ name: P, type: 'fixed' }]
      };
      out.settings = (await fetch('/api/settings', { method: 'PUT', headers: H, body: JSON.stringify(body) })).status;
      const q = { call: 'BG1XSS', ts: '2026-11-03 04:05', freq: '439.46', mode: 'FM', via: 'RPT', freq_rx: '439.46', rpt_name: P, name: P, qth: P, comment: P, landmark: P, sat_name: P };
      out.qso = (await fetch('/api/qso', { method: 'POST', headers: H, body: JSON.stringify(q) })).status;
      const q2 = { call: 'JA1XSS', ts: '2026-11-04 05:06', freq: '14.074', mode: 'FT8', qso_type: 'SWL', heard_with: 'BG1ABC', name: P, comment: P, country: P };
      out.swl = (await fetch('/api/qso', { method: 'POST', headers: H, body: JSON.stringify(q2) })).status;
      // 一张 1×1 PNG，标题和备注带 HTML
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      out.image = (await fetch('/api/images?kind=sstv&title=' + encodeURIComponent(P) + '&note=' + encodeURIComponent(P), { method: 'POST', headers: { 'X-Requested-With': 'QSOLog', 'Content-Type': 'application/octet-stream' }, body: png })).status;
      return out;
    }, P);
    check('写入测试数据', seeded.settings === 200 && seeded.qso === 201 && seeded.swl === 201 && seeded.image === 201, JSON.stringify(seeded));

    const probe = async (where) => {
      await p.waitForTimeout(500);
      const r = await p.evaluate(() => ({ el: !!document.querySelector('#xss1, #xss2, #xss3'), csp: window.__csp.slice(), shown: document.body.innerText.indexOf('<img src=x id=xss1>') >= 0 }));
      check('无 XSS：' + where + (r.shown ? '（内容按原文显示）' : ''), !r.el && !r.csp.length, JSON.stringify(r));
      return r.shown;
    };
    // ---- 新功能的数据：导入的中继、粘贴的证书（名称带 HTML）、通行密钥名称
    const csvq = v => '"' + v.replace(/"/g, '""') + '"';
    const pem = execFileSync(process.env.QSO_TEST_PYTHON || 'python3', ['-c', [
      'import sys; sys.path.insert(0, sys.argv[1]); import pki',
      'P = sys.argv[2]',
      'ca_key, ca = pki.make_ca(P, ["xss.local"], [])',
      'k, der = pki.make_server_cert(ca_key, ca, P, ["xss.local"], [])',
      'print(pki.pem("CERTIFICATE", der) + pki.pem("CERTIFICATE", ca) + "\\n===\\n" + pki.rsa_private_pem(k))'].join('\n'),
      path.join(ROOT, 'app'), P], { encoding: 'utf8' }).split('===');
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await p.goto(U.replace('127.0.0.1', 'localhost'));
    await p.waitForSelector('#auth-form, #shell:not([hidden])');
    if (await p.locator('#auth-password').isVisible()) { await p.fill('#auth-password', 'testpass123'); await p.click('#auth-submit'); await p.waitForSelector('#shell:not([hidden])'); }
    await p.goto(U.replace('127.0.0.1', 'localhost') + '/#settings'); await p.click('[data-tab="system"]');
    await p.waitForFunction(() => document.querySelector('#pk-add') && !document.querySelector('#pk-add').disabled);
    await p.click('#pk-add'); await p.waitForSelector('.pk-list li');
    const seeded2 = await p.evaluate(async ([P, csv, cert, key]) => {
      const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'QSOLog' }, out = {};
      out.rep = (await fetch('/api/repeaters/import', { method: 'POST', headers: H, body: JSON.stringify({ text: csv, name: P }) })).status;
      out.cert = (await fetch('/api/https/paste', { method: 'POST', headers: H, body: JSON.stringify({ cert: cert, key: key }) })).status;
      const pk = (await (await fetch('/api/passkeys', { headers: H })).json()).items[0];
      out.pk = (await fetch('/api/passkeys/' + encodeURIComponent(pk.id), { method: 'PUT', headers: H, body: JSON.stringify({ name: P }) })).status;
      return out;
    }, [P, '呼号,地区,下行,上行,亚音,模式,备注\n' + ['BR1XSS', P, '439.46', '434.46', '88.5', 'FM', P].map(csvq).join(',') + '\n' + [P, P, '438.5', '', '', '', ''].map(csvq).join(','), pem[0], pem[1]]);
    check('写入新功能测试数据（中继、证书、通行密钥）', seeded2.rep === 200 && seeded2.cert === 200 && seeded2.pk === 200, JSON.stringify(seeded2));
    U = U.replace('127.0.0.1', 'localhost');
    let shownCount = 0;
    const probe0 = probe;
    const probeC = async w => { if (await probe0(w)) shownCount++; };
    for (const v of ['log', 'book', 'stats']) { await p.goto(U + '/#' + v); await p.waitForSelector('#shell:not([hidden])'); await probeC(v + ' 页'); }
    // 编辑弹窗
    await p.goto(U + '/#book'); await p.waitForSelector('.qso-table tbody tr');
    await p.click('.qso-table tbody tr'); await probeC('编辑弹窗');
    await p.keyboard.press('Escape');
    // 记录页：输入呼号显示历史
    await p.goto(U + '/#log'); await p.fill('#f-call', 'BG1XSS'); await probeC('记录页历史提示');
    await p.click('#log-form [data-seg="via"] [data-v="RPT"]'); await p.click('#log-form [name=rpt_name]'); await p.keyboard.type('BR1');
    await probeC('中继候选下拉');
    await p.keyboard.press('Escape'); await p.fill('#log-form [name=rpt_name]', ''); await p.click('#log-form [name=rpt_name]'); await probeC('中继候选下拉（全部）');
    // 设置各分页
    await p.goto(U + '/#settings');
    for (const t of ['station', 'radio', 'link', 'data', 'system']) { await p.click('[data-tab="' + t + '"]'); await probeC('设置 · ' + t); }
    // APRS 解码：数据包里带 HTML（注释、消息、对象名、状态、路径、第三方内层）
    await p.evaluate(P => {
      const lines = ['BG1XSS-9>APRS,WIDE1-1:!3954.12N/11623.45E>' + P, 'BG1XSS>APRS::BG1ABC   :' + P + '{1', 'BG1XSS>APRS:>' + P,
        'BG1XSS>APRS:;' + (P + '         ').slice(0, 9) + '*092345z3954.12N/11623.45E>' + P, 'BG1XSS>APRS:}' + 'X>Y:' + P, P];
      localStorage.setItem('qsolog.aprsInput', JSON.stringify(lines.join('\n')));
      localStorage.setItem('qsolog.tool', '"aprs"');
    }, P);
    await p.goto(U + '/#tools'); await p.waitForTimeout(600); await probeC('APRS 解码');
    for (let i = 1; i < 6; i++) { await p.click('.aprs-list tr[data-i="' + i + '"]'); await probeC('APRS 解码 · 第 ' + (i + 1) + ' 行'); }
    // 图片库
    await p.evaluate(() => { localStorage.setItem('qsolog.tool', '"gallery"'); });
    await p.goto(U + '/#tools'); await p.waitForTimeout(600); await probeC('图片库');
    // 打印预览
    await p.goto(U + '/#book'); await p.click('#print-open'); await p.click('[data-pv-preset] [data-v="all"]'); await p.waitForTimeout(800); await probeC('打印预览');
    check('没有脚本错误', !errors.length, errors.join(' | '));
    check('测试数据确实显示在页面上（扫描有效）', shownCount >= 5, shownCount);
  } catch (e) {
    check('运行', false, e.stack);
  } finally {
    if (browser) await browser.close();
    await stopTestServer(srv, data);
  }
  const pass = results.filter(Boolean).length;
  console.log('\n' + pass + ' / ' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
