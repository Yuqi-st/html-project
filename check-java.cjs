'use strict';
// Java 实验验收脚本：编译并运行学生的 GradeStats.java，覆盖 5 类用例。
// 用法：node check-java.cjs "路径/GradeStats.java" [--out 报告.json]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { acceptanceCases, judgeCase } = require(path.join(__dirname, 'lessons.js'));

const args = process.argv.slice(2);
let sourceArg = '';
let outArg = '';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--out') outArg = args[i + 1] || '';
  else if (!sourceArg) sourceArg = args[i];
}

if (!sourceArg) {
  console.error('用法: node check-java.cjs "路径/GradeStats.java" [--out 报告.json]');
  process.exit(2);
}

const sourcePath = path.resolve(sourceArg);
if (!fs.existsSync(sourcePath)) {
  console.error('找不到源文件：' + sourcePath);
  process.exit(2);
}

const className = path.basename(sourcePath, '.java');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-accept-'));
const reportPath = outArg ? path.resolve(outArg) : path.join(process.cwd(), 'acceptance-report.json');
const RUN_TIMEOUT = 5000;

function cleanOutput(text) {
  return String(text || '').split(/\r?\n/)
    .filter((line) => !/^Picked up JAVA_TOOL_OPTIONS/.test(line.trim()))
    .join('\n')
    .trim();
}
function firstLines(text, count) {
  return cleanOutput(text).split(/\r?\n/).slice(0, count).join('\n');
}

// 异步运行并在超时后强制结束进程树（Windows 下用 taskkill 兜底）。
function runProcess(cmd, cmdArgs, input, timeout) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 忽略 */ }
      try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* 忽略 */ }
      finish({ timedOut: true, stdout, stderr });
    }, timeout);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish({ error, stdout, stderr }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
    try {
      if (input) child.stdin.write(input);
      child.stdin.end();
    } catch { /* 忽略写入错误 */ }
  });
}

async function main() {
  const compile = spawnSync('javac', ['-J-Dfile.encoding=UTF-8', '-J-Dstdout.encoding=UTF-8', '-J-Dstderr.encoding=UTF-8', '-encoding', 'UTF-8', '-d', outDir, sourcePath], { encoding: 'utf8', timeout: 30000 });
  let compileOk = !compile.error && compile.status === 0;
  let compileMessage = '';
  if (compile.error && compile.error.code === 'ENOENT') {
    compileOk = false;
    compileMessage = '未找到 javac，请先安装 JDK 并把 bin 目录加入 PATH。';
  } else if (!compileOk) {
    compileMessage = firstLines(compile.stderr || compile.stdout, 6) || String((compile.error && compile.error.message) || '编译失败');
  }

  const cases = [];
  if (!compileOk) {
    for (const testCase of acceptanceCases) {
      cases.push({
        id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
        actual: '', status: 'compile-error', message: '编译失败：' + compileMessage
      });
    }
  } else {
    for (const testCase of acceptanceCases) {
      const run = await runProcess('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-cp', outDir, className], testCase.input ? testCase.input + '\n' : '\n', RUN_TIMEOUT);
      const stdout = run.stdout || '';
      const stderr = run.stderr || '';

      if (run.timedOut) {
        cases.push({
          id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
          actual: stdout.trim(), status: 'timeout', message: '运行超时（超过 ' + (RUN_TIMEOUT / 1000) + ' 秒），请检查是否有死循环或仍在等待更多输入。'
        });
        continue;
      }
      if (run.error) {
        cases.push({
          id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
          actual: '', status: 'runtime-error', message: '运行失败：' + String(run.error.message || run.error)
        });
        continue;
      }
      if (typeof run.code === 'number' && run.code !== 0) {
        const detail = stderr.trim() ? ' 错误输出：' + firstLines(stderr, 2) : '';
        cases.push({
          id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
          actual: stdout.trim(), status: 'runtime-error',
          message: '运行失败：Java 进程以退出码 ' + run.code + ' 结束，即使输出正确也不算通过。' + detail
        });
        continue;
      }
      if (!stdout.trim() && stderr.trim()) {
        cases.push({
          id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
          actual: '', status: 'runtime-error', message: '运行出错：' + firstLines(stderr, 3)
        });
        continue;
      }

      const verdict = judgeCase(testCase, stdout);
      cases.push({
        id: testCase.id, name: testCase.name, input: testCase.input, expected: testCase.expected,
        actual: verdict.actual, status: verdict.status, message: verdict.message
      });
    }
  }

  const passed = cases.filter((item) => item.status === 'passed').length;
  const report = {
    tool: 'check-java',
    generatedAt: new Date().toISOString(),
    source: sourcePath,
    className,
    compile: { ok: compileOk, output: compileOk ? '' : compileMessage },
    summary: { passed, total: cases.length },
    cases
  };

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }

  const statusLabel = {
    passed: '通过', 'output-mismatch': '输出不符', timeout: '运行超时',
    'compile-error': '编译错误', 'runtime-error': '运行失败'
  };
  console.log('Java 实验验收：' + passed + ' / ' + cases.length + ' 通过' + (compileOk ? '' : '（编译失败）'));
  for (const item of cases) {
    console.log('[' + (statusLabel[item.status] || item.status) + '] ' + item.name + ' · 输入 ' + (item.input || '空'));
    if (item.message) console.log('  ' + item.message);
  }
  console.log('报告已写入：' + reportPath);

  return compileOk && passed === cases.length ? 0 : 1;
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(error);
  process.exit(1);
});