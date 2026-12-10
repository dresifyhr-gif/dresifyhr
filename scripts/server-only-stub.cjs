// Skripte izvan Nexta: "server-only" zamijeni bezopasnim modulom.
const Module = require("module");
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return original.call(this, request === "server-only" ? "node:path" : request, ...rest);
};
