const { BrowserWindow } = require("electron");

BrowserWindow.prototype.show = () => {};
require("./renderer-host.cjs");
