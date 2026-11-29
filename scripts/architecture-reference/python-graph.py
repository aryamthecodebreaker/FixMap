"""Reference import graph for feature bench 6 (architecture drift), built with grimp.

Usage: python python-graph.py <checkout-dir>
Prints JSON: {"scope": [file, ...], "edges": [[from_file, to_file], ...]} with repository-relative
POSIX paths. Every module grimp finds is in scope; an edge is a direct import between two of them,
including imports under `if TYPE_CHECKING:`.

Packages: a folder holding an __init__.py whose parent does not, at any depth outside the excluded
and hidden folders (packages/x/src/x counts). When its parent folders have no __init__.py they may
be a namespace package (backend/agent/providers imported as `agent.providers`): the longest chain
of up to three parent folder names that some absolute import in the repository spells out is used
as the namespace, and grimp is given that portion (`agent.providers`) with the folder above it on
sys.path. Two packages with the same name cannot both be imported; the shallowest path wins.
Bench tooling only: it is not part of FixMap.
"""
import json
import os
import re
import sys

import grimp

EXCLUDED = {".cache", ".git", ".venv", "node_modules", ".idea", ".netlify", ".next", ".nuxt", ".output",
            ".turbo", ".vercel", ".vscode", "build", "coverage", "dist", "target", "vendor"}
IMPORT = re.compile(r"^[ \t]*(?:from|import)[ \t]+([A-Za-z_][\w.]*)", re.MULTILINE)
MAX_NAMESPACE_DEPTH = 3


def walk(root: str):
    for current, folders, files in os.walk(root):
        folders[:] = sorted(name for name in folders if name not in EXCLUDED and not name.startswith("."))
        yield current, folders, files


def main() -> None:
    root = os.path.abspath(sys.argv[1])
    imported: set[str] = set()
    found: list[tuple[int, str, str]] = []
    for current, folders, files in walk(root):
        for name in files:
            if name.endswith(".py"):
                try:
                    with open(os.path.join(current, name), encoding="utf-8", errors="replace") as handle:
                        imported.update(IMPORT.findall(handle.read()))
                except OSError:
                    pass
        if current == root or "__init__.py" not in files:
            continue
        name = os.path.basename(current)
        if name.isidentifier() and not os.path.isfile(os.path.join(os.path.dirname(current), "__init__.py")):
            found.append((os.path.relpath(current, root).count(os.sep), current, name))

    # portion name -> folder on sys.path that holds its first segment
    packages: dict[str, str] = {}
    for _depth, path, name in sorted(found):
        portion, base = name, os.path.dirname(path)
        ancestors: list[str] = []
        folder = os.path.dirname(path)
        while len(ancestors) < MAX_NAMESPACE_DEPTH and os.path.abspath(folder) != root:
            parent_name = os.path.basename(folder)
            if not parent_name.isidentifier():
                break
            ancestors.insert(0, parent_name)
            candidate = ".".join([*ancestors, name])
            if any(spec == candidate or spec.startswith(candidate + ".") for spec in imported):
                portion, base = candidate, os.path.dirname(folder)
            folder = os.path.dirname(folder)
        if not any(portion == known or portion.startswith(known + ".") or known.startswith(portion + ".") for known in packages):
            packages[portion] = base
    if not packages:
        print(json.dumps({"scope": [], "edges": [], "packages": []}))
        return
    for base in sorted(set(packages.values()), key=len, reverse=True):
        sys.path.insert(0, base)
    graph = grimp.build_graph(*sorted(packages), include_external_packages=False,
                              exclude_type_checking_imports=False, cache_dir=None)

    def file_of(module: str) -> str | None:
        owner = next((portion for portion in packages if module == portion or module.startswith(portion + ".")), None)
        if owner is None:
            return None
        stem = os.path.join(packages[owner], *module.split("."))
        for candidate in (stem + ".py", os.path.join(stem, "__init__.py")):
            if os.path.isfile(candidate):
                relative = os.path.relpath(candidate, root).replace(os.sep, "/")
                if any(part in EXCLUDED for part in relative.split("/")[:-1]):
                    return None
                return relative
        return None

    scope = set()
    edges = set()
    for module in graph.modules:
        source = file_of(module)
        if source is None:
            continue
        scope.add(source)
        for target_module in graph.find_modules_directly_imported_by(module):
            target = file_of(target_module)
            if target is not None and target != source:
                edges.add((source, target))
    print(json.dumps({"scope": sorted(scope), "edges": sorted(edges), "packages": sorted(packages)}))


if __name__ == "__main__":
    main()
