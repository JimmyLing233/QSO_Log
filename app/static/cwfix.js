// CW 智能校正（可选）：按点划 / 间隔实测长度的“软判决”列出声学上可能的读法，再用通联习惯挑最合理的一个。
// 原则：只在“听起来本来就模棱两可”的几种读法之间挑，不凭空造字；原文本身已经合理（常用词、合法呼号、数字）就不动；
// 改动要有足够把握（分数差），每处改动都保留原文，界面上标出来。
// 依赖 dsp.js 的 QSODSP.MORSE；同时可在浏览器和 Node（测试）里用。
(function (root) {
  'use strict';
  var D = root.QSODSP || {};
  var MORSE = D.MORSE || {};
  var REV = {};
  Object.keys(MORSE).forEach(function (k) { if (!REV[MORSE[k]]) REV[MORSE[k]] = k; });
  REV['...-.-'] = '<SK>'; REV['-.--.'] = '<KN>'; REV['-...-.-'] = '<BK>'; REV['-.-.-'] = '<CT>'; REV['........'] = '<HH>'; REV['.-.-.'] = '+';
  // 很少在通联里出现的标点：作为候选时加代价（解码出它们多半是点划判错了）
  var RARE = { '"': 1, '!': 1, '&': 1, '@': 1, "'": 1, '(': 1, ')': 1, ':': 1, ',': 0.5, '-': 0.5, '<CT>': 1, '<HH>': 1, '<BK>': 0.3 };

  function words(s) { var o = {}; s.split(/\s+/).forEach(function (w) { if (w) o[w] = 1; }); return o; }
  // 通联常用：Q 简语、缩语、勤务、报告、比赛与 DX 用语、设备天线、天气
  var HAM = words('CQ DE K KN BK R RR RRR TU TNX TKS TNK FB OM YL XYL HR HW UR URS RST 5NN 599 579 589 569 559 549 539 449 339 55N 57N 58N 59N NAME NM QTH RIG ANT PWR WX ES GM GA GE GN GL GD DX 73 88 BCNU CUL CU AGN PSE QSL QRZ QRL QRM QRN QSB QSY QRP QRO QRS QRQ QRT QRV QRX QSO QTC QRA QRG QRK QRU QSK QSP QTR QSA QRH QRI QSD QSM QSZ ' +
    'TEST CQWW WPX ARRL DXCC IOTA POTA SOTA WWFF UP DWN DN NR NO SRI SOLID CPY COPY OK HI HIHI ABT ADR AGE BEAM DIPOLE DP VERT VERTICAL YAGI LOOP WIRE GP INV LW DELTA QUAD HEX MOXON EFHW OCF ELEC FER BURO DIRECT LOTW EQSL CLUB CALL HPE BEST VY GUD GOOD NICE FINE WARM COLD HOT SUNNY CLOUDY RAIN RAINY SNOW WINDY FOG CLR CLEAR TEMP ' +
    'WATTS WATT KW W HOME OP OPR HAM DR MNI TKS NW SIGS SIG STRONG WEAK FADING FB TMOR RO TMO EME MS PARK SUMMIT REF NIL QSLL CFM PSE AS AR SK KN BT CT ' +
    'IC7300 IC705 IC7610 IC9700 FT991 FT991A FT710 FT891 FT817 FT818 FTDX10 FTDX101 TS590 TS890 K3 K4 KX2 KX3 QCX QMX TS480 IC718 IC7100 FT857 FT897 X6100 G90 ' +
    'BAND M MHZ KHZ HZ MTR MTRS METERS ZONE SER SECTION STATE PROV CHECK PREC NR1 NR2 FIELD DAY FD SKCC FISTS NAQCC CWT SST MST ' +
    'TU73 GB GL73 SN CONDX ANTS ELE ELEMENT TOWER HT FT AGL MASL LINEAR AMP KEY PADDLE BUG STRAIGHT KEYER LID ' +
    'GOOD MORNING AFTERNOON EVENING NIGHT DAY TODAY TONITE TONIGHT TMW TOMORROW NEXT TIME MANY THANKS QSO HOPE AGN SKED SKEDS RPT REPORT');
  // 地名（中国城市拼音、常见国外城市与地区）
  var PLACE = words('BEIJING SHANGHAI TIANJIN CHONGQING GUANGZHOU SHENZHEN CHENGDU WUHAN NANJING HANGZHOU XIAN SHENYANG HARBIN DALIAN QINGDAO JINAN ZHENGZHOU CHANGSHA KUNMING FUZHOU XIAMEN HEFEI NANCHANG TAIYUAN SHIJIAZHUANG HOHHOT LANZHOU XINING YINCHUAN URUMQI LHASA GUIYANG NANNING HAIKOU CHANGCHUN SUZHOU WUXI NINGBO DONGGUAN FOSHAN ZHUHAI SHANTOU YANTAI WEIHAI LUOYANG KAIFENG DATONG BAOTOU ANSHAN JILIN DAQING SANYA GUILIN LIUZHOU ZUNYI MIANYANG YICHANG XIANGYANG BAODING TANGSHAN HANDAN ' +
    'CHINA TAIWAN TAIPEI HONGKONG MACAO JAPAN TOKYO OSAKA KYOTO NAGOYA SAPPORO KOREA SEOUL BUSAN RUSSIA MOSCOW NOVOSIBIRSK USA CANADA TORONTO VANCOUVER ENGLAND LONDON FRANCE PARIS GERMANY BERLIN MUNICH ITALY ROME SPAIN MADRID POLAND WARSAW ' +
    'AUSTRALIA SYDNEY MELBOURNE BRAZIL INDIA DELHI THAILAND BANGKOK VIETNAM HANOI SINGAPORE MALAYSIA INDONESIA JAKARTA PHILIPPINES MANILA MONGOLIA ULAANBAATAR TEXAS CALIFORNIA OHIO FLORIDA NEW YORK BOSTON CHICAGO DENVER SEATTLE');
  // 常见英文词（通联里的闲聊、练习报文）
  var EN = words('A ABOUT ABOVE AFTER AGAIN ALL ALSO ALWAYS AM AN AND ANY ARE AROUND AS AT BACK BE BEEN BEFORE BEING BELOW BETWEEN BIG BOTH BUT BY CAME CAN CAR COME COULD DAY DID DO DOES DONE DOWN EACH EVEN EVERY FEW FIRST FOR FOUND FROM GET GO GOING GOT GREAT HAD HAS HAVE HE HER HERE HIGH HIM HIS HOW I IF IN INTO IS IT ITS JUST KNOW LAST LIKE LITTLE LONG LOOK MADE MAKE MAN ME MORE MOST MUCH MUST MY NEVER NEW NO NOT NOW OF OFF OLD ON ONE ONLY OR OTHER OUR OUT OVER OWN PART PEOPLE PUT RIGHT SAID SAME SAY SEE SHE SHOULD SHOW SINCE SMALL SO SOME STILL SUCH TAKE THAN THAT THE THEIR THEM THEN THERE THESE THEY THING THINK THIS THOSE THREE THROUGH TIME TO TOO TWO UNDER UNTIL US USE USED VERY WANT WAS WAY WE WELL WENT WERE WHAT WHEN WHERE WHICH WHILE WHO WHY WILL WITH WITHIN WORK WOULD YEAR YEARS YES YET YOU YOUR ' +
    'ANTENNA ANTENNAS RADIO AMATEUR STATION STATIONS SIGNAL SIGNALS POWER FREQUENCY CODE MORSE SPEED WPM PRACTICE TEXT PAGE FILE NOW FOLLOWS QST LEAGUE TRANSMIT RECEIVE RECEIVER TRANSMITTER CONTACT CONTACTS LICENSE OPERATOR OPERATING EQUIPMENT CABLE COAX MAST GROUND WIRE HEIGHT FEET FOOT INCH MILES WEATHER RAIN WIND SUN MOON ' +
    'ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN HUNDRED THOUSAND FIRST SECOND THIRD MONDAY TUESDAY WEDNESDAY THURSDAY FRIDAY SATURDAY SUNDAY WEEK MONTH JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER ' +
    'HELLO DEAR FRIEND FRIENDS NICE MEET GLAD HAPPY RETIRED ENGINEER TEACHER WORKING HOBBY YEARS LICENSED SINCE OLD HOUSE CITY TOWN NEAR NORTH SOUTH EAST WEST MOUNTAIN RIVER SEA LAKE PARK');
  var CALL_RE = /^(?:[A-Z0-9]{1,4}\/)?(?:[A-Z]{1,2}|[A-Z][0-9]|[0-9][A-Z])[0-9]{1,2}[A-Z]{1,4}(?:\/(?:P|M|MM|AM|QRP|[0-9]|[A-Z0-9]{1,4}))?$/;
  var RST_RE = /^[1-5][1-9N][1-9N]$/;
  var NUM_RE = /^(?:[0-9]{1,5}|[0-9]{1,3}W|[0-9]{1,4}M|[0-9]{3}N|5NN[0-9]{1,4}|[0-9]{1,3}[0-9]{0,2}K?W)$/;
  var PROSIGN_RE = /^<(?:SK|KN|BK|AR|BT|AS)>$/;

  function softplus(z) { return z > 30 ? z : Math.log(1 + Math.exp(z)); }

  function Fixer(opts) {
    opts = opts || {};
    this.known = {};            // 已知呼号（自己的、日志里的）
    (opts.calls || []).forEach(function (c) { if (c) this.known[String(c).toUpperCase()] = 1; }, this);
    this.seen = {};             // 本次已经出现过的词（次数）：重复出现的名字、地名、呼号更可信
    this.prev = null;           // 上一个词（判断两个词是不是被错拆开）
    this.lastTok = '';
    this.beam = opts.beam || 300;
  }

  // 点 / 划的代价：离此人点划分界越远越确定；衰落时（电平低）更不确定
  function markCost(len, sym, p, q) {
    var s = q < 0.6 ? 0.22 : 0.13, d = (Math.log(Math.max(1, len)) - Math.log(p.cut)) / s;
    return sym === '.' ? softplus(d) : softplus(-d);
  }
  // 间隔：点划之间（i）/ 字间（c）/ 词间（w），按此人的两条分界
  function gapCost(len, kind, p) {
    // 词间隔因人而异、变化大得多（快手常把词间隔压得很短），这条分界放宽些
    var s = 0.16, s2 = 0.28, d1 = (Math.log(Math.max(1, len)) - Math.log(p.t1)) / s, d2 = (Math.log(Math.max(1, len)) - Math.log(p.t2)) / s2;
    if (kind === 'i') return softplus(d1);
    if (kind === 'c') return softplus(-d1) + softplus(d2);
    return softplus(-d2);
  }

  // 列出这一串点划 / 间隔可能的读法（束搜索），返回 { 文字: 声学代价 }
  Fixer.prototype.candidates = function (ev, p) {
    var beam = [{ code: '', text: '', cost: 0 }], B = this.beam;
    function prune(list) {
      var best = {}, out = [];
      list.forEach(function (s) { var k = s.code + '|' + s.text; if (!(k in best) || best[k].cost > s.cost) best[k] = s; });
      Object.keys(best).forEach(function (k) { out.push(best[k]); });
      out.sort(function (a, b) { return a.cost - b.cost; });
      return out.slice(0, B);
    }
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i], next = [];
      if (e.m) {
        for (var b = 0; b < beam.length; b++) {
          var st = beam[b];
          if (st.code.length >= 8) continue;
          next.push({ code: st.code + '.', text: st.text, cost: st.cost + markCost(e.len, '.', p, e.q) });
          next.push({ code: st.code + '-', text: st.text, cost: st.cost + markCost(e.len, '-', p, e.q) });
        }
      } else {
        var ci = gapCost(e.len, 'i', p), cc = gapCost(e.len, 'c', p), cw = gapCost(e.len, 'w', p);
        for (b = 0; b < beam.length; b++) {
          st = beam[b];
          next.push({ code: st.code, text: st.text, cost: st.cost + ci });
          var ch = REV[st.code];
          if (ch) {
            var rare = RARE[ch] || 0;
            next.push({ code: '', text: st.text + ch, cost: st.cost + cc + rare });
            next.push({ code: '', text: st.text + ch + ' ', cost: st.cost + cw + rare });
          }
        }
      }
      beam = prune(next);
    }
    var res = {};
    beam.forEach(function (st) {
      var ch = st.code ? REV[st.code] : '';
      if (st.code && !ch) return;
      var t = (st.text + (ch || '')).trim();
      if (!t) return;
      var c = st.cost + (RARE[ch] || 0);
      if (!(t in res) || res[t] > c) res[t] = c;
    });
    return res;
  };

  // 一个词的“合理程度”（越小越合理）及类别
  Fixer.prototype.tokCost = function (tok, prev) {
    if (!tok) return { c: 0, k: 'empty' };
    if (tok.indexOf('*') >= 0) return { c: 9, k: 'bad' };
    if (PROSIGN_RE.test(tok)) return { c: 0.5, k: 'ham' };
    if (this.known[tok]) return { c: 0.4, k: 'known' };
    if (HAM[tok]) return { c: 0.5, k: 'ham' };
    if (RST_RE.test(tok)) return { c: 0.8, k: 'num' };
    var n = this.seen[tok] || 0;
    if (n >= 2) return { c: 0.8, k: 'seen' };
    if (NUM_RE.test(tok)) return { c: 1.4, k: 'num' };
    if (PLACE[tok] || EN[tok]) return { c: 1.2, k: 'word' };
    if (CALL_RE.test(tok)) return { c: (prev === 'DE' || prev === 'CQ' || this.lastTok === 'DE') ? 1.5 : 2.2, k: 'call' };
    if (n === 1) return { c: 2.0, k: 'seen1' };
    return { c: 3 + 0.5 * tok.length, k: 'oov' };
  };
  Fixer.prototype.lm = function (text) {
    var toks = text.split(' '), c = 0, worst = 0, prev = this.lastTok, self = this, kinds = [], costs = [];
    toks.forEach(function (t) { var r = self.tokCost(t, prev); c += r.c; worst = Math.max(worst, r.c); kinds.push(r.k); costs.push(r.c); prev = t; });
    // “呼号 DE 呼号”是通联里最固定的句式：两边都是格式合法的呼号时更可信（发报的人常把这里的词间隔发得和字间隔一样短，粘成一个词）
    for (var i = 1; i + 1 < toks.length; i++) if (toks[i] === 'DE' && CALL_RE.test(toks[i - 1]) && CALL_RE.test(toks[i + 1])) c -= 1.6;
    return { c: c + 0.6 * (toks.length - 1), worst: worst, kinds: kinds, costs: costs, n: toks.length, first: toks[0] };
  };

  // 合理的词：常用词、已知 / 重复出现的、数字报告、合法呼号
  function plausible(r) { return r.worst <= 2.2; }
  // 单独说不通：前一段刚被记过一次（seen1）也算说不通——那一次就是它自己
  function nonsense(r) { return r.worst > 2.2 || r.kinds.indexOf('seen1') >= 0; }
  // 证据太弱的目标：单个字符（数字、字母）、很短的普通英文词（TO、IT、IN）——噪声里随便几个点划都能凑出来
  function weak(t, l) { return t.split(' ').some(function (w, i) { return w.length === 1 && !/^<|^[RK]$/.test(w) || (w.length <= 2 && l.kinds[i] === 'word'); }) || t.replace(/ /g, '').length === 1; }
  // 可以“改成”的读法要求更严：只是长得像呼号（没在本次通联里出现过两次、也不是已知呼号）不算——
  // 噪声拼出来的乱码很容易恰好符合呼号格式，而一个看起来像真的错呼号比一眼就能看出的乱码更糟
  Fixer.prototype.target = function (l, respace) {
    // 只是重新断开（字母一个不变，例如 CQCQ → CQ CQ、RRUA3WWG → R R UA3WWG）：至少拆出一个很确定的词就可以，其余部分照原样
    if (respace) return l.n > 1 && l.costs.some(function (c) { return c <= 0.8; }) && l.costs.every(function (c, i) { return c <= 2.2 || l.kinds[i] !== 'bad'; });
    if (l.worst > 2.2) return false;
    for (var i = 0; i < l.kinds.length; i++) {
      if (l.kinds[i] === 'seen1') return false;
      if (l.kinds[i] === 'call') return false;   // 改成一个没见过的呼号：看起来像真的，一旦错了会被记进日志，宁可不改
    }
    return true;
  };

  // 在候选里挑；返回 { text, changed, alt }
  Fixer.prototype.choose = function (raw, cands) {
    var self = this, rawLm = this.lm(raw);
    var tMin = Infinity; Object.keys(cands).forEach(function (t) { tMin = Math.min(tMin, cands[t]); });
    if (!isFinite(tMin)) return { text: raw, changed: false };
    var rawT = raw in cands ? cands[raw] : tMin;            // 解码器自己的读法：按声学上最好的算
    // 原文已经合理：不动。唯一的例外：原文里有“像呼号、但没见过”的词，而声学上很接近的读法正好是已知呼号
    // 或本次通联里已经出现两次以上的呼号（同一个台反复报的呼号，中间一次抄错一个点划）
    var onlyKnown = false;
    if (raw.length === 1) return { text: raw, changed: false };   // 孤零零一个字母：信息太少，不猜
    if (plausible(rawLm) && raw.indexOf('*') < 0) {
      if (rawLm.kinds.indexOf('call') < 0) return { text: raw, changed: false };
      onlyKnown = true;
    }
    var best = null, bestScore = Infinity, second = Infinity;
    Object.keys(cands).forEach(function (t) {
      if (t === raw) return;
      var a = cands[t] - tMin;
      if (a > 4) return;                                     // 声学上太牵强
      var l = self.lm(t), respace = t.replace(/ /g, '') === raw.replace(/ /g, '');
      if (onlyKnown && (l.n !== rawLm.n || !l.kinds.some(function (k, i) { return (k === 'known' || k === 'seen') && rawLm.kinds[i] === 'call'; }) || a > 2.5)) return;
      if (!self.target(l, respace)) return;
      if (!respace && weak(t, l)) return;
      var sc = a + l.c + (respace ? 0 : 0.8 * Math.abs(l.n - rawLm.n));   // 字母也变了、词数也变了，要多一点把握；只是重新断开的不加
      if (sc < bestScore) { second = bestScore; bestScore = sc; best = t; } else if (sc < second) second = sc;
    });
    if (best == null) return { text: raw, changed: false };
    var rawScore = (rawT - tMin) + rawLm.c;
    // 把握：比原文好得多，且明显好过第二名（两种读法差不多时宁可不改）
    if (rawScore - bestScore >= 2.5 && second - bestScore >= 0.8) return { text: best, changed: true, from: raw };
    return { text: raw, changed: false };
  };

  // 收一个词（来自 CWDecoder 的 onWord）。返回 { out, raw, changed, mergePrev }
  Fixer.prototype.word = function (pkt) {
    var raw = String(pkt.raw || '').trim(), p = pkt.p, res;
    if (!pkt.ev || !pkt.ev.some(function (e) { return e.m; })) res = { text: raw, changed: false };
    else res = this.choose(raw, this.candidates(pkt.ev, p));
    var out = { raw: raw, out: res.text, changed: res.changed, mergePrev: false };
    // 和前面几个词连起来读是不是更合理（字间隔偏长时一个词被拆成“C Q”“T E X T”）：最多往回看 4 个片段
    var hist = this.hist || (this.hist = []), self = this, cur = { raw: raw, out: out.out, ev: pkt.ev || [], gap: pkt.gapBefore || 0, before: this.lastTok };
    var merged = 0;
    if (pkt.ev && pkt.ev.length) {
      var bestM = null;
      for (var k = 1; k <= Math.min(4, hist.length); k++) {
        var parts = hist.slice(hist.length - k).concat([cur]);
        // 合并的前提：中间的间隔都不算很长，而且这几段里有不合理的（都合理就不动）
        if (parts.slice(1).some(function (x) { return !x.gap || x.gap > p.t2 * 1.8; })) break;
        if (parts.some(function (x) { return !x.ev.length; })) break;
        if (parts.every(function (x) { return plausible(self.lm(x.out)); })) continue;
        var ev2 = [], sep = 0;
        parts.forEach(function (x, i) { if (i) ev2.push({ m: 0, len: x.gap }); ev2 = ev2.concat(x.ev); sep += self.lm(x.out).c + (i ? 0.6 : 0); });
        var cands = this.candidates(ev2, p), tMin = Infinity;
        Object.keys(cands).forEach(function (t) { tMin = Math.min(tMin, cands[t]); });
        Object.keys(cands).forEach(function (t) {
          var l = self.lm(t); if (!self.target(l) || l.n > parts.length - 1 || weak(t, l)) return;   // 合并后词数要变少
          var sc = cands[t] - tMin + l.c;
          if (sep - sc >= 2.5 && (!bestM || sc - sep < bestM.gain)) bestM = { k: k, text: t, gain: sc - sep, raw: parts.map(function (x) { return x.raw; }).join(' '), ev: ev2, gap: parts[0].gap };
        });
      }
      // “DE” 后面的呼号中间多了个空格（BD 8FOM）：两段各自都说不通，原样拼起来（一个字母不改，只去掉空格）
      // 正好是格式合法的呼号，而且中间的间隔不长——这是间隔判断的问题，不是听错字母，拼回去
      if (!bestM && hist.length) {
        var a0 = hist[hist.length - 1], joined = a0.out + cur.out;
        if (a0.before === 'DE' && cur.gap && cur.gap <= p.t2 * 1.8 && /^[A-Z0-9]+$/.test(a0.out) && /^[A-Z0-9]+$/.test(cur.out) &&
            CALL_RE.test(joined) && joined.length <= 10 && nonsense(this.lm(a0.out)) && nonsense(this.lm(cur.out)))
          bestM = { k: 1, text: joined, raw: a0.raw + ' ' + raw, ev: a0.ev.concat([{ m: 0, len: cur.gap }], cur.ev), gap: a0.gap, before: a0.before };
      }
      if (bestM) {
        for (var j = 0; j < bestM.k; j++) this.unlearn(hist.pop().out);
        out = { raw: bestM.raw, out: bestM.text, changed: true, mergePrev: bestM.k };
        cur = { raw: bestM.raw, out: bestM.text, ev: bestM.ev, gap: bestM.gap, before: bestM.before };
        merged = bestM.k;
      }
    }
    this.learn(out.out);
    hist.push(cur); if (hist.length > 5) hist.shift();
    var toks = out.out.split(' '); this.lastTok = toks[toks.length - 1];
    return out;
  };
  Fixer.prototype.learn = function (t) { var s = this.seen; t.split(' ').forEach(function (w) { if (w && w.indexOf('*') < 0) s[w] = (s[w] || 0) + 1; }); };
  Fixer.prototype.unlearn = function (t) { var s = this.seen; t.split(' ').forEach(function (w) { if (s[w]) s[w]--; }); };

  root.QSOCWFix = { Fixer: Fixer, HAM: HAM, PLACE: PLACE, EN: EN, CALL_RE: CALL_RE };
})(typeof window !== 'undefined' ? window : globalThis);
