// The renderer has no process.platform. Chromium names Windows in its user agent.
const onWindows = navigator.userAgent.includes("Windows");

/** The system's own file browser, as its users call it. */
export const fileBrowser = onWindows ? "File Explorer" : "Finder";

export const absolutePathExample = onWindows ? "C:\\" : "/";
