'use strict';

const byId = (id) => document.getElementById(id);
const view = byId('view');
const notice = byId('notice');
const sections = { steps: '实验步骤', sources: '资料原文', issues: '排错', checks: '验收', summary: '知识总结' };
const labels = { active: '进行中', done: '已做', deferred: '暂缓' };
const reportLabels = { passed: '通过', 'output-mismatch': '输出不符', 'compile-error': '编译错误',
  'runtime-error': '运行失败', timeout: '运行超时' };
let student = null;
let state = null;
let tab = 'steps';
let busy = false;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function panel(title) {
  const element = node('section', '', 'lab-panel');
  element.append(node('h2', title));
  return element;
}

function tell(text) {
  notice.textContent = text;
  notice.hidden = !text;
}

async function api(path, method = 'GET', body) {
  const init = { method };
  if (body instanceof FormData || body instanceof File) {
    init.body = body;
    if (body instanceof File) init.headers = { 'Content-Type': 'application/json' };
  } else if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await fetch('/api' + path, init);
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    const detail = result.detail;
    const error = new Error(typeof detail === 'string' ? detail : '请检查输入内容后重试。');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function handle(callback, fallback = '') {
  if (busy) return;
  busy = true;
  tell('');
  try {
    await callback();
  } catch (error) {
    tell(error.message || fallback || '无法完成操作，请重试。');
  } finally {
    busy = false;
  }
}

function button(text, callback, style = 'text-button') {
  const element = node('button', text, style);
  element.type = 'button';
  element.addEventListener('click', () => handle(callback));
  return element;
}

function field(label, name, { type = 'text', value = '', required = true, max = 1600 } = {}) {
  const wrapper = node('label', label);
  const input = node(type === 'textarea' ? 'textarea' : 'input', '', 'practice-input');
  if (type !== 'textarea') input.type = type;
  input.name = name;
  input.value = value;
  input.required = required;
  input.maxLength = max;
  wrapper.append(input);
  return { wrapper, input };
}

function formButton(form, label, callback) {
  const submit = node('button', label, 'study-button');
  submit.type = 'submit';
  form.append(submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    handle(() => callback(new FormData(form)));
  });
}

function introduction(title, note) {
  const hero = node('header', '', 'lab-intro');
  hero.append(node('h1', title), node('p', note));
  return hero;
}

function link(text, url) {
  const element = node('a', text, 'text-button');
  element.href = url;
  return element;
}

function labsPath() {
  return '/runs/' + state.run_id;
}

function writeState(next, message = '') {
  state = next;
  renderWorkbench();
  tell(message);
}

function saveState() {
  history.replaceState(null, '', '#run=' + state.run_id);
}

async function listLabs() {
  state = null;
  history.replaceState(null, '', location.pathname);
  const labs = await api('/labs');
  view.replaceChildren(introduction('实验列表', '已登录为 ' + student.username + '。选择实验后可以随时回来继续。'));
  for (const lab of labs) {
    const box = panel(lab.title);
    box.classList.add('lab-card');
    const body = node('div');
    body.append(box.firstElementChild, node('p', lab.course + ' · 资料 v' + lab.version),
      node('span', lab.status + ' · 必测 ' + lab.passed + ' / ' + lab.total, 'lab-state'));
    box.append(body, button(lab.run_id ? '继续实验' : '开始实验', async () => {
      const next = lab.run_id ? await api('/runs/' + lab.run_id) : await api('/labs/' + lab.id + '/start', 'POST');
      tab = 'steps';
      writeState(next);
      saveState();
    }, 'study-button'));
    view.append(box);
  }
}

function showAccount() {
  byId('sign-in').hidden = Boolean(student);
  byId('logout').hidden = !student;
  byId('labs-link').hidden = !student;
  if (!student) view.replaceChildren();
}

async function openCurrent() {
  student = await api('/me');
  showAccount();
  const run = new URLSearchParams(location.hash.slice(1)).get('run');
  if (run && /^\d+$/.test(run)) {
    try {
      writeState(await api('/runs/' + run));
      return;
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  await listLabs();
}

function renderWorkbench() {
  const navigation = node('nav', '', 'lab-tabs');
  navigation.setAttribute('aria-label', '实验工作台栏目');
  for (const [key, title] of Object.entries(sections)) {
    const item = button(title, () => { tab = key; renderWorkbench(); });
    if (key === tab) item.setAttribute('aria-current', 'page');
    navigation.append(item);
  }
  const current = {
    steps: renderSteps, sources: renderSources, issues: renderIssues,
    checks: renderChecks, summary: renderSummary
  }[tab]();
  view.replaceChildren(introduction(state.definition.title,
    state.status + ' · 必测 ' + state.passed + ' / ' + state.cases.length + ' · 资料 v' + state.definition.version),
    navigation, current);
}

function focusEvidence(id) {
  const element = byId(id);
  if (!element) return;
  let detail = element.closest('details');
  while (detail) {
    detail.open = true;
    detail = detail.parentElement.closest('details');
  }
  element.scrollIntoView({ block: 'start' });
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

function renderSteps() {
  const columns = node('div', '', 'lab-columns');
  const menu = panel('实验步骤');
  const steps = state.definition.steps;
  for (const [i, step] of steps.entries()) {
    const item = button((i + 1) + '. ' + step.title + ' · ' + (labels[state.steps[step.id]] || '未开始'),
      async () => writeState(await api(labsPath() + '/step', 'PUT', { step_id: step.id })), 'text-button lab-step');
    if (step.id === state.current_step) item.setAttribute('aria-current', 'step');
    menu.append(item);
  }
  const current = steps.find((item) => item.id === state.current_step);
  const body = panel(current.title);
  body.append(node('p', current.instruction), node('p', '自检：' + current.check));
  const actions = node('div', '', 'lab-actions');
  actions.append(button('标记已做', async () => writeState(await api(labsPath() + '/step', 'PUT',
    { step_id: current.id, status: 'done' }), '已记录步骤。'), 'study-button'),
  button('先跳过', async () => writeState(await api(labsPath() + '/step', 'PUT',
    { step_id: current.id, status: 'deferred' }), '步骤已暂缓，可随时继续。')),
  button('遇到问题', () => { tab = 'issues'; renderWorkbench(); }));
  const source = state.documents.find((item) => item.role === current.source);
  if (source) actions.append(button('核对本步资料', () => showSource(source.id)));
  body.append(actions, guidanceForm());
  columns.append(menu, body);
  return columns;
}

function guidanceForm(attachment = null) {
  const form = node('form', '', 'lab-form');
  form.append(node('h3', attachment ? '截图排错' : '询问实验助手'));
  const question = field('你的问题', 'question', {
    value: attachment ? '从截图找出报错，并给我一个下一步检查。' : '下一步做什么？', max: 500
  });
  form.append(question.wrapper);
  if (attachment) form.append(node('p', '提交后将此截图和必要的实验上下文发送给配置的模型。请先确认截图没有无关窗口或隐私。'));
  let useModel;
  if (!attachment && student.model_configured) {
    const wrapper = node('label', '使用模型分析本次问题', 'inline');
    useModel = node('input');
    useModel.type = 'checkbox';
    wrapper.prepend(useModel);
    form.append(wrapper);
  }
  const result = node('div', '', 'lab-summary');
  result.setAttribute('role', 'status');
  formButton(form, attachment ? '发送此截图给模型' : '获取下一步指导', async () => {
    const data = await api(labsPath() + '/guidance', 'POST', { question: question.input.value,
      use_model: Boolean(attachment || useModel?.checked), attachment_id: attachment?.id || null });
    const actions = node('div', '', 'lab-actions');
    for (const item of data.citations) actions.append(button(item.name + ' · ' + item.location,
      () => showSource(item.document_id, item.section)));
    result.replaceChildren(node('p', data.answer, 'lab-advice'), actions);
    if (data.notice) result.append(node('p', data.notice));
  });
  form.append(result);
  return form;
}

function showSource(id, section) {
  tab = 'sources';
  renderWorkbench();
  focusEvidence(section === undefined ? 'source-' + id : 'source-' + id + '-' + section);
}

function renderSources() {
  const box = panel('资料与原文');
  for (const doc of state.documents) {
    const block = node('details', '', 'lab-anchor');
    block.id = 'source-' + doc.id;
    const parts = node('div');
    parts.append(link('下载原始资料', '/api' + labsPath() + '/documents/' + doc.id));
    doc.sections.forEach((part, index) => {
      const entry = node('details', '', 'lab-anchor');
      entry.id = block.id + '-' + index;
      const body = node('div');
      body.append(node('pre', part.text || '此页需要维护者人工核对。'));
      entry.append(node('summary', part.location), body);
      parts.append(entry);
    });
    block.append(node('summary', doc.name), parts);
    box.append(block);
  }
  return box;
}

function renderIssues() {
  const box = panel('记录排错过程');
  const create = node('form', '', 'lab-form');
  const symptom = field('观察到的现象或报错', 'symptom', { type: 'textarea', max: 1800 });
  const caseLabel = node('label', '关联必测项');
  const selected = node('select');
  const generic = node('option', '暂不关联');
  generic.value = '';
  selected.append(generic);
  for (const item of state.cases) {
    const option = node('option', item.name);
    option.value = item.id;
    selected.append(option);
  }
  selected.value = state.cases.find((item) => item.state === '未通过')?.id || '';
  caseLabel.append(selected);
  create.append(symptom.wrapper, caseLabel);
  formButton(create, '记录问题', async () => writeState(await api(labsPath() + '/issues', 'POST',
    { symptom: symptom.input.value, step_id: state.current_step, case_id: selected.value || null })));
  box.append(create);
  for (const issue of state.issues) box.append(issueCard(issue));
  return box;
}

function issueCard(issue) {
  const card = node('article', '', 'lab-item lab-anchor');
  card.id = 'issue-' + issue.id;
  card.append(node('h3', issue.status + ' · ' + issue.symptom));
  for (const record of issue.history) {
    card.append(node('p', [record.action, record.observation].filter(Boolean).join(' · ')));
    if (record.report_id) card.append(button('查看对应复测报告', () => showReport(record.report_id)));
  }
  for (const attachment of issue.attachments) {
    card.append(link('下载截图：' + attachment.name, '/api/attachments/' + attachment.id));
    if (student.model_configured) card.append(guidanceForm(attachment));
  }
  if (issue.status === '已解决') return card;
  const attempt = node('form', '', 'lab-form');
  const action = field('做了什么检查或改动', 'action');
  const result = field('观察结果或修复原因', 'observation', { type: 'textarea', max: 4000 });
  const retestLabel = node('label', '改动已完成，等待复测', 'inline');
  const retest = node('input');
  retest.type = 'checkbox';
  retestLabel.prepend(retest);
  attempt.append(action.wrapper, result.wrapper, retestLabel);
  formButton(attempt, '追加排查记录', async () => writeState(await api('/issues/' + issue.id + '/attempts', 'POST',
    { action: action.input.value, observation: result.input.value, retest: retest.checked })));
  const upload = node('form', '', 'lab-form');
  const screenshot = field('上传截图', 'file', { type: 'file' });
  screenshot.input.accept = 'image/png,image/jpeg,image/webp';
  upload.append(screenshot.wrapper);
  formButton(upload, '保存截图', async (data) => writeState(await api('/issues/' + issue.id + '/attachments', 'POST', data), '截图已保存。'));
  card.append(attempt, upload);
  return card;
}

function showReport(id) {
  tab = 'checks';
  renderWorkbench();
  focusEvidence('report-' + id);
}

function renderChecks() {
  const box = panel('必测项与运行报告');
  const form = node('form', '', 'lab-form');
  const file = field('导入 Java 验收报告 JSON', 'report', { type: 'file' });
  file.input.accept = '.json,application/json';
  form.append(file.wrapper);
  formButton(form, '导入报告', async () => {
    const next = await api(labsPath() + '/reports', 'POST', file.input.files[0]);
    writeState(next, next.duplicate ? '这份报告已存在。' : '已记录运行并更新必测状态。');
  });
  box.append(form);
  for (const test of state.cases) {
    const row = node('div', '', 'lab-item');
    row.append(node('strong', test.name + ' · ' + test.state));
    row.append(node('p', '输入：' + (test.input || '空输入') + '。预期：' + test.expected));
    const actions = node('div', '', 'lab-actions');
    if (test.report_id) actions.append(button('查看 ' + test.name + ' 的证据', () => showReport(test.report_id)));
    if (test.state === '已通过') actions.append(button('标记 ' + test.name + ' 待复测', async () =>
      writeState(await api(labsPath() + '/cases/' + test.id + '/retest', 'POST'), '已标为待复测。')));
    row.append(actions);
    box.append(row);
  }
  for (const report of state.reports) {
    const history = node('details', '', 'lab-anchor');
    history.id = 'report-' + report.id;
    const body = node('div');
    for (const item of report.result.cases) {
      const caseResult = node('div', '', 'lab-item');
      caseResult.append(node('strong', item.name + ' · ' + reportLabels[item.status]),
        node('p', '输入：' + (item.input || '空输入') + ' · 预期：' + item.expected),
        node('pre', item.actual || '没有可用输出。'));
      body.append(caseResult);
    }
    const count = report.result.cases.filter((item) => item.status === 'passed').length;
    history.append(node('summary', '报告 #' + report.id + ' · ' + count + '/' + state.cases.length + ' 通过'), body);
    box.append(history);
  }
  return box;
}

function renderSummary() {
  const box = panel('知识总结');
  const body = node('div');
  const render = (item) => {
    body.replaceChildren(node('h3', item.kind + ' · ' + item.topic),
      node('p', item.description),
      node('p', item.mastery + (item.outdated ? ' · 依据待更新，请重新核对当前结果。' : '')));
    const links = node('div', '', 'lab-actions');
    item.report_ids.forEach((id) => links.append(button('查看报告 #' + id, () => showReport(id))));
    item.issue_ids.forEach((id) => links.append(button('查看排错记录 #' + id, () => {
      tab = 'issues';
      renderWorkbench();
      focusEvidence('issue-' + id);
    })));
    const form = node('form', '', 'lab-form');
    const fields = [
      field('自测答案', 'answer', { value: item.reflection.answer, max: 30 }),
      field('解释原因和改法', 'explanation', { value: item.reflection.explanation, type: 'textarea', max: 1000 }),
      field('个人反思', 'note', { value: item.reflection.note, type: 'textarea', max: 2000, required: false })
    ];
    form.append(node('p', item.self_test), ...fields.map((f) => f.wrapper));
    formButton(form, '保存自测与反思', async (data) => {
      render(await api(labsPath() + '/reflection', 'PUT', Object.fromEntries(data)));
      tell('已保存自测与反思。');
    });
    body.append(links, form);
  };
  box.append(button('生成知识总结', async () => render(await api(labsPath() + '/summary')), 'study-button'), body);
  return box;
}

byId('auth').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const action = event.submitter?.value || 'login';
  handle(async () => {
    const data = Object.fromEntries(new FormData(form));
    await api('/' + action, 'POST', data);
    form.reset();
    await openCurrent();
  });
});
byId('labs-link').addEventListener('click', () => handle(listLabs));
byId('logout').addEventListener('click', () => handle(async () => {
  await api('/logout', 'POST');
  student = null;
  history.replaceState(null, '', location.pathname);
  showAccount();
}));
handle(async () => {
  try {
    await openCurrent();
  } catch (error) {
    if (error.status === 401) showAccount();
    else throw error;
  }
});

