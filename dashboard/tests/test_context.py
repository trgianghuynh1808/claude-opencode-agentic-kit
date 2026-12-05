"""T18 T1/T2: dash_data.py context (list + missing) and context-set / check / subrepos. Run: python3 dashboard/tests/test_context.py"""
import importlib.util, os, shutil, subprocess, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("kit_dash_data", os.path.join(HERE, "..", "dash_data.py"))
dd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dd)

BOARD = "# Board\n\n## Activity Log\n\n"


class Base(unittest.TestCase):
    def setUp(self):
        self.cwd0 = os.getcwd()
        self.root = tempfile.mkdtemp(prefix="kit-ctx-")
        self.proj = os.path.join(self.root, "proj")
        os.makedirs(os.path.join(self.proj, ".agents"))
        with open(os.path.join(self.proj, ".agents", "board.md"), "w", encoding="utf8") as f:
            f.write(BOARD)
        os.chdir(self.proj)

    def tearDown(self):
        os.chdir(self.cwd0)
        shutil.rmtree(self.root, ignore_errors=True)

    def env(self, text):
        with open(os.path.join(self.proj, ".agents", "room.env"), "w", encoding="utf8") as f:
            f.write(text)

    def read_env(self):
        with open(os.path.join(self.proj, ".agents", "room.env"), encoding="utf8") as f:
            return f.read()

    def mkdir(self, name):
        p = os.path.join(self.root, name)
        os.makedirs(p)
        return p


class ListWithMissing(Base):
    def test_order_and_missing(self):
        repo_a, dir_b = self.mkdir("repoA"), self.mkdir("dirB")
        gone = os.path.join(self.root, "gone")
        git = lambda *a: subprocess.run(["git", "-C", repo_a, "-c", "user.name=t", "-c", "user.email=t@t", *a],
                                        check=True, capture_output=True)
        git("init", "-q")
        with open(os.path.join(repo_a, "f.txt"), "w") as f:
            f.write("x")
        git("add", ".")
        git("commit", "-q", "-m", "init")
        self.env(f'CONTEXT_DIRS="{repo_a}|Repo A;{gone}|đã xóa;{dir_b}"\n')
        items = dd.cmd_context()["items"]
        self.assertEqual(len(items), 3)
        a, m, b = items
        self.assertFalse(a["missing"])
        self.assertTrue(a["git"])
        self.assertEqual(a["description"], "Repo A")
        self.assertTrue(a["branch"])
        self.assertEqual(a["path"], os.path.realpath(repo_a))
        self.assertTrue(m["missing"])
        self.assertEqual(m["path"], gone)
        self.assertEqual(m["description"], "đã xóa")
        self.assertFalse(b["missing"])
        self.assertFalse(b["git"])

    def test_no_key(self):
        self.env('APP_PORT="3003"\n')
        self.assertEqual(dd.cmd_context()["items"], [])


class SetCheckSubrepos(Base):
    def test_set(self):
        d1, d2 = self.mkdir("d1"), self.mkdir("d2")
        self.env('APP_PORT="3003"\nCONTEXT_DIRS="cũ"\n')
        r = dd.cmd_context_set({"items": [{"path": d1, "description": " mô tả 1 "}, {"path": d2, "description": ""}]})
        self.assertTrue(r["ok"])
        after = self.read_env()
        self.assertEqual(after.count("CONTEXT_DIRS="), 1)
        self.assertIn(f'CONTEXT_DIRS="{d1}|mô tả 1;{d2}"', after)
        self.assertIn('APP_PORT="3003"', after)
        bad = [
            {"items": [{"path": "rel/dir"}]},
            {"items": [{"path": os.path.join(self.root, "nope")}]},
            {"items": [{"path": d1}, {"path": d1}]},
            {"items": [{"path": d1}, {"path": d1 + "/"}]},
            {"items": [{"path": os.getcwd()}]},
            {"items": [{"path": d1, "description": 'a"b'}]},
            {"items": [{"path": d1, "description": "a\nb"}]},
            {"items": [{"path": d1 + ";x"}]},
            {"items": [{"path": d1 + "|x"}]},
            {"items": [{"path": d1, "description": "a;b"}]},
            {"items": [{"path": d1, "description": "a|b"}]},
            {"items": "khong phai list"},
        ]
        for payload in bad:
            r = dd.cmd_context_set(payload)
            self.assertFalse(r["ok"], payload)
            self.assertTrue(r["error"], payload)
        self.assertEqual(self.read_env(), after)
        with open(".agents/board.md", encoding="utf8") as f:
            self.assertIn("CONTEXT_DIRS", f.read())

    def test_set_multiline_old_value(self):
        d1 = self.mkdir("d1")
        self.env('APP_PORT="3003"\nCONTEXT_DIRS="a\nb|mô tả\nc"\nOTHER="1"\n')
        self.assertTrue(dd.cmd_context_set({"items": [{"path": d1}]})["ok"])
        after = self.read_env()
        self.assertEqual(after, f'APP_PORT="3003"\nCONTEXT_DIRS="{d1}"\nOTHER="1"\n')

    def test_check_and_subrepos(self):
        d1 = self.mkdir("d1")
        self.assertTrue(dd.cmd_context_check(d1)["ok"])
        self.assertFalse(dd.cmd_context_check("rel")["ok"])
        parent = self.mkdir("parent")
        os.makedirs(os.path.join(parent, "repo", ".git"))
        os.makedirs(os.path.join(parent, "plain"))
        os.makedirs(os.path.join(parent, ".hidden", ".git"))
        r = dd.cmd_context_subrepos(parent)
        self.assertTrue(r["ok"])
        self.assertEqual([d["name"] for d in r["dirs"]], ["repo"])
        self.assertEqual(r["dirs"][0]["path"], os.path.join(parent, "repo"))


if __name__ == "__main__":
    unittest.main()
