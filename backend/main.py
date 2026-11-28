import hashlib
import json
import os
import re
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from backend.db import Database, attachments, documents, issues, reports, runs, sessions, users, versions
from backend.learning import assessment_matches, eligible, objective_basis, published_objectives, summarize
from backend.logic import lab_state, local_guidance, normalize_report, output_matches
from backend.model import model_guidance, model_options
from backend.ocr import screenshot_facts, screenshot_ocr_available, windows_ocr
from backend.publish import DATA, ROOT, publish

COOKIE = "lab_session"
SESSION_SECONDS = 7 * 86400
OFFLINE_ASSETS = {
    "index.html", "styles.css", "app.js", "learn.js", "lessons.js", "materials.js",
    "assistant.js", "samples.js", "evidence-core.js", "hero.webp",
}
IMAGE_LIMIT = 4 * 1024 * 1024


class Login(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[a-zA-Z0-9_-]+$")
    password: str = Field(min_length=8, max_length=128)


class StepUpdate(BaseModel):
    step_id: str = Field(max_length=60)
    status: Literal["active", "deferred", "done"] | None = None


class IssueInput(BaseModel):
    step_id: str = Field(max_length=60)
    case_id: str | None = Field(default=None, max_length=60)
    symptom: str = Field(min_length=1, max_length=1800, pattern=r"\S")
    log: str = Field(default="", max_length=12000)


class Attempt(BaseModel):
    action: str = Field(min_length=1, max_length=1800, pattern=r"\S")
    observation: str = Field(min_length=1, max_length=4000, pattern=r"\S")
    retest: bool = False
    cause: str = Field(default="", max_length=1800)


class EvidenceInput(BaseModel):
    request_id: str = Field(pattern=r"^[a-zA-Z0-9-]{8,64}$")
    kind: Literal["log", "image", "observation"]
    input: str | None = Field(default=None, max_length=4000)
    actual: str = Field(default="", max_length=12000)
    command: str = Field(default="", max_length=600)
    attachment_id: int | None = None
    issue_id: int | None = None
    same_run: bool = False


class PauseIssue(BaseModel):
    paused: bool


class SummaryOptions(BaseModel):
    use_model: bool = False


class Reflection(BaseModel):
    answer: str = Field(max_length=600)
    explanation: str = Field(max_length=1000)
    note: str = Field(max_length=2000)
    topic_id: str = Field(default="decimal", max_length=68)


class Guidance(BaseModel):
    question: str = Field(min_length=1, max_length=500, pattern=r"\S")
    use_model: bool = False
    attachment_id: int | None = None
    issue_id: int | None = None
    model_id: str | None = Field(default=None, max_length=60)


def digest_token(token: str):
    return hashlib.sha256(token.encode()).hexdigest()


def encode_password(password: str, salt: str):
    key = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600000)
    return salt + ":" + key.hex()


def milliseconds():
    return time.time_ns() // 1_000_000


def required_row(connection, query, message):
    row = connection.execute(query).mappings().first()
    if row is None:
        raise HTTPException(404, message)
    return dict(row)


def create_app(directory: Path = DATA):
    db = Database(directory)

    @asynccontextmanager
    async def lifespan(_app):
        db.upgrade()
        seed = ROOT / "seed" / "manifest.json"
        seed_version = json.loads(seed.read_text(encoding="utf-8"))["version"]
        with db.engine.connect() as connection:
            seeded = connection.execute(select(versions.c.id).where(
                versions.c.slug == "java-grades", versions.c.version == seed_version)).scalar_one_or_none()
        if seeded is None:
            publish(db, seed, if_missing=True)
        yield
        db.engine.dispose()

    app = FastAPI(title="实验助手工作台", lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=os.environ.get(
        "LAB_ALLOWED_HOSTS", "127.0.0.1,localhost,testserver").split(","))

    @app.middleware("http")
    async def check_origin(request, call_next):
        origin = request.headers.get("origin")
        expected = f"{request.url.scheme}://{request.url.netloc}"
        if request.method in {"POST", "PUT", "PATCH", "DELETE"} and origin and origin != expected:
            return JSONResponse({"detail": "请从本站页面发起操作。"}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def active_student(request: Request):
        raw = request.cookies.get(COOKIE)
        if raw:
            with db.engine.connect() as connection:
                user = connection.execute(select(users.c.id, users.c.username).join(
                    sessions, sessions.c.student_id == users.c.id).where(
                    sessions.c.token == digest_token(raw), sessions.c.expires_at > int(time.time())
                )).mappings().first()
                if user:
                    return dict(user)
        raise HTTPException(401, "请先登录。")

    def owned_run(connection, run_id, student):
        return required_row(connection, select(runs).where(
            runs.c.id == run_id, runs.c.student_id == student["id"]), "找不到实验进行记录。")

    def owned_issue(connection, issue_id, student):
        return required_row(connection, select(issues).join(runs, runs.c.id == issues.c.run_id).where(
            issues.c.id == issue_id, runs.c.student_id == student["id"]), "找不到排错记录。")

    def owned_file(connection, attachment_id, student):
        return required_row(connection, select(attachments)
            .join(runs, runs.c.id == attachments.c.run_id).where(
            attachments.c.id == attachment_id, runs.c.student_id == student["id"]), "找不到附件。")

    def add_session(connection, response, student_id, request):
        token = secrets.token_urlsafe(32)
        seconds = int(time.time())
        connection.execute(delete(sessions).where(sessions.c.expires_at <= seconds))
        old = request.cookies.get(COOKIE)
        if old:
            connection.execute(delete(sessions).where(sessions.c.token == digest_token(old)))
        connection.execute(insert(sessions).values(token=digest_token(token), student_id=student_id,
                                                   expires_at=seconds + SESSION_SECONDS))
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                            samesite="strict", secure=request.url.scheme == "https",
                            path="/api")

    @app.post("/api/register", status_code=201)
    def register(payload: Login, request: Request, response: Response):
        username = payload.username.lower()
        password = encode_password(payload.password, secrets.token_hex(16))
        try:
            with db.transaction() as connection:
                user_id = connection.execute(insert(users).values(
                    username=username, password=password)).inserted_primary_key[0]
                add_session(connection, response, user_id, request)
        except IntegrityError as error:
            raise HTTPException(409, "用户名已被使用。") from error
        return {"username": username}

    @app.post("/api/login")
    def login(payload: Login, request: Request, response: Response):
        with db.engine.connect() as connection:
            user = connection.execute(select(users).where(
                users.c.username == payload.username.lower())).mappings().first()
        encoded = user["password"] if user else "0" * 32 + ":" + "0" * 64
        valid = secrets.compare_digest(encode_password(payload.password, encoded.split(":")[0]), encoded)
        if not user or not valid:
            raise HTTPException(401, "用户名或密码错误。")
        with db.transaction() as connection:
            add_session(connection, response, user["id"], request)
        return {"username": user["username"]}

    @app.post("/api/logout", status_code=204)
    def logout(request: Request, response: Response):
        raw = request.cookies.get(COOKIE)
        if raw:
            with db.transaction() as connection:
                connection.execute(delete(sessions).where(sessions.c.token == digest_token(raw)))
        response.delete_cookie(COOKIE, path="/api")

    @app.get("/api/me")
    def me(student=Depends(active_student)):
        models, default = model_options()
        return {"username": student["username"], "model_configured": bool(models),
                "models": models, "default_model": default, "local_ocr": screenshot_ocr_available()}

    @app.get("/api/labs")
    def labs(student=Depends(active_student)):
        with db.engine.connect() as connection:
            published = list(connection.execute(select(versions).order_by(versions.c.version.desc())).mappings())
            existing = {row["version_id"]: dict(row) for row in connection.execute(
                select(runs).where(runs.c.student_id == student["id"])).mappings()}
            seen = set()
            results = []
            for version in published:
                current = existing.get(version["id"])
                if version["slug"] not in seen or current:
                    definition = version["definition"]
                    state = lab_state(connection, current) if current else None
                    results.append({"id": version["id"], "version": version["version"],
                        "title": definition["title"], "course": definition["course"],
                        "run_id": current["id"] if current else None,
                        "status": state["status"] if state else "未开始",
                        "passed": state["passed"] if state else 0, "total": len(definition["cases"])})
                seen.add(version["slug"])
        return results

    @app.post("/api/labs/{version_id}/start")
    def start(version_id: int, student=Depends(active_student)):
        with db.transaction() as connection:
            version = required_row(connection, select(versions).where(versions.c.id == version_id), "找不到实验版本。")
            query = select(runs).where(runs.c.version_id == version_id, runs.c.student_id == student["id"])
            row = connection.execute(query).mappings().first()
            if not row:
                newest = connection.execute(select(func.max(versions.c.version)).where(
                    versions.c.slug == version["slug"])).scalar_one()
                if version["version"] != newest:
                    raise HTTPException(409, "该资料已发布新版，请从实验列表开始最新版。")
                first_step = version["definition"]["steps"][0]["id"]
                connection.execute(insert(runs).values(version_id=version_id, student_id=student["id"],
                    current_step=first_step, steps={first_step: "active"}, invalidations={}, reflection={}))
                row = connection.execute(query).mappings().one()
            return lab_state(connection, dict(row))

    @app.get("/api/runs/{run_id}")
    def get_run(run_id: int, student=Depends(active_student)):
        with db.engine.connect() as connection:
            return lab_state(connection, owned_run(connection, run_id, student))

    @app.put("/api/runs/{run_id}/step")
    def set_step(run_id: int, payload: StepUpdate, student=Depends(active_student)):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            state = lab_state(connection, run)
            step_ids = [step["id"] for step in state["definition"]["steps"]]
            if payload.step_id not in step_ids:
                raise HTTPException(422, "未知实验步骤。")
            steps = dict(run["steps"])
            if payload.status:
                steps[payload.step_id] = payload.status
            current = payload.step_id
            if payload.status in {"done", "deferred"}:
                current = next((key for key in step_ids if steps.get(key) not in {"done", "deferred"}), current)
            if current not in steps or (payload.status is None and steps[current] == "deferred"):
                steps[current] = "active"
            update_run = {"steps": steps, "current_step": current}
            connection.execute(update(runs).where(runs.c.id == run_id).values(**update_run))
            return lab_state(connection, {**run, **update_run})

    @app.post("/api/runs/{run_id}/reports")
    async def add_report(run_id: int, request: Request, student=Depends(active_student)):
        raw = bytearray()
        async for part in request.stream():
            raw.extend(part)
            if len(raw) > 220000:
                raise HTTPException(413, "报告不能超过 220 KB。")
        try:
            payload = json.loads(raw)
            if not isinstance(payload, dict):
                raise ValueError()
        except (ValueError, TypeError) as error:
            raise HTTPException(422, "报告不是有效的 JSON 对象。") from error
        return await run_in_threadpool(save_report, run_id, student, payload)

    def save_report(run_id, student, payload):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            state = lab_state(connection, run)
            try:
                created, fingerprint, result = normalize_report(payload, state["definition"]["cases"])
            except (ValueError, KeyError, TypeError, AttributeError, OverflowError) as error:
                raise HTTPException(422, "报告无效，请检查实验版本、输入或输出。") from error
            duplicate = connection.execute(select(reports.c.id).where(
                reports.c.run_id == run_id, reports.c.fingerprint == fingerprint)).scalar_one_or_none()
            if duplicate is not None:
                return {**state, "duplicate": True}
            received = milliseconds()
            report_id = connection.execute(insert(reports).values(
                run_id=run_id, fingerprint=fingerprint, generated_at=created, received_at=received,
                result=result)).inserted_primary_key[0]
            statuses = {item["id"]: item["status"] for item in result["cases"]}
            for issue in state["issues"]:
                case_id = issue["case_id"]
                if not case_id or issue["status"] not in {"排查中", "待复测"}:
                    continue
                evidence_time = min(created, received)
                if evidence_time <= run["invalidations"].get(case_id, 0) or (
                        issue["history"] and evidence_time < issue["history"][-1]["at"]):
                    continue
                passed = statuses[case_id] == "passed"
                event = {"report_id": report_id, "at": milliseconds(), "observation": "复测通过" if passed else "复测未通过"}
                connection.execute(update(issues).where(issues.c.id == issue["id"]).values(
                    history=[*issue["history"], event], status="已解决" if passed else "排查中"))
            return {**lab_state(connection, run), "duplicate": False}

    @app.post("/api/runs/{run_id}/cases/{case_id}/retest")
    def require_retest(run_id: int, case_id: str, student=Depends(active_student)):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            state = lab_state(connection, run)
            if not any(row["id"] == case_id and row["state"] == "已通过" for row in state["cases"]):
                raise HTTPException(409, "只有已通过的用例可以标记待复测。")
            now = milliseconds()
            invalidations = {**run["invalidations"], case_id: now}
            connection.execute(update(runs).where(runs.c.id == run_id).values(invalidations=invalidations))
            for issue in state["issues"]:
                if issue["case_id"] == case_id and issue["status"] == "已解决":
                    event = {"at": now, "observation": "验收项已标记待复测"}
                    connection.execute(update(issues).where(issues.c.id == issue["id"]).values(
                        history=[*issue["history"], event], status="待复测"))
            return lab_state(connection, {**run, "invalidations": invalidations})

    @app.post("/api/runs/{run_id}/issues", status_code=201)
    def start_issue(run_id: int, payload: IssueInput, student=Depends(active_student)):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            definition = lab_state(connection, run)["definition"]
            if payload.step_id not in {item["id"] for item in definition["steps"]} or (
                    payload.case_id and payload.case_id not in {item["id"] for item in definition["cases"]}):
                raise HTTPException(422, "步骤或验收用例不属于此实验。")
            initial = [{"at": milliseconds(), "log": payload.log, "observation": "原始日志或代码片段"}] if payload.log.strip() else []
            connection.execute(insert(issues).values(run_id=run_id, **payload.model_dump(exclude={"log"}),
                                                    history=initial, status="待定位"))
            return lab_state(connection, run)

    @app.post("/api/issues/{issue_id}/attempts")
    def add_attempt(issue_id: int, payload: Attempt, student=Depends(active_student)):
        with db.transaction() as connection:
            issue = owned_issue(connection, issue_id, student)
            if issue["status"] in {"已解决", "暂缓"}:
                raise HTTPException(409, "请先继续排查，或为新问题建立独立记录。")
            history = [*issue["history"], {**payload.model_dump(), "at": milliseconds()}]
            status = "待复测" if payload.retest else "排查中"
            connection.execute(update(issues).where(issues.c.id == issue_id).values(history=history, status=status))
            return lab_state(connection, owned_run(connection, issue["run_id"], student))

    @app.put("/api/issues/{issue_id}/pause")
    def pause_issue(issue_id: int, payload: PauseIssue, student=Depends(active_student)):
        with db.transaction() as connection:
            issue = owned_issue(connection, issue_id, student)
            run = owned_run(connection, issue["run_id"], student)
            if payload.paused and issue["status"] not in {"已解决", "暂缓"}:
                status = "暂缓"
                event = {"resume_status": issue["status"], "observation": "已暂缓排错"}
            elif not payload.paused and issue["status"] == "暂缓":
                status = issue["history"][-1]["resume_status"]
                event = {"observation": "已继续排错"}
            else:
                return lab_state(connection, run)
            connection.execute(update(issues).where(issues.c.id == issue_id).values(
                status=status, history=[*issue["history"], {**event, "at": milliseconds()}]))
            return lab_state(connection, run)

    @app.post("/api/runs/{run_id}/cases/{case_id}/evidence")
    def add_evidence(run_id: int, case_id: str, payload: EvidenceInput, student=Depends(active_student)):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            state = lab_state(connection, run)
            rule = next((item for item in state["cases"] if item["id"] == case_id), None)
            if rule is None:
                raise HTTPException(404, "找不到必测项。")
            issue = owned_issue(connection, payload.issue_id, student) if payload.issue_id else None
            if issue and (issue["run_id"] != run_id or issue["case_id"] != case_id):
                raise HTTPException(422, "排错记录必须关联同一个实验和用例。")
            image = owned_file(connection, payload.attachment_id, student) if payload.attachment_id else None
            if image and (image["run_id"] != run_id or image["case_id"] not in {None, case_id}):
                raise HTTPException(404, "找不到当前实验用例的截图。")
            fingerprint = digest_token("evidence:" + case_id + ":" + payload.request_id)
            exists = connection.execute(select(reports.c.id).where(
                reports.c.run_id == run_id, reports.c.fingerprint == fingerprint)).scalar_one_or_none()
            if exists is not None:
                return {**state, "duplicate": True}
            accepted = rule.get("evidence", state["definition"].get("accepted_evidence", ["report"]))
            if payload.kind not in accepted:
                reason = "请补充该项验收所接受的证据类型。"
            elif payload.kind == "image" and image is None:
                reason = "请添加对应的原始截图。"
            elif image and run["invalidations"].get(case_id, 0) and (
                    image["created_at"] <= run["invalidations"][case_id] or stale_image(
                        connection, run_id, case_id, image, run["invalidations"][case_id])):
                reason = "该截图属于之前的运行，请上传本次复测的新截图。"
            elif payload.kind == "log" and not payload.command.strip():
                reason = "请补充同次运行的命令。"
            elif payload.input is None or not payload.same_run:
                reason = "请补充同一次运行的输入，并确认输入和输出属于同一次运行。"
            elif re.split(r"[,，\s]+", payload.input.strip()) != re.split(r"[,，\s]+", rule["input"].strip()):
                reason = "当前证据使用了不同的输入。请用验收卡上的输入重新运行。"
            elif not payload.actual.strip():
                reason = "请补充同一次运行的实际输出或操作现象。"
            else:
                reason = ""
            actual = payload.actual
            passed = not reason and output_matches(rule, actual)
            status = "insufficient" if reason else "passed" if passed else "output-mismatch"
            reason = reason or ("实际结果满足验收规则。" if passed else "实际输出与预期不同。预期：" + rule["expected"])
            now = milliseconds()
            row = {"id": case_id, "name": rule["name"], "input": payload.input,
                   "expected": rule["expected"], "actual": actual, "status": status, "reason": reason}
            result = {"cases": [row], "evidence": payload.model_dump(exclude={"request_id"})}
            report_id = connection.execute(insert(reports).values(run_id=run_id, fingerprint=fingerprint,
                generated_at=now, received_at=now, result=result)).inserted_primary_key[0]
            if issue and issue["status"] in {"待复测", "排查中"} and status != "insufficient":
                event = {"at": now, "report_id": report_id, "observation": "复测通过" if passed else "复测未通过"}
                connection.execute(update(issues).where(issues.c.id == issue["id"]).values(
                    history=[*issue["history"], event], status="已解决" if passed else "排查中"))
            return {**lab_state(connection, run), "duplicate": False}

    def stale_image(connection, run_id, case_id, image, invalidated_at):
        if not image["sha256"]:
            return False
        previous = connection.execute(select(attachments.c.id).where(
            attachments.c.run_id == run_id, attachments.c.sha256 == image["sha256"],
            attachments.c.created_at <= invalidated_at,
            (attachments.c.case_id == case_id) | attachments.c.case_id.is_(None))).first()
        return previous is not None

    def image_content(file):
        data = file.file.read(IMAGE_LIMIT + 1)
        if len(data) > IMAGE_LIMIT:
            raise HTTPException(413, "截图不能超过 4 MB。")
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            ext, mime = ".png", "image/png"
        elif data.startswith(b"\xff\xd8\xff"):
            ext, mime = ".jpg", "image/jpeg"
        elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
            ext, mime = ".webp", "image/webp"
        else:
            raise HTTPException(415, "请上传 PNG、JPEG 或 WebP 图片。")
        return data, ext, mime

    def save_image(connection, run_id, file, content, *, issue_id=None, case_id=None):
        data, ext, mime = content
        sha256 = hashlib.sha256(data).hexdigest()
        existing = connection.execute(select(attachments.c.id).where(
            attachments.c.run_id == run_id, attachments.c.sha256 == sha256,
            attachments.c.issue_id == issue_id, attachments.c.case_id == case_id
        )).scalar_one_or_none()
        if existing is not None:
            return existing, None
        key = uuid4().hex + ext
        file_path = db.files / key
        try:
            file_path.write_bytes(data)
            identifier = connection.execute(insert(attachments).values(run_id=run_id, issue_id=issue_id,
                case_id=case_id, created_at=milliseconds(), sha256=sha256, mime=mime,
                name=Path(file.filename or ("截图" + ext)).name[:240], file_key=key)).inserted_primary_key[0]
            return identifier, file_path
        except BaseException:
            file_path.unlink(missing_ok=True)
            raise

    @app.post("/api/issues/{issue_id}/attachments", status_code=201)
    def save_attachment(issue_id: int, file: UploadFile, student=Depends(active_student)):
        content = image_content(file)
        file_path = None
        try:
            with db.transaction() as connection:
                issue = owned_issue(connection, issue_id, student)
                run = owned_run(connection, issue["run_id"], student)
                _, file_path = save_image(connection, run["id"], file, content, issue_id=issue_id,
                                          case_id=issue["case_id"])
                return lab_state(connection, run)
        except BaseException:
            if file_path:
                file_path.unlink(missing_ok=True)
            raise

    @app.post("/api/runs/{run_id}/cases/{case_id}/attachments", status_code=201)
    def save_evidence_image(run_id: int, case_id: str, file: UploadFile, student=Depends(active_student)):
        content = image_content(file)
        file_path = None
        try:
            with db.transaction() as connection:
                run = owned_run(connection, run_id, student)
                state = lab_state(connection, run)
                rule = next((row for row in state["cases"] if row["id"] == case_id), None)
                if not rule:
                    raise HTTPException(404, "找不到必测项。")
                if "image" not in rule.get("evidence", state["definition"].get("accepted_evidence", ["report"])):
                    raise HTTPException(422, "此用例不接受截图证据。")
                image_id, file_path = save_image(connection, run_id, file, content, case_id=case_id)
            return {"attachment_id": image_id}
        except BaseException:
            if file_path:
                file_path.unlink(missing_ok=True)
            raise

    @app.get("/api/attachments/{attachment_id}")
    def attachment(attachment_id: int, student=Depends(active_student)):
        with db.engine.connect() as connection:
            file = owned_file(connection, attachment_id, student)
        return FileResponse(db.files / file["file_key"], filename=file["name"], media_type=file["mime"])

    @app.get("/api/runs/{run_id}/documents/{document_id}")
    def original(run_id: int, document_id: int, student=Depends(active_student)):
        with db.engine.connect() as connection:
            run = owned_run(connection, run_id, student)
            file = required_row(connection, select(documents).where(
                documents.c.id == document_id, documents.c.version_id == run["version_id"]), "找不到原文。")
        return FileResponse(db.files / file["file_key"], filename=file["name"])

    @app.post("/api/runs/{run_id}/guidance")
    def guidance(run_id: int, payload: Guidance, student=Depends(active_student)):
        with db.engine.connect() as connection:
            state = lab_state(connection, owned_run(connection, run_id, student))
            attachment = None
            image_path = None
            if payload.issue_id:
                selected = next((issue for issue in state["issues"] if issue["id"] == payload.issue_id), None)
                if not selected:
                    raise HTTPException(404, "找不到当前实验的排错记录。")
                state = {**state, "issues": [selected]}
            if payload.attachment_id:
                file = owned_file(connection, payload.attachment_id, student)
                if file["run_id"] != run_id or (payload.issue_id and file["issue_id"] != payload.issue_id):
                    raise HTTPException(404, "找不到当前实验的附件。")
                scoped_issues = [issue for issue in state["issues"] if issue["id"] == file["issue_id"]]
                state = {**state, "issues": scoped_issues}
                image_path = db.files / file["file_key"]
                if payload.use_model:
                    attachment = (file["mime"], image_path.read_bytes())
        answer = local_guidance(state, payload.question)
        result = {**answer, "mode": "local"}
        if payload.use_model:
            result = model_guidance(payload.question, state, answer, attachment, payload.model_id)
        if image_path and not result.get("facts") and screenshot_ocr_available():
            facts = screenshot_facts(windows_ocr(image_path))
            if facts["unclear"]:
                reply = "截图中的关键报错或输入输出无法辨认。请先粘贴终端中第一条完整报错，或上传能看清本次输入与输出的截图。"
            elif facts["error_text"]:
                reply = ("识别到：" + facts["error_text"]
                         + "\n下一步：打开第一处出错位置，检查该行和上一行。使用刚才的命令重试，核对首条报错是否消失。")
            else:
                reply = "已提取截图中可辨认的内容。请对照原图确认本次运行的输入与实际输出，再提交验收。"
            result = {**result, "mode": "local-ocr", "answer": reply, "facts": facts, "provider": "Windows OCR"}
        if image_path and result.get("facts"):
            with db.transaction() as connection:
                owned_file(connection, payload.attachment_id, student)
                connection.execute(update(attachments).where(attachments.c.id == payload.attachment_id)
                    .values(analysis={**result["facts"], "model": result["provider"], "at": milliseconds()}))
        return result

    @app.get("/api/runs/{run_id}/summary")
    def summary(run_id: int, student=Depends(active_student)):
        with db.engine.connect() as connection:
            return summarize(lab_state(connection, owned_run(connection, run_id, student)))

    @app.post("/api/runs/{run_id}/summary")
    def generate_summary(run_id: int, payload: SummaryOptions, student=Depends(active_student)):
        with db.engine.connect() as connection:
            state = lab_state(connection, owned_run(connection, run_id, student))
        result = summarize(state)
        if payload.use_model:
            prompt = ("概括当前学生已经记录的实验经历。只根据这些条目，不添加新行为或结论："
                      + json.dumps([{"id": item["id"], "experience": item["experience"]}
                                    for item in result["topics"]], ensure_ascii=False))[:1500]
            advice = model_guidance(prompt, state, {"answer": "", "citations": []}, None)
            if advice["mode"] == "model":
                result["model_note"] = advice.get("note", "")
            else:
                result["notice"] = "模型暂不可用，已根据本地记录生成总结。"
        return result

    @app.put("/api/runs/{run_id}/reflection")
    def reflect(run_id: int, payload: Reflection, student=Depends(active_student)):
        with db.transaction() as connection:
            run = owned_run(connection, run_id, student)
            state = lab_state(connection, run)
            summarize(state)
            objective = next((item for item in published_objectives(state["definition"]) if item.id == payload.topic_id), None)
            if not objective:
                raise HTTPException(422, "未知知识条目。")
            basis = objective_basis(state, objective)
            verified = eligible(basis) and assessment_matches(objective.self_test, payload.answer, payload.explanation)
            reflection = {**payload.model_dump(exclude={"topic_id"}), "basis": basis, "verified": verified}
            stored = run["reflection"]
            topics = stored.get("topics", {"decimal": stored} if "answer" in stored else {})
            updated = {**stored, "topics": {**topics, payload.topic_id: reflection}}
            if payload.topic_id == "decimal":
                updated.update(reflection)
            connection.execute(update(runs).where(runs.c.id == run_id).values(reflection=updated))
            state["reflection"] = updated
            return summarize(state)

    @app.get("/offline/{name}")
    def offline_asset(name: str):
        if name not in OFFLINE_ASSETS:
            raise HTTPException(404)
        return FileResponse(ROOT.parent / name)

    built = ROOT.parent / "dist"
    if not (built / "index.html").is_file():
        @app.get("/", include_in_schema=False)
        def legacy_workbench():
            return FileResponse(ROOT / "web" / "legacy.html")
    app.mount("/", StaticFiles(directory=built if (built / "index.html").is_file() else ROOT / "web", html=True),
              name="workbench")
    return app


app = create_app()

