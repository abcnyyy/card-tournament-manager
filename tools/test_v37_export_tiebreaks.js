/* v3.0.3 回归：导出的排名表（JPG / PDF 用的 HTML）与排名 CSV 必须显示全部小分。
 *   不依赖 tieOrder 是否把某一项纳入破同依据 —— 导出是留档用的，不能藏列。
 *   两阶段场景同时覆盖：继承分 / 上阶段分 / 逐阶段分 / 判负 / 警告 / 净小分 / 累进分。
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const base = path.join(__dirname, '..', 'app', 'js');
const sandbox = {
  window: {}, console, Math, Date, JSON, parseFloat, parseInt, isNaN,
  Object, Array, String, Number
};
sandbox.global = sandbox;
vm.createContext(sandbox);
['core.js', 'formats.js', 'engine.js', 'exporter.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), sandbox, { filename: f });
});
const TMS = sandbox.window.TMS;
const { model: M, engine: E, util: U, exporter: X } = TMS;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra === undefined ? '' : '  ->  ' + JSON.stringify(extra))); }
}
function sec(t) { console.log('\n[' + t + ']'); }

/* 8 人两阶段：第 1 阶段打一轮（3:1、2:4 有逐局小分），第 2 阶段继承上一阶段积分 + 小分 */
function mkTwoStage() {
  const t = M.createTournament('EXPORT');
  for (let i = 1; i <= 8; i++) t.players.push(M.createPlayer('P' + i, i));
  t.format.recordScore = true;
  const s0 = M.defaultStage(0); s0.type = 'swiss'; s0.participants = t.players.map(function (p) { return p.id; });
  const s1 = M.defaultStage(1); s1.type = 'swiss';
  s1.participants = t.players.map(function (p) { return p.id; });
  s1.inherit = { enabled: true, ratio: 100, fromStage: 0, tie: true };
  t.stages = [s0, s1];
  t.status = 'running';
  E.ensureParticipants(t);
  t.currentStage = 0;
  const gen = E.generateRound(t);
  const rd = s0.roundsData && s0.roundsData[0];
  if (!rd) throw new Error('生成对阵失败：' + JSON.stringify(gen));
  (rd.matches || []).forEach(function (m) {
    if (m.isBye) { E.evaluate(m, E.fmtOfMatch(t, s0, m), s0.tie); return; }
    m.games = [{ w: 'A', a: 3, b: 1 }, { w: 'A', a: 2, b: 4 }];
    E.evaluate(m, E.fmtOfMatch(t, s0, m), s0.tie);
  });
  return { t: t, s0: s0, s1: s1 };
}

/* 解析 exporter 生成的排名 HTML：表头 + 每行单元格（去标签） */
function parseTable(html) {
  const thead = (html.match(/<thead>([\s\S]*?)<\/thead>/) || [])[1] || '';
  const tbody = (html.match(/<tbody>([\s\S]*?)<\/tbody>/) || [])[1] || '';
  const ths = [];
  (thead.match(/<th[^>]*>[\s\S]*?<\/th>/g) || []).forEach(function (s) {
    ths.push(s.replace(/<[^>]+>/g, '').trim());
  });
  const rows = [];
  (tbody.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []).forEach(function (tr) {
    const cells = [];
    (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).forEach(function (s) {
      cells.push(s.replace(/<[^>]+>/g, '').trim());
    });
    rows.push(cells);
  });
  return { ths: ths, rows: rows };
}
function colOf(ths, label) { return ths.indexOf(label); }

/* ============ A. JPG / PDF 排名表 ============ */
sec('A. 导出排名 HTML（JPG/PDF 共用）显示全部小分');
(function () {
  const { t } = mkTwoStage();
  // 故意只把很少几项纳入破同依据：导出仍然必须显示全部小分
  t.scoring.tieOrder = ['points', 'buchholz', 'stageP0'];

  const html = X.standingsHTML(t, { stageIndex: 1 });
  const tb = parseTable(html);
  const must = ['名次', '选手', '积分', '继承分', '场次', '胜', '平', '负',
    '判负', '警告', '赢局-输局', '净胜局', '累计小分', '净小分', '累进分',
    '上阶段分', '第 1 阶段分', '对手分', '状态'];
  must.forEach(function (k) {
    ok('第 2 阶段导出含列「' + k + '」', tb.ths.indexOf(k) >= 0, tb.ths);
  });
  ok('每个选手一行', tb.rows.length === 8, tb.rows.length);
  ok('每行的单元格数与表头列数一致', tb.rows.every(function (r) { return r.length === tb.ths.length; }),
    [tb.ths.length, tb.rows[0] && tb.rows[0].length]);

  // 数值与引擎口径一致（按第一名的行逐列核对）
  const st = E.standings(t, { stageIndex: 1 });
  const s0 = st[0];
  const idx = tb.rows.findIndex(function (r) { return r[colOf(tb.ths, '选手')] === s0.name; });
  ok('找到第一名的行', idx >= 0, s0.name);
  const row = tb.rows[idx] || [];
  function cell(label) { return row[colOf(tb.ths, label)]; }
  function near(a, b) { return Math.abs((+a || 0) - (+b || 0)) <= 0.011; }
  ok('净小分与引擎一致', near(cell('净小分'), s0.cumDiff), [cell('净小分'), s0.cumDiff]);
  ok('累进分与引擎一致', near(cell('累进分'), s0.progressive), [cell('累进分'), s0.progressive]);
  ok('上阶段分与引擎一致', near(cell('上阶段分'), s0.stagePoints), [cell('上阶段分'), s0.stagePoints]);
  ok('逐阶段分与引擎一致', near(cell('第 1 阶段分'), (s0.stagePts && s0.stagePts[0]) || 0),
    [cell('第 1 阶段分'), s0.stagePts && s0.stagePts[0]]);
  ok('累计小分与引擎一致', near(cell('累计小分'), s0.cumulative), [cell('累计小分'), s0.cumulative]);
  ok('对手分与引擎一致', near(cell('对手分'), s0.buchholz), [cell('对手分'), s0.buchholz]);
  ok('继承分与引擎一致', near(cell('继承分'), s0.carry), [cell('继承分'), s0.carry]);
  ok('判负默认显示 0', cell('判负') === '0', cell('判负'));
  ok('警告默认显示 0', cell('警告') === '0', cell('警告'));
})();

sec('B. 第 1 阶段不出现 继承分 / 上阶段分 / 逐阶段分');
(function () {
  const { t } = mkTwoStage();
  const html = X.standingsHTML(t, { stageIndex: 0 });
  const tb = parseTable(html);
  ok('首阶段无「继承分」列', tb.ths.indexOf('继承分') < 0, tb.ths);
  ok('首阶段无「上阶段分」列', tb.ths.indexOf('上阶段分') < 0, tb.ths);
  ok('首阶段无「第 1 阶段分」列', tb.ths.indexOf('第 1 阶段分') < 0, tb.ths);
  ['判负', '警告', '净小分', '累进分', '累计小分', '对手分', '净胜局'].forEach(function (k) {
    ok('首阶段仍含列「' + k + '」', tb.ths.indexOf(k) >= 0, tb.ths);
  });
  ok('首阶段每行单元格数与表头一致',
    tb.rows.length > 0 && tb.rows.every(function (r) { return r.length === tb.ths.length; }),
    [tb.ths.length, tb.rows[0] && tb.rows[0].length]);
})();

sec('C. 截至某一轮的排名快照仍正常');
(function () {
  const { t } = mkTwoStage();
  const html = X.standingsHTML(t, { stageIndex: 0, upToRound: 0 });
  ok('标题标注截至轮次', html.indexOf('截至第 1 轮') > 0);
  const tb = parseTable(html);
  ok('快照同样是完整小分列', ['净小分', '累进分', '判负', '警告'].every(function (k) { return tb.ths.indexOf(k) >= 0; }), tb.ths);
})();

/* ============ D. 排名 CSV ============ */
sec('D. 排名 CSV 同步补 继承分 / 逐阶段分 / 全部小分');
(function () {
  const { t } = mkTwoStage();
  t.scoring.tieOrder = ['points', 'buchholz', 'stageP0'];
  const csv = X.standingsCSV(t, { stageIndex: 1 });
  const lines = csv.replace(/^\ufeff/, '').split(/\r?\n/).filter(function (l) { return l.length; });
  const head = lines[1].split(',');
  ['名次', '选手', '积分', '继承分', '场次', '胜', '平', '负', '判负', '警告',
    '赢局', '输局', '净胜局', '累计小分', '净小分', '累进分', '上阶段分',
    '第 1 阶段分', '对手分', '状态'].forEach(function (k) {
    ok('CSV 表头含「' + k + '」', head.indexOf(k) >= 0, head);
  });
  const dataLines = lines.slice(2);
  ok('CSV 有 8 行选手数据', dataLines.length === 8, dataLines.length);
  ok('CSV 每行字段数与表头一致', dataLines.every(function (l) { return l.split(',').length === head.length; }),
    [head.length, dataLines[0] && dataLines[0].split(',').length]);
  const st = E.standings(t, { stageIndex: 1 });
  const s0 = st[0];
  const row = dataLines.map(function (l) { return l.split(','); }).filter(function (r) { return r[1] === s0.name; })[0] || [];
  function near(a, b) { return Math.abs((+a || 0) - (+b || 0)) <= 0.011; }
  ok('CSV 净小分与引擎一致', near(row[head.indexOf('净小分')], s0.cumDiff), [row[head.indexOf('净小分')], s0.cumDiff]);
  ok('CSV 累进分与引擎一致', near(row[head.indexOf('累进分')], s0.progressive), [row[head.indexOf('累进分')], s0.progressive]);
  ok('CSV 继承分与引擎一致', near(row[head.indexOf('继承分')], s0.carry), [row[head.indexOf('继承分')], s0.carry]);
})();

console.log('\n========== v3.0.3 导出全小分 ==========');
console.log('PASS: ' + pass + '  FAIL: ' + fail);
process.exit(fail ? 1 : 0);
