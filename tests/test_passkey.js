// 通行密钥与“账号与安全”页面的浏览器测试：用 Chromium 的虚拟身份验证器（不需要真实指纹），
// 在 http://localhost 上走一遍添加、退出、用通行密钥登录、重命名、删除，以及改密码和网页 HTTPS 卡片。
// 需要 Node 和 Playwright（含 Chromium）。用法：node tests/test_passkey.js
'use strict';
const path = require('path');
const { stopTestServer } = require('./browser_helper');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SHOTS = process.env.SHOTS || '';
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

(async () => {
  const port = await freePort(), U = 'http://localhost:' + port;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qsolog-pk-'));
  const env = Object.assign({}, process.env, { DATA_DIR: data, PORT: String(port), HOST: '127.0.0.1', WSJTX_PORT: '0', ADMIN_PASSWORD: 'testpass123' });
  const srv = spawn(process.env.QSO_TEST_PYTHON || 'python3', [path.join(ROOT, 'app', 'server.py')], { env, stdio: 'ignore' });
  let browser;
  try {
    if (!await waitUp('http://127.0.0.1:' + port)) throw new Error('服务器没有启动');
    browser = await chromium.launch({ executablePath: process.env.QSO_TEST_CHROMIUM });
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

    await p.goto(U);
    await p.evaluate(() => localStorage.setItem('qsolog.onboarded', 'true'));
    await p.waitForSelector('#auth-form');
    check('还没有通行密钥时不显示“用通行密钥登录”', await p.locator('#auth-passkey').isHidden());
    await p.fill('#auth-password', 'testpass123');
    await p.click('#auth-submit');
    await p.waitForSelector('#shell:not([hidden])');

    await p.goto(U + '/#settings');
    await p.click('[data-tab="system"]');
    await p.waitForSelector('#acct-admin:not(:empty)');
    await p.waitForFunction(() => document.querySelector('#acct-admin').textContent !== '—');
    check('显示管理员', (await p.textContent('#acct-admin')).trim().length > 0);
    check('登录保持 90 天说明', (await p.textContent('#acct-sub')).includes('90 天'));
    check('localhost 上可以添加通行密钥', await p.locator('#pk-add').isEnabled());

    // ---- 添加
    await p.click('#pk-add');
    await p.waitForSelector('.pk-list li');
    check('添加通行密钥', (await p.locator('.pk-list li').count()) === 1);
    check('标题显示数量', (await p.textContent('#pk-title')).includes('已添加 1 把'));
    check('显示“仅此设备”或“已同步”', /仅此设备|已同步/.test(await p.textContent('.pk-list li')));
    check('显示添加日期', (await p.textContent('.pk-list li')).includes('添加于'));
    await p.click('#pk-add');
    await p.waitForTimeout(800);
    check('同一设备不能重复添加', (await p.locator('.pk-list li').count()) === 1);

    // ---- 重命名
    await p.click('[data-pk-rename]');
    await p.fill('.pk-input', '我的电脑');
    await p.press('.pk-input', 'Enter');
    await p.waitForFunction(() => (document.querySelector('.pk-name b') || {}).textContent === '我的电脑');
    check('重命名通行密钥', true);

    // ---- 改密码：两次不一致
    await p.fill('#password-form [name=old]', 'testpass123');
    await p.fill('#password-form [name=new]', 'newpass12345');
    await p.fill('#password-form [name=confirm]', 'newpass1234x');
    await p.click('#password-form [type=submit]');
    check('两次新密码不一致时提示', (await p.textContent('#password-form .form-error')).includes('不一致'));
    await p.click('#password-form [data-pw-eye] >> nth=0');
    check('小眼睛切换显示密码', (await p.getAttribute('#password-form [name=old]', 'type')) === 'text');

    // ---- 网页 HTTPS 卡片
    await p.waitForSelector('#https-names');
    check('HTTPS 卡片显示生成证书', (await p.textContent('#https-gen')).includes('生成本地 CA'));
    check('没有证书时不能开启 HTTPS', await p.locator('[data-https="enabled"]').isDisabled());
    await p.click('#https-gen');
    await p.waitForSelector('.cert-card', { timeout: 120000 });
    check('生成后显示证书链（网站证书 + 根证书）', (await p.locator('.cert-card').count()) === 2 && (await p.textContent('.https-card')).includes('根证书'));
    check('当前地址 localhost 在证书里', await p.locator('.cert-ok').count() === 1);
    if (SHOTS) {
      await p.locator('.acct-card').screenshot({ path: path.join(SHOTS, 'acct.png') });
      await p.locator('.https-card').screenshot({ path: path.join(SHOTS, 'https.png') });
    }

    // ---- 退出后用通行密钥登录
    await p.click('#logout');
    await p.waitForSelector('#auth-form');
    await p.waitForSelector('#auth-passkey:not([hidden])');
    check('有通行密钥时显示“用通行密钥登录”', true);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'login.png') });
    await p.click('#auth-passkey');
    await p.waitForSelector('#shell:not([hidden])');
    check('用通行密钥登录成功', true);

    // ---- 删除
    await p.goto(U + '/#settings');
    await p.click('[data-tab="system"]');
    const used = await p.waitForFunction(() => /最近使用/.test((document.querySelector('.pk-list li') || {}).textContent || ''), null, { timeout: 5000 }).then(() => true, () => false);
    check('登录后记录“最近使用”', used);
    await p.click('[data-pk-del]');
    await p.click('#dialog-ok');
    await p.waitForFunction(() => !document.querySelector('.pk-list li'), null, { timeout: 5000 }).catch(() => {});
    check('删除通行密钥', (await p.locator('.pk-list li').count()) === 0);
    check('没有页面错误', errs.length === 0, errs.join(' | '));
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  } catch (e) {
    check('运行出错', false, e.stack);
  } finally {
    if (browser) await browser.close();
    await stopTestServer(srv, data);
  }
  console.log('\n' + results.filter(Boolean).length + ' / ' + results.length + ' 通过');
  process.exit(results.every(Boolean) ? 0 : 1);
})();
