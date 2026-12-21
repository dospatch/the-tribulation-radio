const test = require("node:test");
const assert = require("node:assert/strict");
const radioCommand = require("../src/commands/radio");

test("radio slash command exposes the recently played history subcommand", () => {
  const definition = radioCommand.data.toJSON();
  const subcommands = definition.options.map(option => option.name);
  assert.ok(subcommands.includes("history"));
  assert.ok(subcommands.includes("queue"));
  assert.ok(subcommands.includes("requests"));
});
