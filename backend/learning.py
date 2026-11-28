"""Published objectives and student-specific learning evidence."""
import re
import unicodedata
from decimal import Decimal

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator


class Assessment(BaseModel):
    prompt: str = Field(min_length=1, max_length=600)
    numeric_answer: Decimal | None = None
    answer_terms: list[list[str]] = Field(default_factory=list)
    explanation_terms: list[list[str]] = Field(default_factory=list)

    @model_validator(mode="after")
    def valid_terms(self):
        for group in self.answer_terms + self.explanation_terms:
            if not group or any(not token.strip() for token in group):
                raise ValueError("每组自测关键词至少需要一个有效词。")
        return self


class SourceLink(BaseModel):
    role: str
    section: str = Field(min_length=1)


class Objective(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,68}$")
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=1500)
    step_ids: list[str] = Field(default_factory=list)
    case_ids: list[str] = Field(default_factory=list)
    sources: list[SourceLink] = Field(default_factory=list)
    self_test: Assessment


def validate_objectives(definition, sources):
    objectives = [Objective.model_validate(item) for item in definition.get("learning_objectives", [])]
    ids = {item.id for item in objectives}
    if len(ids) != len(objectives):
        raise ValueError("学习目标编号重复。")
    steps = {step["id"] for step in definition["steps"]}
    cases = {case["id"] for case in definition["cases"]}
    for item in objectives:
        if not item.step_ids and not item.case_ids:
            raise ValueError(f"学习目标 {item.id} 至少要关联一个步骤或验收项。")
        if set(item.step_ids) - steps or set(item.case_ids) - cases:
            raise ValueError(f"学习目标 {item.id} 引用了不属于该实验的步骤或验收项。")
        for link in item.sources:
            if not any(link.section in part["location"] and part["text"]
                       for role, _, parts in sources if role == link.role for part in parts):
                raise ValueError(f"学习目标 {item.id} 的原文小节不存在或缺少可读文本。")


def published_objectives(definition):
    if definition.get("learning_objectives"):
        return [Objective.model_validate(item) for item in definition["learning_objectives"]]
    if definition["slug"] == "java-grades" and {"decimal", "empty"} <= {case["id"] for case in definition["cases"]}:
        # These identifiers also preserve reflection records from published versions 1 and 2.
        return legacy_objectives(definition)
    return [default_objective("step", item) for item in definition["steps"]] + [
        default_objective("case", item) for item in definition["cases"]]


def default_objective(kind, item):
    is_step = kind == "step"
    return Objective(id=kind + "-" + item["id"], title=item.get("title") if is_step else item["name"],
        description=item["instruction"] if is_step else "运行 " + (item["input"] or "空输入") + "，核对 " + item["expected"],
        step_ids=[item["id"]] if is_step else [], case_ids=[] if is_step else [item["id"]],
        self_test=Assessment(prompt=item["check"] if is_step else "改变一种输入或操作。预期会怎样，为什么？"))


def legacy_objectives(definition):
    return [
        Objective(id="decimal", title="平均分与浮点除法", description="Java 的整数除法可能截掉小数。用同一组输入复测浮点除法。",
            case_ids=["decimal"], self_test=Assessment(prompt="输入 60 和 97，平均分是多少？为什么整数除法会出错？",
                numeric_answer=Decimal("78.5"), explanation_terms=[["整数", "int"], ["截断", "小数"], ["浮点", "double", "1.0"]])),
        Objective(id="empty", title="空输入与除零保护", description="人数为 0 时提前结束，避免计算无意义的平均分。",
            case_ids=["empty"], self_test=Assessment(prompt="一行只有空格时应该怎样处理？请解释原因。",
                answer_terms=[["结束", "不计算", "无结果"]], explanation_terms=[["人数为0", "人数为零", "除以0", "除零", "分母为0"]])),
        Objective(id="practice", title="用证据回顾一次实验操作", description="记录同一次运行的命令、输入、实际观察和下一步检查。",
            step_ids=[step["id"] for step in definition["steps"]], self_test=Assessment(
                prompt="如果同学只给你一个实际输出，你还需要什么才能复现？",
                answer_terms=[["输入", "操作"], ["命令", "步骤", "环境"]], explanation_terms=[["复现", "同一次", "重跑"]])),
    ]


def objective_basis(state, objective):
    rules = {item["id"]: item for item in state["cases"]}
    return {"cases": {key: [rules[key]["report_id"], rules[key]["state"]] for key in objective.case_ids},
            "steps": {key: state["steps"].get(key) == "done" for key in objective.step_ids}}


def normalized(text):
    return "".join(unicodedata.normalize("NFKC", text).casefold().split())


def assessment_matches(assessment, answer, explanation):
    if not answer.strip() or not explanation.strip():
        return False
    if not (assessment.numeric_answer is not None or assessment.answer_terms or assessment.explanation_terms):
        return False
    if assessment.numeric_answer is not None:
        number = normalized(answer)
        if not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", number) or Decimal(number) != assessment.numeric_answer:
            return False
    return all(any(normalized(term) in normalized(text) for term in group)
               for text, groups in ((answer, assessment.answer_terms), (explanation, assessment.explanation_terms))
               for group in groups)


def eligible(basis):
    return (all(status == "已通过" for _, status in basis["cases"].values()) if basis["cases"] else
            any(basis["steps"].values()))


def summarize(state):
    done_steps = {key for key, value in state["steps"].items() if value == "done"}
    if not state["reports"] and not state["issues"] and not done_steps:
        raise HTTPException(409, "请先记录一次学习步骤、运行或排错。")
    stored = state["reflection"]
    answers = stored.get("topics", {"decimal": stored} if "answer" in stored else {})
    known_steps = {step["id"]: step["title"] for step in state["definition"]["steps"]}
    known_cases = {case["id"]: case for case in state["cases"]}
    topics, gaps = [], []
    for objective in published_objectives(state["definition"]):
        basis = objective_basis(state, objective)
        answer = answers.get(objective.id, {})
        passed = eligible(basis)
        previous = answer.get("basis")
        if isinstance(previous, int) and len(basis["cases"]) == 1:
            previous = {"cases": {next(iter(basis["cases"])): [previous, "已通过"]}, "steps": {}}
        outdated = any(status == "待复测" for _, status in basis["cases"].values()) or bool(
            answer.get("verified") and previous != basis)
        finished = [key for key, done in basis["steps"].items() if done]
        issue_refs = [issue["id"] for issue in state["issues"] if issue["case_id"] in objective.case_ids or
                      (not issue["case_id"] and issue["step_id"] in objective.step_ids)]
        relevant_reports = [report["id"] for report in state["reports"] if any(
            row["id"] in objective.case_ids and row["status"] in {"output-mismatch", "runtime-error", "timeout", "compile-error"}
            for row in report["result"]["cases"])]
        references = list(dict.fromkeys([*relevant_reports[:1], *(ref for ref, _ in basis["cases"].values() if ref)]))
        claims = [known_steps[key] + "已记录" for key in finished] + [
            "「" + known_cases[key]["name"] + "」" + status for key, (_, status) in basis["cases"].items()]
        if issue_refs:
            claims.append(f"有 {len(issue_refs)} 条相关排错记录")
        if not passed:
            gaps.append(objective.title)
        citations = [{"document_id": doc["id"], "name": doc["name"], "section": index, "location": part["location"]}
                     for link in objective.sources for doc in state["documents"] if doc["role"] == link.role
                     for index, part in enumerate(doc["sections"]) if link.section in part["location"]]
        attempted = bool(answer.get("answer", "").strip() and answer.get("explanation", "").strip())
        topics.append({"id": objective.id, "topic": objective.title, "description": objective.description,
            "self_test": objective.self_test.prompt, "reflection": answer, "outdated": outdated,
            "mastery": ("待自测" if not attempted or outdated else "已掌握" if answer.get("verified") else "待巩固"),
            "experience": "，".join(claims) + "。" if claims else "这个目标还缺少个人实验记录。",
            "report_ids": references, "issue_ids": issue_refs, "step_ids": finished, "citations": citations})
    return {**topics[0], "kind": "完整总结" if state["status"] == "已完成" else "总结草稿",
            "topics": topics, "coverage_gaps": gaps,
            "pending": [item["name"] for item in state["cases"] if item["state"] != "已通过"]}
