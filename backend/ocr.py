import os
import re
import subprocess
from pathlib import Path


def windows_ocr(path):
    if os.name != "nt":
        return ""
    try:
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-File",
            str(Path(__file__).with_name("windows-ocr.ps1")), str(path.resolve())],
            capture_output=True, timeout=22, encoding="utf-8", errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
        return result.stdout.strip()[:18000] if result.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def screenshot_facts(transcript):
    lines = [re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", line.strip())
             for line in transcript.splitlines() if line.strip()]
    command = next((line for line in lines if re.search(r"\b(?:java|javac|node|python)\s+\S+", line)), "")
    error = next((line for line in lines if re.search(r"exception|error\s*[:：]|错误|异常", line, re.I)), "")
    code = re.search(r"\b\w+\.(?:java|js|py)\s*[:：]\s*\d+", transcript)
    shown_input = next((match[1] for line in lines
                        if (match := re.search(r"^(?:输入|input)\s*[:：]\s*(.+)$", line, re.I))), "")
    outputs = [line for line in lines if re.search(r"^(?:人数|平均分|最高分|输出|output)\s*[:：]", line, re.I)]
    return {"command": command[:600], "error_text": error[:1500], "code_location": code[0] if code else "",
            "visible_input": shown_input[:1000], "visible_output": "\n".join(outputs)[:1800],
            "transcript": transcript[:6000], "unclear": not bool(command or error or shown_input or outputs)}


def screenshot_ocr_available():
    return os.name == "nt" and os.environ.get("LAB_SCREENSHOT_OCR", "true").lower() == "true"
