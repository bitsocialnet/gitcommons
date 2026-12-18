#!/usr/bin/env python3
"""Mirror the current Git branch and verify a fresh Radicle clone under macOS network isolation."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from contextlib import ExitStack, contextmanager


LOOPBACK = """(version 1)
(allow default)
(deny network*)
(allow network-outbound (remote ip "localhost:*") (remote unix-socket))
(allow network-bind network-inbound (local ip "localhost:*") (local unix-socket))
"""


def run(args, *, cwd, env, prefix=(), timeout=60):
    result = subprocess.run([*prefix, *args], cwd=cwd, env=env, text=True,
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{' '.join(map(str, args))} failed:\n{result.stderr}{result.stdout}")
    return result.stdout.strip()


def refs(git, namespace=""):
    listing = git("for-each-ref", "--format=%(refname) %(objectname)",
                  namespace + "refs/heads", namespace + "refs/tags")
    return dict(line[len(namespace):].split() for line in listing.splitlines())


def check_external_tcp(in_profile):
    # A numeric address distinguishes a kernel denial from a DNS or routing failure.
    probe = """import errno, socket, sys
with socket.socket() as sock:
    sock.settimeout(2)
    error = sock.connect_ex(("192.0.2.1", 443))
if error not in (errno.EACCES, errno.EPERM):
    sys.exit(f"Expected a sandbox denial, got errno {error}")
print(errno.errorcode[error])
"""
    return in_profile(sys.executable, "-c", probe)


def profile(directory, alias, env, prefix):
    directory.mkdir(mode=0o700)
    env = {**env, "RAD_HOME": str(directory), "RAD_PASSPHRASE": ""}
    run(["rad", "auth", "--alias", alias], cwd=directory, env=env, prefix=prefix)
    config_path = directory / "config.json"
    config = json.loads(config_path.read_text())
    config.update(preferredSeeds=[])
    config["node"].update(peers={"type": "static"}, connect=[], listen=["127.0.0.1:0"])
    config_path.write_text(json.dumps(config, indent=2) + "\n")
    return env


@contextmanager
def node(directory, env, prefix):
    log_path = directory / "proof-node.log"
    with log_path.open("w") as log:
        process = subprocess.Popen([*prefix, "radicle-node"], cwd=directory, env=env,
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and process.poll() is None:
                match = re.search(r"Listening on 127\.0\.0\.1:(\d+)", log_path.read_text())
                if match:
                    yield match[1]
                    return
                time.sleep(0.1)
            raise RuntimeError("Node did not start:\n" + log_path.read_text())
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def collaborate(seed_run, reader_run, imported, checkout, rid, seed_id, reader_did, branch, patch_file):
    """Exercise an issue, patch and review in sandboxed Git copies only."""
    def maintainer(*args):
        return seed_run(*args, cwd=imported)

    def author(*args):
        return reader_run(*args, cwd=checkout)

    def objects(call, kind):
        args = ("--repo", rid, "--type", "xyz.radicle." + kind)
        listing = call("rad", "cob", "list", *args)
        if not re.fullmatch("[a-f0-9]{40}", listing):
            raise RuntimeError(f"Expected one {kind}, got {listing}")
        oid = listing
        return oid, json.loads(call("rad", "cob", "show", *args, "--object", oid))

    maintainer("rad", "issue", "open", "--title", "Document independent cloning",
               "--description", "Include a short Git bundle recovery example.")
    issue, _ = objects(maintainer, "issue")
    author("rad", "sync", "--fetch", "--seed", seed_id)
    if objects(author, "issue")[0] != issue:
        raise RuntimeError("Contributor did not receive the issue.")
    # The clone already has the source branch checked out, so never reuse its name.
    topic = "recovery-example" if branch != "recovery-example" else "recovery-example-patch"
    author("git", "switch", "-c", topic)
    if patch_file:
        author("git", "apply", "--check", str(patch_file))
        author("git", "apply", "--index", str(patch_file))
    else:
        (checkout / "recovery-example.md").write_text(
            "Download the Git bundle and run `git clone project.bundle`.\n")
        author("git", "add", "recovery-example.md")
    author("git", "-c", "user.name=Peer", "-c", "user.email=peer@example.invalid",
           "-c", "commit.gpgsign=false", "commit", "-m", "Document recovery from a Git bundle")
    patch_head = author("git", "rev-parse", "HEAD")
    author("git", "push", "-o", "patch.message=Document independent cloning",
           "-o", f"patch.message=Resolves {issue}", "rad", "HEAD:refs/patches")
    patch, _ = objects(author, "patch")
    maintainer("rad", "follow", reader_did.removeprefix("did:key:"))
    maintainer("rad", "sync", "--fetch", "--seed", reader_did.removeprefix("did:key:"))
    if objects(maintainer, "patch")[0] != patch:
        raise RuntimeError("Maintainer did not receive the patch.")
    maintainer("rad", "patch", "review", patch, "--accept", "--message", "Checked the recovery example.")
    maintainer("rad", "patch", "checkout", patch)
    if maintainer("git", "rev-parse", "HEAD") != patch_head:
        raise RuntimeError("The checked out patch differs from the contribution.")
    maintainer("git", "switch", branch)
    maintainer("git", "merge", "--ff-only", patch_head)
    maintainer("git", "push", "rad", branch)
    maintainer("rad", "issue", "state", issue, "--solved")
    author("rad", "sync", "--fetch", "--seed", seed_id)
    author("git", "fetch", "rad")
    if author("git", "rev-parse", "refs/remotes/rad/" + branch) != patch_head:
        raise RuntimeError("Contributor did not receive the merged commit.")
    _, received = objects(author, "patch")
    reviews = received["revisions"][patch]["reviews"]
    if (received["state"].get("commit") != patch_head or
            received["state"]["status"] != "merged" or
            reviews.get(seed_id, {}).get("verdict") != "accept" or
            objects(author, "issue")[1]["state"]["status"] != "closed"):
        raise RuntimeError("The contributor did not receive the complete review and resolution.")
    author("git", "fsck", "--full")
    return {"issue": issue, "patch": patch, "commit": patch_head}


def verify(output, collaboration=False, patch_file=None):
    source = Path(__file__).resolve().parents[1]
    env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "LANG") if k in os.environ}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0",
               GIT_NO_REPLACE_OBJECTS="1", GIT_CEILING_DIRECTORIES=str(output),
               LC_ALL="C", NO_COLOR="1")
    seed_prefix = ["sandbox-exec", "-p", LOOPBACK]

    def source_git(*args):
        return run(["git", *args], cwd=source, env=env, prefix=seed_prefix)

    branch = source_git("symbolic-ref", "--short", "HEAD")
    original = source_git("rev-parse", "HEAD")
    expected_refs = refs(source_git)
    if source_git("rev-parse", "--is-shallow-repository") != "false":
        raise RuntimeError("The source must have its full Git history.")
    for tool in ("rad", "radicle-node", "git-remote-rad"):
        if not shutil.which(tool):
            raise RuntimeError(f"{tool} is required on PATH")
    version = run(["rad", "--version"], cwd=source, env=env, prefix=seed_prefix)
    print(f"Source {branch} at {original}\n{version}", flush=True)

    seed, reader = output / "seed", output / "reader"
    imported, checkout = output / "import", output / "clone"
    # Radicle uses a filesystem Unix socket and Darwin limits its path to 103 bytes.
    if len(os.fsencode(reader / "node/control.sock")) > 103:
        raise ValueError("Choose a shorter output directory for the Radicle control socket.")
    output.mkdir(mode=0o700, exist_ok=False)
    git_db = Path(source_git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    blocked = [source / ".git", git_db, seed, imported]
    reader_prefix = ["sandbox-exec"]
    for i, path in enumerate(blocked):
        reader_prefix.extend(["-D", f"BLOCKED{i}={path}"])
    deny_source = "(deny file-read* " + " ".join(f'(subpath (param "BLOCKED{i}"))' for i in range(len(blocked))) + ")"
    reader_prefix.extend(["-p", LOOPBACK + deny_source])
    seed_env = profile(seed, "gitcommons-seed", env, seed_prefix)
    reader_env = profile(reader, "gitcommons-verifier", env, reader_prefix)

    def seed_run(*args, cwd=seed):
        return run(args, cwd=cwd, env=seed_env, prefix=seed_prefix)

    def reader_run(*args, cwd=reader):
        return run(args, cwd=cwd, env=reader_env, prefix=reader_prefix)

    seed_id = seed_run("rad", "self", "--did").removeprefix("did:key:")
    reader_did = reader_run("rad", "self", "--did")
    seed_run("git", "clone", "--no-local", "--no-tags", "--branch", branch, str(source), str(imported))
    seed_run("git", "fetch", "--atomic", "--update-head-ok", "origin",
             "refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/*", cwd=imported)
    seed_run("git", "remote", "remove", "origin", cwd=imported)
    if refs(lambda *args: seed_run("git", *args, cwd=imported)) != expected_refs:
        raise RuntimeError("Source refs changed during import.")

    with ExitStack() as stack:
        port = stack.enter_context(node(seed, seed_env, seed_prefix))
        seed_run("rad", "init", "--private", "--no-confirm", "--name", "GitCommons", "--description",
                 "Local GitCommons mirror", "--default-branch", branch, cwd=imported)
        rid = seed_run("rad", "inspect", "--rid", cwd=imported)
        seed_run("git", "push", "rad", "refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/*", cwd=imported)
        seed_run("rad", "id", "update", "--repo", rid, "--allow", reader_did, "--no-confirm",
                 "--title", "Allow the local verification node", "--description", "Offline clone proof")

        if any((reader / "storage").iterdir()):
            raise RuntimeError("The verifier's repository store must start empty.")
        egress = {"seed": check_external_tcp(seed_run), "verifier": check_external_tcp(reader_run)}
        file_probe = """import pathlib, sys
for filename in sys.argv[1:]:
    try:
        pathlib.Path(filename).read_bytes()
    except PermissionError:
        continue
    sys.exit(f"Verifier unexpectedly read {filename}")
"""
        reader_run(sys.executable, "-c", file_probe, git_db / "HEAD",
                   imported / ".git/HEAD", seed / "config.json")
        github = subprocess.run([*reader_prefix, "git", "ls-remote", "https://github.com/bitsocialnet/gitcommons.git", "HEAD"],
                                cwd=reader, env=reader_env, capture_output=True, text=True, timeout=15)
        if github.returncode == 0:
            raise RuntimeError("GitHub unexpectedly reachable from verifier.")
        if not re.search(r"Failed to connect to github\.com port 443|Could not resolve host: github\.com", github.stderr):
            raise RuntimeError("GitHub probe failed before a network attempt:\n" + github.stderr)
        print(github.stderr.strip(), flush=True)

        stack.enter_context(node(reader, reader_env, reader_prefix))
        reader_run("rad", "node", "connect", f"{seed_id}@127.0.0.1:{port}", "--timeout", "10s")
        reader_run("rad", "clone", rid, str(checkout), "--seed", seed_id, "--timeout", "30s")
        odb = reader / "storage" / rid.removeprefix("rad:")
        received_refs = refs(lambda *args: reader_run("git", "--git-dir", str(odb), *args),
                             f"refs/namespaces/{seed_id}/")
        if received_refs != expected_refs:
            raise RuntimeError(f"Received delegate refs differ from source refs: {received_refs}")
        actual = reader_run("git", "rev-parse", "HEAD", cwd=checkout)
        remote = reader_run("git", "remote", "get-url", "rad", cwd=checkout)
        if actual != original or remote != "rad://" + rid.removeprefix("rad:"):
            raise RuntimeError(f"Unexpected clone HEAD or remote: {actual} {remote}")
        for git_dir in (odb, checkout / ".git"):
            if (git_dir / "objects/info/alternates").exists():
                raise RuntimeError(f"Unexpected alternate object store in {git_dir}")
            reader_run("git", "--git-dir", str(git_dir), "fsck", "--full")

        if collaboration:
            proof = collaborate(seed_run, reader_run, imported, checkout, rid, seed_id, reader_did, branch, patch_file)
            (output / "collaboration.json").write_text(json.dumps(proof, indent=2) + "\n")
            print("Peer collaboration passed", flush=True)

    report = {"radicle": version, "rid": rid, "seed": seed_id, "verifier": reader_did,
              "sourceHead": original, "cloneHead": actual, "sourceRefs": expected_refs,
              "receivedRefs": received_refs, "cloneRemote": remote, "externalTcp": egress,
              "githubFailure": github.stderr.strip(), "fsck": "passed"}
    (output / "result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"Verified {rid}\nClone HEAD {actual}\nMatched {len(received_refs)} source refs."
          f" Both Git object stores passed git fsck --full.\n{output}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new directory for the profiles, clone and report")
    parser.add_argument("--collaboration", action="store_true", help="also test a contribution in the private replica")
    parser.add_argument("--patch", type=Path, help="use a browser-exported Git bundle documentation patch for the isolated collaboration test")
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("this proof uses macOS sandbox-exec")
    try:
        verify(args.output.resolve(), args.collaboration or bool(args.patch), args.patch.resolve() if args.patch else None)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
        sys.exit(str(exc))
