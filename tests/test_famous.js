// 著名呼号、稀有实体、卫星资料（app/static/famous.js）。用法：node tests/test_famous.js
'use strict';
const path = require('path');
const F = require(path.join(__dirname, '..', 'app', 'static', 'famous.js'));
let pass = 0, fail = 0;
function ok(c, name, detail) { if (c) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); } }

ok(F.byCall('NA1SS') && F.byCall('rs0iss') === F.byCall('NA1SS') && F.byCall('DP0ISS').sat === 'ISS', 'ISS 的几个呼号都认得，大小写不限');
ok(F.byCall('BS7H/P') === F.byCall('BS7H'), '带 /P 后缀也认得');
ok(['B1HQ', 'B4HQ', 'B7HQ'].every(c => F.byCall(c) && F.byCall(c).kind === 'hq') && !F.byCall('BA1HQ'), 'BxHQ 按规则认，普通呼号不误认');
ok(!F.byCall('BG1ABC') && !F.byCall(''), '普通呼号、空值返回 null');

// IARU 短波锦标赛：7 月第二个完整周末
const w26 = F.iaruWindow(2026), w27 = F.iaruWindow(2027), w23 = F.iaruWindow(2023);
ok(new Date(w26[0]).toISOString() === '2026-07-11T12:00:00.000Z' && new Date(w26[1]).toISOString() === '2026-07-12T12:00:00.000Z', '2026 年比赛 7-11 12:00 至 7-12 12:00 UTC');
ok(new Date(w27[0]).toISOString() === '2027-07-10T12:00:00.000Z' && new Date(w23[0]).toISOString() === '2023-07-08T12:00:00.000Z', '2027、2023 年日期正确');
ok(F.nextIaru(Date.UTC(2026, 11, 15))[0] === w27[0] && F.nextIaru(Date.UTC(2026, 6, 11, 18))[0] === w26[0], '下一次比赛：比赛中算本次，赛后算明年');
const hq = F.byCall('B1HQ');
ok(F.checkDate(hq, '2026-07-11 13:00').ok && !F.checkDate(hq, '2026-07-11 08:00').ok && !F.checkDate(hq, '2026-07-04T13:00:00Z').ok, 'HQ 台只在比赛时间内');
ok(!F.checkDate(hq, '2014-07-12 13:00').ok && !F.checkDate(hq, '2002-07-13 13:00').ok, '2014 年空缺、2003 年前没有');

// 远征活动期
const bs = F.byCall('BS7H');
ok(F.checkDate(bs, '2007-05-02').ok && F.checkDate(bs, '2007-04-29').ok && F.checkDate(bs, '2007-05-06T23:59:00Z').ok, 'BS7H 2007 活动期内（含两端）');
ok(!F.checkDate(bs, '2007-05-07').ok && !F.checkDate(bs, '2026-12-15').ok, 'BS7H 活动期外提示核实');
ok(F.checkDate(F.byCall('3Y0J'), '2023-02-10').ok && !F.checkDate(F.byCall('3Y0J'), '2023-03-10').ok, '3Y0J 活动期');
ok(F.checkDate(F.byCall('BY1PK'), '2026-01-01') === null && F.checkDate(bs, '') === null, '历史电台不核对日期；没日期不判断');

// 稀有实体
ok(F.rare(344) && F.rare('506') && F.rare(24).name === '布韦岛', '朝鲜、黄岩岛、布韦岛算稀有');
ok(!F.rare(247), '南沙群岛不列入稀有实体推荐');
ok(!F.rare(318) && !F.rare(291) && !F.rare(0) && !F.rare(''), '中国、美国、空值不算稀有');

// 卫星
const so50 = F.sat('so-50'), rs44 = F.sat('RS-44'), iss = F.sat('ISS');
ok(so50 && so50.up === 145.85 && so50.down === 436.795 && so50.tone === '67.0', 'SO-50 频率与亚音');
ok(F.sat('CAS-6') === F.sat('TO-108') && F.sat('saudisat-1c') === so50, '别名也认得');
ok(F.mid(rs44.up) === 145.965 && F.mid(rs44.down) === 435.64, '线性转发取通带中点');
ok(F.satModes(so50).ok('FM') && !F.satModes(so50).ok('SSB') && F.satModes(so50).def === 'FM', 'FM 中继常用 FM');
ok(F.satModes(iss).ok('PKT') && F.satModes(iss).ok('SSTV'), 'ISS 另有 SSTV、数据包');
ok(F.satModes(rs44).ok('SSB') && F.satModes(rs44).ok('CW') && F.satModes(rs44).ok('FT4') && !F.satModes(rs44).ok('FM'), '线性转发：SSB、CW、数字可用，FM 不常见');
ok(!F.sat('AO-27') && F.OLD_SATS.indexOf('AO-27') >= 0 && F.OLD_SATS.indexOf('CAS-4A') >= 0, '已失效卫星不在在用表里');
ok(F.SATS.every(s => s.name && s.mode && s.up && s.down && /^(fm|lin)$/.test(s.type) && /^(ok|weak)$/.test(s.st)), '在用卫星资料字段齐全');
ok(F.CALLS.every(c => c.title && c.one && c.src && c.badge && c.icon && c.tags.length), '著名呼号条目字段齐全、都有资料来源');

console.log('\n' + pass + ' / ' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
