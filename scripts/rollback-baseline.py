#!/usr/bin/env python3
"""Rollback pair: the previous published release, verified against its exact successful signed run.

By default the previous release is resolved from GitHub: the highest `v3.x.y` tag not newer than
package.json that is not this commit. That is the release the KaiCorp CD host is running when it
reaches this candidate, because it promotes releases one at a time and in order. A reviewed
`release/rollback.json` still overrides the resolution when an exact pair must be pinned by hand.
Either way the run, tag, source and signed digest are verified before anything is built.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import Request, urlopen

REPO = "Ulzuhan/docdrop"
IMAGE = "ghcr.io/ulzuhan/docdrop"
ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "release/rollback.json"
POLICY = ROOT / "release/deploy.json"
MAJOR = "3"
CONTRACT = "go-json-v1"
WORKFLOW = ".github/workflows/docker.yml"


class Refused(RuntimeError):
    pass


def baseline(path=CONFIG):
    if path == CONFIG and not path.exists():
        return resolve()
    data = json.loads(path.read_text())
    if (set(data) != {"version", "digest", "source", "run", "attempt", "store_contract"}
            or not re.fullmatch(r"3\.\d+\.\d+", data.get("version", ""))
            or not re.fullmatch(r"sha256:[a-f0-9]{64}", data.get("digest", ""))
            or not re.fullmatch(r"[a-f0-9]{40}", data.get("source", ""))
            or type(data.get("run")) is not int or data["run"] < 1
            or type(data.get("attempt")) is not int or data["attempt"] < 1
            or data.get("store_contract") != "go-json-v1"):
        raise Refused("exact reviewed 3.x rollback release required")
    return data


def image(path=CONFIG):
    return IMAGE + "@" + baseline(path)["digest"]


def version(text):
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", text or "")
    if not match:
        raise Refused("not a release version: " + str(text))
    return tuple(int(part) for part in match.groups())


def current_version():
    value = json.loads((ROOT / "package.json").read_text()).get("version", "")
    if not re.fullmatch(MAJOR + r"\.\d+\.\d+", value):
        raise Refused("package.json must hold a " + MAJOR + ".x.y version")
    return value


def head():
    result = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=30)
    if result.returncode or not re.fullmatch(r"[a-f0-9]{40}", result.stdout.strip()):
        raise Refused("cannot read the commit under test")
    return result.stdout.strip()


def registry_digest(tag):
    """Index digest that GHCR serves for X.Y.Z. The signed-subject check in verify() re-proves it."""
    name = IMAGE.split("/", 1)[1]
    with urlopen(f"https://ghcr.io/token?service=ghcr.io&scope=repository:{name}:pull", timeout=30) as response:
        token = json.loads(response.read(65536))["token"]
    request = Request(f"https://ghcr.io/v2/{name}/manifests/{tag[1:]}", method="HEAD", headers={
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json"})
    with urlopen(request, timeout=30) as response:
        digest = response.headers.get("Docker-Content-Digest", "")
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
        raise Refused("registry did not return an index digest for " + tag)
    return digest


def resolve():
    """Highest v3.x.y tag <= package.json that is not this commit, with its successful publication run."""
    wanted, here = version(current_version()), head()
    tags = command("gh", "api", f"repos/{REPO}/tags?per_page=100")
    if not isinstance(tags, list) or len(tags) >= 100:
        raise Refused("unexpected tag listing")
    eligible = [(version(t["name"]), t["name"], t["commit"]["sha"]) for t in tags
                if re.fullmatch(r"v" + MAJOR + r"\.\d+\.\d+", t.get("name", ""))
                and version(t["name"]) <= wanted and t.get("commit", {}).get("sha") != here]
    if not eligible:
        raise Refused("no previous " + MAJOR + ".x release to return to")
    _, tag, source = max(eligible)
    runs = command("gh", "api", f"repos/{REPO}/actions/workflows/docker.yml/runs"
                   f"?event=push&branch={tag}&status=success&per_page=20").get("workflow_runs", [])
    runs = [r for r in runs if r.get("head_sha") == source and r.get("path") == WORKFLOW]
    if not runs:
        raise Refused("no successful publication of " + tag)
    run = max(runs, key=lambda r: r["id"])
    return {"version": tag[1:], "digest": registry_digest(tag), "source": source, "run": run["id"],
            "attempt": run["run_attempt"], "store_contract": CONTRACT}


def policy(baseline_contract, candidate_contract, path=POLICY):
    """release/deploy.json decides the CD lane; a changed store contract can never be automatic."""
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get("deploy") not in ("auto", "manual") or set(data) - {"deploy", "reason"}:
        raise Refused("release/deploy.json must be {\"deploy\": \"auto\"} or manual with a reason")
    if data["deploy"] == "manual" and not (isinstance(data.get("reason"), str) and 0 < len(data["reason"]) <= 300):
        raise Refused("a manual release must explain why in release/deploy.json")
    if baseline_contract != candidate_contract and data["deploy"] != "manual":
        raise Refused(f"store contract {baseline_contract} -> {candidate_contract} requires deploy: manual")
    return data["deploy"]


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise Refused(f"{args[0]} {args[1]} failed")
    return json.loads(result.stdout)


def verify(data):
    record = command("gh", "api", f"repos/{REPO}/actions/runs/{data['run']}")
    if (record.get("id") != data["run"] or record.get("run_attempt") != data["attempt"]
            or record.get("status") != "completed" or record.get("conclusion") != "success"
            or record.get("event") != "push" or record.get("path") != ".github/workflows/docker.yml"
            or record.get("head_branch") != "v" + data["version"] or record.get("head_sha") != data["source"]
            or record.get("repository", {}).get("full_name") != REPO
            or record.get("head_repository", {}).get("full_name") != REPO):
        raise Refused("rollback run/source/tag/attempt is not the reviewed successful release")
    verified = command("gh", "attestation", "verify", "oci://" + IMAGE + "@" + data["digest"],
                       "--repo", REPO, "--signer-workflow", REPO + "/.github/workflows/docker.yml",
                       "--source-digest", data["source"], "--source-ref", "refs/tags/v" + data["version"],
                       "--deny-self-hosted-runners", "--format", "json")
    uri = f"https://github.com/{REPO}/actions/runs/{data['run']}/attempts/{data['attempt']}"
    for entry in verified:
        result = entry.get("verificationResult", {})
        certificate = result.get("signature", {}).get("certificate", {})
        if certificate.get("runInvocationURI") == uri and any(
                s.get("name") == IMAGE and s.get("digest", {}).get("sha256") == data["digest"].split(":")[1]
                for s in result.get("statement", {}).get("subject", [])):
            return
    raise Refused("rollback signed by another run/attempt")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("image", "verify", "policy"))
    parser.add_argument("--baseline-contract")
    parser.add_argument("--candidate-contract")
    args = parser.parse_args()
    if args.action == "policy":
        print(policy(args.baseline_contract, args.candidate_contract))
        return
    data = baseline()
    if args.action == "verify":
        verify(data)
    print(image())


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
        print(str(error) if isinstance(error, Refused) else type(error).__name__, file=sys.stderr)
        sys.exit(1)
