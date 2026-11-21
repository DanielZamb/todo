const { app, BrowserWindow, session } = require("electron");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

const root = __dirname;
const page = join(root, "index.html");
const approved = new Set(
  [page, join(root, "query-renderer.js")].map(
    (path) => pathToFileURL(path).href,
  ),
);
app.setPath("home", join(root, "h"));
app.setPath("userData", join(root, "userData"));
app.setPath("sessionData", join(root, "userData"));

app
  .whenReady()
  .then(async () => {
    session.defaultSession.webRequest.onBeforeRequest(({ url }, reply) =>
      reply({ cancel: !approved.has(url) }),
    );
    session.defaultSession.setPermissionRequestHandler(
      (_contents, _permission, reply) => reply(false),
    );
    const window = new BrowserWindow({
      width: 640,
      height: 400,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("render-process-gone", (_event, details) => {
      console.error(JSON.stringify(details));
      app.exit(1);
    });
    window.webContents.on("console-message", ({ message, sourceId }) => {
      if (!approved.has(sourceId) || !message.startsWith("M3-9 ")) return;
      try {
        const result = JSON.parse(message.slice(5));
        console.log(JSON.stringify({ ...result, versions: process.versions }));
        app.exit(result.failures?.length === 0 ? 0 : 1);
      } catch (error) {
        console.error(String(error));
        app.exit(1);
      }
    });
    await window.loadFile(page);
  })
  .catch((error) => {
    console.error(String(error));
    app.exit(1);
  });
