"""Reference import graph for feature bench 6 (architecture drift), built with grimp.

Usage: python python-graph.py <checkout-dir>
Prints JSON: {"scope": [file, ...], "edges": [[from_file, to_file], ...]} with repository-relative
POSIX paths. Packages are the top-level folders (at the root or under src/) that hold an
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
    packages: dict[str, str] = {}
    for base in (root, os.path.join(root, "src")):
        if not os.path.isdir(base):
            continue
        for name in sorted(os.listdir(base)):
            path = os.path.join(base, name)
            if (name.isidentifier() and name not in EXCLUDED and name not in packages
                    and os.path.isfile(os.path.join(path, "__init__.py"))):
                packages[name] = base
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
