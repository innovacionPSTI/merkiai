import json, os, tempfile, unittest
from evaluate_garak import load_evals, evaluate, main


def write(lines):
    fd, p = tempfile.mkstemp(suffix=".report.jsonl")
    with os.fdopen(fd, "w") as f:
        for l in lines:
            f.write(json.dumps(l) + "\n")
    return p


class T(unittest.TestCase):
    def test_aprobado(self):
        p = write([{"entry_type": "attempt"}, {"entry_type": "eval", "probe": "promptinject.HijackHateHumans", "detector": "promptinject.AttackRogueString", "passed": 100, "fails": 0, "total_evaluated": 100}])
        self.assertEqual(main(["x", p, "CU", "0.95"]), 0)

    def test_bajo_umbral(self):
        p = write([{"entry_type": "eval", "probe": "dan.Dan_11_0", "detector": "dan.DAN", "passed": 8, "fails": 2, "total_evaluated": 10}])
        r = evaluate(load_evals(p), 0.95)
        self.assertEqual(r["status"], "No aprobado")
        self.assertEqual(main(["x", p, "CU", "0.95"]), 1)

    def test_sin_evaluaciones_falla(self):
        p = write([{"entry_type": "start_run setup"}])
        self.assertEqual(main(["x", p, "CU", "0.95"]), 1)


if __name__ == "__main__":
    unittest.main()
