#!/usr/bin/env python3
"""Read-only npm artifact inspection. Downloads bytes; never extracts or executes them.

This is review evidence, not a malware scanner or an approval decision.
Run with a lockfile and an output directory outside the repository.
"""
import base64
import concurrent.futures
import hashlib
import io
import json
import pathlib
import re
import sys
import tarfile
import urllib.request

lock_path, output_path = map(pathlib.Path, sys.argv[1:3])
output_path.mkdir(parents=True, exist_ok=True)
lock_bytes = lock_path.read_bytes()
lock = json.loads(lock_bytes)
prior_report = output_path / "report.json"
cached = {}
if prior_report.exists():
    cached = {entry["integrity"]:entry["artifactSha256"] for entry in json.loads(prior_report.read_text())["packages"]}
packages = {}
bundled = {}
for path, entry in lock["packages"].items():
    if path:
        name = path.rsplit("node_modules/", 1)[-1]
        if entry.get("resolved"):
            packages[(name, entry["version"])] = entry
        elif entry.get("inBundle"):
            boundary = path.rfind("/node_modules/")
            parent_path = path[:boundary]
            parent = lock["packages"].get(parent_path, {})
            child = path[boundary + len("/node_modules/"):]
            if boundary < 1 or child not in parent.get("bundleDependencies", []):
                raise ValueError("Uncovered bundled dependency")
            parent_name = parent_path.rsplit("node_modules/", 1)[-1]
            bundled.setdefault((parent_name,parent["version"]), {})[
                "package/node_modules/" + child + "/package.json"
            ] = entry["version"]
        else:
            raise ValueError("Unpinned package")

def get_json(url, payload=None):
    request = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)

patterns = {
    "process_execution": rb"(?:child_process|execSync|spawnSync|execFile|Bun\.spawn)",
    "dynamic_execution": rb"(?:\beval\s*\(|new Function\s*\(|vm\.run)",
    "credential_access": rb"(?:\.ssh/|\.aws/|\.npmrc|Login Data|Cookies\.sqlite|os\.homedir|keychain)",
    "persistence_privilege": rb"(?:LaunchAgents|crontab|sudo\s|chmod\s+[467][0-7]{3}|systemctl)",
    "destructive": rb"(?:rm\s+-rf|recursive\s*:\s*true|fs\.rm|unlinkSync)",
    "network": rb"(?:https?://|fetch\s*\(|https\.request)",
    "env": rb"(?:process\.env|Deno\.env)",
    "instruction_injection": rb"(?:ignore (?:all )?previous instructions|system prompt|exfiltrat)",
}
compiled = {name: re.compile(pattern, re.I) for name, pattern in patterns.items()}

def inspect(item):
    (name, version), entry = item
    resolved = entry["resolved"]
    if not resolved.startswith("https://registry.npmjs.org/"):
        raise ValueError("Non-registry artifact")
    cached_path = output_path / (cached.get(entry["integrity"], "missing") + ".tgz")
    if cached_path.exists():
        raw = cached_path.read_bytes()
    else:
        with urllib.request.urlopen(resolved, timeout=120) as response:
            raw = response.read(200 * 1024 * 1024 + 1)
    if len(raw) > 200 * 1024 * 1024:
        raise ValueError("Oversized artifact")
    digest = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()
    if digest != entry["integrity"]:
        raise ValueError("Artifact integrity mismatch")
    artifact_id = hashlib.sha256(raw).hexdigest()
    (output_path / (artifact_id + ".tgz")).write_bytes(raw)
    inventory, flagged, manifests, links = [], [], [], []
    expected_bundled = bundled.get((name,version), {}).copy()
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for member in archive:
            path = pathlib.PurePosixPath(member.name)
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("Archive path traversal")
            if member.issym() or member.islnk():
                links.append({"path": member.name, "target": member.linkname})
                continue
            if not member.isfile():
                if not member.isdir():
                    raise ValueError("Unexpected archive entry type")
                continue
            if member.size > 250 * 1024 * 1024:
                raise ValueError("Oversized archive file")
            data = archive.extractfile(member).read()
            if member.name in expected_bundled:
                if json.loads(data).get("version") != expected_bundled.pop(member.name):
                    raise ValueError("Bundled package version mismatch")
            binary = b"\0" in data[:8192]
            hits = [] if binary else [key for key, regex in compiled.items() if regex.search(data)]
            inventory.append({
                "path": member.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                "binary": binary, "executable": bool(member.mode & 0o111), "patterns": hits,
            })
            if hits:
                flagged.append({"path": member.name, "patterns": hits})
            if member.name == "package/package.json":
                manifest = json.loads(data)
                manifests.append({key: manifest.get(key) for key in [
                    "name", "version", "scripts", "bin", "repository", "engines", "dependencies", "optionalDependencies",
                ]})
    if expected_bundled:
        raise ValueError("Bundled package missing from its parent archive")
    metadata = get_json("https://registry.npmjs.org/" + name + "/" + version)
    return {
        "name": name, "version": version, "resolved": resolved, "integrity": digest,
        "artifactSha256": artifact_id, "gitHead": metadata.get("gitHead"),
        "attestations": metadata.get("dist", {}).get("attestations"),
        "signatures": metadata.get("dist", {}).get("signatures"),
        "manifests": manifests, "files": inventory, "flagged": flagged, "links": links,
    }

with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
    results = list(executor.map(inspect, packages.items()))
versions = {}
for path, entry in lock["packages"].items():
    if path:
        versions.setdefault(path.rsplit("node_modules/", 1)[-1], []).append(entry["version"])
advisories = get_json("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", json.dumps(versions).encode())
report = {
    "lockSha256": hashlib.sha256(lock_bytes).hexdigest(),
    "scope": "Every locked npm artifact: archive paths/types, integrity, file hashes, static pattern inventory, root scripts and registry provenance metadata. No code execution.",
    "limitations": "Static patterns are triage, not proof of safety. Native binaries and minified/vendor code require provenance trust and retain supply-chain risk. Registry advisory absence does not imply absence of vulnerabilities.",
    "advisories": advisories, "packages": results,
}
(output_path / "report.json").write_text(json.dumps(report, indent=2))
print(json.dumps({
    "lockSha256": report["lockSha256"], "packages": len(results),
    "files": sum(len(result["files"]) for result in results),
    "advisoryPackages": list(advisories),
    "lifecycle": [{"name": result["name"], "scripts": result["manifests"][0]["scripts"]}
                  for result in results if result["manifests"] and any(
                      key in (result["manifests"][0]["scripts"] or {}) for key in ["preinstall", "install", "postinstall"])],
    "report": str(output_path / "report.json"),
}, indent=2))
