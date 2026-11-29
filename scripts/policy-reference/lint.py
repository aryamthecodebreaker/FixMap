"""Reference boundary violations for feature bench 7 (architecture rules), from import-linter.

Usage: python lint.py <checkout-dir> <config-path> <keep|drop>
  keep  the configuration's ignore_imports are honoured
  drop  ignore_imports are removed, so the imports they excuse count as violations

Every forbidden, layers and independence contract is restated as import-linter forbidden contracts
with allow_indirect_imports = True, because FixMap's boundaries check direct imports:
  forbidden     the same source and forbidden modules (external packages dropped)
  independence  each module is forbidden from importing the others
  layers        per container, each member of a lower layer is forbidden from importing every
                member of the layers above it, and members of an independent group (a | b) from
                importing each other; (x) marks an optional layer
Modules that do not exist in the checkout are dropped (import-linter would refuse to run). The
restated configuration is run with lint-imports and every reported direct import is printed as
JSON: {"violations": [[importer_file, imported_file], ...], "contracts": n, "skipped": [...]}.
Bench tooling only: it is not part of FixMap.
"""
import configparser
import json
import os
import re
import subprocess
import sys
import tomllib

TRANSLATED = {"forbidden", "layers", "independence"}


def as_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [item.strip() for item in re.split(r"[\n,]", str(value)) if item.strip() and not item.strip().startswith("#")]


def read_config(root, path):
    full = os.path.join(root, path)
    if path.endswith(".toml"):
        with open(full, "rb") as handle:
            data = tomllib.load(handle).get("tool", {}).get("importlinter", {})
        contracts = data.get("contracts", [])
        main = {key: value for key, value in data.items() if key != "contracts"}
        return main, [dict(contract) for contract in contracts]
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(full, encoding="utf-8")
    main = dict(parser["importlinter"]) if parser.has_section("importlinter") else {}
    contracts = []
    for section in parser.sections():
        if section.startswith("importlinter:contract:"):
            contract = dict(parser[section])
            contract.setdefault("id", section.split(":", 2)[2])
            contracts.append(contract)
    return main, contracts


def package_bases(root, names):
    bases = {}
    candidates = []
    for current, folders, files in os.walk(root):
        folders[:] = sorted(name for name in folders if not name.startswith(".") and name not in {"node_modules", ".venv"})
        for name in names:
            if os.path.basename(current) == name and "__init__.py" in files:
                candidates.append((os.path.relpath(current, root).count(os.sep), name, os.path.dirname(current)))
            elif f"{name}.py" in files:
                candidates.append((os.path.relpath(current, root).count(os.sep) + 1, name, current))
    for _depth, name, base in sorted(candidates):
        bases.setdefault(name, base)
    return bases


def analysed_files(bases, root):
    """Files import-linter (grimp) can see: under each root package, following only folders that
    hold an __init__.py. grimp skips a folder without one even inside a package, although Python
    imports it as an implicit namespace package, so FixMap violations there cannot be checked."""
    files = set()
    for name, base in bases.items():
        top = os.path.join(base, name)
        if os.path.isfile(top + ".py"):
            files.add(os.path.relpath(top + ".py", root).replace(os.sep, "/"))
            continue
        for current, folders, names in os.walk(top):
            folders[:] = [folder for folder in folders if os.path.isfile(os.path.join(current, folder, "__init__.py"))]
            files.update(os.path.relpath(os.path.join(current, entry), root).replace(os.sep, "/") for entry in names if entry.endswith(".py"))
    return sorted(files)


def module_file(module, bases, root):
    base = bases.get(module.split(".")[0])
    if base is None:
        return None
    stem = os.path.join(base, *module.split("."))
    for candidate in (os.path.join(stem, "__init__.py"), stem + ".py"):  # a package wins over a module, as in Python
        if os.path.isfile(candidate):
            return os.path.relpath(candidate, root).replace(os.sep, "/")
    return None


def exists(module, bases, root):
    if "*" in module:
        return module.split(".")[0] in bases
    return module_file(module, bases, root) is not None


def restate(contract, bases, root, keep, skipped):
    kind = str(contract.get("type", "")).strip()
    name = str(contract.get("name", contract.get("id", "")))
    if kind not in TRANSLATED:
        skipped.append(f"{name}: type {kind or '(none)'} not restated")
        return []
    ignore = as_list(contract.get("ignore_imports")) if keep else []
    as_packages = str(contract.get("as_packages", "true")).lower() != "false"
    present = lambda modules: [module for module in modules if exists(module, bases, root)]
    pairs = []
    if kind == "forbidden":
        pairs.append((present(as_list(contract.get("source_modules"))), present(as_list(contract.get("forbidden_modules")))))
    elif kind == "independence":
        modules = present(as_list(contract.get("modules")))
        pairs.extend(([module], [other for other in modules if other != module]) for module in modules)
    else:
        containers = as_list(contract.get("containers")) or [""]
        layers = [re.sub(r"^\((.*)\)$", r"\1", layer).strip() for layer in as_list(contract.get("layers"))]
        for container in containers:
            qualify = lambda member: f"{container}.{member}" if container else member
            groups = [("|" in layer, [qualify(member.strip()) for member in re.split(r"[|:]", layer) if member.strip()]) for layer in layers]
            for position, (independent, members) in enumerate(groups):
                higher = [member for _flag, above in groups[:position] for member in above]
                for member in members:
                    siblings = [other for other in members if other != member] if independent else []
                    pairs.append((present([member]), present(higher + siblings)))
    return [(sources, targets, ignore, as_packages) for sources, targets in pairs if sources and targets]


def main():
    root, config_path, mode = os.path.abspath(sys.argv[1]), sys.argv[2], sys.argv[3]
    main_options, contracts = read_config(root, config_path)
    roots = as_list(main_options.get("root_packages")) + as_list(main_options.get("root_package"))
    bases = package_bases(root, sorted({name.split(".")[0] for name in roots}))
    skipped = [f"root package {name} not found" for name in roots if name.split(".")[0] not in bases]
    restated = [entry for contract in contracts for entry in restate(contract, bases, root, mode == "keep", skipped)]
    if not restated:
        print(json.dumps({"violations": [], "contracts": 0, "skipped": skipped, "scope": analysed_files(bases, root)}))
        return
    exclude_type_checking = str(main_options.get("exclude_type_checking_imports", "false")).strip().lower() == "true"
    lines = ["[importlinter]", "root_packages =", *[f"    {name}" for name in roots if name.split(".")[0] in bases],
             f"exclude_type_checking_imports = {'True' if exclude_type_checking else 'False'}", ""]
    for index, (sources, targets, ignore, as_packages) in enumerate(restated):
        lines += [f"[importlinter:contract:c{index}]", f"name = c{index}", "type = forbidden", "allow_indirect_imports = True",
                  f"as_packages = {'True' if as_packages else 'False'}", "unmatched_ignore_imports_alerting = none",
                  "source_modules =", *[f"    {module}" for module in sources],
                  "forbidden_modules =", *[f"    {module}" for module in targets]]
        if ignore:
            lines += ["ignore_imports =", *[f"    {entry}" for entry in ignore]]
        lines.append("")
    ref = os.path.join(root, ".fixmap-bench-importlinter.ini")
    with open(ref, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))
    # A very wide terminal: lint-imports wraps long lines otherwise, and a wrapped violation line
    # would not be read.
    env = dict(os.environ, PYTHONPATH=os.pathsep.join(sorted(set(bases.values()))), COLUMNS="100000", NO_COLOR="1", TERM="dumb")
    lint_imports = os.path.join(os.path.dirname(sys.executable), "lint-imports")
    result = subprocess.run([lint_imports, "--config", ref, "--no-cache"],
                            cwd=root, env=env, capture_output=True, text=True, timeout=900)
    os.remove(ref)
    output = result.stdout + result.stderr
    if "Contracts:" not in output and "Contracts" not in output:
        print(json.dumps({"error": (output.strip().splitlines() or ["lint-imports produced no report"])[-1][:300]}))
        return
    pattern = re.compile(r"^-\s+([\w.]+)\s+->\s+([\w.]+)\s+\(l\.[^)]*\)\s*$", re.MULTILINE)
    candidates = [line for line in output.splitlines() if "->" in line and "(l." in line]
    if len(candidates) != len(pattern.findall(output)):
        print(json.dumps({"error": f"could not read {len(candidates) - len(pattern.findall(output))} lint-imports violation lines"}))
        return
    violations = set()
    for importer, imported in pattern.findall(output):
        source, target = module_file(importer, bases, root), module_file(imported, bases, root)
        if source and target:
            violations.add((source, target))
    print(json.dumps({"violations": sorted(violations), "contracts": len(restated), "skipped": skipped, "scope": analysed_files(bases, root),
                      "unmapped": sorted({f"{a} -> {b}" for a, b in pattern.findall(output)
                                          if not module_file(a, bases, root) or not module_file(b, bases, root)})[:20],
                      "rawTail": output[-6000:]}))


if __name__ == "__main__":
    main()
