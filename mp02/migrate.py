#!/usr/bin/env python3
"""MP02: reproduce pinned JamOS media in one dedicated storage repository.

Only the explicitly inventoried MP3/MP4 blobs are copied. Git blob identity,
size, known SHA-256 and actual media stream metadata are verified before a
manifest can be generated. No credentials or source project mutations.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import quote
from urllib.request import Request, urlopen

SOURCE = "jacobabrahammartin/JamOS-XR"
BUDGET = 950_000_000
BLOB_LIMIT = 100 * 1024 * 1024 - 1
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")
HASH = re.compile(r"[0-9a-f]{64}\Z")
SCOPES = {"web", "xr", "shared", "unassigned"}

# region Inventory and source integrity
def require(condition, message):
    if not condition:
        raise ValueError(message)


def load_plan(path, kind):
    plan = json.loads(path.read_text(encoding="utf-8"))
    source = plan["source"]
    require(plan["schemaVersion"] == 1 and plan["pass"] == "MP02", "Invalid inventory.")
    require(source["repository"] == SOURCE and SHA.fullmatch(source["ref"]), "Invalid pinned source.")
    entries = [item for item in plan["entries"] if item["kind"] == kind]
    require(entries and len({item["id"] for item in entries}) == len(entries), "Duplicate or missing IDs.")
    for item in entries:
        rel = item["localPath"]
        parts = PurePosixPath(rel).parts
        require(ID.fullmatch(item["id"]) and len(item["id"]) <= 100 and item["scope"] in SCOPES, "Invalid media identity.")
        require(isinstance(item["title"], str) and 0 < len(item["title"].strip()) <= 150, "Invalid title.")
        require(parts and not rel.startswith("/") and all(p not in {".", ".."} for p in rel.split("/")) and "\\" not in rel,
                "Unsafe source path.")
        require(item["sourcePath"] == "site/" + rel and SHA.fullmatch(item["gitBlob"]), "Invalid source blob.")
        require(0 < item["bytes"] <= BLOB_LIMIT, "Unsupported Git blob size.")
        require("sha256" not in item or HASH.fullmatch(item["sha256"]), "Invalid expected SHA-256.")
        require(rel.lower().endswith(".mp3" if kind == "audio" else ".mp4"), "Wrong media kind.")
        require(rel.startswith(("audio/", "src/xr/gateway/runtime-assets/audio/") if kind == "audio" else ("videos/", "projects_subdirs/")),
                "Source path outside allowlist.")
    require(sum(item["bytes"] for item in entries) < BUDGET, "Initial target exceeds distribution budget.")
    return plan, entries


def fingerprints(path):
    size = path.stat().st_size
    git = hashlib.sha1(f"blob {size}\0".encode())
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            git.update(block)
            digest.update(block)
    return size, git.hexdigest(), digest.hexdigest()


def verify(path, item):
    size, git, digest = fingerprints(path)
    require(size == item["bytes"] and git == item["gitBlob"], f"Source Git integrity failed: {item['id']}")
    require(not item.get("sha256") or digest == item["sha256"], f"Source SHA-256 mismatch: {item['id']}")
    return digest


def download(item, ref, output):
    url = f"https://raw.githubusercontent.com/{SOURCE}/{ref}/{quote(item['sourcePath'], safe='/')}"
    # Each request is bounded and retried independently. Never retain corrupt bytes.
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={"User-Agent": "JAMos-MP02-Migration", "Accept": "application/octet-stream"}), timeout=120) as response, output.open("wb") as sink:
                require(response.geturl().startswith("https://raw.githubusercontent.com/"), "Unexpected source redirect.")
                total = 0
                while block := response.read(1024 * 1024):
                    total += len(block)
                    require(total <= item["bytes"], "Source exceeded pinned size.")
                    sink.write(block)
            return verify(output, item)
        except (OSError, ValueError) as error:
            output.unlink(missing_ok=True)
            if attempt == 2:
                raise RuntimeError(f"Download failed for {item['id']}: {error}") from error
            time.sleep(2 ** attempt)
    raise RuntimeError("Unreachable download state.")
# endregion

# region Immutable media and registration
def inspect(path, kind):
    raw = subprocess.check_output(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)], text=True)
    probe = json.loads(raw)
    streams = [s for s in probe["streams"] if s["codec_type"] == kind and not s.get("disposition", {}).get("attached_pic")]
    require(streams, "Expected media stream missing.")
    codec = streams[0]["codec_name"]
    require(codec == ("mp3" if kind == "audio" else "h264"), f"Unsupported browser codec: {codec}")
    duration = float(probe["format"]["duration"])
    require(math.isfinite(duration) and duration > 0, "Invalid duration.")
    # Decode actual first frame/sample; never treat metadata alone as playback proof.
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-map",
                    "0:a:0" if kind == "audio" else "0:v:0", "-t", "0.25", "-f", "null", "-"], check=True)
    return round(duration, 3)


def transfer(root, item, ref, cached_source=None):
    kind, media_id = item["kind"], item["id"]
    name = "track.mp3" if kind == "audio" else "video.mp4"
    prefix = root / "streams" / kind / media_id
    require(prefix.resolve().is_relative_to(root.resolve()), "Target escapes storage root.")
    prefix.mkdir(parents=True, exist_ok=True)
    # Use the verified Git blob identity as stable revision, not mutable time.
    revision = item["gitBlob"]
    target = prefix / revision / name
    if target.exists():
        digest = verify(target, item)
        duration = inspect(target, kind)
    else:
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            payload = Path(tmp) / name
            if cached_source is not None:
                shutil.copyfile(cached_source / item["sourcePath"], payload)
                digest = verify(payload, item)
            else:
                digest = download(item, ref, payload)
            duration = inspect(payload, kind)
            target.parent.mkdir(parents=True, exist_ok=True)
            payload.replace(target)
    result = dict(id=media_id, kind=kind, title=item["title"], scope=item["scope"],
                  revision=revision, duration=duration, localPath=item["localPath"],
                  sourceBlob=item["gitBlob"], sourceRef=ref,
                  sources=[dict(format="mp3" if kind == "audio" else "mp4", target=kind,
                                path=target.relative_to(root).as_posix(), bytes=item["bytes"], sha256=digest)])
    if item.get("preserveLocal"):
        result["preserveLocal"] = True
    print(f"Verified {kind}:{media_id} — {item['bytes']:,} bytes", flush=True)
    return result


def migrate(root, inventory, kind, cached_source=None):
    plan, items = load_plan(inventory, kind)
    root = root.resolve()
    manifest_path = root / "storage-manifest.json"
    existing = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"entries": []}
    require(not existing["entries"] or existing.get("kind") == kind, "Storage manifest kind mismatch.")
    # Existing extra entries (future uploads) survive repeat bootstrap.
    previously = {item["id"]: item for item in existing["entries"]}
    require(len(previously) == len(existing["entries"]), "Duplicate storage IDs.")
    planned_paths = {f"streams/{kind}/{item['id']}/{item['gitBlob']}/" + ("track.mp3" if kind=="audio" else "video.mp4"):item["bytes"] for item in items}
    sizes = {p.relative_to(root).as_posix():p.stat().st_size for p in (root/"streams").rglob("*") if p.is_file()}
    sizes.update(planned_paths)
    require(sum(sizes.values()) < BUDGET, "Target distribution budget exceeded; no catalog update.")
    with ThreadPoolExecutor(max_workers=2) as pool:
        migrated = list(pool.map(lambda item: transfer(root, item, plan["source"]["ref"], cached_source), items))
    merged = {**previously, **{entry["id"]:entry for entry in migrated}}
    result = {"schemaVersion":1, "pass":"MP02", "kind":kind, "source":plan["source"], "entries":list(merged.values())}
    manifest_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Manifest: {len(merged)} {kind} entries", flush=True)
    return result


def stage(root, destination):
    root, destination = root.resolve(), destination.resolve()
    require(not destination.exists(), "Stage must be fresh.")
    manifest = json.loads((root/"storage-manifest.json").read_text())
    files = [p for p in (root/"streams").rglob("*") if p.is_file()]
    require(sum(p.stat().st_size for p in files) < BUDGET, "Pages artifact exceeds budget.")
    for entry in manifest["entries"]:
        for source in entry["sources"]:
            path = root / source["path"]
            require(path.resolve().is_relative_to(root/"streams") and path.is_file(), "Missing or unsafe stream.")
            size, _, digest = fingerprints(path)
            require(size == source["bytes"] and digest == source["sha256"], "Staged stream integrity drift.")
    shutil.copytree(root/"streams", destination/"streams")
    shutil.copyfile(root/"storage-manifest.json", destination/"storage-manifest.json")
    (destination/".nojekyll").write_text("")
    (destination/"index.html").write_text("<!doctype html><meta charset=utf-8><title>JAMos media storage</title><p>JAMos media storage. <a href='../JAMosMediaPlayer/'>Open media player</a>.</p>")
# endregion


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["migrate", "stage"])
    parser.add_argument("--root", type=Path, default=Path("."))
    parser.add_argument("--kind", choices=["audio", "video"])
    parser.add_argument("--inventory", type=Path, default=Path("mp02/inventory.json"))
    parser.add_argument("--destination", type=Path, default=Path("pages-output"))
    parser.add_argument("--cached-source", type=Path, help="Optional local fixture for offline verification.")
    args = parser.parse_args()
    if args.mode == "migrate":
        require(args.kind, "Storage kind required.")
        migrate(args.root, args.inventory, args.kind, args.cached_source)
    else:
        stage(args.root, args.destination)


if __name__ == "__main__":
    main()
