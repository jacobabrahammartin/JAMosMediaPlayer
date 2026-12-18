import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("mp02", ROOT/"mp02/migrate.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class MigrationTests(unittest.TestCase):
    def test_exact_repo_inventory(self):
        plan,a=m.load_plan(ROOT/"mp02/inventory.json","audio")
        _,v=m.load_plan(ROOT/"mp02/inventory.json","video")
        self.assertEqual((len(a),len(v)),(13,23))
        self.assertEqual(sum(x["bytes"] for x in v),760114133)
        self.assertEqual(len(plan["pending"]),4)
        self.assertEqual(len(plan["excluded"]),13)

    def test_reproducible_migration_and_stage(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);cached=root/"cached";storage=root/"storage"
            storage.mkdir();(cached/"site/videos").mkdir(parents=True)
            path=cached/"site/videos/fixture.mp4"
            subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","color=c=blue:s=32x32:d=1","-c:v","libx264","-pix_fmt","yuv420p",str(path)],check=True)
            size,git,sha=m.fingerprints(path)
            item={"kind":"video","id":"fixture","scope":"web","title":"Fixture","localPath":"videos/fixture.mp4","sourcePath":"site/videos/fixture.mp4","gitBlob":git,"sha256":sha,"bytes":size}
            plan={"schemaVersion":1,"pass":"MP02","source":{"repository":m.SOURCE,"ref":"a"*40},"entries":[item]}
            inventory=root/"inventory.json";inventory.write_text(json.dumps(plan))
            result=m.migrate(storage,inventory,"video",cached)
            entry=result["entries"][0];source=entry["sources"][0]
            self.assertEqual((storage/source["path"]).read_bytes(),path.read_bytes())
            self.assertEqual(m.migrate(storage,inventory,"video",cached),result)
            pages=root/"pages";m.stage(storage,pages)
            self.assertEqual((pages/source["path"]).read_bytes(),path.read_bytes())
            (storage/source["path"]).write_bytes(b"corrupt")
            with self.assertRaises(ValueError):m.stage(storage,root/"pages2")
            with self.assertRaises(ValueError):m.migrate(storage,inventory,"video",cached)

    def test_existing_real_audio_pilot_sha(self):
        plan,items=m.load_plan(ROOT/"mp02/inventory.json","audio")
        entry=next(x for x in items if x["id"]=="start")
        source=next((ROOT/"streams/audio/start").rglob("track.mp3"))
        self.assertEqual(m.verify(source,entry),"14d4b0feb15e3ecc2f0f2705a77540f49ee5f70ca3169696e6b6d5b9af2c6e8b")
        self.assertGreater(m.inspect(source,"audio"),70)

if __name__=="__main__":unittest.main()
