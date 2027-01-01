"""Synthetic baselines and attestation output; no credentials, network or Docker."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("baseline", Path(__file__).parents[1] / "rollback-baseline.py")
baseline = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(baseline)


class BaselineTests(unittest.TestCase):
    def setUp(self):
        self.data = {"version": "3.1.3", "digest": "sha256:" + "a1" * 32, "source": "5" * 40,
                     "run": 45532919613, "attempt": 1, "store_contract": "go-json-v1"}
        d = self.data
        self.record = {"id": d["run"], "run_attempt": d["attempt"], "status": "completed", "conclusion": "success",
                       "event": "push", "path": ".github/workflows/docker.yml", "head_branch": "v" + d["version"],
                       "head_sha": d["source"], "repository": {"full_name": baseline.REPO},
                       "head_repository": {"full_name": baseline.REPO}}
        self.verified = [{"verificationResult": {"signature": {"certificate": {"runInvocationURI":
                         f"https://github.com/{baseline.REPO}/actions/runs/{d['run']}/attempts/{d['attempt']}"}},
                         "statement": {"subject": [{"name": baseline.IMAGE, "digest": {"sha256": d['digest'].split(':')[1]}}]}}}]

    def test_reviewed_record_requires_exact_version_digest_source_run_attempt_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "rollback.json"
            for key, value in (("version", "latest"), ("version", "4.0.0"), ("digest", "sha256:bad"),
                               ("source", "main"), ("run", True), ("attempt", 0), ("store_contract", "new-store")):
                path.write_text(json.dumps(dict(self.data, **{key: value})))
                with self.subTest(key=key), self.assertRaises(baseline.Refused):
                    baseline.baseline(path)

    def test_session_floor_for_automatic_and_reviewed_returns(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "reviewed.json"
            for tag in ("3.7.0", "3.8.0", "3.8.1"):
                data = dict(self.data, version=tag)
                path.write_text(json.dumps(data))
                with patch.object(baseline, "resolve", return_value=data), \
                     patch.object(baseline, "CONFIG", Path(tmp) / "missing.json"):
                    for source in (baseline.CONFIG, path):
                        with self.subTest(tag=tag, source=source):
                            if tag == "3.7.0":
                                with self.assertRaisesRegex(baseline.Refused, "Account session"):
                                    baseline.baseline(source)
                            else:
                                self.assertEqual(baseline.baseline(source), data)

    def test_verify_prints_the_digest_it_checked_without_resolving_again(self):
        with (patch("sys.argv", ["rollback-baseline.py", "verify"]),
              patch.object(baseline, "baseline", return_value=self.data) as resolve,
              patch.object(baseline, "verify") as verify,
              patch("builtins.print") as output):
            baseline.main()
        resolve.assert_called_once_with()
        verify.assert_called_once_with(self.data)
        output.assert_called_once_with(baseline.IMAGE + "@" + self.data["digest"])

    def test_exact_run_is_bound_to_the_verified_certificate_and_subject(self):
        with patch.object(baseline, "command", side_effect=[self.record, self.verified]) as command:
            baseline.verify(self.data)
        for flag in ("--source-digest", "--source-ref", "--deny-self-hosted-runners", "--signer-workflow"):
            self.assertIn(flag, command.call_args.args)

    def test_red_fork_wrong_tag_source_or_attempt_cannot_become_baseline(self):
        for field, value in (("status", "in_progress"), ("conclusion", "failure"), ("event", "pull_request"),
                             ("head_branch", "main"), ("head_sha", "a" * 40), ("run_attempt", 2),
                             ("head_repository", {"full_name": "fork/docdrop"})):
            with self.subTest(field=field), patch.object(baseline, "command", return_value=dict(self.record, **{field: value})):
                with self.assertRaises(baseline.Refused):
                    baseline.verify(self.data)

    def test_free_predicate_cannot_replace_the_exact_certificate_invocation(self):
        bad = copy.deepcopy(self.verified)
        result = bad[0]["verificationResult"]
        result["statement"]["predicate"] = {"invocationId": result["signature"]["certificate"]["runInvocationURI"]}
        result["signature"]["certificate"]["runInvocationURI"] += "0"
        with patch.object(baseline, "command", side_effect=[self.record, bad]), self.assertRaises(baseline.Refused):
            baseline.verify(self.data)

    def test_another_signed_digest_cannot_pass(self):
        bad = copy.deepcopy(self.verified)
        bad[0]["verificationResult"]["statement"]["subject"][0]["digest"]["sha256"] = "a" * 64
        with patch.object(baseline, "command", side_effect=[self.record, bad]), self.assertRaises(baseline.Refused):
            baseline.verify(self.data)


class ResolveTests(unittest.TestCase):
    """The previous release comes from GitHub, never from latest or a mutable tag."""

    def tags(self, *pairs):
        return [{"name": name, "commit": {"sha": sha}} for name, sha in pairs]

    def resolve_with(self, version, head, tags, runs):
        with patch.object(baseline, "current_version", return_value=version), \
                patch.object(baseline, "head", return_value=head), \
                patch.object(baseline, "registry_digest", return_value="sha256:" + "d" * 64), \
                patch.object(baseline, "command", side_effect=[tags, {"workflow_runs": runs}]) as command:
            return baseline.resolve(), command

    def published(self, tag, sha, run_id=7, attempt=1):
        return {"id": run_id, "run_attempt": attempt, "head_sha": sha, "path": ".github/workflows/docker.yml",
                "head_branch": tag}

    def test_tag_build_returns_to_the_tag_just_below(self):
        tags = self.tags(("v3.1.5", "e" * 40), ("v3.1.4", "c" * 40), ("v3.1.3", "b" * 40), ("v2.9.9", "a" * 40))
        data, command = self.resolve_with("3.1.5", "e" * 40, tags, [self.published("v3.1.4", "c" * 40)])
        self.assertEqual((data["version"], data["source"], data["run"]), ("3.1.4", "c" * 40, 7))
        self.assertIn("branch=v3.1.4", command.call_args.args[-1])

    def test_unbumped_branch_returns_to_the_latest_release(self):
        tags = self.tags(("v3.1.4", "c" * 40), ("v3.1.3", "b" * 40))
        data, _ = self.resolve_with("3.1.4", "f" * 40, tags, [self.published("v3.1.4", "c" * 40)])
        self.assertEqual(data["version"], "3.1.4")

    def test_newer_tags_other_majors_and_noise_are_ignored(self):
        tags = self.tags(("v3.2.0", "e" * 40), ("v4.0.0", "9" * 40), ("latest", "8" * 40),
                         ("v3.1.3-rc1", "7" * 40), ("v3.1.3", "b" * 40))
        data, _ = self.resolve_with("3.1.4", "f" * 40, tags, [self.published("v3.1.3", "b" * 40)])
        self.assertEqual(data["version"], "3.1.3")

    def test_latest_successful_run_of_that_exact_commit(self):
        runs = [self.published("v3.1.4", "c" * 40, 5), self.published("v3.1.4", "c" * 40, 9, 2),
                self.published("v3.1.4", "0" * 40, 12)]
        data, _ = self.resolve_with("3.1.5", "e" * 40, self.tags(("v3.1.4", "c" * 40)), runs)
        self.assertEqual((data["run"], data["attempt"]), (9, 2))

    def test_without_a_previous_release_or_its_publication_nothing_is_built(self):
        with self.assertRaises(baseline.Refused):
            self.resolve_with("3.1.4", "c" * 40, self.tags(("v3.1.4", "c" * 40)), [])
        with self.assertRaises(baseline.Refused):
            self.resolve_with("3.1.5", "e" * 40, self.tags(("v3.1.4", "c" * 40)), [self.published("v3.1.4", "0" * 40)])

    def test_reviewed_pin_overrides_the_resolution(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "rollback.json"
            pinned = {"version": "3.8.0", "digest": "sha256:" + "b" * 64, "source": "3" * 40, "run": 1,
                      "attempt": 1, "store_contract": "go-json-v1"}
            path.write_text(json.dumps(pinned))
            with patch.object(baseline, "resolve") as resolve:
                self.assertEqual(baseline.baseline(path), pinned)
            resolve.assert_not_called()


class PolicyTests(unittest.TestCase):
    def policy(self, text, before="go-json-v1", after="go-json-v1"):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "deploy.json"
            path.write_text(text)
            return baseline.policy(before, after, path)

    def test_auto_and_manual_with_reason(self):
        self.assertEqual(self.policy('{"deploy": "auto"}'), "auto")
        self.assertEqual(self.policy('{"deploy": "manual", "reason": "nuevo formato"}'), "manual")

    def test_changed_store_contract_cannot_be_automatic(self):
        with self.assertRaises(baseline.Refused):
            self.policy('{"deploy": "auto"}', after="go-json-v2")
        self.assertEqual(self.policy('{"deploy": "manual", "reason": "go-json-v2"}', after="go-json-v2"), "manual")

    def test_malformed_policy_is_refused(self):
        for text in ('{"deploy": "yes"}', '{"deploy": "manual"}', '{"deploy": "auto", "extra": 1}', '[]'):
            with self.subTest(text=text), self.assertRaises(baseline.Refused):
                self.policy(text)

    def test_repository_policy_is_valid(self):
        self.assertIn(baseline.policy("go-json-v1", "go-json-v1"), ("auto", "manual"))

