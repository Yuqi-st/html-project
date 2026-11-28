'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const dir = __dirname;
const materialsSrc = fs.readFileSync(path.join(dir, 'materials.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const lessonsSrc = fs.readFileSync(path.join(dir, 'lessons.js'), 'utf8');

function mockNode() {
  return {
    hidden: false, textContent: '', value: '', className: '', open: false,
    append() {}, appendChild() {}, replaceChildren() {}, addEventListener() {},
    removeEventListener() {}, setAttribute() {}, removeAttribute() {},
    focus() {}, scrollIntoView() {}, setCustomValidity() {}, reportValidity() {},
    requestSubmit() {}, querySelectorAll() { return []; }, normalize: (s) => s
  };
}

const documentMock = {
  getElementById() { return mockNode(); },
  createElement() { return mockNode(); },
  createElementNS() { return mockNode(); },
  querySelectorAll() { return []; }
};
const windowMock = {
  matchMedia() { return { matches: false }; },
  addEventListener() {},
  location: { hash: '' }
};

const ctx = { document: documentMock, window: windowMock, console, URLSearchParams };
vm.createContext(ctx);
vm.runInContext(materialsSrc, ctx);
vm.runInContext(appSrc, ctx);
vm.runInContext(lessonsSrc, ctx);

function retrieve(q) {
  return vm.runInContext('retrieve(' + JSON.stringify(q) + ')', ctx);
}
function analyze(text) {
  return vm.runInContext('analyzeScores(' + JSON.stringify(text) + ')', ctx);
}

let failures = 0;
function assert(cond, msg) {
  if (!cond) { console.error('  ✗ 断言失败：' + msg); failures++; }
  else { console.log('  ✓ ' + msg); }
}

function group(title, fn) {
  console.log('=== ' + title + ' ===');
  fn();
  console.log('');
}

// ---- 资料问答（原六题）----
const qaCases = [
  {
    q: '实验二要交什么',
    check: (r) => {
      assert(r.code === 'ok', 'code=ok');
      assert(r.hits.length >= 1, '命中至少 1 个小节');
      assert(r.hits.some((h) => h.doc.title === '实验二指导书' && h.section.heading === '实验二提交清单'), '命中实验二提交清单');
    }
  },
  {
    q: '第 2 个实验要交什么',
    check: (r) => {
      assert(r.code === 'ok', 'code=ok');
      assert(r.hits.some((h) => h.doc.title === '实验二指导书' && h.section.heading === '实验二提交清单'), '编号归一化后命中实验二提交清单');
    }
  },
  {
    q: '实验三要交什么',
    check: (r) => {
      assert(r.code === 'no-lab', 'code=no-lab');
      assert(r.lab === 3, 'lab=3');
    }
  },
  {
    q: '实验二什么时候截止',
    check: (r) => assert(r.code === 'no-info', 'code=no-info（时间资料缺失）')
  },
  {
    q: '实验二提交什么时候截止',
    check: (r) => {
      assert(r.code === 'no-info', 'code=no-info（含“提交”但问时间，不应命中提交清单）');
      assert(!r.hits.some((h) => h.section.heading === '实验二提交清单'), '未误命中实验二提交清单');
    }
  },
  {
    q: '实验二压缩包怎么命名',
    check: (r) => {
      assert(r.code === 'ok', 'code=ok');
      assert(r.hits.some((h) => h.doc.title === '实验提交规范' && h.section.heading === '压缩包命名'), '命中通用提交规范/压缩包命名');
      assert(!r.hits.some((h) => h.doc.lab && h.doc.lab !== 2), '未混入其他实验专属资料');
    }
  }
];

group('资料问答（六题）', () => {
  for (const c of qaCases) {
    console.log('-- ' + c.q);
    c.check(retrieve(c.q));
  }
});

// ---- 学习模块结构 ----
group('学习模块结构', () => {
  const lessons = vm.runInContext('lessons', ctx);
  assert(Array.isArray(lessons) && lessons.length === 2, '两个学习模块');
  const ids = lessons.map((l) => l.id);
  assert(ids.includes('java-basics'), '包含 Java 环境准备模块');
  assert(ids.includes('grade-stats'), '包含学生成绩统计模块');

  const grade = lessons.find((l) => l.id === 'grade-stats');
  assert(grade.steps.length === 4, '成绩统计共 4 步');
  const titles = grade.steps.map((s) => s.title);
  assert(titles[0].includes('拆解'), '第 1 步为拆解任务');
  assert(titles[1].includes('实现'), '第 2 步为实现逻辑');
  assert(titles[2].includes('试算') || titles[2].includes('验证'), '第 3 步为验证样例');
  assert(titles[3].includes('提交'), '第 4 步为整理提交');

  assert(grade.steps.some((s) => s.practice), '含动手试算步骤');
  assert(grade.steps.filter((s) => s.quiz).length >= 3, '关键步骤含自检题');

  for (const lesson of lessons) {
    for (const step of lesson.steps) {
      assert(typeof step.goal === 'string' && step.goal.length > 0, lesson.id + '/' + step.title + ' 有目标');
      assert(typeof step.expect === 'string' && step.expect.length > 0, lesson.id + '/' + step.title + ' 有预期结果');
      assert(Array.isArray(step.instructions) && step.instructions.length > 0, lesson.id + '/' + step.title + ' 有操作说明');
      assert(Boolean(step.quiz) || Boolean(step.practice) || Boolean(step.code), lesson.id + '/' + step.title + ' 有完成条件');
    }
  }
});

// ---- 成绩统计纯函数 ----
group('成绩统计计算', () => {
  const normal = analyze('80 90 100');
  assert(normal.ok && !normal.empty, '普通样例解析成功');
  assert(normal.count === 3, '普通样本人数为 3');
  assert(normal.average === 90, '普通样例平均分为 90');
  assert(normal.max === 100, '普通样例最高分为 100');
  assert(normal.sampleKey === '80 90 100', '普通样例可匹配预设');

  const boundary = analyze('0 100');
  assert(boundary.ok && boundary.count === 2, '边界样本人数为 2');
  assert(boundary.average === 50, '边界样例平均分为 50');
  assert(boundary.max === 100, '边界样例最高分为 100');

  const empty = analyze('');
  assert(empty.ok && empty.empty, '空输入标记为空');
  assert(empty.count === 0, '空输入人数为 0');
  assert(empty.sampleKey === '', '空输入可匹配预设');

  const over = analyze('80 120');
  assert(over.ok === false, '超过 100 被拒绝');
  assert(typeof over.error === 'string' && over.error.length > 0, '超范围给出错误说明');

  const bad = analyze('abc');
  assert(bad.ok === false, '非数字输入被拒绝');

  const comma = analyze('80,90,100');
  assert(comma.ok && comma.average === 90, '逗号分隔与空格等价');
});

// ---- 先预测，再验证 ----
group('先预测再验证对比', () => {
  const cmp = (predicted, text) => vm.runInContext(
    'comparePrediction(' + JSON.stringify(predicted) + ', analyzeScores(' + JSON.stringify(text) + '))', ctx);

  let r = cmp({ count: '3', average: '90', max: '100' }, '80 90 100');
  assert(r.ok === true, '普通样例预测正确通过');

  r = cmp({ count: '3', average: '85', max: '100' }, '80 90 100');
  assert(r.ok === false, '平均分预测错误时未通过');
  assert(r.items.find((i) => i.key === 'average').hint.includes('平均分要用总分除以人数'), '平均分错误给出「总分除以人数」提示');

  r = cmp({ count: '2', average: '50', max: '100' }, '0 100');
  assert(r.ok === true, '边界样例预测正确通过');

  r = cmp({ count: '0', average: '', max: '' }, '');
  assert(r.ok === true, '空输入预测正确通过（人数 0，其余留空）');

  r = cmp({ count: '1', average: '', max: '' }, '');
  assert(r.ok === false, '空输入人数错误时未通过');
  assert(r.items.find((i) => i.key === 'count').hint.includes('空输入时应结束统计'), '空输入错误给出「应结束统计」提示');

  r = cmp({ count: '0', average: '0', max: '' }, '');
  assert(r.ok === false && r.items.find((i) => i.key === 'average').hint.includes('没有结果'), '空输入填了平均分时指出没有结果');

  r = cmp({ count: '3', average: '90.00', max: '100' }, '80 90 100');
  assert(r.ok === true, '平均分 90.00 与 90 等价');

  r = cmp({ count: '3', average: '90', max: '99' }, '80 90 100');
  assert(r.ok === false && r.items.find((i) => i.key === 'max').hint.includes('最大的那个'), '最高分错误给出提示');
});

// ---- Java 验收用例与判分 ----
group('Java 验收用例与判分', () => {
  const cases = vm.runInContext('acceptanceCases', ctx);
  assert(Array.isArray(cases) && cases.length === 5, '5 个验收用例');
  const ids = cases.map((c) => c.id);
  for (const id of ['normal', 'boundary', 'empty', 'illegal', 'decimal']) {
    assert(ids.includes(id), '包含用例 ' + id);
  }

  const parsed = vm.runInContext('parseGradeOutput(' + JSON.stringify('人数：3\n平均分：90.00\n最高分：100') + ')', ctx);
  assert(parsed.count === 3 && parsed.average === 90 && parsed.max === 100, '解析人数/平均分/最高分');

  const judge = (id, text) => vm.runInContext(
    'judgeCase(acceptanceCases.find(function (c) { return c.id === ' + JSON.stringify(id) + '; }), ' + JSON.stringify(text) + ')', ctx);

  assert(judge('normal', '人数：3\n平均分：90.00\n最高分：100').status === 'passed', '普通样例正确输出通过');
  assert(judge('boundary', '人数：2\n平均分：50.00\n最高分：100').status === 'passed', '边界样例正确输出通过');
  assert(judge('empty', '没有成绩可统计。').status === 'passed', '空输入正确输出通过');
  assert(judge('illegal', '请输入 0 到 100 的整数成绩。').status === 'passed', '非法输入正确输出通过');
  assert(judge('decimal', '人数：2\n平均分：77.50\n最高分：95').status === 'passed', '小数平均分正确输出通过');

  const dropDecimal = judge('decimal', '人数：2\n平均分：77\n最高分：95');
  assert(dropDecimal.status === 'output-mismatch' && dropDecimal.message.includes('平均分丢失小数'), '小数平均分识别整数除法丢小数');

  const emptyWrong = judge('empty', '人数：0\n平均分：0.00\n最高分：0');
  assert(emptyWrong.status === 'output-mismatch' && emptyWrong.message.includes('空输入处理错误'), '空输入未结束时给出提示');

  const illegalWrong = judge('illegal', '人数：2\n平均分：100.00\n最高分：120');
  assert(illegalWrong.status === 'output-mismatch' && illegalWrong.message.includes('非法输入处理错误'), '非法输入未拦截时给出提示');
});

group('工作台证据判定', () => {
  const { acceptanceCases, judgeCase } = require('./lessons.js');
  const { normalizeReport, deriveTests, experimentStatus, createSummary, assessDecimal } = require('./evidence-core.js');
  const failed = require('./samples/report-fail.json');
  const passed = require('./samples/report-pass.json');
  const baseline = { ...normalizeReport(failed, acceptanceCases, judgeCase), runId: 'run-1' };
  const retest = { ...normalizeReport(passed, acceptanceCases, judgeCase), runId: 'run-2' };
  assert(experimentStatus(deriveTests(baseline), 5) === '进行中', '4/5 时保持进行中');
  assert(experimentStatus(deriveTests(retest), 5) === '已完成', '5/5 时自动完成');
  const forged = { ...failed, cases: failed.cases.map((item) => ({ ...item, status: 'passed' })) };
  assert(normalizeReport(forged, acceptanceCases, judgeCase) === null, '输出不符的用例不能声明为通过');
  assert(normalizeReport({ ...passed, cases: passed.cases.slice(0, 4) }, acceptanceCases, judgeCase) === null, '报告缺少必测项时拒绝导入');
  const selfTest = createSummary({ reports: [baseline, retest], appliedRun: 'run-2' })[0];
  assert(selfTest.evidence[0].runId === 'run-1' && selfTest.evidence[1].runId === 'run-2', '总结关联两次独立运行的证据');
  assert(!assessDecimal('78.50', '我答对了'), '自测需要解释和应用');
  assert(assessDecimal('78.50', '整数除法会截断小数，需要用浮点数'), '自测通过时匹配正确计算和解释要点');
});

if (failures) {
  console.error('FAILED: ' + failures + ' 条断言失败。');
  process.exit(1);
}
console.log('ALL PASSED');
