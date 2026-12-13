// 后台计算线程：SSTV 发图编码与自检、APT 解码等耗时任务在这里运行，页面不卡顿。
'use strict';
importScripts('/static/dsp.js');
self.onmessage = function (e) {
  var m = e.data || {}, fn = self.QSODSP.tasks[m.cmd], r;
  if (!fn) { self.postMessage({ id: m.id, error: '未知任务' }); return; }
  try { r = fn(m.p); } catch (err) { self.postMessage({ id: m.id, error: String((err && err.message) || err) }); return; }
  self.postMessage({ id: m.id, r: r }, self.QSODSP.taskTransfer(r));
};
