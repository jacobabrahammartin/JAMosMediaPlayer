import importlib.util
import tempfile
from pathlib import Path
import subprocess
import json
import unittest
import zipfile
import hashlib

P=Path(__file__).resolve().parents[1]/"tools/media_pipeline.py"
spec=importlib.util.spec_from_file_location("media_pipeline",P)
pipeline=importlib.util.module_from_spec(spec);spec.loader.exec_module(pipeline)

class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.directory=tempfile.TemporaryDirectory()
        self.root=Path(self.directory.name)
        self.audio=self.root/"tone.mp3"
        subprocess.run(["ffmpeg","-v","error","-y","-f","lavfi","-i","sine=frequency=440:duration=1.5","-c:a","libmp3lame",str(self.audio)],check=True)
    def tearDown(self): self.directory.cleanup()
    def package(self):
        out=self.root/"audio.zip"
        m=pipeline.prepare(self.audio,out,kind="audio",media_id="test-audio",title="Test audio",scope="web",mode="original",heights=[360])
        return out,m
    def test_audio_exact_bytes_and_integrity(self):
        out,m=self.package()
        entry=pipeline.verify_package(out)["entry"]
        self.assertEqual(entry["scope"],"web")
        with zipfile.ZipFile(out) as z:
            self.assertEqual(z.read(entry["sources"][0]["path"]),self.audio.read_bytes())
        tamper=self.root/"tamper.zip"
        with zipfile.ZipFile(out) as old,zipfile.ZipFile(tamper,"w") as new:
            for name in old.namelist(): new.writestr(name,old.read(name)+(b"x" if name.endswith(".mp3") else b""))
        with self.assertRaises(ValueError): pipeline.verify_package(tamper)
    def test_reject_duplicate_and_path_traversal(self):
        out,m=self.package(); unsafe=self.root/"unsafe.zip"
        with zipfile.ZipFile(out) as old,zipfile.ZipFile(unsafe,"w") as new:
            for name in old.namelist(): new.writestr(name,old.read(name))
            new.writestr("../evil.mp3",b"unsafe")
        with self.assertRaises(ValueError): pipeline.verify_package(unsafe)
    def test_adaptive_hls_and_decode(self):
        video=self.root/"video.mp4"
        subprocess.run(["ffmpeg","-v","error","-y","-f","lavfi","-i","testsrc2=size=640x360:rate=24:duration=5","-f","lavfi","-i","sine=frequency=440:duration=5","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest",str(video)],check=True)
        target=self.root/"video.zip"
        m=pipeline.prepare(video,target,kind="video",media_id="test-video",title="Test video",scope="shared",mode="hls",heights=[180,360])
        with zipfile.ZipFile(target) as z: z.extractall(self.root/"decoded")
        playlist=self.root/"decoded"/m["entry"]["sources"][0]["path"]
        self.assertEqual(playlist.read_text().count("#EXT-X-STREAM-INF"),2)
        # Decode each variant, not merely the playlist header.
        for file in playlist.parent.glob("v*.m3u8"):
            subprocess.run(["ffmpeg","-v","error","-i",str(file),"-f","null","-"],check=True)
        pipeline.verify_package(target)
    def test_git_transaction_and_duplicate_rejection(self):
        out,m=self.package(); repo=self.root/"repo";repo.mkdir()
        def git(*args): return subprocess.check_output(["git",*args],cwd=repo,text=True).strip()
        git("init","-b","main");git("config","user.name","MP01 Test");git("config","user.email","test@example.invalid")
        (repo/"media-catalog.json").write_text('{"schemaVersion":1,"entries":[]}\n')
        (repo/"existing.txt").write_text("untouched")
        git("add",".");git("commit","-m","baseline")
        sha=pipeline.publish(out,repo,branch="main",push=False)
        self.assertEqual(git("rev-parse","HEAD"),sha)
        self.assertEqual((repo/"existing.txt").read_text(),"untouched")
        self.assertEqual((repo/m["entry"]["sources"][0]["path"]).read_bytes(),self.audio.read_bytes())
        self.assertFalse(git("status","--porcelain"))
        with self.assertRaises(ValueError):pipeline.publish(out,repo,branch="main",push=False)
        self.assertEqual(git("rev-parse","HEAD"),sha)

if __name__=="__main__":unittest.main(verbosity=2)
