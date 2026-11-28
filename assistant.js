'use strict';

const evidenceKey = 'lab-evidence-workbench.v2';
const blankEvidence = () => ({
  reports: [], tests: {}, appliedRun: null, issue: null,
  summary: null, reflection: { answer: '', explanation: '', note: '', verified: false }
});
const savedEvidence = { personal: blankEvidence(), demo: blankEvidence() };
let evidenceMode = 'personal';
let evidenceNotice = '';
try {
  const saved = JSON.parse(localStorage.getItem(evidenceKey) || 'null');
  if (saved) {
    for (const mode of Object.keys(savedEvidence)) {
      if (Array.isArray(saved[mode]?.reports) && saved[mode].tests && saved[mode].reflection) {
        savedEvidence[mode] = saved[mode];
      }
    }
    if (saved.mode === 'demo') evidenceMode = 'demo';
  }
} catch {
  evidenceNotice = '无法恢复浏览器中的验收记录。';
}

const record = () => savedEvidence[evidenceMode];
const statusOf = (state) => experimentStatus(state.tests, acceptanceCases.length);
const evidenceBasis = (state) => JSON.stringify([
  state.appliedRun, acceptanceCases.map((test) => state.tests[test.id]?.status), state.issue
]);

function saveEvidence(notice) {
  evidenceNotice = notice;
  try {
    localStorage.setItem(evidenceKey, JSON.stringify({ ...savedEvidence, mode: evidenceMode }));
  } catch {
    evidenceNotice += ' 浏览器未能保存，刷新后可能丢失本次改动。';
  }
  renderAssistant();
  element('evidence-notice').focus({ preventScroll: true });
}

function showEvidenceNotice(text) {
  evidenceNotice = text;
  const notice = element('evidence-notice');
  notice.textContent = text;
  notice.hidden = false;
  notice.focus();
}

function importEvidence(raw) {
  const report = normalizeReport(raw, acceptanceCases, judgeCase);
  if (!report) {
    showEvidenceNotice('报告无效。请导入对应本实验全部五个用例的 check-java.cjs 报告。');
    return;
  }
  const state = record();
  const signature = reportSignature(report);
  if (state.reports.some((previous) => reportSignature(previous) === signature)) {
    showEvidenceNotice('这份报告已经在运行记录中。请运行程序生成新的报告。');
    return;
  }
  report.runId = 'run-' + (state.reports.length + 1);
  state.reports.push(report);
  state.tests = deriveTests(report);
  state.appliedRun = report.runId;
  const failed = report.cases.find((item) => !item.passed);
  if (!state.issue && failed) {
    state.issue = { caseId: failed.id, status: '待定位', symptom: failed.name + '：' + failed.message, checks: '', cause: '' };
  } else if (state.issue) {
    const tracked = state.tests[state.issue.caseId];
    state.issue.status = tracked.status === TEST_STATUS.passed ? '已解决' : (state.issue.checks ? '排查中' : '待定位');
  }
  saveEvidence('已采用第 ' + state.reports.length + ' 次报告，验收状态已更新。');
}

function jumpEvidence(runId, caseId) {
  const target = element('evidence-' + runId + '-' + caseId);
  if (!target) return;
  const parent = target.closest('details');
  if (parent) parent.open = true;
  target.focus();
  target.classList.add('evidence-flash');
  setTimeout(() => target.classList.remove('evidence-flash'), 1400);
}

function block(title) {
  const box = make('section', 'assistant-block');
  box.append(make('h3', '', title));
  return box;
}

function evidenceField(label, value, multiline = false, limit = 1600) {
  const field = make('label', 'assistant-field', label);
  const input = make(multiline ? 'textarea' : 'input', 'assistant-input');
  if (multiline) input.rows = 3;
  input.value = value || '';
  input.maxLength = limit;
  field.append(input);
  return { field, input };
}

function sectionTestStates(state) {
  const box = block('必测项');
  const list = make('ul', 'assistant-tests');
  for (const test of acceptanceCases) {
    const row = make('li', 'assistant-test');
    const info = make('div');
    const current = state.tests[test.id];
    info.append(make('strong', '', test.name), make('p', 'command-help', '输入：' + (test.input || '（空）') + ' · 预期：' + test.expected));
    const status = make('span', 'assistant-badge', current?.status || TEST_STATUS.pending);
    status.dataset.state = current?.status === TEST_STATUS.passed ? 'success' : 'neutral';
    const controls = make('div', 'assistant-actions');
    if (current?.evidence) {
      const source = action('查看证据', 'study-button secondary', () => jumpEvidence(current.evidence, test.id));
      source.setAttribute('aria-label', '查看证据：' + test.name);
      controls.append(source);
    }
    if (current?.status === TEST_STATUS.passed) {
      const reopen = action('标记待复测', 'text-button', () => {
        current.status = TEST_STATUS.retest;
        if (state.issue?.caseId === test.id) state.issue.status = '待复测';
        saveEvidence(test.name + '已标记为待复测，旧结果仍可查看。');
      });
      reopen.setAttribute('aria-label', '标记待复测：' + test.name);
      controls.append(reopen);
    }
    row.append(info, status, controls);
    list.append(row);
  }
  box.append(list);
  return box;
}

function sectionReports(state) {
  const box = block('运行与复测记录');
  box.append(make('p', 'command-help', '运行 check-java.cjs 生成报告，再导入这里。每次导入都会更新必测项并保留旧报告。'));
  if (evidenceMode === 'demo') {
    const buttons = make('div', 'assistant-actions');
    buttons.append(
      action('载入失败示例', 'study-button secondary', () => importEvidence(sampleFailReport)),
      action('载入修复示例', 'study-button secondary', () => importEvidence(samplePassReport))
    );
    box.append(buttons);
  } else {
    const importLabel = make('label', 'assistant-field', '导入验收报告 JSON');
    const input = make('input', 'acceptance-file');
    input.type = 'file';
    input.accept = '.json,application/json';
    importLabel.append(input);
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = '';
      if (file.size > 200000) { showEvidenceNotice('报告超过 200 KB。请检查程序是否输出了过多内容。'); return; }
      try {
        const data = JSON.parse(await file.text());
        if (record() === state) importEvidence(data);
      }
      catch { showEvidenceNotice('无法读取报告。请选择 check-java.cjs 生成的 JSON 文件。'); }
    });
    box.append(importLabel);
  }
  if (!state.reports.length) box.append(make('p', 'command-help', '尚无运行记录。'));
  for (const report of [...state.reports].reverse()) {
    const card = make('details', 'document assistant-report');
    const sequence = report.runId.split('-')[1];
    card.append(make('summary', '', '运行 ' + sequence + ' · ' + report.summary.passed + ' / ' + report.summary.total + ' 通过' +
      (report.runId === state.appliedRun ? ' · 当前依据' : '')));
    const content = make('div', 'document-body');
    for (const item of report.cases) {
      const row = make('section', 'acceptance-row');
      row.id = 'evidence-' + report.runId + '-' + item.id;
      row.tabIndex = -1;
      row.dataset.state = item.passed ? 'success' : 'error';
      row.append(make('strong', '', item.name + ' · ' + resultLabels[item.status]));
      row.append(make('p', 'acceptance-line', '输入：' + (item.input || '（空）')));
      row.append(make('p', 'acceptance-line', '预期：' + item.expected));
      row.append(make('p', 'acceptance-line', '实际：' + (item.actual || '（无输出）')));
      if (item.message) row.append(make('p', 'acceptance-line', item.message));
      content.append(row);
    }
    card.append(content);
    box.append(card);
  }
  return box;
}

function sectionIssue(state) {
  const box = block('排错记录');
  box.id = 'workbench-issue';
  box.tabIndex = -1;
  const issue = state.issue;
  if (!issue) {
    box.append(make('p', 'command-help', '导入含失败用例的报告后，系统会创建一条问题记录。'));
    return box;
  }
  const caseName = acceptanceCases.find((item) => item.id === issue.caseId)?.name;
  box.append(make('p', 'command-help', '当前状态：' + issue.status));
  if (caseName) box.append(make('p', 'command-help', '关联必测项：' + caseName));
  const form = make('form', 'assistant-form');
  const symptom = evidenceField('观察到的现象', issue.symptom);
  const checks = evidenceField('排查尝试和复测操作', issue.checks, true);
  const cause = evidenceField('确认的原因和修复', issue.cause, true);
  const submit = make('button', 'study-button', '保存排错记录');
  submit.type = 'submit';
  form.append(symptom.field, checks.field, cause.field, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    issue.symptom = symptom.input.value.trim();
    issue.checks = checks.input.value.trim();
    issue.cause = cause.input.value.trim();
    if (issue.status === '待定位') issue.status = '排查中';
    saveEvidence('排错记录已保存。');
  });
  box.append(form);
  return box;
}

function sectionSummary(state) {
  const box = block('知识总结');
  const items = createSummary(state);
  const finished = statusOf(state) === '已完成';
  const basis = evidenceBasis(state);
  const generate = action(finished ? '生成知识总结' : '生成总结草稿', 'study-button', () => {
    if (state.summary?.basis !== basis) state.reflection.verified = false;
    state.summary = { basis, items };
    saveEvidence('已根据当前证据生成总结。');
  });
  generate.disabled = !items.length;
  box.append(generate);
  if (!state.summary) return box;

  const stale = state.summary.basis !== basis;
  if (stale) box.append(make('p', 'assistant-notice', '依据待更新。可重新生成总结，反思会保留。'));
  for (const item of state.summary.items || items) {
    const card = make('article', 'assistant-summary');
    const mastery = item.exercise && !stale && state.reflection.verified ? '已掌握' : (item.exercise ? '待自测' : '待巩固');
    card.append(make('h4', '', item.title + ' · ' + mastery), make('p', 'command-help', item.detail));
    if (item.comparison) card.append(make('p', 'command-help', item.comparison));
    const evidence = make('div', 'assistant-actions');
    for (const link of item.evidence) {
      evidence.append(action(link.label, 'text-button', () => {
        if (link.runId) jumpEvidence(link.runId, link.caseId);
        else element('workbench-issue').focus();
      }));
    }
    card.append(evidence);
    if (item.exercise) {
      const form = make('form', 'assistant-form');
      const answer = evidenceField('自测答案（平均分）', state.reflection.answer);
      const explanation = evidenceField('说明原写法为什么出错，以及怎么改', state.reflection.explanation, true);
      const note = evidenceField('个人反思', state.reflection.note, true);
      const submit = make('button', 'study-button secondary', '保存反思并检查自测');
      submit.type = 'submit';
      form.append(make('p', 'command-help', item.exercise), answer.field, explanation.field, note.field, submit);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        state.reflection = {
          answer: answer.input.value, explanation: explanation.input.value, note: note.input.value,
          verified: !stale && assessDecimal(answer.input.value, explanation.input.value)
        };
        saveEvidence(state.reflection.verified ? '自测通过，反思已保存。'
          : '反思已保存。请核对平均分，并说明整数除法怎样截断小数和如何改用浮点数。');
      });
      card.append(form);
    }
    box.append(card);
  }
  return box;
}

function renderAssistant() {
  const state = record();
  const head = make('section', 'assistant-head');
  const title = make('h1', 'lesson-title', '实验工作台');
  title.tabIndex = -1;
  head.append(title, make('h2', '', '学生成绩统计'));
  const passed = Object.values(state.tests).filter((item) => item.status === TEST_STATUS.passed).length;
  head.append(make('p', 'command-help', statusOf(state) + ' · 必测通过 ' + passed + ' / ' + acceptanceCases.length));
  head.append(action(evidenceMode === 'demo' ? '返回我的实验' : '体验示例数据', 'text-button', () => {
    evidenceMode = evidenceMode === 'demo' ? 'personal' : 'demo';
    saveEvidence(evidenceMode === 'demo' ? '正在使用演示记录。' : '已返回个人记录。');
  }));
  const notice = make('p', 'assistant-notice', evidenceNotice);
  notice.id = 'evidence-notice';
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  notice.hidden = !evidenceNotice;
  head.append(notice);
  const layout = make('div', 'assistant-grid');
  const history = make('div', 'assistant-column');
  const outcomes = make('div', 'assistant-column');
  history.append(sectionReports(state), sectionIssue(state));
  outcomes.append(sectionTestStates(state), sectionSummary(state));
  layout.append(history, outcomes);
  element('assistant-content').replaceChildren(head, layout);
}

function openWorkbench() {
  changeView('assistant');
  renderAssistant();
  element('assistant-content').querySelector('h1').focus();
}

element('assistant-tab').addEventListener('click', openWorkbench);
renderAssistant();

