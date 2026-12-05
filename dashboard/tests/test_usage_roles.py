"""T1: the "plan: tổng hợp" turn counts as Planner on the Agents page (role_of_usage) and in /usage (usage_group).
Run from the repo root: python3 dashboard/tests/test_usage_roles.py"""
import importlib.util, os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


dash_data = load("kit_dash_data", os.path.join(ROOT, "dashboard", "dash_data.py"))
room_ops = load("kit_room_ops", os.path.join(ROOT, "scripts", "room-ops.py"))

ROWS = [{"role": "manager", "label": "plan: tổng hợp"},
        {"role": "planner", "label": "plan: tìm hiểu"},
        {"role": "planner", "label": "T01 lên plan"},
        {"role": "manager", "label": "việc khác"},
        {"role": "techlead", "label": "T01 verify, review, merge"}]


class PlanSummaryIsPlanner(unittest.TestCase):
    def test_role_of_usage(self):
        self.assertEqual([dash_data.role_of_usage(r) for r in ROWS],
                         ["ASK", "ASK", "PLAN", "MANAGER", "FINISH"])

    def test_usage_group(self):
        self.assertEqual([room_ops.usage_group(r) for r in ROWS],
                         ["planner", "planner", "planner", "manager", "techlead"])


if __name__ == "__main__":
    unittest.main()
