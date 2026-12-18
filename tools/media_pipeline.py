#!/usr/bin/env python3
"""MP01: reproducible offline packaging, validation and optional Git publishing.

The package is inert ZIP data, not a player release. The browser publisher imports
it; the Git publisher is an alternative for authenticated desktop clones and
large byte-identical MP3s. No credentials are read by this module.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
import zipfile

SITE_BUDGET = 950_000_000
GIT_BLOB_BUDGET = 100 * 1024 * 1024 - 1
BROWSER_BLOB_BUDGET = 90 * 1024 * 1024
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
REV = re.compile(r"[a-zA-Z0-9-]{1,100}\Z")
SCOPES = {"shared", "web", "xr", "unassigned"}
MEDIA_EXTENSIONS = {".mp3", ".mp4", ".m3u8", ".ts"}
PACKAGE_MANIFEST = "mp01-package.json"


# region File and metadata contracts

def require(condition, message: str) -> None:
    if not condition:
        raise ValueError(message)


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def git_blob_sha(path: Path) -> str:
    digest = hashlib.sha1(f"blob {path.stat().st_size}\0".encode())
    with path.open("rb") as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(data)
    return digest.hexdigest()


def safe_path(name: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z0-9._/-]+", name)) and all(
        part and part not in {".", ".."} and not part.startswith(".git")
        for part in name.split("/")
    )


def json_text(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def run(*args: str, cwd: Path | None = None) -> str:
    return subprocess.check_output(args, cwd=cwd, text=True, stderr=subprocess.PIPE).strip()


def inspect(source: Path, kind: str) -> dict:
    probe = json.loads(run("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(source)))
    duration = float(probe["format"]["duration"])
    require(math.isfinite(duration) and duration > 0, "Missing or invalid media duration.")
    candidates = [stream for stream in probe["streams"] if stream["codec_type"] == kind and not stream.get("disposition", {}).get("attached_pic")]
    require(bool(candidates), f"No usable {kind} stream.")
    primary = candidates[0]
    return {"duration": round(duration, 3), "codec": primary["codec_name"],
            **({"width": primary["width"], "height": primary["height"]} if kind == "video" else
               {"channels": primary["channels"], "sampleRate": int(primary["sample_rate"])})}


# endregion

# region Offline packaging

def encode_hls(source: Path, output: Path, details: dict, heights: list[int]) -> list[Path]:
    """Package VOD variants. Preserve aspect, never upscale, align keyframes."""
    output.mkdir(parents=True, exist_ok=True)
    selected = sorted({height for height in heights if 0 < height <= details["height"]})
    if not selected:
        selected = [details["height"] - details["height"] % 2]
    require(all(height >= 2 for height in selected), "Invalid rendition height.")
    variants: list[tuple[int, int, int, str]] = []
    for height in selected:
        height -= height % 2
        width = max(2, round(details["width"] * height / details["height"] / 2) * 2)
        kbps = 800 if height <= 360 else 1800 if height <= 540 else 3000 if height <= 720 else 5500 if height <= 1080 else 10000
        stem = f"v{height}"
        command = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(source),
                   "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
                   "-vf", f"scale={width}:{height}:flags=lanczos,setsar=1", "-c:v", "libx264", "-preset", "medium",
                   "-pix_fmt", "yuv420p", "-b:v", f"{kbps}k", "-maxrate", f"{int(kbps*1.2)}k", "-bufsize", f"{kbps*2}k",
                   "-force_key_frames", "expr:gte(t,n_forced*4)", "-sc_threshold", "0",
                   "-c:a", "aac", "-b:a", "128k", "-hls_time", "4", "-hls_playlist_type", "vod",
                   "-hls_flags", "independent_segments", "-hls_segment_filename", str(output / f"{stem}-%05d.ts"),
                   str(output / f"{stem}.m3u8")]
        subprocess.run(command, check=True)
        variants.append((height, width, int((kbps*1.3+128)*1000), stem))
    # Peak bandwidth is derived conservatively from actual segment size/duration.
    lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"]
    for height, width, bandwidth, stem in variants:
        duration = None
        for line in (output / f"{stem}.m3u8").read_text().splitlines():
            if line.startswith("#EXTINF:"):
                duration = float(line.split(":",1)[1].split(",")[0])
            elif line and not line.startswith("#") and duration:
                bandwidth = max(bandwidth, math.ceil((output / line).stat().st_size * 8 / duration))
        lines += [f"#EXT-X-STREAM-INF:BANDWIDTH={bandwidth},RESOLUTION={width}x{height}", f"{stem}.m3u8"]
    (output / "index.m3u8").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return sorted(output.iterdir())


def prepare(source: Path, output_zip: Path, *, kind: str, media_id: str, title: str,
            scope: str, mode: str, heights: list[int]) -> dict:
    require(bool(ID.fullmatch(media_id)) and len(media_id) <= 100, "Use a canonical lowercase media ID.")
    require(0 < len(title.strip()) <= 150 and scope in SCOPES, "Invalid title or scope.")
    require(source.is_file(), "Source is not a file.")
    require((kind, mode) in {("audio", "original"), ("video", "original"), ("video", "hls")}, "Unsupported delivery mode.")
    details = inspect(source, kind)
    source_hash = sha256(source)
    with tempfile.TemporaryDirectory(prefix="jamos-media-") as directory:
        root = Path(directory)
        files_dir = root / "assets"
        files_dir.mkdir()
        if mode == "hls":
            paths = encode_hls(source, files_dir, details, heights)
            primary, fmt = "index.m3u8", "hls"
        else:
            fmt = "mp3" if kind == "audio" else "mp4"
            require(source.suffix.lower() == "." + fmt, f"Original delivery requires .{fmt}.")
            require(source.stat().st_size <= GIT_BLOB_BUDGET, "Original exceeds GitHub's single-blob limit; retain the master and package a streamable derivative separately.")
            require(kind != "audio" or details["codec"] == "mp3", "Original audio must be valid MP3.")
            require(kind != "video" or details["codec"] == "h264", "Use HLS preparation for a non-H.264 MP4.")
            primary = "track.mp3" if kind == "audio" else "video.mp4"
            target = files_dir / primary
            shutil.copyfile(source, target)
            paths = [target]
        contents = {path.name: {"bytes": path.stat().st_size, "sha256": sha256(path)} for path in paths}
        require(all(0 < item["bytes"] <= GIT_BLOB_BUDGET for item in contents.values()), "A packaged file exceeds the Git blob budget.")
        # Include published output hashes and source metadata, preserving immutable revisions.
        revision = hashlib.sha256(json.dumps({"kind":kind,"id":media_id,"title":title,"scope":scope,
             "files":contents,"source":source_hash}, sort_keys=True).encode()).hexdigest()[:24]
        prefix = f"streams/{kind}/{media_id}/{revision}/"
        entry = {"id":media_id,"kind":kind,"title":title,"scope":scope,"revision":revision,
                 "duration":details["duration"],"sources":[{"format":fmt,"path":prefix+primary,**contents[primary]}]}
        manifest = {"schemaVersion":1,"entry":entry,"sourceSha256":source_hash,"inspection":details,
                    "files":{prefix+name:meta for name,meta in contents.items()}}
        output_zip.parent.mkdir(parents=True, exist_ok=True)
        require(not output_zip.exists(), "Output package exists; choose a new path.")
        with zipfile.ZipFile(output_zip,"x",compression=zipfile.ZIP_STORED) as archive:
            archive.writestr(PACKAGE_MANIFEST,json_text(manifest))
            for path in paths:
                archive.write(path,prefix+path.name)
        verify_package(output_zip)
        return manifest


# endregion

# region Manifest and playlist verification

def validate_hls(texts: dict[str,str], paths: set[str], main: str) -> None:
    visited: set[str] = set()
    used: set[str] = set()
    def visit(path: str, ancestors: frozenset[str]) -> None:
        require(path not in ancestors, "Cyclic HLS playlist.")
        if path in visited:
            return
        visited.add(path)
        used.add(path)
        text = texts[path]
        require(text.startswith("#EXTM3U"), "Invalid HLS playlist.")
        require(not any('URI=' in line.upper() for line in text.splitlines()), "External or additional URI attributes unsupported.")
        refs = [line.strip() for line in text.splitlines() if line.strip() and not line.startswith("#")]
        require(bool(refs), "Empty HLS playlist.")
        parent = str(PurePosixPath(path).parent) + "/"
        master = any(line.startswith("#EXT-X-STREAM-INF:") for line in text.splitlines())
        require(master or "#EXT-X-ENDLIST" in text, "Only complete VOD media playlists are accepted.")
        for ref in refs:
            require(bool(re.fullmatch(r"[A-Za-z0-9_-]+\.(?:m3u8|ts)",ref)), "Unsafe HLS reference.")
            target = parent + ref
            require(target in paths, "Missing HLS dependency: " + target)
            used.add(target)
            if master:
                require(target.endswith(".m3u8") and target in texts, "Master must reference media playlists.")
                visit(target, ancestors | {path})
            else:
                require(target.endswith(".ts"), "Media playlist must reference local segments.")
    visit(main, frozenset())
    require(visited == set(texts) and used == paths, "Unreferenced media files in publication.")


def verify_package(package: Path) -> dict:
    with zipfile.ZipFile(package) as archive:
        infos = archive.infolist()
        names = [item.filename for item in infos]
        require(1 < len(names) <= 5000 and len(set(names)) == len(names), "Invalid ZIP entry count or duplicates.")
        require(PACKAGE_MANIFEST in names and archive.getinfo(PACKAGE_MANIFEST).file_size <= 2*1024*1024, "Missing package manifest.")
        manifest = json.loads(archive.read(PACKAGE_MANIFEST))
        entry = manifest["entry"]
        require(manifest["schemaVersion"] == 1 and entry["kind"] in {"audio","video"} and ID.fullmatch(entry["id"]) and len(entry["id"])<=100, "Invalid publication identity.")
        require(entry["scope"] in SCOPES and REV.fullmatch(entry["revision"]) and 0 < len(entry["title"].strip()) <= 150, "Invalid publication metadata.")
        require(math.isfinite(entry["duration"]) and entry["duration"] > 0,"Invalid duration.")
        prefix = f"streams/{entry['kind']}/{entry['id']}/{entry['revision']}/"
        files=manifest["files"]
        require(set(names)==set(files)|{PACKAGE_MANIFEST},"ZIP and manifest differ.")
        require(sum(info.file_size for info in infos) < SITE_BUDGET,"Package exceeds site budget.")
        texts={}
        for path,meta in files.items():
            require(safe_path(path) and path.startswith(prefix) and "/" not in path[len(prefix):] and PurePosixPath(path).suffix in MEDIA_EXTENSIONS,"Unsafe media path.")
            size=archive.getinfo(path).file_size
            require(0<size<=GIT_BLOB_BUDGET and size==meta["bytes"],"Invalid file size.")
            with archive.open(path) as handle:
                require(hashlib.file_digest(handle,"sha256").hexdigest()==meta["sha256"],"Hash mismatch: "+path)
            if path.endswith(".m3u8"):
                require(size<=2*1024*1024,"Oversized playlist.")
                texts[path]=archive.read(path).decode()
        sources=entry["sources"]
        require(len(sources)==1,"MP01 package requires a single publication source.")
        src=sources[0]
        ext={"audio":{"mp3":".mp3"},"video":{"mp4":".mp4","hls":".m3u8"}}[entry["kind"]].get(src["format"])
        require(ext and src["path"] in files and src["path"].endswith(ext) and files[src["path"]]=={"bytes":src["bytes"],"sha256":src["sha256"]},"Source contract mismatch.")
        if src["format"]=="hls":
            validate_hls(texts,set(files),src["path"])
        else:
            require(len(files)==1,"Unexpected extra progressive source files.")
        return manifest


# endregion

# region Git-backed publisher (desktop fallback; no credential persistence)

def merge_catalog(catalog: dict, entry: dict) -> dict:
    require(catalog.get("schemaVersion")==1 and isinstance(catalog.get("entries"),list),"Invalid target catalog.")
    entries=catalog["entries"]
    keys=[(value["kind"],value["id"]) for value in entries]
    require(len(set(keys))==len(keys),"Duplicate existing catalog IDs.")
    key=(entry["kind"],entry["id"])
    match=[value for value in entries if (value["kind"],value["id"])==key]
    require(not match or match[0]["revision"] != entry["revision"],"Publication revision already registered.")
    require(not match or not match[0].get("legacy"),"Legacy presentation IDs are reserved; use existing publisher or a new ID.")
    result=[entry if (value["kind"],value["id"])==key else value for value in entries]
    if not match: result.append(entry)
    return {**catalog,"entries":result}


def publish(package: Path, repo: Path, *, branch: str, push: bool) -> str:
    manifest=verify_package(package)
    repo=repo.resolve()
    require(not run("git","status","--porcelain",cwd=repo),"Target checkout must be clean.")
    require(run("git","branch","--show-current",cwd=repo)==branch,"Checkout the intended target branch.")
    original=run("git","rev-parse","HEAD",cwd=repo)
    if push:
        remote=run("git","ls-remote","--heads","origin",f"refs/heads/{branch}",cwd=repo).split()
        require(bool(remote) and remote[0]==original,"Origin changed; synchronize before publishing.")
    catalog_path=repo/"media-catalog.json"
    require(catalog_path.is_file(),"MP01 media catalog is missing from target.")
    old=catalog_path.read_bytes()
    catalog=merge_catalog(json.loads(old),manifest["entry"])
    paths=manifest["files"]
    # Count the intended static distribution using actual committed blob sizes.
    current=sum(int(line.split()[3]) for line in run("git","ls-tree","-r","-l",original,cwd=repo).splitlines() if line.split()[1]=="blob")
    total=current-len(old)+len(json_text(catalog).encode())+sum(meta["bytes"] for meta in paths.values())
    require(total<SITE_BUDGET,f"Site budget exceeded ({total:,} bytes).")
    require(all(not (repo/path).exists() for path in paths),"Target revision files already exist.")
    for path in paths:
        require((repo/path).resolve().is_relative_to(repo),"Target path escapes repo.")
    written=[]
    try:
        with zipfile.ZipFile(package) as archive:
            for path in paths:
                target=repo/path
                target.parent.mkdir(parents=True,exist_ok=True)
                with archive.open(path) as source, target.open("xb") as dest:
                    written.append(target)
                    shutil.copyfileobj(source,dest)
        catalog_path.write_text(json_text(catalog),encoding="utf-8")
        run("git","add","--","media-catalog.json",*paths,cwd=repo)
        run("git","commit","-m",f"Publish MP01 {manifest['entry']['kind']}: {manifest['entry']['id']}",cwd=repo)
    except Exception:
        # Only remove paths this invocation created, and restore the original catalog.
        if run("git","rev-parse","HEAD",cwd=repo)==original:
            subprocess.run(["git","reset","--quiet","HEAD","--","media-catalog.json",*paths],cwd=repo,check=False)
            for target in written: target.unlink(missing_ok=True)
            catalog_path.write_bytes(old)
        raise
    commit=run("git","rev-parse","HEAD",cwd=repo)
    if push:
        # Non-forced push rejects concurrent remote changes. Keep local commit on failure.
        run("git","push","origin",f"HEAD:refs/heads/{branch}",cwd=repo)
    return commit


# endregion

def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="command",required=True)
    prep=commands.add_parser("prepare")
    prep.add_argument("source",type=Path);prep.add_argument("output",type=Path)
    prep.add_argument("--kind",choices=["audio","video"],required=True)
    prep.add_argument("--id",required=True);prep.add_argument("--title",required=True)
    prep.add_argument("--scope",choices=sorted(SCOPES),required=True)
    prep.add_argument("--mode",choices=["original","hls"],default="original")
    prep.add_argument("--heights",type=int,nargs="+",default=[360,720])
    check=commands.add_parser("verify");check.add_argument("package",type=Path)
    write=commands.add_parser("publish");write.add_argument("package",type=Path);write.add_argument("--repo",type=Path,required=True);write.add_argument("--branch",default="main");write.add_argument("--push",action="store_true")
    args=parser.parse_args()
    try:
        if args.command=="prepare":
            result=prepare(args.source,args.output,kind=args.kind,media_id=args.id,title=args.title,scope=args.scope,mode=args.mode,heights=args.heights)
            print(json_text(result["entry"]),end="")
        elif args.command=="verify": print(json_text(verify_package(args.package)["entry"]),end="")
        else: print(publish(args.package,args.repo,branch=args.branch,push=args.push))
    except (ValueError,KeyError,TypeError,OSError,zipfile.BadZipFile,subprocess.CalledProcessError) as error:
        parser.exit(1,f"MP01 error: {error}\n")


if __name__=="__main__":
    main()
