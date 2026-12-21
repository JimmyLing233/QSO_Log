'use strict';
// node tests/platform.js chrome msedge firefox webkit
const { chromium, firefox, webkit } = require('playwright');
const { spawn } = require('child_process');
const { stopTestServer } = require('./browser_helper');
const fs = require('fs'), net = require('net'), path = require('path'), os = require('os');
const assert = require('assert').strict;

async function test(name) {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qso-platform-'));
  const env = {...process.env, DATA_DIR:data, HOST:'127.0.0.1', PORT:String(port), WSJTX_PORT:'0'};
  delete env.ADMIN_PASSWORD;
  const srv = spawn(env.QSO_TEST_PYTHON || 'python3', [path.resolve(__dirname,'../app/server.py')], {env, stdio:'ignore'});
  let browser;
  try {
    const url = 'http://127.0.0.1:' + port;
    const engine = {chrome:chromium, msedge:chromium, firefox, webkit}[name];
    browser = await engine.launch(engine === chromium ? {channel:name} : {});
    console.log(name, browser.version());
    for (let i=0; i<200; i++) {
      try { if ((await fetch(url+'/api/health')).ok) break; } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    let state;
    for (const width of [1366, 390, 320]) {
      const ctx = await browser.newContext({locale:'zh-CN', storageState:state,
        viewport:{width,height:844}, hasTouch:width<500, isMobile:width<500 && engine!==firefox});
      const p = await ctx.newPage(), errors = [];
      p.setDefaultTimeout(12000);
      p.on('pageerror', e=>errors.push(e.message));
      await p.goto(url);
      if (!state) {
        await p.fill('#auth-call','BG1TST');
        await p.fill('#auth-password','testpass123');
        await p.fill('#auth-confirm','testpass123');
        await p.evaluate(()=>localStorage.setItem('qsolog.onboarded','true'));
        await p.click('#auth-submit');
      }
      await p.waitForSelector('#shell:not([hidden])');
      await p.goto(url+'/#log');
      const call = width === 1366 ? 'JA1UI' : width === 390 ? 'JA2UI' : 'JA3UI';
      await p.fill('#f-call',call);
      await p.fill('[name=freq]','14.074');
      await p.waitForTimeout(350);
      if (width<500) await p.tap('#log-save'); else await p.click('#log-save');
      await p.waitForTimeout(400);
      if (await p.isVisible('#dialog-ok')) await p.click('#dialog-ok');
      await p.waitForFunction(async c => (await (await fetch('/api/qso?limit=5',
        {headers:{'X-Requested-With':'QSOLog'}})).json()).items.some(q=>q.call===c && q.band==='20m'),call);
      for (const route of ['log','book','stats','tools','settings','tools/cw','tools/cwdec']) {
        await p.goto(url+'/#'+route);
        await p.waitForTimeout(400);
        const over = await p.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
        if (over>1) errors.push(route+' overflow '+over);
      }
      if (fs.existsSync(path.resolve(__dirname,'../app/static/cwreview.js'))) {
        require('../app/static/dsp.js');
        const audio = globalThis.QSODSP.encodeCW('CQ DE BG1UX K', {
          fs:8000,wpm:20,hz:700,leadMs:600,tailMs:900
        }).samples;
        const decoded = await p.evaluate(values => new Promise((resolve,reject) => {
          const worker = new Worker('/static/cwreview.js');
          const timer = setTimeout(()=>{worker.terminate(); reject(Error('CW worker timeout'));},15000);
          worker.onerror = e => { clearTimeout(timer); worker.terminate(); reject(Error(e.message)); };
          worker.onmessage = e => { clearTimeout(timer); worker.terminate(); resolve(e.data); };
          worker.postMessage({samples:new Float32Array(values)});
        }), Array.from(audio));
        assert.equal(decoded?.text,'CQ DE BG1UX K');
        assert.equal(decoded.characters.map(c=>c.value).join(''),'CQDEBG1UXK');
      }
      state = await ctx.storageState();
      console.log(name,width,'save+navigation',JSON.stringify(errors));
      assert.deepEqual(errors,[]);
      await ctx.close();
    }
    if (name === 'chrome') {
      // Emulate the compatibility branch; this is not a native EdgeHTML engine.
      const ctx = await browser.newContext({storageState:state,locale:'zh-CN',
        userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/70.0.3538.102 Safari/537.36 Edge/18.19582'});
      const p = await ctx.newPage();
      await p.goto(url+'/#log');
      await p.waitForSelector('#shell:not([hidden])');
      await p.waitForSelector('.obw-toast');
      await p.waitForFunction(()=>document.documentElement.classList.contains('obw-edge') &&
        !!window.QSO_EDGEFIX && document.querySelectorAll('script[src*="edgefix"]').length === 1);
      console.log('PASS Edge 18 compatibility branch (UA simulation)');
      await ctx.close();
    }
  } finally {
    if (browser) await browser.close();
    await stopTestServer(srv,data);
  }
}
(async () => {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : ['chrome','msedge','firefox','webkit']) {
    try { await test(name); } catch (e) { console.error(name,e); process.exitCode=1; }
  }
})();
