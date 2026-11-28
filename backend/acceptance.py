"""Run the remaining release checks against real files and configured endpoints."""
import argparse
import json
import shutil
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from backend.db import Database
from backend.main import IMAGE_LIMIT, create_app
from backend.model import model_options
from backend.publish import ROOT, publish


class CheckFailed(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CheckFailed(message)


def request(client, method, path, **options):
    response = client.request(method, path, **options)
    require(response.is_success, f"{method} {path}: HTTP {response.status_code}")
    return response


def guide(client, run, question, **options):
    return request(client, "POST", run + "/guidance", json={"question": question, **options}).json()


def model_reply(result, expected_connection):
    require(result.get("mode") == "model",
            result.get("notice") or "服务返回了本地回退结果。")
    require(result.get("connection_id") == expected_connection, "实际使用的模型连接与验收目标不一致。")
    require("下一步：" in result["answer"] and "检查：" in result["answer"], "缺少下一步或检查方法。")


def verify_primary_text(client, run, model):
    result = guide(client, run, "先调用 find_sources 查询「提交材料」，再说明本实验要交什么并引用找到的原文。", use_model=True, model_id=model)
    model_reply(result, model)
    require(any(tool["name"] == "find_sources" and tool["result"] for tool in result["tools"]),
            "模型未执行有效的原文查询。")
    require(any("提交" in item["text"] and "报告" in item["text"] for item in result["citations"]),
            "模型未引用包含提交要求的正文。")
    for item in result["citations"]:
        request(client, "GET", run + f"/documents/{item['document_id']}")


def verify_vision(client, run, model, screenshot, expected):
    require(screenshot.is_file() and screenshot.stat().st_size <= IMAGE_LIMIT, "需要一张不大于 4 MB 的验收截图。")
    response = request(client, "POST", run + "/cases/decimal/attachments",
        files={"file": (screenshot.name, screenshot.read_bytes(), "application/octet-stream")}).json()
    image_id = response["attachment_id"]
    result = guide(client, run, "读出截图中的关键报错，以及一条具体的排查步骤和检查方法。",
                   use_model=True, model_id=model, attachment_id=image_id)
    model_reply(result, model)
    facts = result.get("facts") or {}
    require(not facts.get("unclear") and expected.casefold() in facts.get("error_text", "").casefold(),
            "截图未识别出预期的报错。")
    state = request(client, "GET", run).json()
    image = next((item for item in state["evidence_images"] if item["id"] == image_id), {})
    require(image.get("analysis", {}).get("error_text") == facts["error_text"], "截图识别结果没有保存。")


def verify_switch(client, run, primary, secondary):
    state_before = request(client, "PUT", run + "/step", json={"step_id": "task", "status": "done"}).json()
    for model in (primary, secondary):
        result = guide(client, run, "实验要交什么？请引用当前版本的提交要求。", use_model=True, model_id=model)
        model_reply(result, model)
        require(any("提交" in item["text"] and "报告" in item["text"] for item in result["citations"]),
                f"连接 {model} 没有引用正确的提交要求。")
        for item in result["citations"]:
            request(client, "GET", run + f"/documents/{item['document_id']}")
    state_after = request(client, "GET", run).json()
    for key in ("version_id", "current_step", "steps", "cases"):
        require(state_before[key] == state_after[key], f"切换模型后实验状态发生变化：{key}")


def verify_doc(client, data, temporary, document, query):
    require(document.is_file() and document.suffix.lower() == ".doc", "请选择真实的旧版 .doc 文件。")
    material = Path(temporary) / "course"
    shutil.copytree(ROOT / "seed", material)
    target = material / "legacy-acceptance.doc"
    shutil.copyfile(document, target)
    manifest = material / "manifest.json"
    definition = json.loads(manifest.read_text(encoding="utf-8"))
    definition.update(slug="legacy-acceptance", version=1)
    definition["documents"].append({"role": "shared", "path": target.name})
    manifest.write_text(json.dumps(definition, ensure_ascii=False), encoding="utf-8")
    database = Database(data)
    try:
        try:
            version = publish(database, manifest)
        except ValueError as error:
            raise CheckFailed(f"旧版 .doc 发布失败：{error}") from error
    finally:
        database.engine.dispose()
    state = request(client, "POST", f"/api/labs/{version}/start").json()
    run = f"/api/runs/{state['run_id']}"
    result = guide(client, run, query)
    found = next((item for item in result["citations"] if item["name"] == target.name), None)
    require(found, "实验指导没有返回旧版 .doc 的原文定位，请用文档里独有的关键词。")
    original = request(client, "GET", run + f"/documents/{found['document_id']}")
    require(original.content == document.read_bytes(), "下载的原文件与上传文件不一致。")
    print(f"原文定位 · {found['name']} / {found['location']}")


def main():
    parser = argparse.ArgumentParser(description="使用独立临时数据库进行真实联调。")
    parser.add_argument("--models", action="store_true", help="使用配置的服务端模型密钥进行联调")
    parser.add_argument("--primary", default="deepseek", help="具备工具和视觉能力的连接 ID")
    parser.add_argument("--secondary", help="第二个模型连接 ID")
    parser.add_argument("--screenshot", type=Path, help="脱敏的报错测试截图")
    parser.add_argument("--expected-error", help="截图中应识别出的报错关键词")
    parser.add_argument("--legacy-doc", type=Path)
    parser.add_argument("--doc-query", help="旧版 .doc 中独有的正文检索词")
    args = parser.parse_args()
    if not args.models and not args.legacy_doc:
        parser.error("请选择 --models 或 --legacy-doc")
    if args.legacy_doc and not args.doc_query:
        parser.error("--legacy-doc 需要 --doc-query")
    if args.secondary == args.primary:
        parser.error("第二个模型连接必须使用不同的 ID")

    status = []

    def check(label, test=None, *, blocked=None):
        if blocked:
            print(f"待验证 · {label} · {blocked}")
            status.append(2)
            return
        try:
            test()
        except CheckFailed as error:
            print(f"失败 · {label} · {error}")
            status.append(1)
        else:
            print(f"通过 · {label}")

    with tempfile.TemporaryDirectory(prefix="lab-release-check-") as temporary:
        data = Path(temporary) / "data"
        with TestClient(create_app(data)) as client:
            request(client, "POST", "/api/register", json={"username": "acceptance", "password": "isolated-test-only"})
            if args.legacy_doc:
                check("旧版 .doc 导入、检索与原文下载",
                      lambda: verify_doc(client, data, temporary, args.legacy_doc, args.doc_query))
            if args.models:
                entries, _ = model_options()
                configured = {entry["id"] for entry in entries}
                lab = request(client, "GET", "/api/labs").json()[0]
                state = request(client, "POST", f"/api/labs/{lab['id']}/start").json()
                run = f"/api/runs/{state['run_id']}"
                primary_missing = None if args.primary in configured else f"连接 {args.primary} 未配置或缺少密钥。"
                check("主模型资料工具调用", lambda: verify_primary_text(client, run, args.primary), blocked=primary_missing)
                check("主模型截图排错", lambda: verify_vision(client, run, args.primary, args.screenshot, args.expected_error),
                      blocked=primary_missing or (None if args.screenshot and args.expected_error else "缺少脱敏截图或预期报错。"))
                check("两个模型切换后引用和进度保持一致", lambda: verify_switch(client, run, args.primary, args.secondary),
                      blocked=primary_missing or (None if args.secondary in configured else "第二个连接未配置或缺少密钥。"))
    return 1 if 1 in status else 2 if 2 in status else 0


if __name__ == "__main__":
    raise SystemExit(main())
