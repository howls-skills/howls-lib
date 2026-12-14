#!/usr/bin/env python3
"""Đọc / kiểm cấu hình dự án howls-tester `.howls-tester.json` (schema: tester-run references/conventions.md § 1).

  tester_config.py [--config FILE] show            in cấu hình hiệu lực (đã điền mặc định) dạng JSON
  tester_config.py [--config FILE] get <khoá.con>   in một giá trị (VD testlog_dir, api.base_url)
  tester_config.py [--config FILE] check [--need web|api ...]
        kiểm khoá bắt buộc + khoá theo loại ứng dụng (mặc định theo app_types); API: biến môi trường
        api.token_env phải có (chỉ kiểm có / không, không bao giờ in giá trị)
  tester_config.py --self-check
Tìm file: --config, rồi ./.howls-tester.json, rồi <git top-level>/.howls-tester.json.
Mã thoát: 0 đủ · 1 thiếu (in danh sách khoá cần hỏi người dùng một lần) · 2 sai tham số. Chỉ đọc.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

NAME = ".howls-tester.json"
DEFAULTS = {"testlog_dir": ".howl/tester", "browser": "orca", "tmp_dir": ".playwright-mcp/tmp",
            "report_name": "Report_{feature}_{date}.md"}
REQUIRED = ["project", "file_prefix", "tester", "app_types"]
NEED = {"web": ["site_url"], "api": ["api.base_url", "api.auth", "api.token_env"]}


def find(config=None):
    """Đường dẫn file cấu hình, hoặc None."""
    if config:
        return Path(config)
    if Path(NAME).is_file():
        return Path(NAME)
    try:
        top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    except OSError:
        top = ""
    return Path(top) / NAME if top and (Path(top) / NAME).is_file() else None


def yaml_test_url(root):
    """envs.test.url trong .howl/config.yaml (đọc theo thụt lề, đủ cho khoá lồng đơn giản)."""
    p = Path(root) / ".howl/config.yaml"
    if not p.is_file():
        return ""
    path, stack = ["envs", "test", "url"], []
    for line in p.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^(\s*)([\w.-]+):\s*(.*?)\s*(?:#.*)?$", line)
        if not m:
            continue
        ind = len(m.group(1))
        stack = [(i, k) for i, k in stack if i < ind] + [(ind, m.group(2))]
        if [k for _, k in stack] == path:
            return m.group(3).strip("'\"")
    return ""


def load(config=None):
    """(cấu hình hiệu lực, đường dẫn file | None). Thiếu file → ({mặc định}, None)."""
    path = find(config)
    cfg = json.loads(path.read_text(encoding="utf-8")) if path and path.is_file() else {}
    eff = {**DEFAULTS, **{k: v for k, v in cfg.items() if v not in (None, "")}}
    if not eff.get("site_url"):
        url = yaml_test_url(path.parent if path else ".")
        if url:
            eff["site_url"] = url
    return eff, path


def get(cfg, key):
    v = cfg
    for k in key.split("."):
        v = v.get(k) if isinstance(v, dict) else None
    return v


def check(cfg, need=None):
    """Danh sách lỗi (rỗng = đủ)."""
    errs = [f"thiếu khoá {k}" for k in REQUIRED if get(cfg, k) in (None, "", [])]
    types = cfg.get("app_types") or []
    bad = [t for t in types if t not in NEED]
    if bad:
        errs.append(f"app_types có giá trị lạ: {', '.join(map(str, bad))} (chỉ web, api)")
    if cfg.get("browser") not in ("orca", "playwright"):
        errs.append(f"browser = {cfg.get('browser')!r}, chỉ orca | playwright")
    for t in need or [t for t in types if t in NEED]:
        errs += [f"thiếu khoá {k} (test {t})" for k in NEED[t] if get(cfg, k) in (None, "")]
        if t == "api" and get(cfg, "api.token_env") and not os.environ.get(get(cfg, "api.token_env")):
            errs.append(f"biến môi trường {get(cfg, 'api.token_env')} chưa đặt (nhờ người dùng export, không hỏi giá trị)")
    return errs


def self_check():
    d = Path(tempfile.mkdtemp(prefix="tester_config-"))
    (d / ".howl").mkdir()
    (d / ".howl/config.yaml").write_text("envs:\n  dev:\n    url: http://dev\n  test:\n    url: 'http://test' # môi trường test\n", encoding="utf-8")
    f = d / NAME
    f.write_text(json.dumps({"project": "P", "file_prefix": "P_", "tester": "T", "app_types": ["web", "api"],
                             "api": {"base_url": "http://api", "auth": "Bearer", "token_env": "HOWLS_SELF_CHECK_TOKEN"}}), encoding="utf-8")
    cfg, path = load(f)
    assert path == f and cfg["testlog_dir"] == ".howl/tester" and cfg["site_url"] == "http://test", cfg
    os.environ.pop("HOWLS_SELF_CHECK_TOKEN", None)
    errs = check(cfg)
    assert errs == ["biến môi trường HOWLS_SELF_CHECK_TOKEN chưa đặt (nhờ người dùng export, không hỏi giá trị)"], errs
    os.environ["HOWLS_SELF_CHECK_TOKEN"] = "x"
    assert check(cfg) == [] and check(cfg, ["web"]) == []
    f.write_text(json.dumps({"project": "P", "app_types": ["api"], "browser": "chrome"}), encoding="utf-8")
    errs = check(load(f)[0])
    assert errs == ["thiếu khoá file_prefix", "thiếu khoá tester", "browser = 'chrome', chỉ orca | playwright",
                    "thiếu khoá api.base_url (test api)", "thiếu khoá api.auth (test api)", "thiếu khoá api.token_env (test api)"], errs
    assert get(load(f)[0], "api.base_url") is None
    print("SELF-CHECK OK: tester_config (mặc định, site_url từ .howl/config.yaml, check web/api, biến token)")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config")
    ap.add_argument("--self-check", action="store_true")
    sub = ap.add_subparsers(dest="cmd")
    sub.add_parser("show")
    g = sub.add_parser("get")
    g.add_argument("key")
    c = sub.add_parser("check")
    c.add_argument("--need", action="append", choices=sorted(NEED))
    a = ap.parse_args()
    if a.self_check:
        self_check()
        return 0
    if not a.cmd:
        ap.print_help()
        return 2
    cfg, path = load(a.config)
    if a.cmd == "show":
        print(json.dumps(cfg, ensure_ascii=False, indent=2))
        print(f"nguồn: {path or 'chưa có ' + NAME + ' (chỉ mặc định)'}", file=sys.stderr)
        return 0
    if a.cmd == "get":
        v = get(cfg, a.key)
        if v is None:
            print(f"không có khoá {a.key}", file=sys.stderr)
            return 1
        print(json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v)
        return 0
    errs = ([f"chưa có {NAME} ở thư mục làm việc / git top-level"] if path is None else []) + check(cfg, a.need)
    for e in errs:
        print(f"- {e}")
    print(f"CONFIG: {'thiếu ' + str(len(errs)) + ' mục — hỏi người dùng một lần rồi ghi file' if errs else 'đủ'} ({path or NAME})")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
