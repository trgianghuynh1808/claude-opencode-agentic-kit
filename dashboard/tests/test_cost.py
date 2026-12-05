"""T1: plan work (plan, revise, split, /plan Q&A, Manager summary) is classified as Planner by dashboard/cost.py. Run: python3 dashboard/tests/test_cost.py"""
import importlib.util, os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("kit_dash_cost", os.path.join(HERE, "..", "cost.py"))
cost = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cost)


class PlanIsPlanner(unittest.TestCase):
    def test_usage_kind(self):
        rows = [({"role": "manager", "label": "plan: tổng hợp"}, "planner"),
                ({"role": "planner", "label": "plan: tìm hiểu"}, "planner"),
                ({"role": "planner", "label": "T01 lên plan"}, "planner"),
                ({"role": "manager", "label": "việc khác"}, "manager"),
                ({"role": "techlead", "label": "T01 verify, review, merge"}, "techlead")]
        self.assertEqual([cost._usage_kind(r) for r, _ in rows], [k for _, k in rows])

    def test_classify_session(self):
        texts = [("Bạn là Manager (PM) của dự án. Người dùng đang hỏi bạn ở CHẾ ĐỘ PLAN. ...", "planner"),
                 ("x luật lên plan y", "planner"),
                 ("làm LẦN LƯỢT các bước", "dev"),
                 ("Dùng công cụ Read đọc file", "other")]
        self.assertEqual([cost._classify_session(t) for t, _ in texts], [k for _, k in texts])

    def test_groups_and_agents(self):
        self.assertEqual(cost.GROUPS["rest"], ("manager", "other"))
        self.assertNotIn("ask", dict(cost.AGENTS))

    def test_task_of_plan_mode_is_empty(self):
        self.assertEqual(cost._task_of("planner", "Bạn là Planner (Claude Code) ở CHẾ ĐỘ PLAN: xem T05 giúp"), "")


if __name__ == "__main__":
    unittest.main()
