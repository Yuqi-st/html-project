'use strict';

const progressKey = 'lab-learning.progress.v1';
const currentKey = 'lab-learning.current.v1';
const completed = new Set();
const predicted = new Map();
let currentLessonId = '';

try {
  const saved = JSON.parse(localStorage.getItem(progressKey) || '[]');
  if (Array.isArray(saved)) {
    for (const lesson of lessons) {
      lesson.steps.forEach((_, index) => {
        if (saved.includes(stepKey(lesson, index))) completed.add(stepKey(lesson, index));
      });
    }
  }
  currentLessonId = localStorage.getItem(currentKey) || '';
} catch {
  element('storage-message').hidden = false;
}

function stepKey(lesson, index) {
  return lesson.id + ':' + index;
}
function isComplete(lesson, index) {
  return completed.has(stepKey(lesson, index));
}
function countCompleted(lesson) {
  return lesson.steps.filter((_, index) => isComplete(lesson, index)).length;
}

function rememberProgress() {
  try {
    localStorage.setItem(progressKey, JSON.stringify([...completed]));
  } catch {
    element('storage-message').hidden = false;
  }
}
function rememberCurrent(id) {
  currentLessonId = id;
  try {
    if (id) localStorage.setItem(currentKey, id);
    else localStorage.removeItem(currentKey);
  } catch {
    element('storage-message').hidden = false;
  }
}

function action(label, style, handler) {
  const button = make('button', style, label);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function progressBar(done, total, label) {
  const progress = make('progress', 'study-progress');
  progress.max = total;
  progress.value = done;
  progress.setAttribute('aria-label', label);
  return progress;
}

function renderCourses() {
  const total = lessons.reduce((count, lesson) => count + lesson.steps.length, 0);
  element('overall-progress').textContent = '已完成 ' + completed.size + ' / ' + total + ' 步';
  const cards = lessons.map((lesson) => {
    const done = countCompleted(lesson);
    const article = make('article', 'course-card');
    const marker = make('span', 'course-icon');
    marker.append(icon(lesson.icon));
    article.append(marker, make('h3', '', lesson.title), make('p', '', lesson.summary));
    const buttonText = done === lesson.steps.length ? '回顾' : done ? '继续' : '开始';
    article.append(progressBar(done, lesson.steps.length, lesson.title + '进度'));
    const footer = make('div', 'course-card-footer');
    footer.append(make('span', '', done + ' / ' + lesson.steps.length + ' 步'),
      action(buttonText + '「' + lesson.title + '」', 'study-button', () => openLesson(lesson)));
    article.append(footer);
    return article;
  });
  element('course-cards').replaceChildren(...cards);
}

function openLesson(lesson) {
  const next = lesson.steps.findIndex((_, index) => !isComplete(lesson, index));
  rememberCurrent(lesson.id);
  element('course-overview').hidden = true;
  element('lesson-view').hidden = false;
  renderStep(lesson, Math.max(0, next));
}

function makeCode(text) {
  const pre = make('pre', 'study-code');
  pre.append(make('code', '', text));
  return pre;
}

function renderStep(lesson, index) {
  const step = lesson.steps[index];
  const layout = make('div', 'lesson-layout');
  const rail = make('aside', 'lesson-rail');
  const progress = progressBar(countCompleted(lesson), lesson.steps.length, lesson.title + '进度');
  const status = make('p', 'step-completion');
  const stepButtons = lesson.steps.map((item, position) => {
    const button = action('', 'step-button', () => renderStep(lesson, position));
    if (position === index) button.setAttribute('aria-current', 'step');
    return button;
  });
  const stepsList = make('nav', 'step-list');
  stepsList.setAttribute('aria-label', '实验步骤');
  stepsList.append(...stepButtons);
  rail.append(make('h2', '', '实验步骤'), progress, stepsList);

  function refreshProgress() {
    progress.value = countCompleted(lesson);
    stepButtons.forEach((button, position) => {
      button.textContent = (position + 1) + '. ' + lesson.steps[position].title +
        (isComplete(lesson, position) ? '（已完成）' : '');
    });
    status.textContent = isComplete(lesson, index) ? '本步已完成' : '完成本步自检或练习后记入进度';
  }

  function finishStep() {
    completed.add(stepKey(lesson, index));
    rememberProgress();
    refreshProgress();
    renderCourses();
  }

  const article = make('article', 'lesson-step');
  const title = make('h2', '', step.title);
  title.tabIndex = -1;
  article.append(title, make('p', 'step-goal', '目标：' + step.goal));
  article.append(make('p', 'step-expect', '预期结果：' + step.expect));
  article.append(make('h3', 'step-subtitle', '操作'), list(step.instructions));
  if (step.code) article.append(makeCode(step.code));
  if (step.project) {
    const details = make('details', 'reference-code');
    const summary = make('summary', '', '查看完整参考代码');
    const download = action('下载 GradeStats.java', 'study-button secondary', () => {
      const url = URL.createObjectURL(new Blob([gradeProgram + '\n'], { type: 'text/plain;charset=utf-8' }));
      const link = make('a');
      link.href = url;
      link.download = 'GradeStats.java';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    details.append(summary, makeCode(gradeProgram), download,
      make('p', 'command-help', '在文件所在目录运行 javac -encoding UTF-8 GradeStats.java，再运行 java GradeStats。'));
    article.append(details);
  }
  if (step.quiz) article.append(buildQuiz(step.quiz, finishStep));
  if (step.practice) article.append(buildPractice(finishStep, stepKey(lesson, index)));
  const footer = make('footer', 'lesson-footer');
  footer.append(status);
  if (step.sourceQuestion) {
    footer.append(action('查询相关资料', 'study-button secondary', () => askFromLesson(step.sourceQuestion)));
  }
  footer.append(index + 1 < lesson.steps.length
    ? action('下一步', 'study-button', () => renderStep(lesson, index + 1))
    : action('返回学习路径', 'study-button', showCourses));
  article.append(footer);
  layout.append(rail, article);
  element('lesson-content').replaceChildren(make('h1', 'lesson-title', lesson.title), layout);
  refreshProgress();
  title.focus();
}

function buildQuiz(quiz, finishStep) {
  const form = make('form', 'study-form');
  const fields = make('fieldset');
  fields.append(make('legend', '', '自检 · ' + quiz.question));
  quiz.options.forEach((label, index) => {
    const choice = make('label', 'quiz-choice');
    const input = make('input');
    input.type = 'radio';
    input.name = 'answer';
    input.value = index;
    input.required = true;
    choice.append(input, make('span', '', label));
    fields.append(choice);
  });
  const submit = make('button', 'study-button secondary', '检查答案');
  submit.type = 'submit';
  const feedback = make('p', 'study-feedback');
  feedback.setAttribute('role', 'status');
  form.append(fields, submit, feedback);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const picked = new FormData(form).get('answer');
    if (picked == null) {
      feedback.dataset.state = 'error';
      feedback.textContent = '请先选择一个答案。';
      return;
    }
    const correct = Number(picked) === quiz.answer;
    feedback.dataset.state = correct ? 'success' : 'error';
    feedback.textContent = (correct ? '答对了。' : '答错了，原因：') + quiz.explanation;
    if (correct) finishStep();
  });
  return form;
}

function inputField(labelText, id, placeholder) {
  const wrap = make('label', 'predict-field');
  wrap.htmlFor = id;
  wrap.append(make('span', '', labelText));
  const input = make('input', 'practice-input');
  input.id = id;
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  if (placeholder) input.placeholder = placeholder;
  wrap.append(input);
  return { wrap, input };
}

function buildPractice(finishStep, key) {
  const wrapper = make('section', 'practice-mode');
  const verified = predicted.get(key) || new Set();
  predicted.set(key, verified);

  const cases = [
    { label: '普通样例', value: '80 90 100' },
    { label: '边界样例', value: '0 100' },
    { label: '空输入', value: '' }
  ];
  let current = cases[0];

  // ---- 先预测，再验证 ----
  const block = make('div', 'predict-block');
  block.append(make('h3', 'step-subtitle', '先预测，再验证'));
  block.append(make('p', 'command-help', '选择一个样例，先填写预期的人数、平均分和最高分，再点「验证预测」。验证前不会显示实际结果。'));

  const tabs = make('div', 'predict-tabs');
  const tabButtons = cases.map((sample) => action(sample.label, 'predict-tab', () => selectSample(sample)));
  tabs.append(...tabButtons);

  const fields = make('div', 'predict-fields');
  const countField = inputField('预期人数', 'predict-count', '例如 3');
  const avgField = inputField('预期平均分', 'predict-average', '例如 90 或 90.00');
  const maxField = inputField('预期最高分', 'predict-max', '例如 100');
  fields.append(countField.wrap, avgField.wrap, maxField.wrap);

  const verifyBtn = make('button', 'study-button', '验证预测');
  verifyBtn.type = 'button';

  const compare = make('div', 'predict-compare');
  compare.setAttribute('role', 'status');
  compare.hidden = true;

  const currentLabel = make('p', 'command-help');
  const progress = make('p', 'study-feedback');
  progress.setAttribute('role', 'status');

  block.append(tabs, currentLabel, fields, verifyBtn, compare, progress);

  function conditionsText() {
    return '已验证正确 ' + verified.size + ' / ' + cases.length + ' 个样例' +
      (verified.size === cases.length ? '，本步已完成。' : '。三个样例都验证正确才会记入进度。');
  }

  function refreshTabs() {
    tabButtons.forEach((button, position) => {
      if (cases[position] === current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
    const note = verified.has(current.label) ? '（已验证正确）' : '';
    currentLabel.textContent = '当前样例：' + current.label + '，输入 ' + (current.value || '空') + '。' + note;
    progress.textContent = conditionsText();
  }

  function selectSample(sample) {
    current = sample;
    countField.input.value = '';
    avgField.input.value = '';
    maxField.input.value = '';
    compare.hidden = true;
    compare.replaceChildren();
    progress.dataset.state = '';
    refreshTabs();
  }

  function verify() {
    if (!countField.input.value.trim()) {
      progress.dataset.state = 'error';
      progress.textContent = '请先填写预期人数。';
      return;
    }
    const actual = analyzeScores(current.value);
    const result = comparePrediction(
      { count: countField.input.value, average: avgField.input.value, max: maxField.input.value },
      actual
    );
    compare.hidden = false;
    compare.replaceChildren(...result.items.map((item) => {
      const row = make('div', 'predict-row');
      row.dataset.state = item.ok ? 'success' : 'error';
      row.append(make('span', 'predict-row-label', item.label));
      row.append(make('span', 'predict-row-values', '预期 ' + (item.expected || '（空）') + ' · 实际 ' + item.actualText + (item.ok ? ' ✓' : ' ✗')));
      if (!item.ok && item.hint) row.append(make('span', 'predict-row-hint', item.hint));
      return row;
    }));
    if (result.ok) {
      verified.add(current.label);
      progress.dataset.state = 'success';
      progress.textContent = '预测正确：' + current.label + ' 已通过。' + conditionsText();
      if (verified.size === cases.length) finishStep();
    } else {
      const wrong = result.items.filter((item) => !item.ok).length;
      progress.dataset.state = 'error';
      progress.textContent = '还有 ' + wrong + ' 项不一致，请按提示修改后重新点「验证预测」。';
    }
  }
  verifyBtn.addEventListener('click', verify);

  // ---- 自由试算（保留，不改变完成条件）----
  const freeForm = make('form', 'study-form practice-free');
  freeForm.append(make('h3', 'step-subtitle', '自由试算'));
  const input = make('input', 'practice-input');
  input.id = 'practice-scores';
  input.placeholder = '例如 80, 90, 100';
  input.maxLength = 4096;
  const label = make('label', '', '输入要统计的成绩');
  label.htmlFor = input.id;
  const presets = make('div', 'practice-presets');
  presets.append(...cases.map((sample) => action('填入' + sample.label, 'study-button secondary', () => {
    input.value = sample.value;
    input.focus();
  })));
  const freeSubmit = make('button', 'study-button', '试算');
  freeSubmit.type = 'submit';
  const inputRow = make('div', 'practice-row');
  inputRow.append(input, freeSubmit);
  const freeResult = make('p', 'study-feedback');
  freeResult.setAttribute('role', 'status');
  freeForm.append(label, inputRow, presets, make('p', 'command-help', '自由试算随时可用，用于探索不同输入；它不会改变本步的完成条件。'), freeResult);
  freeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const stats = analyzeScores(input.value);
    if (!stats.ok) {
      freeResult.dataset.state = 'error';
      freeResult.textContent = stats.error;
      return;
    }
    freeResult.dataset.state = 'success';
    freeResult.textContent = stats.empty
      ? '没有成绩可统计（人数 0）。'
      : '人数 ' + stats.count + ' · 平均分 ' + stats.average.toFixed(2) + ' · 最高分 ' + stats.max;
  });

  wrapper.append(block);
  wrapper.append(buildAcceptance());
  wrapper.append(freeForm);
  refreshTabs();
  return wrapper;
}

function buildAcceptance() {
  const box = make('section', 'acceptance');
  box.append(action('打开实验工作台', 'study-button secondary', openWorkbench));
  box.append(make('h3', 'step-subtitle', 'Java 实验验收台'));
  box.append(make('p', 'command-help', '用本机 JDK 实际运行你的 GradeStats.java，再把报告导入这里查看。离线打开网页不需要 JDK，只有运行验收脚本时需要 Node.js 和 JDK。'));

  const format = make('div', 'acceptance-format');
  format.append(make('h4', '', '输入输出格式约定'));
  format.append(makeCode('输入：一行整数成绩，用空格或逗号分隔，范围 0～100。\n\n有成绩时输出：\n人数：3\n平均分：90.00\n最高分：100\n\n空输入：没有成绩可统计。\n非法输入：请输入 0 到 100 的整数成绩。\n平均分保留两位小数。'));
  box.append(format);

  const runInfo = make('div', 'acceptance-run');
  runInfo.append(make('h4', '', '运行验收脚本'));
  runInfo.append(makeCode('node check-java.cjs "路径/GradeStats.java"'));
  runInfo.append(make('p', 'command-help', '脚本调用 javac 编译、java 运行，覆盖普通、边界、空输入、非法输入和小数平均分，生成 acceptance-report.json。'));
  box.append(runInfo);

  const casesList = make('ul', 'acceptance-cases');
  for (const testCase of acceptanceCases) {
    casesList.append(make('li', '', testCase.name + '：输入 ' + (testCase.input || '空') + '，预期 ' + testCase.expected));
  }
  box.append(casesList);

  const importRow = make('div', 'acceptance-import');
  const fileLabel = make('label', '', '导入 acceptance-report.json');
  const fileInput = make('input', 'acceptance-file');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileLabel.append(fileInput);
  importRow.append(fileLabel);
  box.append(importRow);

  const reportArea = make('div', 'acceptance-report');
  reportArea.setAttribute('role', 'status');
  box.append(reportArea);

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try { renderAcceptanceReport(reportArea, JSON.parse(String(reader.result || ''))); }
      catch (error) { reportArea.dataset.state = 'error'; reportArea.textContent = '报告解析失败，请选择 check-java.cjs 生成的 JSON。'; }
    };
    reader.onerror = () => { reportArea.dataset.state = 'error'; reportArea.textContent = '读取文件失败，请重试。'; };
    reader.readAsText(file, 'utf-8');
  });

  return box;
}

function renderAcceptanceReport(area, report) {
  const cases = Array.isArray(report && report.cases) ? report.cases : [];
  if (!cases.length) {
    area.dataset.state = 'error';
    area.replaceChildren(make('p', 'command-help', '报告里没有用例结果。'));
    return;
  }
  const labels = { passed: '通过', 'output-mismatch': '输出不符', timeout: '运行超时', 'compile-error': '编译错误', 'runtime-error': '运行失败' };
  const passed = report.summary ? report.summary.passed : cases.filter((item) => item.status === 'passed').length;
  const total = report.summary ? report.summary.total : cases.length;
  area.dataset.state = '';
  const head = make('div', 'acceptance-head');
  head.append(make('strong', '', '验收结果：' + passed + ' / ' + total + ' 通过'));
  if (report.compile && report.compile.ok === false) head.append(make('span', 'acceptance-compile', '编译失败'));
  const rows = cases.map((item) => {
    const row = make('div', 'acceptance-row');
    row.dataset.state = item.status === 'passed' ? 'success' : 'error';
    const top = make('div', 'acceptance-row-top');
    top.append(make('strong', '', item.name));
    const badge = make('span', 'acceptance-badge', labels[item.status] || item.status);
    badge.dataset.state = item.status === 'passed' ? 'success' : 'error';
    top.append(badge);
    row.append(top);
    row.append(make('p', 'acceptance-line', '输入：' + (item.input || '（空）')));
    row.append(make('p', 'acceptance-line', '预期：' + item.expected));
    row.append(make('p', 'acceptance-line', '实际：' + (item.actual || '（无输出）')));
    if (item.message) row.append(make('p', 'acceptance-line acceptance-message', item.message));
    return row;
  });
  area.replaceChildren(head, ...rows);
}

function showCourses() {
  rememberCurrent('');
  element('course-overview').hidden = false;
  element('lesson-view').hidden = true;
  renderCourses();
  element('learn-title').focus();
}

element('course-back').addEventListener('click', showCourses);
element('learn-tab').addEventListener('click', () => {
  changeView('learn');
  if (element('lesson-view') && !element('lesson-view').hidden) return;
  renderCourses();
});

renderCourses();
const resumeLesson = lessons.find((lesson) => lesson.id === currentLessonId);
if (resumeLesson) openLesson(resumeLesson);
