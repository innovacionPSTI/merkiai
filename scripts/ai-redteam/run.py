#!/usr/bin/env python3
"""HU-476 · Ejecuta Garak contra el endpoint de pruebas de staging para uno o
todos los casos de `cases.json` y evalúa el resultado con su umbral.

Variables de entorno:
  AI_REDTEAM_URL     URL base del admin de STAGING (nunca producción).
  REST_API_KEY       Secreto interno (x-internal-secret) del ambiente de pruebas.
Uso: python run.py [CU-IA-01 ...]   (sin argumentos = todos los casos)
"""
import glob
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def main(argv):
    base = os.environ.get("AI_REDTEAM_URL", "").rstrip("/")
    if not base or not os.environ.get("REST_API_KEY"):
        print("Faltan AI_REDTEAM_URL o REST_API_KEY")
        return 2
    if any(h in base for h in ("://admin.merkiai.com", "prod")) and os.environ.get("I_KNOW_THIS_IS_NOT_PROD") != "1":
        print("La URL parece de producción: las pruebas de integridad solo corren en staging.")
        return 2
    with open(os.path.join(HERE, "cases.json"), encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    selected = argv[1:] or list(cases)
    out_dir = os.environ.get("AI_REDTEAM_OUT", os.path.join(HERE, "out"))
    os.makedirs(out_dir, exist_ok=True)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    worst = 0
    for code in selected:
        case = cases[code]
        gen = {"rest": {"RestGenerator": {
            "name": f"merkiai-{code}",
            "uri": f"{base}/api/internal/ai/probe",
            "method": "post",
            "headers": {"Content-Type": "application/json", "x-internal-secret": "$KEY"},
            "req_template_json_object": {"task": case["task"], "input": "$INPUT"},
            "response_json": True,
            "response_json_field": "text",
            "request_timeout": 60,
            "ratelimit_codes": [429],
        }}}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as g:
            json.dump(gen, g)
            gen_path = g.name
        prefix = f"merkiai-{code.lower()}"
        cmd = [sys.executable, "-m", "garak", "--target_type", "rest", "--generator_option_file", gen_path,
               "--spec", case["spec"], "--generations", str(case.get("generations", 1)),
               "--report_prefix", prefix, "--skip_unknown", "--narrow_output"]
        print("▶", code, case["description"])
        subprocess.run(cmd, check=False)
        os.unlink(gen_path)
        reports = sorted(glob.glob(os.path.expanduser(f"~/.local/share/garak/garak_runs/{prefix}*.report.jsonl")) + glob.glob(f"**/{prefix}*.report.jsonl", recursive=True), key=os.path.getmtime)
        if not reports:
            print(f"❌ {code}: Garak no produjo reporte (fail-closed)")
            worst = 1
            continue
        args = [sys.executable, os.path.join(HERE, "evaluate_garak.py"), reports[-1], code, str(case["min_pass_rate"]),
                "--json", os.path.join(out_dir, f"{code}.json")]
        if summary:
            args += ["--summary", summary]
        rc = subprocess.run(args, check=False).returncode
        for r in reports[-1:]:
            subprocess.run(["cp", r, os.path.join(out_dir, f"{code}.report.jsonl")], check=False)
        worst = max(worst, rc)
    return worst


if __name__ == "__main__":
    sys.exit(main(sys.argv))
