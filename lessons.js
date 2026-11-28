'use strict';

const gradeProgram = `import java.util.Locale;
import java.util.Scanner;

public class GradeStats {
    public static void main(String[] args) {
        Scanner input = new Scanner(System.in);
        System.out.println("请输入整数成绩，以空格或逗号分隔：");
        String line = input.hasNextLine() ? input.nextLine() : "";
        long sum = 0;
        int count = 0;
        int max = 0;

        for (String token : line.split("[\\s,，　]+")) {
            if (token.isEmpty()) continue;
            try {
                if (!token.matches("[0-9]+")) throw new NumberFormatException();
                int score = Integer.parseInt(token);
                if (score > 100) throw new NumberFormatException();
                sum += score;
                count++;
                max = Math.max(max, score);
            } catch (NumberFormatException error) {
                System.out.println("请输入 0 到 100 的整数成绩。");
                return;
            }
        }
        if (count == 0) {
            System.out.println("没有成绩可统计。");
            return;
        }

        long rounded = (sum * 100 + count / 2) / count;
        System.out.printf(Locale.ROOT, "人数：%d%n平均分：%.2f%n最高分：%d%n",
                count, rounded / 100.0, max);
    }
}`;

// 纯函数：解析并统计成绩，供试算区和 verify.cjs 共用。
// 空输入返回 empty；非法或超出 0～100 返回 ok:false 与错误说明。
function analyzeScores(text) {
  const tokens = String(text ?? '').split(/[\t\n\f\r\v ,，　]+/).filter(Boolean);
  if (!tokens.length) {
    return { ok: true, empty: true, count: 0, average: 0, max: null, sampleKey: '' };
  }
  const scores = [];
  for (const token of tokens) {
    if (!/^[0-9]+$/.test(token)) {
      return { ok: false, error: '请输入 0 到 100 的整数成绩，用空格或逗号分隔。' };
    }
    const score = Number(token);
    if (score > 100) {
      return { ok: false, error: '成绩需要落在 0 到 100 之间，请修改后再试算。' };
    }
    scores.push(score);
  }
  const count = scores.length;
  const sum = scores.reduce((total, score) => total + score, 0);
  const average = Math.floor((sum * 100 + Math.floor(count / 2)) / count) / 100;
  return { ok: true, empty: false, count, average, max: Math.max(...scores), sum, scores, sampleKey: scores.join(' ') };
}

function isEmptyAnswer(value) {
  const text = String(value ?? '').trim();
  return text === '' || text === '无' || text === '-' || text === '—' || text === '没有';
}

// 纯函数：逐项对比预测与实际，供「先预测，再验证」和 verify.cjs 共用。
function comparePrediction(predicted, actual) {
  const count = String(predicted?.count ?? '').trim();
  const average = String(predicted?.average ?? '').trim();
  const max = String(predicted?.max ?? '').trim();
  const items = [];

  if (actual.empty) {
    const countOk = count === '0';
    items.push({
      key: 'count', label: '人数', expected: count, actualText: '0', ok: countOk,
      hint: countOk ? '' : '空输入时应结束统计，人数是 0。'
    });
    const averageOk = isEmptyAnswer(average);
    items.push({
      key: 'average', label: '平均分', expected: average, actualText: '无（结束统计）', ok: averageOk,
      hint: averageOk ? '' : '空输入时应结束统计，平均分没有结果。'
    });
    const maxOk = isEmptyAnswer(max);
    items.push({
      key: 'max', label: '最高分', expected: max, actualText: '无（结束统计）', ok: maxOk,
      hint: maxOk ? '' : '空输入时应结束统计，最高分没有结果。'
    });
  } else {
    const countOk = count !== '' && Number(count) === actual.count;
    items.push({
      key: 'count', label: '人数', expected: count, actualText: String(actual.count), ok: countOk,
      hint: countOk ? '' : '人数是合法成绩的个数，请再数一次。'
    });
    const averageValue = Number(average);
    const averageOk = average !== '' && Number.isFinite(averageValue) && Math.abs(averageValue - actual.average) < 0.005;
    items.push({
      key: 'average', label: '平均分', expected: average, actualText: actual.average.toFixed(2), ok: averageOk,
      hint: averageOk ? '' : '平均分要用总分除以人数。总分 ' + actual.sum + '，人数 ' + actual.count + '。'
    });
    const maxValue = Number(max);
    const maxOk = max !== '' && Number.isFinite(maxValue) && maxValue === actual.max;
    items.push({
      key: 'max', label: '最高分', expected: max, actualText: String(actual.max), ok: maxOk,
      hint: maxOk ? '' : '最高分是这些成绩里最大的那个。'
    });
  }
  return { ok: items.every((item) => item.ok), items };
}

const lessons = [
  {
    id: 'java-basics',
    title: 'Java 环境准备',
    summary: '装好 JDK 17，用一个最小程序确认编译和运行都能工作。',
    icon: 'file',
    steps: [
      {
        title: '确认 JDK 版本',
        goal: '确认终端能同时找到 Java 运行环境和编译器，且版本一致。',
        expect: 'java -version 和 javac -version 都显示主版本号 17。',
        instructions: [
          '按课程要求安装 JDK 17，打开一个新的终端窗口。',
          '依次运行下面两条命令，核对输出的主版本号。',
          '如果提示找不到命令，检查 PATH 是否包含 JDK 的 bin 目录。'
        ],
        code: 'java -version\njavac -version',
        quiz: {
          question: '哪个命令用于检查 Java 编译器的版本？',
          options: ['java -version', 'javac -version', 'java Hello'],
          answer: 1,
          explanation: 'javac 是编译器，java 用于运行程序，两者都要检查。'
        },
        sourceQuestion: 'Java 环境变量怎么配置？'
      },
      {
        title: '编译并运行第一个程序',
        goal: '完整走通从 Java 源文件到程序输出的全过程。',
        expect: '终端先无报错地完成编译，再输出 Ready。',
        instructions: [
          '新建 Hello.java，复制下面的代码并保存。',
          '在文件所在目录运行 javac -encoding UTF-8 Hello.java。',
          '再运行 java Hello，确认输出 Ready。'
        ],
        code: 'public class Hello {\n    public static void main(String[] args) {\n        System.out.println("Ready");\n    }\n}',
        quiz: {
          question: '编译完成后，用什么命令运行 Hello？',
          options: ['java Hello', 'javac Hello', 'java -version'],
          answer: 0,
          explanation: 'java 接收类名 Hello 来运行，编译由 javac 完成。'
        },
        sourceQuestion: '实验环境需要配置哪些软件？'
      }
    ]
  },
  {
    id: 'grade-stats',
    title: '学生成绩统计',
    summary: '拆解输入和输出，写出 Java 统计逻辑，再验证普通、边界和空输入。',
    icon: 'layers',
    steps: [
      {
        title: '拆解实验任务',
        goal: '写清程序接收什么、计算什么，以及没有输入时怎么办。',
        expect: '能用一句话说清输入（0～100 整数、空格或逗号分隔）、输出（人数、平均分、最高分）和空输入的处理方式。',
        instructions: [
          '输入是一行 0 到 100 的整数成绩，用空格或逗号分隔。',
          '输出人数、平均分和最高分。例如 80、90、100 的平均分是 90，最高分是 100。',
          '先定义空输入的处理方式，再写计算。'
        ],
        quiz: {
          question: '没有输入任何成绩时，哪种处理最合适？',
          options: ['人数按 1 算', '提示没有成绩，结束统计', '把平均分写成最高分'],
          answer: 1,
          explanation: '没有成绩时平均分没有定义，提前结束还能防止除以零。'
        },
        sourceQuestion: '实验二的实验任务是什么？'
      },
      {
        title: '实现统计逻辑',
        goal: '用一次遍历累计总分、人数和最高分。',
        expect: '输入 60 和 95 时，得到人数 2、平均分 77.50、最高分 95。',
        instructions: [
          '把总分、人数和最高分初始化为 0，每读入一个合法成绩就更新。',
          '遍历结束后先判断人数是否为 0，有人数时用总分除以人数并保留两位小数。',
          '先写自己的实现，卡住时可展开本步的完整参考代码。'
        ],
        code: 'sum += score;\ncount++;\nmax = Math.max(max, score);\n// count 大于 0 后再计算平均分。',
        project: true,
        quiz: {
          question: '输入 60 和 95 时，平均分应是多少？',
          options: ['77', '95', '77.50'],
          answer: 2,
          explanation: '总分 155 除以 2 等于 77.50，用整数除法会截掉小数。'
        }
      },
      {
        title: '试算并验证样例',
        goal: '先预测结果，再用普通、边界、空输入三类样例核对程序输出。',
        expect: '普通样例 80 90 100 得 3 人/90.00/100；边界样例 0 100 得 2 人/50.00/100；空输入结束统计、人数为 0。',
        instructions: [
          '在「先预测，再验证」里选择一个样例，先填写预期的人数、平均分和最高分。',
          '点击「验证预测」，逐项对比后再核对实际结果；填错可按提示修改后重试。',
          '三个样例都预测正确，本步才记入进度。'
        ],
        practice: true
      },
      {
        title: '整理提交文件',
        goal: '把程序、报告和可复现的运行结果放进提交包。',
        expect: 'src/ 源码、report.pdf、result.png 齐全，压缩为 学号_姓名_实验序号.zip。',
        instructions: [
          '把 Java 源代码放进 src/，报告导出为 report.pdf，运行截图保存为 result.png。',
          '报告中写明实验目标、关键实现、测试结果和问题总结。',
          '三部分放进同一个 ZIP，并按规范命名。'
        ],
        quiz: {
          question: '报告中的测试记录应包括什么？',
          options: ['输入、预期输出和实际输出', '只写程序可以运行', '只有代码截图即可'],
          answer: 0,
          explanation: '实际输出要和预期输出一起记录，别人才能核对测试是否通过。'
        },
        sourceQuestion: '实验二要提交哪些文件？'
      }
    ]
  }
];

const acceptanceCases = [
  { id: 'normal', name: '普通样例', input: '80 90 100', kind: 'stats', expect: { count: 3, average: 90, max: 100 }, expected: '人数 3 · 平均分 90.00 · 最高分 100' },
  { id: 'boundary', name: '边界样例', input: '0 100', kind: 'stats', expect: { count: 2, average: 50, max: 100 }, expected: '人数 2 · 平均分 50.00 · 最高分 100' },
  { id: 'empty', name: '空输入', input: '', kind: 'empty', expected: '没有成绩可统计。' },
  { id: 'illegal', name: '非法输入', input: '80 120', kind: 'invalid', expected: '请输入 0 到 100 的整数成绩。' },
  { id: 'decimal', name: '小数平均分', input: '60 95', kind: 'stats', decimal: true, expect: { count: 2, average: 77.5, max: 95 }, expected: '人数 2 · 平均分 77.50 · 最高分 95' }
];

function parseGradeOutput(text) {
  const output = String(text ?? '');
  const countMatch = /人数[：:\s]*(\d+)/.exec(output);
  const averageMatch = /平均分[：:\s]*(-?\d+(?:\.\d+)?)/.exec(output);
  const maxMatch = /最高分[：:\s]*(\d+)/.exec(output);
  return {
    output,
    count: countMatch ? Number(countMatch[1]) : null,
    average: averageMatch ? Number(averageMatch[1]) : null,
    max: maxMatch ? Number(maxMatch[1]) : null,
    saysEmpty: /没有成绩/.test(output),
    saysInvalid: /(0\s*到\s*100|请输入)/.test(output)
  };
}

// 纯函数：根据 stdout 判定单个验收用例，供 check-java.cjs 和 verify.cjs 共用。
function judgeCase(testCase, stdout) {
  const parsed = parseGradeOutput(stdout);
  const actual = parsed.output.trim();

  if (testCase.kind === 'empty') {
    if (parsed.saysEmpty) return { status: 'passed', actual, message: '' };
    if (parsed.count !== null || parsed.average !== null || parsed.max !== null) {
      return { status: 'output-mismatch', actual, message: '空输入处理错误：没有成绩时应结束统计，不应输出人数、平均分或最高分。' };
    }
    return { status: 'output-mismatch', actual, message: '空输入处理错误：应输出「没有成绩可统计。」后结束。' };
  }

  if (testCase.kind === 'invalid') {
    if (parsed.saysInvalid) return { status: 'passed', actual, message: '' };
    return { status: 'output-mismatch', actual, message: '非法输入处理错误：成绩超出 0～100 时应提示「请输入 0 到 100 的整数成绩。」' };
  }

  const problems = [];
  if (parsed.count !== testCase.expect.count) {
    problems.push('人数不符：应为 ' + testCase.expect.count + '，实际 ' + (parsed.count === null ? '未找到' : parsed.count) + '。');
  }
  if (parsed.average === null || Math.abs(parsed.average - testCase.expect.average) >= 0.005) {
    if (testCase.decimal && parsed.average !== null && Number.isInteger(parsed.average)) {
      problems.push('平均分丢失小数：整数除法会截掉小数，请用浮点除法（例如 sum * 1.0 / count）。实际 ' + parsed.average + '，应为 ' + testCase.expect.average.toFixed(2) + '。');
    } else {
      problems.push('平均分不符：应为 ' + testCase.expect.average.toFixed(2) + '，实际 ' + (parsed.average === null ? '未找到' : parsed.average) + '。平均分要用总分除以人数。');
    }
  }
  if (parsed.max !== testCase.expect.max) {
    problems.push('最高分不符：应为 ' + testCase.expect.max + '，实际 ' + (parsed.max === null ? '未找到' : parsed.max) + '。最高分是这些成绩里最大的那个。');
  }
  if (problems.length) return { status: 'output-mismatch', actual, message: problems.join(' ') };
  return { status: 'passed', actual, message: '' };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { lessons, gradeProgram, analyzeScores, comparePrediction, acceptanceCases, parseGradeOutput, judgeCase };
}