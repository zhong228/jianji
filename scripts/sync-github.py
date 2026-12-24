"""将简记工作区源码增量同步到 GitHub 仓库 zhong228/jianji。

本机代理下 git HTTPS 握手不稳定，本脚本直接走 GitHub REST API（Git Data API）
并按 Git blob SHA 做增量比对，仅上传新增或修改的文件。

用法：
    python scripts/sync-github.py                 # 使用默认提交信息
    python scripts/sync-github.py "本次改动说明"   # 自定义提交信息
"""

import base64
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER = "zhong228"
REPO = "jianji"
BRANCH = "main"
API = "https://api.github.com"


def get_token():
    p = subprocess.run(
        ["git", "credential", "fill"],
        input=b"protocol=https\nhost=github.com\n\n",
        capture_output=True,
        cwd=ROOT,
    )
    if p.returncode != 0:
        raise RuntimeError("无法从 Git 凭据管理器读取 GitHub 凭据")
    d = dict(line.split("=", 1) for line in p.stdout.decode("utf-8").splitlines() if "=" in line)
    if "password" not in d:
        raise RuntimeError("Git 凭据管理器中没有 github.com 的令牌")
    return d["password"]


TOKEN = get_token()
HEADERS = {
    "Authorization": "Bearer " + TOKEN,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
}


def api(method, path, body=None, allow_404=False):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method, headers=HEADERS)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")
            if allow_404 and e.code == 404:
                return None
            if e.code in (429, 502, 503) and attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise RuntimeError("API %s %s -> %s: %s" % (method, path, e.code, raw[:400]))
        except Exception as e:
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise RuntimeError("API %s %s -> %s" % (method, path, e))
    raise RuntimeError("unreachable")


def git_blob_sha(data):
    return hashlib.sha1(("blob %d\0" % len(data)).encode("ascii") + data).hexdigest()


IGNORE_DIRS = {".git", "node_modules", "release", "dist", "out", "backup", "jianji-audio", "__pycache__"}
IGNORE_EXTS = {".bak", ".tmp", ".pyc", ".log"}


def local_files():
    """扫描工作区文件；不依赖本地 .git 仓库（源码唯一源为 GitHub）。"""
    result = {}
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS and (not d.startswith(".") or d == ".github")]
        for name in filenames:
            if name.startswith(".") and name not in {".gitignore"}:
                continue
            if os.path.splitext(name)[1] in IGNORE_EXTS:
                continue
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, ROOT).replace("\\", "/")
            with open(full, "rb") as fh:
                data = fh.read()
            result[rel] = (git_blob_sha(data), data)
    return result


def remote_state():
    ref = api("GET", "/repos/%s/%s/git/ref/heads/%s" % (OWNER, REPO, BRANCH), allow_404=True)
    if ref is None:
        return None, {}
    tree = api("GET", "/repos/%s/%s/git/trees/%s?recursive=1" % (OWNER, REPO, BRANCH))
    entries = {item["path"]: item["sha"] for item in tree.get("tree", []) if item["type"] == "blob"}
    return ref["object"]["sha"], entries


def create_initial_commit(local):
    path = ".gitignore" if ".gitignore" in local else next(iter(local))
    created = api("PUT", "/repos/%s/%s/contents/%s" % (OWNER, REPO, path), {
        "message": "初始化仓库",
        "content": base64.b64encode(local[path][1]).decode("ascii"),
        "branch": BRANCH,
    })
    return created["commit"]["sha"]


def main():
    message = sys.argv[1] if len(sys.argv) > 1 else "同步简记开发代码"
    local = local_files()
    parent_sha, remote = remote_state()

    if parent_sha is None:
        parent_sha = create_initial_commit(local)
        _, remote = remote_state()
        print("已初始化 %s 分支" % BRANCH, flush=True)

    changed = []
    deleted = []
    for path, (sha, data) in local.items():
        if remote.get(path) != sha:
            blob = api("POST", "/repos/%s/%s/git/blobs" % (OWNER, REPO), {
                "content": base64.b64encode(data).decode("ascii"),
                "encoding": "base64",
            })
            remote[path] = blob["sha"]
            changed.append(path)
    for path in list(remote):
        if path not in local:
            del remote[path]
            deleted.append(path)

    if not changed and not deleted:
        print("已是最新：%d 个文件，无需同步" % len(local))
        return

    tree_entries = [
        {"path": path, "mode": "100644", "type": "blob", "sha": sha}
        for path, sha in sorted(remote.items())
    ]
    tree = api("POST", "/repos/%s/%s/git/trees" % (OWNER, REPO), {"tree": tree_entries})
    commit = api("POST", "/repos/%s/%s/git/commits" % (OWNER, REPO), {
        "message": message,
        "tree": tree["sha"],
        "parents": [parent_sha],
        "author": {"name": "zhong228", "email": "zhong228@users.noreply.github.com"},
        "committer": {"name": "zhong228", "email": "zhong228@users.noreply.github.com"},
    })
    api("PATCH", "/repos/%s/%s/git/refs/heads/%s" % (OWNER, REPO, BRANCH), {"sha": commit["sha"]})
    print("同步完成：新增/修改 %d，删除 %d，共 %d 个文件" % (len(changed), len(deleted), len(local)))
    print("commit:", commit["sha"])
    for path in changed + deleted:
        print("  %s %s" % ("+" if path in changed else "-", path))


if __name__ == "__main__":
    main()
