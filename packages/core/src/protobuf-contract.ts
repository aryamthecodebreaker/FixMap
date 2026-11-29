/**
 * Scope-aware reader for protobuf contract surfaces. It tokenizes the file and follows braces, so
 * nested messages and enums get qualified names (`Outer.Inner`), `oneof` fields stay with their
 * message, and `map<K, V>` fields read as one type. It records what generated clients depend on:
 * messages, fields (number, label, type, name, json_name), enum values, services and RPCs, the
 * package, and language binding options such as go_package.
 *
 * Lexical only: it never resolves imports or runs protoc. Unsupported statements are skipped.
 */
export type ProtobufEntry = { key: string; role: "type" | "field" | "operation"; signature: string };

const LABELS = new Set(["optional", "required", "repeated"]);
/** File options whose value is baked into generated code; changing one breaks importers. */
const BINDING_OPTIONS = ["go_package", "java_package", "java_outer_classname", "java_multiple_files", "csharp_namespace",
  "objc_class_prefix", "php_namespace", "php_metadata_namespace", "ruby_package", "swift_prefix"] as const;

export function protobufEntries(content: string): ProtobufEntry[] {
  const clean = content.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\r\n]*/g, " ");
  const tokens = clean.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_][\w.]*|-?\d[\w.+-]*|[{}()[\];=<>,]/g) ?? [];
  const entries: ProtobufEntry[] = [];
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];
  const unquote = (token: string | undefined) => (token ?? "").replace(/^["']|["']$/g, "");

  /** Skips to the end of the current statement: its ';' or the end of its balanced block. */
  const skipStatement = (): void => {
    let depth = 0;
    while (index < tokens.length) {
      const token = next();
      if (token === "{") depth += 1;
      else if (token === "}") {
        if (depth === 0) { index -= 1; return; }
        depth -= 1;
        if (depth === 0) return;
      } else if (token === ";" && depth === 0) return;
    }
  };
  const openBlock = (): boolean => {
    if (peek() === "{") { index += 1; return true; }
    skipStatement();
    return false;
  };

  const readEnum = (name: string, scope: string): void => {
    const full = scope ? `${scope}.${name}` : name;
    entries.push({ key: `type:${full}`, role: "type", signature: "enum" });
    if (!openBlock()) return;
    const numbers = new Set<string>();
    while (index < tokens.length) {
      const token = next()!;
      if (token === "}") return;
      if (token === ";" ) continue;
      if (token === "option" || token === "reserved") { skipStatement(); continue; }
      if (peek() === "=") {
        index += 1;
        const number = next() ?? "";
        // allow_alias permits several names for one number; key the extra names by name.
        const key = numbers.has(number) ? `field:${full}#${number}:${token}` : `field:${full}#${number}`;
        numbers.add(number);
        entries.push({ key, role: "field", signature: `enum-value ${token}` });
      }
      skipStatement();
    }
  };

  const readField = (first: string, message: string): void => {
    let label = "";
    let type = first;
    if (LABELS.has(type)) { label = type; type = next() ?? ""; }
    if (type === "map" && peek() === "<") {
      const parts: string[] = [];
      while (index < tokens.length && peek() !== ">") { const token = next()!; if (token !== "<" && token !== ",") parts.push(token); }
      index += 1;
      type = `map<${parts.join(", ")}>`;
    }
    const name = next() ?? "";
    if (peek() !== "=") { skipStatement(); return; }
    index += 1;
    const number = next() ?? "";
    let jsonName = "";
    if (peek() === "[") {
      index += 1;
      while (index < tokens.length && peek() !== "]") {
        const option = next();
        if (option === "json_name" && peek() === "=") { index += 1; jsonName = unquote(next()); }
      }
      index += 1;
    }
    entries.push({ key: `field:${message}#${number}`, role: "field", signature: `${label ? `${label} ` : ""}${type} ${name}${jsonName ? ` json_name=${jsonName}` : ""}` });
    skipStatement();
  };

  const readMessageBody = (full: string): void => {
    while (index < tokens.length) {
      const token = next()!;
      if (token === "}") return;
      if (token === ";") continue;
      if (token === "message") { readMessage(next() ?? "", full); continue; }
      if (token === "enum") { readEnum(next() ?? "", full); continue; }
      if (token === "oneof") { index += 1; if (openBlock()) readMessageBody(full); continue; }
      if (token === "option" || token === "reserved" || token === "extensions" || token === "extend" || token === "group") { skipStatement(); continue; }
      readField(token, full);
    }
  };
  const readMessage = (name: string, scope: string): void => {
    const full = scope ? `${scope}.${name}` : name;
    entries.push({ key: `type:${full}`, role: "type", signature: "message" });
    if (openBlock()) readMessageBody(full);
  };

  const readService = (name: string): void => {
    entries.push({ key: `type:${name}`, role: "type", signature: "service" });
    if (!openBlock()) return;
    while (index < tokens.length) {
      const token = next()!;
      if (token === "}") return;
      if (token !== "rpc") { if (token !== ";") skipStatement(); continue; }
      const rpc = next() ?? "";
      const side = (): string => {
        if (next() !== "(") return "";
        const parts: string[] = [];
        while (index < tokens.length && peek() !== ")") parts.push(next()!);
        index += 1;
        return parts.join(" ");
      };
      const input = side();
      if (peek() === "returns") index += 1;
      const output = side();
      entries.push({ key: `operation:${name}.${rpc}`, role: "operation", signature: `${input} -> ${output}` });
      if (peek() === "{") skipStatement(); else if (peek() === ";") index += 1;
    }
  };

  let packageName = "";
  const options = new Map<string, string>();
  while (index < tokens.length) {
    const token = next()!;
    if (token === "package") { packageName = next() ?? ""; skipStatement(); }
    else if (token === "option") {
      const name = next() ?? "";
      if ((BINDING_OPTIONS as readonly string[]).includes(name) && peek() === "=") { index += 1; options.set(name, unquote(next())); }
      skipStatement();
    }
    else if (token === "message") readMessage(next() ?? "", "");
    else if (token === "enum") readEnum(next() ?? "", "");
    else if (token === "service") readService(next() ?? "");
    else if (token !== ";") skipStatement();
  }
  // Recorded even when absent, so setting or clearing one reads as a changed value.
  entries.push({ key: "package", role: "type", signature: `package ${packageName || "(none)"}` });
  for (const option of BINDING_OPTIONS) {
    if (option === "go_package" || options.has(option)) entries.push({ key: `option:${option}`, role: "type", signature: `${option} ${options.get(option) || "(none)"}` });
  }
  return entries;
}
