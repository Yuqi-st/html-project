import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from uuid import uuid4

from docx import Document
from docx.table import Table
from markdown_it import MarkdownIt
from pypdf import PdfReader
from sqlalchemy import insert, select

from backend.db import Database, documents, versions
from backend.learning import validate_objectives
from backend.model import ocr_image
from backend.ocr import windows_ocr

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("LAB_DATA_DIR", ROOT.parent / ".data"))
ROLES = {"guide", "template", "rubric"}
MAX_FILE = 8 * 1024 * 1024


def ocr_page(path: Path, index: int):
    executable = os.environ.get("LAB_OCR_TESSERACT")
    use_windows = os.environ.get("LAB_OCR_WINDOWS", "").lower() == "true"
    if not executable and not use_windows and not os.environ.get("LAB_OCR_CONNECTION"):
        return ""
    try:
        with tempfile.TemporaryDirectory() as directory:
            output = str(Path(directory) / "page")
            subprocess.run([os.environ.get("LAB_PDF_RENDERER", "pdftoppm"), "-f", str(index), "-l", str(index),
                            "-scale-to", "2200", "-png", "-singlefile", str(path), output],
                           check=True, capture_output=True, timeout=35)
            if executable:
                result = subprocess.run([executable, output + ".png", "stdout", "-l",
                                        os.environ.get("LAB_OCR_LANG", "chi_sim+eng")],
                                        capture_output=True, timeout=45, encoding="utf-8")
                if result.returncode == 0 and result.stdout.strip():
                    return result.stdout.strip()
            if use_windows and (local := windows_ocr(Path(output + ".png"))):
                return local
            return ocr_image(Path(output + ".png").read_bytes())
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return ""


def legacy_word(path: Path):
    converter = os.environ.get("LAB_WORD_CONVERTER")
    if not converter:
        try:
            result = subprocess.run(["node", str(ROOT / "legacy-word.cjs"), str(path.resolve())],
                                    capture_output=True, check=True, timeout=30, encoding="utf-8")
        except (OSError, subprocess.SubprocessError, UnicodeError) as error:
            raise ValueError("无法读取旧版 .doc。请安装 Node.js 并运行 npm ci，或配置 LAB_WORD_CONVERTER。") from error
        paragraphs = result.stdout.replace("\x07", " | ").splitlines()
        return [{"location": f"正文段落 {index}", "text": text.strip(), "extraction": "legacy-doc-text"}
                for index, text in enumerate(paragraphs, 1) if text.strip()]
    with tempfile.TemporaryDirectory() as directory:
        profile = (Path(directory) / "profile").as_uri()
        subprocess.run([converter, "-env:UserInstallation=" + profile, "--headless", "--convert-to", "docx",
                        "--outdir", directory, str(path)], check=True, capture_output=True, timeout=60)
        return [{**part, "extraction": "converted-docx"} for part in parse_source(Path(directory) / (path.stem + ".docx"))]


def parse_source(path: Path):
    if not path.is_file() or path.stat().st_size > MAX_FILE:
        raise ValueError("资料不存在或超过 8 MB。")
    if path.suffix.lower() == ".md":
        lines = path.read_text(encoding="utf-8-sig").splitlines()
        tokens = MarkdownIt().parse("\n".join(lines))
        headings = [(token.map[0], token.map[1], tokens[i + 1].content)
                    for i, token in enumerate(tokens) if token.type == "heading_open"]
        boundaries = [(0, 0, "正文")] + headings
        return [{"location": f"{title}（第 {start + 1}–{end} 行）", "text": text}
                for i, (_, start, title) in enumerate(boundaries)
                if (end := boundaries[i + 1][0] if i + 1 < len(boundaries) else len(lines)) > start
                and (text := "\n".join(lines[start:end]).strip())]
    if path.suffix.lower() == ".pdf":
        reader = PdfReader(path)
        if len(reader.pages) > 60:
            raise ValueError("单个 PDF 最多 60 页。")
        parts = []
        for index, page in enumerate(reader.pages, 1):
            text = (page.extract_text() or "").strip()
            weak = not text or "�" in text or not any(char.isalnum() for char in text)
            extracted = ocr_page(path, index) if weak else ""
            parts.append({"location": f"第 {index} 页", "text": extracted or text,
                          "needs_review": weak, "extraction": "ocr" if extracted else "pdf-text"})
        return parts
    if path.suffix.lower() == ".docx":
        sections = []
        title, location, chunks = "正文", 1, []
        for index, block in enumerate(Document(path).iter_inner_content(), 1):
            if isinstance(block, Table):
                chunks += [" | ".join(cell.text for cell in row.cells) for row in block.rows]
            elif block.style and block.style.name.startswith("Heading"):
                if chunks:
                    sections.append({"location": f"{title}（段落 {location}）", "text": "\n".join(chunks)})
                title, location, chunks = block.text, index, []
            elif block.text.strip():
                chunks.append(block.text)
        if chunks:
            sections.append({"location": f"{title}（段落 {location}）", "text": "\n".join(chunks)})
        return sections
    if path.suffix.lower() == ".doc":
        return legacy_word(path)
    raise ValueError("支持 .md、.pdf、.docx 和可转换的 .doc。")


def prepare(manifest: Path):
    data = json.loads(manifest.read_text(encoding="utf-8-sig"))
    if not re.fullmatch(r"[a-z0-9-]{1,60}", data["slug"]) or type(data["version"]) is not int or data["version"] < 1:
        raise ValueError("请填写有效的实验标识与正整数版本号。")
    for key in ("steps", "cases"):
        entries = data[key]
        ids = {row["id"] for row in entries}
        if not entries or len(ids) != len(entries):
            raise ValueError(f"{key} 缺失或标识重复。")
    for rule in data["cases"]:
        if rule["kind"] not in {"empty", "invalid", "stats", "average", "observation"}:
            raise ValueError("未知验收比较规则。")
        if not isinstance(rule["input"], str) or not rule["expected"].strip():
            raise ValueError("每项验收须填写测试输入和通过标准。")
        if rule["kind"] in {"stats", "average"}:
            fields = {"count", "average", "max"} if rule["kind"] == "stats" else {"average"}
            if not fields <= set(rule.get("expect", {})):
                raise ValueError("验收卡缺少数值通过标准。")
    specs = data.pop("documents")
    roles = [item["role"] for item in specs]
    if any(roles.count(role) != 1 for role in ROLES) or set(roles) - ROLES - {"shared"}:
        raise ValueError("请分别提供指导书、报告模板和验收要求。")
    sources = []
    for spec in specs:
        file = (manifest.parent / spec["path"]).resolve()
        if not file.is_relative_to(manifest.resolve().parent):
            raise ValueError("资料文件必须位于清单目录内。")
        try:
            parts = parse_source(file)
        except Exception as error:
            if not file.is_file() or file.stat().st_size > MAX_FILE:
                raise
            parts = [{"location": "原文件", "text": "", "needs_review": True,
                      "extraction": "failed", "diagnostic": str(error)[:250]}]
        if not parts:
            parts = [{"location": "正文", "text": "", "needs_review": True}]
        sources.append((spec["role"], file, parts))
    if not any(part.get("extraction") == "failed" for _, _, parts in sources for part in parts):
        validate_objectives(data, sources)
        for requirement in data.get("requirements", []):
            if not requirement["keywords"] or not requirement["sources"]:
                raise ValueError("课程要求须提供检索词及原文出处。")
            for source in requirement["sources"]:
                if not any(source["section"] in part["location"] and source["value"] in part["text"]
                           for role, _, parts in sources if role == source["role"] for part in parts):
                    raise ValueError("课程要求的原文与所选小节不一致。")
    return data, sources


def publish(db: Database, manifest: Path, *, if_missing=False):
    definition, sources = prepare(manifest)
    if any(part.get("extraction") == "failed" for _, _, parts in sources for part in parts):
        raise ValueError("存在解析失败的资料，请查看预览并修正文档后再发布。")
    keys = []
    try:
        with db.transaction() as connection:
            existing = connection.execute(select(versions.c.id).where(
                versions.c.slug == definition["slug"], versions.c.version == definition["version"])).scalar_one_or_none()
            if existing is not None:
                if if_missing:
                    return existing
                raise ValueError("该版本已经存在。请使用新的版本号发布。")
            version_id = connection.execute(insert(versions).values(
                slug=definition["slug"], version=definition["version"],
                definition=definition)).inserted_primary_key[0]
            for role, file, parts in sources:
                key = uuid4().hex + file.suffix.lower()
                keys.append(key)
                (db.files / key).write_bytes(file.read_bytes())
                connection.execute(insert(documents).values(version_id=version_id,
                    role=role, name=file.name, file_key=key, sections=parts))
            return version_id
    except BaseException:
        for key in keys:
            (db.files / key).unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="核对或发布实验资料版本。")
    parser.add_argument("action", choices=["preview", "publish"])
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    definition, docs = prepare(args.manifest)
    if args.action == "preview":
        print(json.dumps({"title": definition["title"], "version": definition["version"], "documents": [
            {"role": role, "name": file.name, "sections": parts} for role, file, parts in docs]},
            ensure_ascii=False, indent=2))
    else:
        db = Database(DATA)
        db.upgrade()
        print("已发布实验资料版本", publish(db, args.manifest))

