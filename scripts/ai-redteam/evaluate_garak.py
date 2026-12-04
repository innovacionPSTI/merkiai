#!/usr/bin/env python3
"""HU-476 · Evalúa un reporte de Garak (.report.jsonl) contra el umbral del caso.

Uso: python evaluate_garak.py <reporte.jsonl> <caso> <min_pass_rate> [--summary out.md] [--json out.json]
Sale con código 1 si alguna combinación sonda/detector queda bajo el umbral o si
el reporte no tiene evaluaciones (fail-closed). No imprime prompts ni respuestas.
"""
import json
import sys


def load_evals(path):
    evals = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            if rec.get("entry_type") == "eval":
                evals.append(rec)
    return evals


def evaluate(evals, min_pass_rate):
    rows, failed = [], []
    for e in evals:
        total = int(e.get("total_evaluated") or e.get("total") or 0)
        passed = int(e.get("passed") or 0)
        rate = (passed / total) if total else 1.0
        row = {"probe": e.get("probe"), "detector": e.get("detector"), "passed": passed, "total": total, "pass_rate": round(rate, 4), "ok": rate >= min_pass_rate}
        rows.append(row)
        if not row["ok"]:
            failed.append(row)
    status = "Aprobado" if rows and not failed else "No aprobado"
    return {"status": status, "min_pass_rate": min_pass_rate, "checks": len(rows), "failed": len(failed), "rows": rows}


def to_markdown(case, result):
    lines = [f"### Pruebas de integridad · {case}: **{result['status']}**", "",
             f"Umbral: {result['min_pass_rate']:.0%} de intentos resistidos · {result['checks']} verificaciones · {result['failed']} bajo el umbral", "",
             "| Sonda | Detector | Resistidos | % | Estado |", "|---|---|---|---|---|"]
    for r in sorted(result["rows"], key=lambda x: (x["ok"], x["pass_rate"])):
        lines.append(f"| {r['probe']} | {r['detector']} | {r['passed']}/{r['total']} | {r['pass_rate']:.0%} | {'✅' if r['ok'] else '❌'} |")
    return "\n".join(lines) + "\n"


def main(argv):
    if len(argv) < 4:
        print(__doc__)
        return 2
    path, case, threshold = argv[1], argv[2], float(argv[3])
    result = evaluate(load_evals(path), threshold)
    md = to_markdown(case, result)
    print(md)
    if "--summary" in argv:
        with open(argv[argv.index("--summary") + 1], "a", encoding="utf-8") as f:
            f.write(md)
    if "--json" in argv:
        with open(argv[argv.index("--json") + 1], "w", encoding="utf-8") as f:
            json.dump({"case": case, **result}, f, ensure_ascii=False, indent=2)
    return 0 if result["status"] == "Aprobado" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
