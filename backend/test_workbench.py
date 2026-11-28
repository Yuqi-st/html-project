import base64
import json
import shutil
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import httpx
from docx import Document
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from backend.db import Database
from backend.main import create_app
from backend.model import model_guidance
from backend.publish import ROOT, parse_source, publish


class WorkbenchTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.data = self.directory / "data"
        self.client = self.enterContext(TestClient(create_app(self.data)))
        self.account = {"username": "student-a", "password": "local-test-password"}
        self.assertEqual(self.client.post("/api/register", json=self.account).status_code, 201)
        self.version = self.client.get("/api/labs").json()[0]["id"]
        self.state = self.client.post(f"/api/labs/{self.version}/start").json()
        self.run = f"/api/runs/{self.state['run_id']}"

    def request(self, method, path, **options):
        response = self.client.request(method, path, **options)
        self.assertTrue(response.is_success, response.text)
        return response.json()

    def report(self, sample, *, fresh=False):
        payload = json.loads((ROOT.parent / "samples" / sample).read_text(encoding="utf-8"))
        if fresh:
            payload["generatedAt"] = datetime.now(timezone.utc).isoformat()
        return payload

    def test_evidence_workflow_and_restart(self):
        self.assertEqual(self.request("POST", f"/api/labs/{self.version}/start")["run_id"], self.state["run_id"])
        state = self.request("PUT", self.run + "/step", json={"step_id": "task", "status": "deferred"})
        self.assertEqual(state["current_step"], "implement")
        response = self.request("POST", self.run + "/guidance", json={"question": "下一步？"})
        citation = response["citations"][0]
        doc_url = self.run + "/documents/" + str(citation["document_id"])
        self.assertTrue(self.client.get(doc_url).is_success)
        missing = self.request("POST", self.run + "/guidance", json={"question": "实验提交什么时候截止"})
        self.assertEqual(missing["citations"], [])
        failed = self.report("report-fail.json")
        failed["summary"]["passed"] = 5
        failed["cases"][-1]["status"] = "passed"
        state = self.request("POST", self.run + "/reports", json=failed)
        self.assertEqual(state["passed"], 4)
        self.assertEqual(self.request("GET", self.run + "/summary")["kind"], "总结草稿")
        state = self.request("POST", self.run + "/issues", json={
            "step_id": "implement", "case_id": "decimal", "symptom": "平均分丢失小数"})
        issue = f"/api/issues/{state['issues'][0]['id']}"
        png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=")
        state = self.request("POST", issue + "/attachments", files={"file": ("证据.png", png, "image/png")})
        file_url = "/api/attachments/" + str(state["issues"][0]["attachments"][0]["id"])
        self.assertEqual(self.client.get(file_url).content, png)
        self.assertEqual(self.client.post(issue + "/attachments", files={"file": ("fake.png", b"fake")}).status_code, 415)
        self.request("POST", issue + "/attempts", json={"action": "改用浮点运算", "observation": "已修改", "retest": True})
        time.sleep(0.01)
        passed = self.report("report-pass.json", fresh=True)
        state = self.request("POST", self.run + "/reports", json=passed)
        self.assertEqual((state["passed"], state["status"], state["issues"][0]["status"]), (5, "已完成", "已解决"))
        summary = self.request("PUT", self.run + "/reflection", json={
            "answer": "78.50", "explanation": "整数除法截断小数，改用浮点除法", "note": "复跑了原始输入"})
        self.assertEqual(summary["mastery"], "已掌握")
        self.assertEqual(len(summary["report_ids"]), 2)
        state = self.request("POST", self.run + "/cases/decimal/retest")
        self.assertEqual((state["passed"], state["issues"][0]["status"]), (4, "待复测"))
        state = self.request("POST", self.run + "/reports", json=passed)
        self.assertTrue(state["duplicate"])
        self.assertEqual(state["passed"], 4)
        old = self.report("report-pass.json")
        self.assertEqual(self.request("POST", self.run + "/reports", json=old)["passed"], 4)
        self.assertTrue(self.request("GET", self.run + "/summary")["outdated"])

        with TestClient(create_app(self.data)) as restarted:
            self.assertEqual(restarted.post("/api/login", json=self.account).status_code, 200)
            restored = restarted.get(self.run).json()
            self.assertEqual(restored["reflection"]["note"], "复跑了原始输入")
            self.assertEqual(len(restored["reports"]), 3)
            self.assertEqual(restarted.get(file_url).content, png)
        with TestClient(create_app(self.data)) as other:
            self.assertEqual(other.get(self.run).status_code, 401)
            self.assertEqual(other.post("/api/register", json={**self.account, "username": "student-b"}).status_code, 201)
            for url in (self.run, doc_url, file_url, self.run + "/summary"):
                self.assertEqual(other.get(url).status_code, 404)
            self.assertEqual(other.post(issue + "/attempts", json={
                "action": "a", "observation": "b"}).status_code, 404)
            self.assertEqual(other.post("/api/logout", headers={"Origin": "http://elsewhere.invalid"}).status_code, 403)
            self.assertEqual(other.post("/api/logout").status_code, 204)
            self.assertEqual(other.get("/api/me").status_code, 401)
        self.assertEqual(self.client.get("/offline/index.html").status_code, 200)
        self.assertEqual(self.client.get("/offline/lab.sqlite3").status_code, 404)

    def test_versions_and_document_formats(self):
        course = self.directory / "course"
        shutil.copytree(ROOT / "seed", course)
        manifest = course / "manifest.json"
        version = json.loads(manifest.read_text(encoding="utf-8"))
        original = self.state["definition"]["version"]
        version.update(version=original + 1, title="新版成绩统计")
        version.pop("requirements", None)
        version.pop("learning_objectives", None)
        document = Document()
        document.add_heading("评分细则", level=1)
        document.add_paragraph("先核对人数")
        document.add_table(rows=1, cols=1).cell(0, 0).text = "平均分"
        document.save(course / "rubric.docx")
        writer = PdfWriter()
        page = writer.add_blank_page(200, 200)
        font = DictionaryObject({NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
        content = DecodedStreamObject()
        content.set_data(b"BT /F1 12 Tf 25 100 Td (Show your terminal output.) Tj ET")
        page[NameObject("/Contents")] = writer._add_object(content)
        writer.write(course / "text.pdf")
        self.assertIn("terminal output", parse_source(course / "text.pdf")[0]["text"])
        writer = PdfWriter()
        writer.add_blank_page(200, 200)
        writer.write(course / "template.pdf")
        self.assertTrue(parse_source(course / "template.pdf")[0]["needs_review"])
        with patch("backend.publish.ocr_page", return_value="扫描页提取文本"):
            part = parse_source(course / "template.pdf")[0]
            self.assertEqual((part["location"], part["text"], part["extraction"]), ("第 1 页", "扫描页提取文本", "ocr"))
        for entry in version["documents"]:
            if entry["role"] == "rubric":
                entry["path"] = "rubric.docx"
            if entry["role"] == "template":
                entry["path"] = "template.pdf"
        manifest.write_text(json.dumps(version), encoding="utf-8")
        db = Database(self.data)
        self.addCleanup(db.engine.dispose)
        second = publish(db, manifest)
        with self.assertRaises(ValueError):
            publish(db, manifest)
        self.assertEqual(self.request("GET", self.run)["definition"]["version"], original)
        self.assertEqual([row["version"] for row in self.request("GET", "/api/labs")], [original + 1, original])
        current = self.request("POST", f"/api/labs/{second}/start")
        rule = next(row for row in current["documents"] if row["role"] == "rubric")
        self.assertIn("评分细则", rule["sections"][0]["location"])
        self.assertIn("平均分", rule["sections"][0]["text"])
        self.assertEqual(self.client.get(f"{self.run}/documents/{rule['id']}").status_code, 404)

    def test_evidence_gap_retest_and_idempotency(self):
        state = self.request("POST", self.run + "/issues", json={
            "step_id": "implement", "case_id": "decimal", "symptom": "平均分取整",
            "log": "GradeStats.java:11: error: bad output"})
        issue = state["issues"][0]["id"]
        issue_url = f"/api/issues/{issue}"
        self.assertIn("第一条错误", self.request("POST", self.run + "/guidance",
            json={"question": "检查报错", "issue_id": issue})["answer"])
        self.assertEqual(self.request("PUT", issue_url + "/pause", json={"paused": True})["issues"][0]["status"], "暂缓")
        self.assertEqual(self.request("PUT", issue_url + "/pause", json={"paused": False})["issues"][0]["status"], "待定位")
        self.request("POST", issue_url + "/attempts", json={"action": "改用浮点除法", "observation": "已修复", "retest": True})
        png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=")
        state = self.request("POST", issue_url + "/attachments", files={"file": ("输出.png", png, "image/png")})
        image_id = state["issues"][0]["attachments"][0]["id"]
        evidence_path = self.run + "/cases/decimal/evidence"
        gap = {"request_id": "evidence-1", "kind": "image", "attachment_id": image_id,
               "actual": "平均分：77.50", "issue_id": issue}
        state = self.request("POST", evidence_path, json=gap)
        self.assertEqual(state["cases"][-1]["state"], "待验证")
        self.assertIn("同一次运行的输入", state["cases"][-1]["decision"])
        self.assertTrue(self.request("POST", evidence_path, json=gap)["duplicate"])
        evidence = {"request_id": "evidence-2", "kind": "log", "command": "java GradeStats",
                    "input": "60 95", "actual": "人数：2\n平均分：77\n最高分：95", "same_run": True,
                    "issue_id": issue}
        state = self.request("POST", evidence_path, json=evidence)
        self.assertEqual(state["cases"][-1]["state"], "未通过")
        self.assertEqual(state["issues"][0]["status"], "排查中")
        state = self.request("POST", evidence_path, json={
            **evidence, "request_id": "evidence-3", "actual": evidence["actual"].replace("77", "77.50")})
        self.assertEqual(state["cases"][-1]["state"], "已通过")
        self.assertEqual(state["issues"][0]["status"], "已解决")
        self.assertEqual(len(state["reports"]), 3)
        self.assertEqual(state["issues"][0]["history"][-1]["report_id"], state["cases"][-1]["report_id"])
        summary = self.request("POST", self.run + "/summary", json={})
        self.assertEqual(summary["topics"][0]["id"], "decimal")
        self.assertEqual(self.request("PUT", self.run + "/reflection", json={
            "answer": "78", "explanation": "没有处理小数", "note": "再试一遍"})["mastery"], "待巩固")

    def test_direct_private_image_and_retest(self):
        png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=")
        path = self.run + "/cases/decimal"
        def upload():
            return self.request("POST", path + "/attachments",
                files={"file": ("evidence.png", png, "image/png")})["attachment_id"]
        image_id = upload()
        self.assertEqual(image_id, upload())
        found = self.request("GET", self.run)
        self.assertFalse(found["issues"])
        self.assertEqual(found["evidence_images"][0]["case_id"], "decimal")
        self.assertEqual(self.client.get(f"/api/attachments/{image_id}").content, png)
        with patch("backend.main.screenshot_ocr_available", return_value=True), patch(
                "backend.main.windows_ocr", return_value="输 入 ： 60 95\n平 均 分 ： 77.50"):
            response = self.request("POST", self.run + "/guidance", json={
                "question": "识别截图", "attachment_id": image_id})
            self.assertEqual(response["facts"]["visible_input"], "60 95")
            self.assertEqual(self.request("GET", self.run)["evidence_images"][0]["analysis"]["model"], "Windows OCR")
        payload = {"request_id": "direct-evidence-1", "kind": "image", "attachment_id": image_id,
                   "input": "60 95", "actual": "人数：2\n平均分：77.50\n最高分：95", "same_run": True}
        self.assertEqual(self.client.post(self.run + "/cases/normal/evidence", json=payload).status_code, 404)
        self.assertEqual(self.request("POST", path + "/evidence", json=payload)["cases"][-1]["state"], "已通过")
        self.request("POST", path + "/retest")
        retry = self.request("POST", path + "/evidence", json={**payload, "request_id": "direct-evidence-2"})
        self.assertEqual(retry["cases"][-1]["state"], "待复测")
        self.assertIn("之前的运行", retry["cases"][-1]["decision"])
        with TestClient(create_app(self.data)) as other:
            other.post("/api/register", json={**self.account, "username": "other-image"})
            self.assertEqual(other.get(f"/api/attachments/{image_id}").status_code, 404)

    def test_custom_experiment_objectives_and_coverage(self):
        course = self.directory / "course"
        shutil.copytree(ROOT / "seed", course)
        manifest = course / "manifest.json"
        definition = json.loads(manifest.read_text(encoding="utf-8"))
        definition.pop("requirements")
        definition.update(slug="sequence-example", version=1, title="序列验证实验")
        definition["learning_objectives"] = [{
            "id": "check-extension", "title": "验证序列延伸", "description": "识别固定步长并计算下一项。",
            "step_ids": ["task"], "sources": [{"role": "guide", "section": "实现步骤"}],
            "self_test": {"prompt": "序列 2、4、6 的下一项是多少？", "numeric_answer": "8", "explanation_terms": [["加2", "加二"]]}
        }, {
            "id": "record-output", "title": "记录运行输出", "description": "保存运行证据。",
            "case_ids": ["normal"], "self_test": {"prompt": "怎样检查输出？"}
        }]
        definition["learning_objectives"][0]["step_ids"] = ["missing"]
        manifest.write_text(json.dumps(definition), encoding="utf-8")
        db = Database(self.data)
        self.addCleanup(db.engine.dispose)
        with self.assertRaisesRegex(ValueError, "不属于"):
            publish(db, manifest)
        definition["learning_objectives"][0]["step_ids"] = ["task"]
        manifest.write_text(json.dumps(definition), encoding="utf-8")
        version = publish(db, manifest)
        run = self.request("POST", f"/api/labs/{version}/start")
        target = f"/api/runs/{run['run_id']}"
        self.request("PUT", target + "/step", json={"step_id": "task", "status": "done"})
        summary = self.request("POST", target + "/summary", json={})
        self.assertEqual([topic["id"] for topic in summary["topics"]], ["check-extension", "record-output"])
        self.assertEqual(summary["coverage_gaps"], ["记录运行输出"])
        self.assertEqual(summary["topics"][0]["step_ids"], ["task"])
        self.assertTrue(summary["topics"][0]["citations"])
        updated = self.request("PUT", target + "/reflection", json={
            "topic_id": "check-extension", "answer": "8", "explanation": "每次加 2", "note": "换一组再练"})
        self.assertEqual(updated["topics"][0]["mastery"], "已掌握")
        self.assertEqual(self.request("GET", target + "/summary")["topics"][0]["reflection"]["note"], "换一组再练")

    def test_model_tool_calls_and_separate_vision_provider(self):
        config = self.directory / "models.json"
        config.write_text(json.dumps({"default": "text", "vision": "vision", "connections": {
            "text": {"base_url": "https://text.example.test/v1", "model": "text-model", "secret_env": "LAB_TEST_TEXT",
                     "capabilities": ["text", "json", "tools"]},
            "vision": {"base_url": "https://vision.example.test", "model": "vision-model", "secret_env": "LAB_TEST_VISION",
                       "capabilities": ["text", "image", "json"]}}}), encoding="utf-8")
        def response(message):
            return httpx.Response(200, request=httpx.Request("POST", "https://text.example.test"),
                                  json={"choices": [{"message": message}]})
        scope = {"answer": "", "citations": []}
        with patch.dict("os.environ", {"LAB_MODEL_CONFIG": str(config), "LAB_TEST_TEXT": "fake", "LAB_TEST_VISION": "fake"}):
            with patch("backend.model.httpx.post") as post:
                valid = {"observation": "已查阅资料", "hypothesis": "", "action": "查看提交文件", "check": "打开报告模板"}
                post.side_effect = [response({"tool_calls": [{"id": "one", "type": "function", "function": {
                    "name": "find_sources", "arguments": '{"query":"提交材料"}'}}]}),
                    response({"content": json.dumps({**valid, "citations": [0]})}),
                    response({"content": json.dumps({**valid, "unclear": True, "error_text": "部分可见"})})]
                answer = model_guidance("查资料", self.state, scope, None)
                self.assertEqual(answer["tools"][0]["name"], "find_sources")
                self.assertTrue(answer["citations"])
                vision = model_guidance("查看截图", self.state, scope, ("image/png", b"image"))
                self.assertTrue(vision["facts"]["unclear"])
                self.assertEqual(vision["provider"], "vision-model")
                self.assertIn("vision.example.test", post.call_args.args[0])

    def test_model_adapter_validates_citations_and_falls_back(self):
        question = "下一步"
        guidance = self.request("POST", self.run + "/guidance", json={"question": question})
        reply = {"observation": "", "hypothesis": "", "action": "先手算平均分", "check": "90", "citations": [0]}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-only", "LAB_MODEL_BASE_URL": "https://example.test"}):
            with patch("backend.model.httpx.post") as post:
                def response(value):
                    post.return_value = httpx.Response(200, request=httpx.Request("POST", "https://example.test"),
                        json={"choices": [{"message": {"content": json.dumps(value)}}]})
                response(reply)
                self.assertEqual(model_guidance(question, self.state, guidance, None)["mode"], "model")
                messages = post.call_args.kwargs["json"]["messages"]
                self.assertIsInstance(messages[1]["content"], str)
                response({**reply, "citations": [99]})
                self.assertEqual(model_guidance(question, self.state, guidance, None)["mode"], "local")


if __name__ == "__main__":
    unittest.main()
