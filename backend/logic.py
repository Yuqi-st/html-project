import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select

from backend.db import attachments, documents, issues, reports, versions

RUNTIME_ERRORS = {"compile-error", "runtime-error", "timeout"}
ROLE_LABELS = {"guide": "实验指导书", "template": "报告模板", "rubric": "验收要求"}


def normalize_report(raw, rules):
    if raw.get("tool") != "check-java" or type(raw.get("compile", {}).get("ok")) is not bool:
        raise ValueError("请选择 check-java.cjs 生成的报告。")
    time = datetime.fromisoformat(raw["generatedAt"])
    if time.utcoffset() is None or time > datetime.now(timezone.utc) + timedelta(minutes=2):
        raise ValueError("报告时间无效。")
    time = time.astimezone(timezone.utc)
    entries = raw["cases"]
    if not isinstance(entries, list) or len(entries) != len(rules):
        raise ValueError("报告必须包含该实验版本的全部用例。")
    by_id = {entry["id"]: entry for entry in entries}
    normalized = []
    compile_ok = raw["compile"]["ok"]
    for rule in rules:
        entry = by_id.get(rule["id"])
        if not entry or entry.get("input") != rule["input"]:
            raise ValueError("用例编号或输入与实验版本不一致。")
        status, actual = entry["status"], entry["actual"]
        if status not in RUNTIME_ERRORS | {"passed", "output-mismatch"} or not isinstance(actual, str):
            raise ValueError("用例状态或输出格式不正确。")
        if (status == "compile-error") == compile_ok:
            raise ValueError("编译结果与用例状态不一致。")
        if status not in RUNTIME_ERRORS:
            status = "passed" if output_matches(rule, actual) else "output-mismatch"
        normalized.append({
            "id": rule["id"], "name": rule["name"], "input": rule["input"],
            "expected": rule["expected"], "actual": actual[:12000], "status": status,
        })
    result = {"compile_ok": compile_ok, "cases": normalized}
    canonical = json.dumps([time.isoformat(), result], ensure_ascii=False, sort_keys=True)
    return int(time.timestamp() * 1000), hashlib.sha256(canonical.encode()).hexdigest(), result


def output_matches(rule, actual):
    if rule["kind"] == "average":
        match = re.fullmatch(r"\s*(?:平均分[：:\s]*)?(\d{1,9}(?:\.\d{1,8})?)\s*", actual)
        return bool(match and Decimal(match[1]) == Decimal(str(rule["expect"]["average"])))
    if rule["kind"] == "observation":
        return actual.strip() == rule["expected"].strip()
    if rule["kind"] in {"empty", "invalid"}:
        return any(line.strip() == rule["expected"] for line in actual.splitlines())
    patterns = {"count": "人数", "average": "平均分", "max": "最高分"}
    for field, label in patterns.items():
        match = re.search(r"(?m)^\s*" + label + r"[：: \t]*(\d{1,9}(?:\.\d{1,8})?)[ \t\r]*$", actual)
        if not match or Decimal(match[1]) != Decimal(str(rule["expect"][field])):
            return False
    return True


def source_rows(connection, version_id):
    return [dict(row) for row in connection.execute(select(
        documents.c.id, documents.c.role, documents.c.name, documents.c.sections
    ).where(documents.c.version_id == version_id).order_by(documents.c.id)).mappings()]


def citation(document, index):
    section = document["sections"][index]
    return {"document_id": document["id"], "name": document["name"],
            "section": index, "location": section["location"], "text": section["text"]}


def lab_state(connection, run):
    definition = connection.execute(select(versions.c.definition).where(
        versions.c.id == run["version_id"])).scalar_one()
    runs_history = [dict(row) for row in connection.execute(select(
        reports.c.id, reports.c.generated_at, reports.c.received_at, reports.c.result
    ).where(reports.c.run_id == run["id"]).order_by(reports.c.id.desc())).mappings()]
    latest = {}
    for report in runs_history:
        for row in report["result"]["cases"]:
            latest.setdefault(row["id"], (report, row))
    states = []
    for rule in definition["cases"]:
        state = "待验证"
        report, row = latest.get(rule["id"], (None, None))
        invalidated_at = run["invalidations"].get(rule["id"], 0)
        if report:
            if invalidated_at and (row["status"] == "insufficient" or
                    invalidated_at >= min(report["generated_at"], report["received_at"])):
                state = "待复测"
            elif row["status"] == "insufficient":
                state = "待验证"
            else:
                state = "已通过" if row["status"] == "passed" else "未通过"
        states.append({**rule, "state": state, "report_id": report["id"] if report else None,
                       "decision": row.get("reason", "") if row else ""})
    done = sum(row["state"] == "已通过" for row in states)
    debug = [dict(row) for row in connection.execute(select(issues).where(
        issues.c.run_id == run["id"]).order_by(issues.c.id.desc())).mappings()]
    images = [dict(row) for row in connection.execute(select(
        attachments.c.id, attachments.c.name, attachments.c.analysis, attachments.c.issue_id, attachments.c.case_id
    ).where(attachments.c.run_id == run["id"]).order_by(attachments.c.id.desc())).mappings()]
    for issue in debug:
        issue["attachments"] = [image for image in images if image["issue_id"] == issue["id"]]
    return {
        "run_id": run["id"], "version_id": run["version_id"], "definition": definition,
        "current_step": run["current_step"], "steps": run["steps"], "reports": runs_history,
        "cases": states, "passed": done, "status": "已完成" if done == len(states) else "进行中",
        "documents": source_rows(connection, run["version_id"]), "issues": debug,
        "reflection": run["reflection"], "evidence_images": [image for image in images if image["issue_id"] is None],
    }


def match_sources(state, question):
    pairs = {"提交": ["报告", "提交"], "要交": ["提交", "源代码"], "报告": ["报告", "提交"],
             "平均分": ["平均分", "除法"], "空输入": ["空输入", "没有成绩"],
             "版本": ["版本", "JDK"], "截止": ["截止", "日期"]}
    asks_time = re.search(r"截止|什么时候|何时|最晚|哪天", question)
    topics = set(pairs["截止"]) if asks_time else {
        value for key, values in pairs.items() if key in question for value in values}
    if not topics:
        topics = set(re.findall(r"[\u4e00-\u9fff]{2,}|[a-zA-Z0-9]{2,}", question))
    step_role = next((step["source"] for step in state["definition"]["steps"]
                      if step["id"] == state["current_step"]), None)
    matches = []
    for document in state["documents"]:
        for i, part in enumerate(document["sections"]):
            text = part["text"]
            score = sum(word.lower() in text.lower() for word in topics)
            if score:
                matches.append((score, document["role"] == step_role, citation(document, i)))
    return [row for _, _, row in sorted(matches, key=lambda item: (-item[0], -item[1]))[:3]]


def local_guidance(state, question):
    if not re.search(r"截止|什么时候|何时|最晚|哪天", question):
        for requirement in state["definition"].get("requirements", []):
            if not any(keyword in question for keyword in requirement["keywords"]):
                continue
            documented = [(source["value"], citation(doc, index)) for source in requirement["sources"]
                          for doc in state["documents"] if source["role"] == doc["role"]
                          for index, part in enumerate(doc["sections"])
                          if source["section"] in part["location"] and part["text"]]
            if documented:
                variants = {value for value, _ in documented}
                answer = documented[0][0] if len(variants) == 1 else "已发布的资料对此要求存在不同说法，请逐项核对原文并向课程维护者确认。"
                return {"answer": answer, "citations": [item for _, item in documented]}
    if re.search(r"下一步|继续|接下来", question):
        next_step = next((step for step in state["definition"]["steps"]
                          if step["id"] == state["current_step"]), None)
        if next_step is None or state["steps"].get(next_step["id"]) in {"done", "deferred"}:
            next_step = next((step for step in state["definition"]["steps"]
                              if state["steps"].get(step["id"]) not in {"done", "deferred"}), None)
        if not next_step:
            pending = next((item for item in state["cases"] if item["state"] != "已通过"), None)
            if pending:
                return {"answer": "补测「" + pending["name"] + "」。检查："
                        + pending["expected"], "citations": match_sources(state, pending["name"])}
            return {"answer": "打开知识总结，回顾验收证据并完成自测。", "citations": []}
        docs = [citation(doc, i) for doc in state["documents"] if doc["role"] == next_step["source"]
                for i, part in enumerate(doc["sections"]) if part["text"]][:2]
        return {"answer": next_step["instruction"] + "\n检查方法：" + next_step["check"], "citations": docs}
    if re.search(r"排错|报错|失败|怎么修|检查", question) and state["issues"]:
        issue = state["issues"][0]
        log = "\n".join(event.get("log", "") for event in issue["history"])
        line = next((line.strip() for line in log.splitlines()
                     if re.search(r"Exception|error:|错误|异常|丢失小数", line, re.I)), "")
        case = next((row for row in state["cases"] if row["id"] == issue["case_id"]), None)
        if line and re.search(r"ArithmeticException|/ by zero", line, re.I):
            return {"answer": "观察：" + line[:240] + "\n下一步：在求平均数之前检查人数是否为 0。"
                    "\n自检：输入空行时程序给出无成绩提示，并且没有除零异常。",
                    "citations": match_sources(state, "空输入")}
        if line and re.search(r"error:|错误", line, re.I):
            return {"answer": "观察：" + line[:240] + "\n下一步：先打开编译器报告的第一处文件和行号，检查该语句及上一行。"
                    "\n自检：重新运行同一条 javac 命令，确认第一条错误消失。", "citations": []}
        if case:
            return {"answer": "用原失败输入「" + (case["input"] or "空输入") + "」复跑一次，对照预期：" + case["expected"],
                    "citations": match_sources(state, case["name"])}
        return {"answer": "请补充触发问题的命令及同一次运行的完整报错，以便确认下一项检查。", "citations": []}
    docs = match_sources(state, question)
    if not docs:
        return {"answer": "当前资料没有提供这项要求，请向课程维护者确认。", "citations": []}
    return {"answer": docs[0]["text"][:600], "citations": docs}
