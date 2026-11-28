import { useEffect, useState } from 'react';
import type { FormEvent, FormEventHandler, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../styles.css';
import './workbench.css';

type Tab = 'steps' | 'sources' | 'issues' | 'checks' | 'summary';
type Student = { username: string; models: { id: string; model: string }[]; default_model: string | null; local_ocr: boolean };
type Lab = { id: number; title: string; course: string; version: number; run_id: number | null; status: string; passed: number; total: number };
type Step = { id: string; title: string; instruction: string; check: string; source: string };
type Source = { id: number; name: string; role: string; sections: { location: string; text: string; needs_review?: boolean }[] };
type Citation = { document_id: number; section: number; name: string; location: string };
type Screenshot = { id: number; name: string; case_id?: string | null; analysis?: Record<string, string | boolean | number> };
type Issue = { id: number; case_id?: string; step_id: string; symptom: string; status: string; attachments: Screenshot[];
  history: { at: number; action?: string; cause?: string; observation: string; log?: string; report_id?: number }[] };
type Rule = { id: string; name: string; input: string; expected: string; state: string; report_id?: number; evidence?: string[]; decision: string };
type Report = { id: number; result: { cases: { id: string; name: string; input: string | null; expected: string; actual: string; status: string; reason?: string }[];
  evidence?: { attachment_id?: number; command?: string; issue_id?: number } } };
type Run = { run_id: number; status: string; passed: number; current_step: string; steps: Record<string, string>;
  definition: { title: string; version: number; goal?: string; steps: Step[]; accepted_evidence?: string[] };
  cases: Rule[]; documents: Source[]; issues: Issue[]; reports: Report[]; evidence_images: Screenshot[]; duplicate?: boolean };
type Advice = { answer: string; citations: Citation[]; notice?: string; facts?: Screenshot['analysis']; tools?: { name: string; result: unknown }[] };
type Topic = { id: string; topic: string; description: string; experience: string; self_test: string; mastery: string; outdated: boolean;
  report_ids: number[]; issue_ids: number[]; step_ids?: string[]; citations: Citation[]; reflection: { answer?: string; explanation?: string; note?: string }; };
type Summary = { kind: string; topics: Topic[]; pending: string[]; coverage_gaps: string[]; notice?: string; model_note?: string };
const tabs: Record<Tab, string> = { steps: '实验步骤', sources: '资料原文', issues: '排错', checks: '验收', summary: '知识总结' };
const stepLabels: Record<string, string> = { active: '进行中', deferred: '暂缓', done: '已做' };
const reportLabels: Record<string, string> = { passed: '通过', insufficient: '待补证据', 'output-mismatch': '输出不符',
  'compile-error': '编译错误', 'runtime-error': '运行失败', timeout: '运行超时' };
const evidenceNames: Record<string, string> = { report: 'Java 报告', log: '终端日志', image: '截图', observation: '操作观察' };
const factNames: Record<string, string> = { command: '命令', error_text: '报错', code_location: '代码位置', visible_input: '可见输入', visible_output: '可见输出', transcript: '本地识别原文' };

class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api<T>(path: string, method = 'GET', body?: File | FormData | object): Promise<T> {
  const options: RequestInit = { method };
  if (body instanceof File || body instanceof FormData) options.body = body;
  else if (body) {
    options.body = JSON.stringify(body);
    options.headers = { 'Content-Type': 'application/json' };
  }
  const response = await fetch('/api' + path, options);
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(typeof result.detail === 'string' ? result.detail : '操作失败，请检查输入或重试。', response.status);
  return result as T;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="lab-panel"><h2>{title}</h2>{children}</section>;
}
function Button({ children, onClick, primary = false }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return <button type="button" className={primary ? 'study-button' : 'text-button'} onClick={onClick}>{children}</button>;
}
function Submit({ children, value }: { children: ReactNode; value?: string }) {
  return <button type="submit" value={value} className="study-button">{children}</button>;
}
function Field({ label, name, area = false, value = '', required = false, limit = 1800 }:
  { label: string; name: string; area?: boolean; value?: string; required?: boolean; limit?: number }) {
  const props = { className: 'practice-input', name, defaultValue: value, required, maxLength: limit };
  return <label>{label}{area ? <textarea {...props} /> : <input {...props} />}</label>;
}
function Facts({ facts }: { facts?: Screenshot['analysis'] }) {
  if (!facts) return null;
  return <dl className="lab-facts">{facts.unclear && <div><dt>识别状态</dt><dd>部分内容看不清，请核对原图</dd></div>}
    {Object.entries(factNames).filter(([key]) => facts[key]).map(([key, label]) =>
      <div key={key}><dt>{label}</dt><dd>{facts[key]}</dd></div>)}</dl>;
}
function useTask() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const perform = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setNotice('');
    try { await task(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '操作失败，请重试。'); }
    finally { setBusy(false); }
  };
  return { busy, notice, setNotice, perform };
}

type WorkbenchProps = { run: Run; path: string; student: Student; save: (value: Run) => void;
  perform: (fn: () => Promise<void>) => void; jump: (tab: Tab, id?: string) => void };
const form = (handler: (data: FormData) => void): FormEventHandler<HTMLFormElement> => (event) => {
  event.preventDefault();
  handler(new FormData(event.currentTarget));
};
const values = (data: FormData) => Object.fromEntries(data);

function Guidance({ path, student, perform, jump, issue, image, onFacts }: WorkbenchProps & {
  issue?: Issue; image?: Screenshot; onFacts?: (facts: NonNullable<Screenshot['analysis']>) => void;
}) {
  const [answer, setAnswer] = useState<Advice>();
  const [modelId, setModelId] = useState('');
  return <form className="lab-form" onSubmit={form(data => perform(async () => {
    const model = String(data.get('model') || '');
    const next = await api<Advice>(path + '/guidance', 'POST', { question: data.get('question'), use_model: Boolean(model),
      model_id: model || null, issue_id: issue?.id, attachment_id: image?.id });
    setAnswer(next);
    if (next.facts) onFacts?.(next.facts);
  }))}>
    <h3>{image ? '截图排错' : issue ? '继续排查' : '询问实验助手'}</h3>
    <Field label="你的问题" name="question" value={image ? '指出截图中的关键报错和下一项检查。' :
      issue ? '根据已记录的报错和排查步骤，下一项检查是什么？' : '下一步做什么？'} limit={500} required />
    {!!student.models.length && <label>分析方式<select name="model" value={modelId}
      onChange={event => setModelId(event.target.value)} required={Boolean(image && !student.local_ocr)}>
      <option value="">{image ? student.local_ocr ? '本地 OCR' : '选择模型' : '本地资料指导'}</option>
      {student.models.map(model => <option key={model.id} value={model.id}>{model.model}</option>)}</select></label>}
    {image && modelId && <p>提交后，所选模型会收到这张截图和必要的课程上下文。请先裁掉无关窗口和敏感信息。</p>}
    <Submit>{image ? modelId ? '发送此截图给模型' : '在本机识别截图' : issue ? '获取排错建议' : '获取下一步指导'}</Submit>
    {answer && <div className="lab-summary" role="status"><p>{answer.answer}</p>{answer.notice && <p>{answer.notice}</p>}
      <Facts facts={answer.facts} />
      <div className="lab-actions">{answer.citations.map(item => <Button key={item.document_id + '-' + item.section}
        onClick={() => jump('sources', 'source-' + item.document_id + '-' + item.section)}>{item.name} · {item.location}</Button>)}</div>
      {!!answer.tools?.length && <details><summary>查看本轮查询记录</summary><div>
        {answer.tools.map((tool, index) => <div key={index}><strong>{tool.name}</strong><pre>{JSON.stringify(tool.result, null, 2)}</pre></div>)}
      </div></details>}
    </div>}
  </form>;
}

function Steps(props: WorkbenchProps) {
  const { run, perform, save, path, jump } = props;
  const step = run.definition.steps.find(item => item.id === run.current_step) ?? run.definition.steps[0];
  const source = run.documents.find(item => item.role === step.source);
  const progress = (step_id: string, status?: string) => perform(async () =>
    save(await api<Run>(path + '/step', 'PUT', { step_id, status })));
  return <div className="lab-columns"><Panel title="实验步骤">
    {run.definition.steps.map((item, index) => <button key={item.id} id={'step-' + item.id} type="button"
      className="text-button lab-step" aria-current={step.id === item.id ? 'step' : undefined}
      onClick={() => progress(item.id)}>{index + 1}. {item.title} · {stepLabels[run.steps[item.id]] ?? '未开始'}</button>)}
  </Panel><Panel title={step.title}><p>{step.instruction}</p><p>自检 · {step.check}</p>
    <div className="lab-actions"><Button primary onClick={() => progress(step.id, 'done')}>标记已做</Button>
      <Button onClick={() => progress(step.id, 'deferred')}>先跳过</Button><Button onClick={() => jump('issues')}>遇到问题</Button>
      {source && <Button onClick={() => jump('sources', 'source-' + source.id)}>核对本步资料</Button>}</div>
    <Guidance key={step.id} {...props} /></Panel></div>;
}

function Sources({ run, path }: WorkbenchProps) {
  return <Panel title="资料与原文">{run.documents.map(doc => <details key={doc.id} id={'source-' + doc.id} className="lab-anchor">
    <summary>{doc.name}</summary><div><a className="text-button" href={'/api' + path + '/documents/' + doc.id}>下载原始资料</a>
      {doc.sections.map((part, index) => <details key={index} id={'source-' + doc.id + '-' + index} className="lab-anchor">
        <summary>{part.location}{part.needs_review ? ' · 待核对' : ''}</summary><div><pre>{part.text || '请打开原文核对本页。'}</pre></div>
      </details>)}</div></details>)}</Panel>;
}

function Issues(props: WorkbenchProps) {
  const { run, path, student, perform, save, jump } = props;
  return <Panel title="记录排错过程">
    <form className="lab-form" key={'create-' + run.issues.length} onSubmit={form(data => perform(async () =>
      save(await api<Run>(path + '/issues', 'POST', { ...values(data), case_id: data.get('case_id') || null, step_id: run.current_step }))))}>
      <Field label="观察到的现象或报错" name="symptom" area required />
      <Field label="粘贴原始日志或代码片段（可选）" name="log" area limit={12000} />
      <label>关联必测项<select name="case_id" defaultValue={run.cases.find(item => item.state === '未通过')?.id || ''}>
        <option value="">暂不关联</option>{run.cases.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <Submit>记录问题</Submit>
    </form>
    {run.issues.map(issue => {
      const issuePath = '/issues/' + issue.id;
      return <article key={issue.id} id={'issue-' + issue.id} className="lab-item lab-anchor">
        <h3>{issue.status} · {issue.symptom}</h3>
        {issue.history.map((item, i) => <div key={i}><p>{[item.action, item.observation, item.cause].filter(Boolean).join(' · ')}</p>
          {item.log && <pre>{item.log}</pre>}
          {item.report_id && <Button onClick={() => jump('checks', 'report-' + item.report_id)}>查看对应复测证据</Button>}</div>)}
        {issue.attachments.map(image => <div key={image.id} className="lab-item"><a className="text-button"
          href={'/api/attachments/' + image.id}>下载截图 · {image.name}</a><Facts facts={image.analysis} />
          {(student.local_ocr || !!student.models.length) && <details><summary>分析截图</summary><div><Guidance {...props} issue={issue} image={image} /></div></details>}</div>)}
        {issue.status !== '已解决' && <Button onClick={() => perform(async () => save(await api<Run>(
          issuePath + '/pause', 'PUT', { paused: issue.status !== '暂缓' })))}>{issue.status === '暂缓' ? '继续排查' : '暂缓排错'}</Button>}
        {!['已解决', '暂缓'].includes(issue.status) && <>
          <Guidance {...props} issue={issue} />
          <form key={'tries-' + issue.history.length} className="lab-form" onSubmit={form(data => perform(async () =>
            save(await api<Run>(issuePath + '/attempts', 'POST', { action: data.get('action'), observation: data.get('observation'),
              cause: data.get('cause'), retest: data.has('retest') }))))}>
            <Field label="做了什么检查或改动" name="action" required />
            <Field label="观察结果或修复原因" name="observation" area required limit={4000} />
            <Field label="已确认的原因（可选）" name="cause" />
            <label className="inline"><input name="retest" type="checkbox" />改动已完成，等待复测</label><Submit>追加排查记录</Submit>
          </form>
          <form key={'files-' + issue.attachments.length} className="lab-form" onSubmit={form(data => perform(async () =>
            save(await api<Run>(issuePath + '/attachments', 'POST', data))))}>
            <label>上传截图<input type="file" name="file" accept="image/png,image/jpeg,image/webp" required /></label><Submit>保存截图</Submit>
          </form>
          {issue.case_id && <Button onClick={() => jump('checks', 'case-' + issue.case_id)}>记录复测</Button>}
        </>}
      </article>;
    })}
  </Panel>;
}

function EvidenceForm({ item, run, path, perform, save, student, jump }: WorkbenchProps & { item: Rule }) {
  const [kind, setKind] = useState('');
  const [imageId, setImageId] = useState('');
  const [file, setFile] = useState<File>();
  const [recognized, setRecognized] = useState<{ id: string; facts: NonNullable<Screenshot['analysis']> }>();
  const [confirmedFacts, setConfirmedFacts] = useState<NonNullable<Screenshot['analysis']>>();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const evidence = (item.evidence ?? run.definition.accepted_evidence ?? ['report']).filter(key => key !== 'report');
  const uploads = [...run.evidence_images, ...run.issues.flatMap(issue => issue.attachments)]
    .filter(image => !image.case_id || image.case_id === item.id);
  const selectedImage = uploads.find(image => String(image.id) === imageId);
  const recognizedFacts = recognized?.id === imageId ? recognized.facts : selectedImage?.analysis;
  const upload = () => perform(async () => {
    if (!file) return;
    const data = new FormData();
    data.set('file', file);
    const result = await api<{ attachment_id: number }>(path + '/cases/' + item.id + '/attachments', 'POST', data);
    save(await api<Run>(path));
    setImageId(String(result.attachment_id));
    setConfirmedFacts(undefined);
    setFile(undefined);
  });
  const issue = run.issues.filter(row => row.case_id === item.id && !['已解决', '暂缓'].includes(row.status));
  if (!evidence.length) return null;
  return <details><summary>添加证据或引用复测</summary><div>
    {kind === 'image' && <div className="lab-evidence-fields">
      <label>从电脑选择截图<input key={imageId} type="file"
        accept="image/png,image/jpeg,image/webp" onChange={event => setFile(event.target.files?.[0])} /></label>
      {file && <div className="lab-actions"><span>{file.name}</span><Button onClick={upload}>上传验收截图</Button></div>}
      {selectedImage && (student.local_ocr || !!student.models.length) && <details><summary>识别当前截图内容</summary><div>
        <Guidance key={selectedImage.id} {...{ run, path, perform, save, student, jump }} image={selectedImage}
          onFacts={facts => setRecognized({ id: imageId, facts })} />
      </div></details>}
      {recognizedFacts && !recognizedFacts.unclear && <div className="lab-actions">
        <Button onClick={() => setConfirmedFacts(recognizedFacts)}>将识别结果填入表单</Button>
        <span>提交前请核对原图，特别是数字和小数点。</span>
      </div>}
    </div>}
    <form className="lab-form" key={requestId} onSubmit={form(data => perform(async () => {
      const next = await api<Run>(path + '/cases/' + item.id + '/evidence', 'POST', {
        request_id: requestId, kind, input: data.has('empty') ? '' : data.get('input') || null,
        actual: data.get('actual'), command: data.get('command'), same_run: data.has('same_run'),
        attachment_id: imageId ? Number(imageId) : null, issue_id: data.get('issue_id') ? Number(data.get('issue_id')) : null,
      });
      setRequestId(crypto.randomUUID());
      save(next);
    }))}>
      <label>证据类型<select value={kind} onChange={event => { setKind(event.target.value); setImageId(''); setConfirmedFacts(undefined); }} required>
        <option value="">请选择</option>{evidence.map(key => <option key={key} value={key}>{evidenceNames[key]}</option>)}</select></label>
      {kind === 'image' && <label>关联截图<select value={imageId} onChange={event => {
        setImageId(event.target.value); setConfirmedFacts(undefined);
      }}>
        <option value="">可以先上传或选择已有截图</option>{uploads.map(image => <option key={image.id} value={image.id}>{image.name}</option>)}</select></label>}
      <div key={imageId + JSON.stringify(confirmedFacts ?? {})} className="lab-evidence-fields"><Field label="同次运行命令" name="command" value={String(confirmedFacts?.command ?? '')} limit={600} />
        <Field label="同次运行的输入或操作" name="input" value={String(confirmedFacts?.visible_input ?? '')} limit={4000} />
        <label className="inline"><input type="checkbox" name="empty" />本次确实使用空输入</label>
        <Field label="实际输出或观察" name="actual" area value={String(confirmedFacts?.visible_output ?? '')} limit={12000} />
      </div>
      {!!issue.length && <label>同时引用为该问题的复测<select name="issue_id"><option value="">仅保存验收证据</option>
        {issue.map(record => <option key={record.id} value={record.id}>{record.symptom}</option>)}</select></label>}
      <label className="inline"><input type="checkbox" name="same_run" />我已核对输入、输出和原始证据属于同次运行</label>
      <Submit>保存验证证据</Submit>
    </form></div></details>;
}

function Checks(props: WorkbenchProps) {
  const { run, path, perform, save, jump } = props;
  return <Panel title="必测项与运行报告">
    <form key={run.reports.length} className="lab-form" onSubmit={form(data => perform(async () =>
      save(await api<Run>(path + '/reports', 'POST', data.get('file') as File))))}>
      <label>导入 Java 验收报告 JSON<input name="file" type="file" accept=".json,application/json" required /></label><Submit>导入报告</Submit>
    </form>
    {run.cases.map(item => <article key={item.id} className="lab-item lab-anchor" id={'case-' + item.id}>
      <strong>{item.name} · {item.state}</strong><p>运行输入 · {item.input || '空输入'}</p><p>通过条件 · {item.expected}</p>
      <p>接受的证据 · {(item.evidence ?? run.definition.accepted_evidence ?? ['report']).map(key => evidenceNames[key]).join('、')}</p>
      {item.decision && <p>{item.decision}</p>}
      <div className="lab-actions">{item.report_id && <Button onClick={() => jump('checks', 'report-' + item.report_id)}>查看 {item.name} 的证据</Button>}
        {item.state === '已通过' && <Button onClick={() => perform(async () =>
          save(await api<Run>(path + '/cases/' + item.id + '/retest', 'POST')))}>标记 {item.name} 待复测</Button>}</div>
      <EvidenceForm {...props} item={item} />
    </article>)}
    {run.reports.map(report => <details key={report.id} className="lab-anchor" id={'report-' + report.id}><summary>
      {report.result.evidence ? '验证证据' : '报告'} #{report.id} · {report.result.cases.filter(item => item.status === 'passed').length}/{report.result.cases.length} 通过</summary>
      <div>{report.result.evidence?.command && <pre>{report.result.evidence.command}</pre>}
        {report.result.evidence?.attachment_id && <a className="text-button" href={'/api/attachments/' + report.result.evidence.attachment_id}>下载原始截图</a>}
        {report.result.evidence?.issue_id && <Button onClick={() => jump('issues', 'issue-' + report.result.evidence?.issue_id)}>回看排错</Button>}
        {report.result.cases.map(item => <article className="lab-item" key={item.id}><strong>{item.name} · {reportLabels[item.status]}</strong>
          <p>输入 · {item.input === null ? '未提供' : item.input || '空输入'} · 预期 · {item.expected}</p>
          <pre>{item.actual || '没有可用输出。'}</pre>{item.reason && <p>{item.reason}</p>}</article>)}</div></details>)}
  </Panel>;
}

function SummaryView({ path, jump, perform, run, student }: WorkbenchProps) {
  const [summary, setSummary] = useState<Summary>();
  const [model, setModel] = useState(false);
  return <Panel title="知识总结"><div className="lab-actions">
    <Button primary onClick={() => perform(async () => setSummary(await api<Summary>(path + '/summary', 'POST', { use_model: model })))}>
      {run.status === '已完成' ? '生成知识总结' : '生成草稿'}</Button>
    {!!student.models.length && <label className="inline"><input type="checkbox" checked={model}
      onChange={event => setModel(event.target.checked)} />用默认模型整理本次知识清单</label>}</div>
    {summary && <><h3>{summary.kind}</h3>{summary.notice && <p>{summary.notice}</p>}
      {summary.model_note && <p>模型回顾建议 · {summary.model_note}</p>}
      {!!summary.pending.length && <p>待确认 · {summary.pending.join('、')}</p>}
      {!!summary.coverage_gaps.length && <p>缺少完成证据的学习目标 · {summary.coverage_gaps.join('、')}</p>}
      {summary.topics.map(topic => <article className="lab-item" key={topic.id}><h4>{topic.topic}</h4><p>{topic.description}</p><p>{topic.experience}</p>
        <p>{topic.mastery}{topic.outdated ? ' · 依据待更新' : ''}</p><div className="lab-actions">
          {topic.report_ids.map(id => <Button key={id} onClick={() => jump('checks', 'report-' + id)}>查看报告 #{id}</Button>)}
          {topic.issue_ids.map(id => <Button key={id} onClick={() => jump('issues', 'issue-' + id)}>查看排错 #{id}</Button>)}
          {topic.step_ids?.map(id => <Button key={id} onClick={() => jump('steps', 'step-' + id)}>回看步骤</Button>)}
          {topic.citations.map(item => <Button key={item.document_id + '-' + item.section}
            onClick={() => jump('sources', 'source-' + item.document_id + '-' + item.section)}>{item.name} · {item.location}</Button>)}</div>
        <form className="lab-form" onSubmit={form(data => perform(async () =>
          setSummary(await api<Summary>(path + '/reflection', 'PUT', { ...values(data), topic_id: topic.id }))))}>
          <p>{topic.self_test}</p><Field label="自测答案" name="answer" value={topic.reflection.answer} limit={600} />
          <Field label="解释原因和改法" name="explanation" value={topic.reflection.explanation} area limit={1000} />
          <Field label="个人反思" name="note" value={topic.reflection.note} area limit={2000} /><Submit>保存自测与反思</Submit>
        </form></article>)}</>}
  </Panel>;
}

function App() {
  const [student, setStudent] = useState<Student | null>();
  const [labs, setLabs] = useState<Lab[]>([]);
  const [run, setRun] = useState<Run>();
  const [tab, setTab] = useState<Tab>('steps');
  const [target, setTarget] = useState<string>();
  const { busy, notice, setNotice, perform } = useTask();
  const save = (next: Run) => {
    setRun(next);
    history.replaceState(null, '', '#run=' + next.run_id);
    if (next.duplicate) setNotice('已存在相同的验证记录。');
  };
  const list = async () => { setLabs(await api<Lab[]>('/labs')); setRun(undefined); history.replaceState(null, '', location.pathname); };
  const restore = async () => {
    const account = await api<Student>('/me');
    const id = new URLSearchParams(location.hash.slice(1)).get('run');
    if (id && /^\d+$/.test(id)) {
      try { save(await api<Run>('/runs/' + id)); setStudent(account); return; }
      catch (error) { if (!(error instanceof RequestError && error.status === 404)) throw error; }
    }
    await list();
    setStudent(account);
  };
  useEffect(() => {
    restore().catch(error => {
      setStudent(null);
      if (!(error instanceof RequestError && error.status === 401)) setNotice(String(error));
    });
  }, []);
  useEffect(() => {
    if (!target) return;
    const element = document.getElementById(target);
    if (element) {
      let detail = element.closest('details');
      while (detail) { detail.open = true; detail = detail.parentElement?.closest('details') ?? null; }
      element.tabIndex = -1;
      element.scrollIntoView({ block: 'start' });
      element.focus({ preventScroll: true });
    }
    setTarget(undefined);
  }, [target, tab]);
  const jump = (next: Tab, id?: string) => { setTab(next); setTarget(id); };
  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submit = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const data = new FormData(event.currentTarget);
    void perform(async () => { await api('/' + (submit?.value || 'login'), 'POST', values(data)); await restore(); });
  };
  const workbench = student && run ? { run, path: '/runs/' + run.run_id, student, save, perform, jump } : null;
  const Current = { steps: Steps, sources: Sources, issues: Issues, checks: Checks, summary: SummaryView }[tab];
  return <><header className="lab-top"><strong>实验助手</strong><nav aria-label="工作台导航">
    {student && <Button onClick={() => perform(list)}>实验列表</Button>}
    <a href="/offline/index.html" className="text-button">离线练习</a>
    {student && <Button onClick={() => perform(async () => { await api('/logout', 'POST'); setStudent(null); setRun(undefined); })}>退出登录</Button>}
  </nav></header><main className="lab-main" aria-busy={busy}>
    <p role="status" className="lab-notice" hidden={!notice}>{notice}</p>
    {student === undefined && <p>正在读取工作台…</p>}
    {student === null && <><header className="lab-intro"><h1>我的实验工作台</h1><p>按步骤完成实验，保存每次复测的原始证据。</p></header>
      <Panel title="学生登录"><form className="lab-form" onSubmit={signIn}>
        <label>用户名<input name="username" className="practice-input" autoComplete="username" minLength={3} maxLength={40} required /></label>
        <label>密码<input name="password" className="practice-input" type="password" autoComplete="current-password" minLength={8} required /></label>
        <div className="lab-actions"><Submit value="login">登录</Submit><Submit value="register">创建账号并登录</Submit></div>
      </form></Panel></>}
    {student && !run && <><header className="lab-intro"><h1>实验列表</h1><p>已登录为 {student.username}。</p></header>
      {labs.map(lab => <section className="lab-panel lab-card" key={lab.id}><div><h2>{lab.title}</h2>
        <p>{lab.course} · 资料 v{lab.version}</p><p>{lab.status} · 必测 {lab.passed} / {lab.total}</p></div>
        <Button primary onClick={() => perform(async () => { const next = lab.run_id ?
          await api<Run>('/runs/' + lab.run_id) : await api<Run>('/labs/' + lab.id + '/start', 'POST');
          save(next); setTab(next.status === '已完成' ? 'summary' : 'steps'); })}>
          {lab.status === '已完成' ? '查看实验' : lab.run_id ? '继续实验' : '开始实验'}</Button></section>)}</>}
    {run && workbench && <><header className="lab-intro"><h1>{run.definition.title}</h1>
      <p>{run.status} · 必测 {run.passed} / {run.cases.length} · 资料 v{run.definition.version}</p>{run.definition.goal && <p>{run.definition.goal}</p>}
      {run.status === '已完成' && tab !== 'summary' && <Button onClick={() => jump('summary')}>回顾知识总结</Button>}</header>
      <nav className="lab-tabs" aria-label="实验工作台栏目">{Object.entries(tabs).map(([key, label]) =>
        <button className="text-button" type="button" key={key} aria-current={key === tab ? 'page' : undefined} onClick={() => jump(key as Tab)}>{label}</button>)}</nav>
      <Current {...workbench} /></>}
  </main></>;
}

createRoot(document.getElementById('root')!).render(<App />);
