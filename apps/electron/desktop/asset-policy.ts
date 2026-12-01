import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function isDevToolsUrl(raw: string | undefined): boolean {
  if (typeof raw !== "string" || !/^devtools:\/\//iu.test(raw)) {
    return false;
  }
  try {
    const url = new URL(raw);
    return url.protocol === "devtools:" && url.host.length > 0;
  } catch {
    return false;
  }
}

export function assetPolicy(entry: string, origin: () => string | undefined) {
  const root = realpathSync(fileURLToPath(new URL(".", entry)));

  function entryPage(raw: string) {
    try {
      const url = new URL(raw);
      url.hash = "";
      if (
        url.search === "?window=diagnostics" ||
        url.search === "?window=settings" ||
        url.search === "?window=tray-quick-add"
      ) {
        url.search = "";
      }
      return url.href === entry;
    } catch {
      return false;
    }
  }

  return {
    entryPage,
    allowRequest(raw: string, resource: string) {
      if (isDevToolsUrl(raw)) return resource !== "webSocket";
      if (resource === "mainFrame") return entryPage(raw);
      if (resource === "subFrame" || resource === "webSocket") return false;
      try {
        const url = new URL(raw);
        if (url.protocol === "http:") return url.origin === origin();
        if (url.protocol !== "file:" || url.host !== "") return false;
        const path = relative(root, realpathSync(fileURLToPath(url)));
        return (
          path !== "" &&
          path !== ".." &&
          !path.startsWith(`..${sep}`) &&
          !isAbsolute(path)
        );
      } catch {
        return false;
      }
    },
  };
}
