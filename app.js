'use strict';

const element = (id) => document.getElementById(id);
const make = (tag, className, label) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s·？?，,。！!]/g, '');
}

const documents = materials.map((material) => ({
  ...material,
  sections: material.markdown.trim().split(/^##\s+/m).slice(1).map((block, index) => {
    const [heading, ...lines] = block.trim().split(/\r?\n/);
    return {
      heading,
      lines: lines.filter((line) => line.startsWith('- ')).map((line) => line.slice(2)),
      topics: [heading, ...(material.topics[index] ?? [])].map(normalize)
    };
  })
}));

const chineseDigits = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

function chineseToNumber(token) {
  if (/^\d+$/.test(token)) return Number(token);
  if (token === '十') return 10;
  if (token.startsWith('十')) return 10 + (chineseDigits[token[1]] ?? 0);
  if (token.endsWith('十')) return (chineseDigits[token[0]] ?? 0) * 10;
  if (token.length === 2 && chineseDigits[token[0]] && chineseDigits[token[1]]) {
    return chineseDigits[token[0]] * 10 + chineseDigits[token[1]];
  }
  return chineseDigits[token] ?? null;
}

function parseLabNumber(question) {
  const text = normalize(question);
  const num = '(\\d+|[一二三四五六七八九十]+)';
  let m = text.match(new RegExp('第' + num + '个?实验'));
  if (m) return chineseToNumber(m[1]);
  m = text.match(new RegExp('实验第?' + num + '(?![类进])'));
  if (m) return chineseToNumber(m[1]);
  return null;
}

function missingTopicHint(question) {
  const q = normalize(question);
  if (/截止|日期|几号|几点|何时|什么时候|deadline/.test(q)) return '截止日期、提交时间等信息';
  if (/哪里交|交到哪|提交平台|课程群|教师|老师|邮箱|教室|地点/.test(q)) return '提交平台、联系人等信息';
  if (/分数|评分|成绩|占比|权重/.test(q)) return '评分标准、分数占比等信息';
  if (/补交|迟交|逾期|延期/.test(q)) return '补交、逾期等政策信息';
  return '该问题相关的内容';
}

const TIME_TOPIC = ['截止', '日期', '时间', 'deadline', '几号', '几点', '何时'];

function isTimeQuestion(query) {
  return /截止|日期|几号|几点|何时|什么时候|deadline/.test(query);
}

function retrieve(question) {
  const query = normalize(question);
  const lab = parseLabNumber(question);
  const timeIntent = isTimeQuestion(query);
  const labDocs = lab == null ? null : documents.filter((d) => d.lab === lab);
  if (lab != null && labDocs.length === 0) {
    return { code: 'no-lab', lab, hits: [] };
  }
  const candidateDocs = lab == null ? documents : [...labDocs, ...documents.filter((d) => d.general)];
  const hits = candidateDocs.flatMap((doc) => doc.sections.map((section) => {
    const matched = section.topics.filter((topic) => topic && query.includes(topic) && (!timeIntent || TIME_TOPIC.some((tt) => topic.includes(tt))));
    const best = Math.max(0, ...matched.map((topic) => topic.length));
    const exactHeading = query.includes(normalize(section.heading)) ? 2 : 0;
    return { doc, section, score: best ? best + exactHeading + Math.min(matched.length, 3) - 1 : 0 };
  })).filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .filter(({ score }, index, ranked) => index === 0 || score >= ranked[0].score - 1);
  return { code: hits.length ? 'ok' : 'no-info', lab, hits };
}

function list(items) {
  const ul = make('ul');
  for (const line of items) ul.append(make('li', '', line));
  return ul;
}

function sourceDetails(hit) {
  const { doc, section } = hit;
  const detail = make('details', 'source');
  const summary = make('summary');
  summary.append(icon('file'), make('span', '', doc.title + ' / ' + section.heading), icon('chevron'));
  const body = make('div', 'source-body');
  body.append(list(section.lines));
  detail.append(summary, body);
  return detail;
}

function renderAnswer(question, result) {
  element('empty-state').hidden = true;
  const resultEl = element('result-content');
  resultEl.hidden = false;
  const answer = make('article', 'answer');
  const status = element('result-status');
  const { code, hits, lab } = result;

  if (code === 'no-lab') {
    answer.append(
      make('h2', '', '资料未覆盖实验 ' + lab),
      make('p', '', '你问的是：' + question),
      make('p', '', '示例资料只包含实验二，没有实验 ' + lab + ' 的指导书或提交清单。请以课程通知为准。')
    );
    resultEl.replaceChildren(answer);
    status.textContent = '资料未覆盖实验 ' + lab + '。';
    return;
  }

  if (code === 'no-info') {
    const hint = missingTopicHint(question);
    answer.append(
      make('h2', '', '资料未覆盖' + hint),
      make('p', '', '你问的是：' + question),
      make('p', '', '示例资料里没有找到' + hint + '。可以换一个关键词，或打开资料库查看覆盖的内容。课程日期、提交平台等信息请以课程通知为准。')
    );
    resultEl.replaceChildren(answer);
    status.textContent = '资料未覆盖' + hint + '。';
    return;
  }

  answer.append(make('h2', '', '资料中找到的答案'), make('p', '', '你问的是：' + question));
  answer.append(list(hits.flatMap(({ section }) => section.lines)));
  answer.append(make('h3', 'source-title', '引用来源'));
  const sources = make('div', 'source-list');
  for (const hit of hits) sources.append(sourceDetails(hit));
  answer.append(sources);
  resultEl.replaceChildren(answer);
  status.textContent = '找到 ' + hits.length + ' 个相关小节。';
}

function changeView(view) {
  const views = { learn: '学习实验', assistant: '实验工作台', ask: '课程资料助手', library: '资料库' };
  element('page-label').textContent = views[view];
  for (const key of Object.keys(views)) {
    const viewEl = element(key + '-view');
    if (viewEl) viewEl.hidden = view !== key;
    const button = element(key + '-tab');
    if (button) {
      if (view === key) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }
}

function renderLibrary() {
  for (const doc of documents) {
    const detail = make('details', 'document');
    const summary = make('summary');
    summary.append(icon('file'), make('strong', '', doc.title), make('span', 'document-type', doc.type), icon('chevron'));
    const body = make('div', 'document-body');
    for (const section of doc.sections) {
      const block = make('section', 'doc-section');
      block.append(make('h2', '', section.heading), list(section.lines));
      body.append(block);
    }
    detail.append(summary, body);
    element('library-docs').append(detail);

    const item = make('li');
    const button = make('button', 'doc-link');
    button.type = 'button';
    button.append(icon('file'), make('span', '', doc.title));
    button.addEventListener('click', () => {
      changeView('library');
      detail.open = true;
      summary.focus();
      detail.scrollIntoView({ block: 'nearest' });
    });
    item.append(button);
    element('sidebar-docs').append(item);
  }
}

const questionInput = element('question');
const form = element('question-form');
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const question = questionInput.value.trim();
  if (!question) {
    questionInput.setCustomValidity('请输入一个实验问题。');
    questionInput.reportValidity();
    return;
  }
  renderAnswer(question, retrieve(question));
  if (window.matchMedia('(max-width: 690px)').matches) {
    element('result-content').scrollIntoView({ block: 'nearest' });
  }
});
questionInput.addEventListener('input', () => questionInput.setCustomValidity(''));
for (const chip of document.querySelectorAll('.chip')) {
  chip.addEventListener('click', () => {
    questionInput.setCustomValidity('');
    questionInput.value = chip.textContent.trim();
    form.requestSubmit();
  });
}

element('ask-tab').addEventListener('click', () => changeView('ask'));
element('library-tab').addEventListener('click', () => changeView('library'));
renderLibrary();

function askFromLesson(question) {
  changeView('ask');
  questionInput.setCustomValidity('');
  questionInput.value = question;
  form.requestSubmit();
}

function runLinkedQuestion() {
  const question = new URLSearchParams(window.location.hash.slice(1)).get('q')?.trim();
  if (!question) return;
  askFromLesson(question);
}

window.addEventListener('hashchange', runLinkedQuestion);
runLinkedQuestion();
