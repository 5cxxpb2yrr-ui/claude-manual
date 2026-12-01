#!/usr/bin/env python3
"""Manual, audit-bound cleanup; never deletes a repository."""
import argparse
import hashlib
import json
import os
import subprocess
from urllib.parse import quote

REPO = "5cxxpb2yrr-ui/claude-manual"
APPROVED_PRS = {5,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,27,28,31,33,34,35,36,38,40,41,42,43,44,45,46,47,49,50,51,52,53,54,55}
KEEP = {"main","feat/v22-factory-intelligence","feat/universal-record-links","ops/audited-branch-cleanup"}
EXTRA = "fix/retire-legacy-knowledge-base"
EXTRA_SHA = "5c0d3b3c1880b405fa720e91e35e722cfa3f691c"

def api(path="", paginate=False):
    args = ["gh","api","--hostname","github.com"]
    if paginate:
        args += ["--paginate","--slurp"]
    data = json.loads(subprocess.check_output(args + ["repos/"+REPO+("/"+path if path else "")], text=True))
    return [item for page in data for item in page] if paginate else data

def snapshot():
    info = api()
    if info["full_name"].lower() != REPO.lower() or info["default_branch"] != "main":
        raise RuntimeError("Unexpected repository or default branch")
    branches = {b["name"]: b for b in api("branches?per_page=100", True)}
    prs = api("pulls?state=all&per_page=100", True)
    keep = KEEP | {info["default_branch"]}
    for p in prs:
        if p["state"] == "open":
            keep.update([p["head"]["ref"],p["base"]["ref"]])
    candidates = {}
    for p in prs:
        name = p["head"]["ref"]
        b = branches.get(name)
        if (p["number"] in APPROVED_PRS and p["merged_at"] and p["base"]["ref"] == "main"
                and (p["head"].get("repo") or {}).get("full_name","").lower() == REPO.lower()
                and b and name not in keep and not b["protected"]
                and b["commit"]["sha"] == p["head"]["sha"]):
            candidates[name] = (b["commit"]["sha"], f"merged PR #{p['number']}")
    b = branches.get(EXTRA)
    if b and EXTRA not in keep and not b["protected"] and b["commit"]["sha"] == EXTRA_SHA:
        if api("compare/main..."+EXTRA_SHA).get("ahead_by") == 0:
            candidates[EXTRA] = (EXTRA_SHA,"no commits ahead of main")
    return branches,candidates,keep

def digest(candidates):
    return hashlib.sha256(json.dumps(candidates,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if os.environ.get("GITHUB_REPOSITORY") != REPO or os.environ.get("GITHUB_REF") != "refs/heads/main" or os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        raise RuntimeError("Run only through manual dispatch on canonical main")
    branches,candidates,keep = snapshot()
    plan = digest(candidates)
    lines = [f"Repository: {REPO}",f"Eligible: {len(candidates)}; retained: {len(branches)-len(candidates)}"]
    lines += [f"{name} — {sha[:12]} ({why})" for name,(sha,why) in sorted(candidates.items())]
    lines += [f"Confirmation: DELETE {len(candidates)} BRANCHES",f"Plan SHA-256: {plan}"]
    print("\n".join(lines),flush=True)
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as f:
        f.write("## Audited branch cleanup\n\n"+ "\n\n".join(lines)+"\n")
    if not args.apply:
        print("Dry run: no refs modified.")
        return
    if not candidates:
        print("No eligible branches.")
        return
    if os.environ.get("CONFIRMATION") != f"DELETE {len(candidates)} BRANCHES" or os.environ.get("PLAN_SHA256") != plan:
        raise RuntimeError("Confirmation or plan digest mismatch; rerun dry run")
    _,fresh,keep = snapshot()
    if fresh != candidates:
        raise RuntimeError("Candidate list changed; rerun dry run")
    # Git push leases bind deletion to the exact reviewed SHA. Atomic push prevents partial ref deletion.
    leases = []
    refspecs = []
    for name,(sha,_) in sorted(candidates.items()):
        current = api("branches/"+quote(name,safe=""))
        if name in keep or current["protected"] or current["commit"]["sha"] != sha:
            raise RuntimeError("Branch changed or protected: "+name)
        ref = "refs/heads/"+name
        leases.append("--force-with-lease="+ref+":"+sha)
        refspecs.append(":"+ref)
    subprocess.run(["git","push","--atomic",*leases,"https://github.com/"+REPO+".git",*refspecs],check=True)
    print(f"Deleted {len(candidates)} audited branch refs. No repository deletion or deployment.")

if __name__ == "__main__":
    main()
