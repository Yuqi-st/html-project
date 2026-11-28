'use strict';
const sampleFailReport = {
  "tool": "check-java",
  "generatedAt": "2026-11-27T07:08:26.017Z",
  "source": "GradeStats.java",
  "className": "GradeStats",
  "compile": {
    "ok": true,
    "output": ""
  },
  "summary": {
    "passed": 4,
    "total": 5
  },
  "cases": [
    {
      "id": "normal",
      "name": "普通样例",
      "input": "80 90 100",
      "expected": "人数 3 · 平均分 90.00 · 最高分 100",
      "actual": "人数：3\r\n平均分：90\r\n最高分：100",
      "status": "passed",
      "message": ""
    },
    {
      "id": "boundary",
      "name": "边界样例",
      "input": "0 100",
      "expected": "人数 2 · 平均分 50.00 · 最高分 100",
      "actual": "人数：2\r\n平均分：50\r\n最高分：100",
      "status": "passed",
      "message": ""
    },
    {
      "id": "empty",
      "name": "空输入",
      "input": "",
      "expected": "没有成绩可统计。",
      "actual": "没有成绩可统计。",
      "status": "passed",
      "message": ""
    },
    {
      "id": "illegal",
      "name": "非法输入",
      "input": "80 120",
      "expected": "请输入 0 到 100 的整数成绩。",
      "actual": "请输入 0 到 100 的整数成绩。",
      "status": "passed",
      "message": ""
    },
    {
      "id": "decimal",
      "name": "小数平均分",
      "input": "60 95",
      "expected": "人数 2 · 平均分 77.50 · 最高分 95",
      "actual": "人数：2\r\n平均分：77\r\n最高分：95",
      "status": "output-mismatch",
      "message": "平均分丢失小数：整数除法会截掉小数，请用浮点除法（例如 sum * 1.0 / count）。实际 77，应为 77.50。"
    }
  ]
};
const samplePassReport = {
  "tool": "check-java",
  "generatedAt": "2026-11-27T07:08:16.117Z",
  "source": "GradeStats.java",
  "className": "GradeStats",
  "compile": {
    "ok": true,
    "output": ""
  },
  "summary": {
    "passed": 5,
    "total": 5
  },
  "cases": [
    {
      "id": "normal",
      "name": "普通样例",
      "input": "80 90 100",
      "expected": "人数 3 · 平均分 90.00 · 最高分 100",
      "actual": "人数：3\r\n平均分：90.00\r\n最高分：100",
      "status": "passed",
      "message": ""
    },
    {
      "id": "boundary",
      "name": "边界样例",
      "input": "0 100",
      "expected": "人数 2 · 平均分 50.00 · 最高分 100",
      "actual": "人数：2\r\n平均分：50.00\r\n最高分：100",
      "status": "passed",
      "message": ""
    },
    {
      "id": "empty",
      "name": "空输入",
      "input": "",
      "expected": "没有成绩可统计。",
      "actual": "没有成绩可统计。",
      "status": "passed",
      "message": ""
    },
    {
      "id": "illegal",
      "name": "非法输入",
      "input": "80 120",
      "expected": "请输入 0 到 100 的整数成绩。",
      "actual": "请输入 0 到 100 的整数成绩。",
      "status": "passed",
      "message": ""
    },
    {
      "id": "decimal",
      "name": "小数平均分",
      "input": "60 95",
      "expected": "人数 2 · 平均分 77.50 · 最高分 95",
      "actual": "人数：2\r\n平均分：77.50\r\n最高分：95",
      "status": "passed",
      "message": ""
    }
  ]
};
if (typeof module !== 'undefined' && module.exports) { module.exports = { sampleFailReport, samplePassReport }; }
