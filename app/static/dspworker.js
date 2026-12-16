// 后台计算线程：SSTV 发图编码与自检、APT 解码等耗时任务，以及实时收图 / 录音文件的 SSTV 解码都在这里运行，页面不卡顿。
'use strict';
importScripts('/static/dsp.js');
var D = self.QSODSP, sstv = null, seen = 0;
// SSTV 解码：页面把重采样后的声音（12 kHz）一块块发来，这里解码，把画好的行、收完的图发回去
function sstvMsg(m) {
  if (m.sstv === 'init') {
    seen = 0;
    var o = m.opts || {};
    sstv = new D.SSTVDecoder(m.rate, {
      file: !!o.file, mode: o.mode || 0, echo: o.lite >= 1 ? false : undefined, dual: o.lite >= 2 ? false : undefined,
      onStart: function (md, code) { self.postMessage({ sstv: 'start', vis: md.vis, code: code }); },
      onLine: function (d, n) {
        var md = d.mode, r = D.sstvRows(md, n), px = d.img.slice(r[0] * md.w * 4, (r[1] + 1) * md.w * 4);
        self.postMessage({ sstv: 'line', n: n, y0: r[0], rows: r[1] - r[0] + 1, data: px, off: d.off, total: md.rows }, [px.buffer]);
      },
      onDone: function (r) {
        var data = new Uint8ClampedArray(r.data), clean = r.rows >= 16 ? D.cleanImage(data, r.width, r.height, 1) : null;
        var out = { vis: r.mode.vis, width: r.width, height: r.height, rows: r.rows, data: data, reason: r.reason, noVis: r.noVis, missingTop: r.missingTop, slant: r.slant, offset: r.offset, stacked: r.stacked || 0,
          clean: clean ? new Uint8ClampedArray(clean.buffer) : null };
        self.postMessage({ sstv: 'done', r: out }, clean ? [data.buffer, clean.buffer] : [data.buffer]);
      },
      onFskId: function (call) { self.postMessage({ sstv: 'fsk', call: call }); },
      onDigital: function (r) { self.postMessage({ sstv: 'digital', r: r }); },
      onError: function (msg) { self.postMessage({ sstv: 'error', msg: msg, src: D.i18nSrc(msg) }); }
    });
    self.postMessage({ sstv: 'ready' });
  } else if (m.sstv === 'push' && sstv) {
    sstv.push(m.samples); seen += m.samples.length;
    self.postMessage({ sstv: 'ack', n: seen });
  } else if (m.sstv === 'lite' && sstv) {
    // 设备跟不上实时：1 级关掉反射消除，2 级只留一路解调（下一幅图起生效）
    if (m.level >= 1) sstv.cb.echo = false;
    if (m.level >= 2) sstv.cb.dual = false;
  } else if (m.sstv === 'finish' && sstv) {
    sstv.finish();
    self.postMessage({ sstv: 'finished', n: seen });
  }
}
// 报错用简体原文传回主线程，由主线程按界面语言翻译（N_ 只是让收集脚本找到它）
function N_(s) { return s; }
self.onmessage = function (e) {
  var m = e.data || {};
  if (m.sstv) { sstvMsg(m); return; }
  var fn = D.tasks[m.cmd], r;
  if (!fn) { self.postMessage({ id: m.id, error: N_('未知任务') }); return; }
  try { r = fn(m.p); } catch (err) { var msg = String((err && err.message) || err); self.postMessage({ id: m.id, error: msg, src: D.i18nSrc(msg) }); return; }
  self.postMessage({ id: m.id, r: r }, D.taskTransfer(r));
};
