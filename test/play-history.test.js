const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const PlayHistory = require("../src/radio/play-history");

function createHistory(limit = 50) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tribulation-history-"));
  const file = path.join(directory, "data", "play-history.json");
  return { history: new PlayHistory(file, limit), file, cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
}

test("recently played tracks persist and return newest first", () => {
  const fixture = createHistory();
  try {
    fixture.history.add({ title: "First Song", source: "Station" });
    fixture.history.add({ title: "Second Song", source: "Listener / DJ link", requesterId: "listener-1" });
    const reloaded = new PlayHistory(fixture.file);
    assert.equal(reloaded.recent(2)[0].title, "Second Song");
    assert.equal(reloaded.recent(2)[0].requesterId, "listener-1");
    assert.equal(reloaded.recent(2)[1].title, "First Song");
  } finally {
    fixture.cleanup();
  }
});

test("recently played history is capped at its configured limit", () => {
  const fixture = createHistory(3);
  try {
    for (let i = 1; i <= 5; i++) fixture.history.add({ title: "Track " + i, source: "Station" });
    assert.equal(fixture.history.recent(10).length, 3);
    assert.equal(fixture.history.recent(10)[0].title, "Track 5");
  } finally {
    fixture.cleanup();
  }
});
