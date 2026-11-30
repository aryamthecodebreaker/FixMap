// The standalone executable (scripts/build-standalone.mjs) has no package.json beside it, so the
// bundler defines __FIXMAP_VERSION__. In a normal npm install the identifier is undeclared and
// `typeof` is "undefined", so callers read package.json as before.
declare const __FIXMAP_VERSION__: string | undefined;

export const standaloneVersion: string | undefined =
  typeof __FIXMAP_VERSION__ === "string" ? __FIXMAP_VERSION__ : undefined;
