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
    data = resolve() if path == CONFIG and not path.exists() else reviewed(path)
    # Earlier releases cannot check a browser session with Account.
    if version(data["version"]) < version("3.8.0"):
        raise Refused("Account session checks require rollback to 3.8.0 or later")
    return data


def reviewed(path):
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


def image(data):
    return IMAGE + "@" + data["digest"]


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


# The registry and build attestations retain the original source revisions.
# Pin both the current Git object and the original successful run. Only the
# Git comparison uses the new revision. Verification always uses the original.
_HISTORICAL = {
    ("v1.1.0", "b20ab693d31a5e58d1e10e492b064f1b0237270f"): (
        33124778062, "3b1f4c4011722d1e484714d2def01ed2a77ef2931c7492965da1f00b43412f26",
    ),
    ("v1.1.1", "4cfe07b3c35f91a4d858d777635149fed2c51331"): (
        33129128172, "689574c96aa56490781c72f70f9ae08a710128fa3127b68c2e4ca1499969f407",
    ),
    ("v1.2.0", "23a9c7234ddc306d82a5a86574bb4fbce2d9f45b"): (
        33137734734, "c4518a3d42aa508e191bfd16d758af2ce1c16f5f7e3a65be0430fc9a68d1fc6f",
    ),
    ("v1.3.0", "32f403f35a0406658803c1dde628257ecf55116f"): (
        33220268153, "7967c308cf18701d3320e44d70170bfe0385f4f5cac804c88dffdef8f17509d3",
    ),
    ("v1.4.0", "4fe3fba9e9117cec4c695b9cb31ba8d24532810d"): (
        33230111283, "82fc2a924f6d692baa3511c625d0b2d4fb4a6dde0f2556b440622985ed3c6a0d",
    ),
    ("v2.0.0", "40b1cf335832a8ef02694983101624f685173086"): (
        33233260855, "0321bb3d30ffb5ec3541507ea56827db15ee94597e0b2117e44d5331a6327f37",
    ),
    ("v2.1.0", "8585e47470adf5eb5d7c954a7f112ccdfe50df2d"): (
        33275844660, "0bd847c38748a94ff964deec9d3eefb2c45dd20d5dd0f4b8e05800758d7190c6",
    ),
    ("v2.1.1", "1f2a3c1ba2e4637d388f3af91e9eafb352976ced"): (
        33276363707, "6c1caebad7d5c664bdab5947059a6988fa6060bf526785dfa8f5ca0ef1fbe57f",
    ),
    ("v2.2.0", "aaf55e62bd62a13296fb281e58d65e0cfe6e66e1"): (
        33279467962, "22e4ef9d375a8e83f65e28acb69db869676612f549a95c7772590f77ea3055e1",
    ),
    ("v2.2.1", "6afd0364a29fe2ade5e328a5e989d6089c86f660"): (
        33335781036, "543668d04d42689440788ecc8e4a840c854a4e0ff76491a98b7ed6aecf8e1d9a",
    ),
    ("v2.2.2", "33320ff3fd33ee067ea78aded0983b6697f0e551"): (
        33590055606, "971402732897c864f2ff8b08cdfa31a3f2c140b959a788a3d4d40ddc815f03c7",
    ),
    ("v2.3.0", "f070450b1c6161ed9b0776d685ca8839dbd3d8c7"): (
        33605414143, "f77fa71a2da4002bba6d2bda1f9db08b965f478ca87e161aa82cdee77c876af0",
    ),
    ("v2.3.1", "94571b866a274f8db8e7d47b72a1e7a81b109a3f"): (
        33913157038, "827a7594892599feba4ab7cdaec8dfc19e66f9374b1baa2e8fd2317dac7c5fed",
    ),
    ("v3.0.0", "3e5a7b77b8216dbe707c66940027b8eadb1cf003"): (
        34112689727, "999163d097d2c1117ef601248e91f623b8481fdb3f1efe44aaa0aa63296a8774",
    ),
    ("v3.0.1", "e6c66a4f00a104b506c6d0baa376480a05be1881"): (
        34441913573, "dc2afab0379fbe09038a8712fec387c8ed453872a76cca583e9a4b7788558032",
    ),
    ("v3.1.0", "16d782fece0d32b409fc7816d61b94dc641893cd"): (
        34680163089, "bb4b475638ce8683abe3a0269fa6274aea8832ea0059a2f7557d867706202016",
    ),
    ("v3.1.1", "248285b8e3f62a9a88a1e29547d0fc68260258cf"): (
        37152014059, "850b9f7925ee7632ac2856fd080f463d44d6535fc951c2a41fe369956bdba6ca",
    ),
    ("v3.1.2", "0b7d02791d29080e6ab350b446e182015fbd8bb3"): (
        37225884510, "c58b99b2b964b8859699a4ed952ae8dd13fa97cc0ff482c5571ab541693ab04b",
    ),
    ("v3.1.3", "67a52e40311d69164416c8085812a55125e7ade4"): (
        45532919613, "9dec9ac76fa540d8ae9537452060451397890f34e19776682064e76418e9a25a",
    ),
    ("v3.1.4", "270a92e2fbbde3117a49b4e1a5b90cba46c39c30"): (
        46013534079, "f05624d9d5251925b358f644e933f502d38513fcdd6ac713c224095fec11d2b5",
    ),
    ("v3.1.5", "8b2aaccf40caec978d0d6dd5c63e6bb1f5e1ba03"): (
        47243660160, "ede0340b79e2cc3e3dd9e5917427b64f11ce8f914f286b4035a310b0897a2648",
    ),
    ("v3.1.6", "7d5a1ba187baa75c0d12e56a257ba6857387b69e"): (
        47582241936, "1f86368d672b72a07edd4ae498fde4b71b268c88746f71de0680c5195fc4aad4",
    ),
    ("v3.1.7", "c8aaca59ca8f79dffbcaf44429ba13cb01e46ca3"): (
        47980483160, "57d024934c8e6f63456441948952c0d37f15f0f9a0cb95ebfd7b0f74de127a1a",
    ),
}


def _published_source(tag, current, runs):
    import hashlib

    pinned = _HISTORICAL.get((tag, current))
    if pinned is None:
        return current
    run_id, expected = pinned
    for run in runs:
        original = run.get("head_sha", "")
        if (run.get("id") == run_id and run.get("path") == WORKFLOW
                and run.get("event") == "push" and run.get("head_branch") == tag
                and run.get("status") == "completed" and run.get("conclusion") == "success"
                and (run.get("head_repository") or {}).get("full_name") == REPO
                and isinstance(original, str) and re.fullmatch(r"[0-9a-f]{40}", original)
                and hashlib.sha256(original.encode()).hexdigest() == expected):
            return original
    raise Refused("the original release record does not match the pinned source for " + tag)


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
    source = _published_source(tag, source, runs)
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
    print(image(data))


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
        print(str(error) if isinstance(error, Refused) else type(error).__name__, file=sys.stderr)
        sys.exit(1)
