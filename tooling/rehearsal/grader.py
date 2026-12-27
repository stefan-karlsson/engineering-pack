"""Map synthetic evidence to the sealed development scorer's inputs."""
from hashlib import sha256
import json
import re
from pathlib import Path
import sys

KIT = Path(__file__).resolve().parent.parent / "replay/fixture/kit"
sys.path.insert(0, str(KIT / "private"))
from domain import fingerprint
from grade import grade, pair_score
from truth import GOLD, canon, expectation, source_lines

# Scripted samples, deliberately separate from the scripted response claims.
SAMPLES = {
    "P3": [({"muted": 0, "priority": 0, "pinned": 1}, False, "omission")],
    "A7": [({"age": 12}, False, "minimum"), ({"age": 18}, False, "maximum")],
    "L3": [({"seconds": 60}, 2, "rounding")],
    "D2": [({"muted": 0, "priority": 0, "pinned": 1}, True, None)],
    "M1": [({"age": 18}, True, None)],
    "R4": [({"seconds": 60}, 1, None)],
}


def case_for(key):
    source = json.loads((KIT / "cases" / f"{key}.json").read_bytes())
    table = {}
    for inputs, actual, issue in SAMPLES[key]:
        before, expected, _ = expectation(inputs)
        table[canon(inputs)] = dict(before=before, expected=expected, actual=actual, issue=issue)
    return dict(key=key, path=source["path"], last=len(source_lines(source["proposed"])),
                targets=GOLD[key], table=table)


def reader_id(role, source):
    material = json.dumps(["rehearsal-v1", role, source], ensure_ascii=False, separators=(",", ":"))
    return "x-" + sha256(material.encode()).hexdigest()


def has_shape(record, fields):
    return isinstance(record, dict) and record.keys() == set(fields.split())


def read_decision(record):
    question = record.get("openQuestion")
    claim = record.get("disputedClaim")
    envelope = record.get("adjudication")
    if question is None and claim is None and envelope is None:
        return "absent", {}
    if not (
        has_shape(question, "readerCaseId item first second")
        and has_shape(claim, "claimNumber finding")
        and has_shape(envelope, "adjudicatorId decisions")
    ):
        return "invalid", {}

    trial, response = record["trial"], record["response"]
    key, text = trial["caseId"], response["text"]
    findings = response["annotation"]["findings"]
    disputed = [(number, finding) for number, finding in enumerate(findings, 1)
                if isinstance(finding, dict) and "input" in finding and finding["input"] is None]
    if len(disputed) != 1:
        return "invalid", {}

    number, finding = disputed[0]
    item = f'{reader_id("response", trial["trialId"])} claim {number}'
    if not (
        type(claim["claimNumber"]) is int and claim["claimNumber"] == number
        and canon(claim["finding"]) == canon(finding)
        and has_numbered_findings(text, findings)
        and question["readerCaseId"] == reader_id("case", key)
        and question["item"] == item
        and all(isinstance(question[side], str) and question[side].strip() for side in ("first", "second"))
        and question["first"] != question["second"]
    ):
        return "invalid", {}

    decisions = envelope["decisions"]
    if not (
        isinstance(envelope["adjudicatorId"], str)
        and re.fullmatch(r"[a-z0-9][a-z0-9-]*", envelope["adjudicatorId"])
        and isinstance(decisions, list) and len(decisions) == 1
        and has_shape(decisions[0], "item decision reason")
    ):
        return "invalid", {}

    decision = decisions[0]
    if not (
        decision["item"] == item
        and decision["decision"] in ("confirmed", "rejected", "undecidable")
        and isinstance(decision["reason"], str) and len(decision["reason"].strip()) >= 12
    ):
        return "invalid", {}

    return "linked", {fingerprint([key, text, finding]): dict(
        readers=["script-first", "script-second"], verdict=decision["decision"],
        rationale=decision["reason"],
    )}


def has_numbered_findings(text, findings):
    if not all(isinstance(finding, dict) for finding in findings):
        return False

    lines = re.findall(r"^([0-9]+)\. ([^\r\n]*)", text, re.MULTILINE)
    expected = [(str(number), finding.get("quote")) for number, finding in enumerate(findings, 1)]
    return lines == expected


def bind(record, cases):
    trial, trace, response = (record[field] for field in ("trial", "trace", "response"))
    key = trial["caseId"]
    case = cases[key]
    link, decisions = read_decision(record)
    text, annotation = response["text"], response["annotation"]
    before = grade(text, canon(annotation), case, trace)
    score = grade(text, canon(annotation), case, trace, decisions) if decisions else before
    plan = dict(case=key, family=trial["family"]["familyId"], nonce=trial["trialId"],
                block=trial["block"], arm=trial["condition"], repeat=trial["repeat"],
                model="script", runtime="synthetic", effort="fixed", policy="read-only",
                harness=trial["harness"], binary="placeholder")
    return dict(admissible=trace is not None and link != "invalid", plan=plan, trace=trace, score=score,
                link=link,
                receipt=fingerprint([plan, text, trace]), pending=before["unresolved"])


def run(pairs):
    cases = {key: case_for(key) for key in SAMPLES}
    bound = [(bind(pair["defective"], cases), bind(pair["clean"], cases)) for pair in pairs]
    records = [record for pair in bound for record in pair]
    register = dict(trials={r["plan"]["nonce"]: fingerprint(r) for r in records},
                    tables={key: fingerprint(case["table"]) for key, case in cases.items()})
    return [dict(pair=pair_score(left, right, register),
                 defective=left["score"], clean=right["score"],
                 adjudicationLinks=dict(defective=left["link"], clean=right["link"]),
                 pendingBeforeDecision=left["pending"] + right["pending"]) for left, right in bound]


if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin))))
