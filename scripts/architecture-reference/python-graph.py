"""Reference import graph for feature bench 6 (architecture drift), built with grimp.

Usage: python python-graph.py <checkout-dir>
Prints JSON: {"scope": [file, ...], "edges": [[from_file, to_file], ...]} with repository-relative
POSIX paths. Packages are the top-level folders (at any depth, e.g. packages/x/src/x) that hold an
__init__.py, outside the excluded folders. Every module grimp finds in them is in scope; an edge is
a direct import between two of those modules, including imports under `if TYPE_CHECKING:`.
Bench tooling only: it is not part of FixMap.
"""
import json
import os
import sys

import grimp

EXCLUDED = {".cache", ".git", ".venv", "node_modules", ".idea", ".netlify", ".next", ".nuxt", ".output",
            ".turbo", ".vercel", ".vscode", "build", "coverage", "dist", "target", "vendor"}


def main() -> None:
    root = os.path.abspath(sys.argv[1])
    # A top-level package is any folder holding an __init__.py whose parent does not, at any depth
    # outside the excluded and hidden folders (packages/x/src/x counts). Two packages with the same
    # name cannot both be imported, so the shallowest path wins (then the lexicographically first).
    found: list[tuple[int, str, str]] = []
    for current, folders, files in os.walk(root):
        folders[:] = sorted(name for name in folders if name not in EXCLUDED and not name.startswith("."))
        if current == root or "__init__.py" not in files:
            continue
        parent = os.path.dirname(current)
        name = os.path.basename(current)
        if name.isidentifier() and not os.path.isfile(os.path.join(parent, "__init__.py")):
            found.append((os.path.relpath(current, root).count(os.sep), current, name))
            folders[:] = []
    packages: dict[str, str] = {}
    for _depth, path, name in sorted(found):
        packages.setdefault(name, os.path.dirname(path))
    if not packages:
        print(json.dumps({"scope": [], "edges": [], "packages": []}))
        return
    for base in sorted(set(packages.values()), key=len, reverse=True):
        sys.path.insert(0, base)
    graph = grimp.build_graph(*sorted(packages), include_external_packages=False,
                              exclude_type_checking_imports=False, cache_dir=None)

    def file_of(module: str) -> str | None:
        top = module.split(".")[0]
        base = packages.get(top)
        if base is None:
            return None
        stem = os.path.join(base, *module.split("."))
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
        for imported in graph.find_modules_directly_imported_by(module):
            target = file_of(imported)
            if target is not None and target != source:
                edges.add((source, target))
    print(json.dumps({"scope": sorted(scope), "edges": sorted(edges), "packages": sorted(packages)}))


if __name__ == "__main__":
    main()
