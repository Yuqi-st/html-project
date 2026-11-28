'use strict';

const TEST_STATUS = {
  pending: '待验证', failed: '未通过', passed: '已通过', retest: '待复测'
};
const resultLabels = {
  passed: '通过', 'output-mismatch': '输出不符', timeout: '运行超时',
  'compile-error': '编译错误', 'runtime-error': '运行失败'
};

function normalizeReport(raw, required, judge) {
  if (raw?.tool !== 'check-java' || typeof raw.compile?.ok !== 'boolean' ||
      !Number.isFinite(Date.parse(raw.generatedAt)) || !Array.isArray(raw.cases) ||
      raw.cases.length !== required.length) return null;

  const incoming = new Map(raw.cases.map((item) => [item?.id, item]));
  const cases = [];
  for (const rule of required) {
    const item = incoming.get(rule.id);
    if (!item || item.input !== rule.input || typeof item.actual !== 'string' ||
        !Object.hasOwn(resultLabels, item.status) || (item.status === 'compile-error') === raw.compile.ok) return null;
    if (item.status === 'passed' && judge(rule, item.actual).status !== 'passed') return null;
    cases.push({
      id: rule.id, name: rule.name, input: rule.input, expected: rule.expected,
      actual: item.actual, status: item.status, passed: item.status === 'passed',
      message: typeof item.message === 'string' ? item.message : ''
    });
  }
  return {
    generatedAt: raw.generatedAt,
    compileOk: raw.compile.ok,
    summary: { passed: cases.filter((item) => item.passed).length, total: required.length },
    cases
  };
}

function deriveTests(report) {
  return Object.fromEntries(report.cases.map((item) => [
    item.id, {
      status: item.passed ? TEST_STATUS.passed : TEST_STATUS.failed,
      evidence: report.runId
    }
  ]));
}

function experimentStatus(tests, total) {
  const values = Object.values(tests);
  if (!values.length) return '未开始';
  return values.length === total && values.every((item) => item.status === TEST_STATUS.passed)
    ? '已完成' : '进行中';
}

function reportSignature(report) {
  return JSON.stringify([
    report.generatedAt, report.compileOk,
    report.cases.map(({ id, status, actual }) => [id, status, actual])
  ]);
}

function createSummary({ reports, appliedRun, issue }) {
  const applied = reports.find((report) => report.runId === appliedRun);
  const before = reports.find((report) => report.cases.some((item) =>
    item.id === 'decimal' && item.status === 'output-mismatch' && item.actual));
  const decimal = applied?.cases.find((item) => item.id === 'decimal');
  const original = before?.cases.find((item) => item.id === 'decimal');
  const items = [];
  if (decimal && (original || decimal.passed)) {
    const evidence = [];
    if (original) evidence.push({ runId: before.runId, caseId: 'decimal', label: '查看原失败结果' });
    if (!original || before.runId !== applied.runId) {
      evidence.push({ runId: applied.runId, caseId: 'decimal', label: '查看本次验收结果' });
    }
    items.push({
      id: 'decimal',
      title: '平均分如何保留小数',
      detail: 'Java 的两个整数相除会截掉小数。先将操作数转为浮点数，再按题目要求显示精度。',
      comparison: original && decimal.passed ? '输入 ' + original.input + ' 的修复前后输出可从证据链接核对。' : '',
      evidence,
      exercise: decimal.passed ? '输入 60 和 97 时，平均分是多少？解释原写法错在哪里，以及你会怎么改。' : ''
    });
  }
  if (issue?.symptom) {
    items.push({
      id: 'debug', title: '用原输入确认修复',
      detail: issue.checks || issue.symptom,
      evidence: [{ label: '查看排错记录' }]
    });
  }
  return items;
}

function assessDecimal(answer, explanation) {
  const value = String(answer).trim();
  return /^[0-9]+(?:\.[0-9]+)?$/.test(value) && Number(value) === 78.5 &&
    /整数|\bint\b/i.test(explanation) && /小数|截断/.test(explanation) &&
    /浮点|double|1\.0/i.test(explanation);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizeReport, deriveTests, experimentStatus, reportSignature, createSummary, assessDecimal };
}
