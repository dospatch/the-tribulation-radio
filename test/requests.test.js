const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const RequestQueue = require("../src/radio/requests");

function createQueue() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tribulation-radio-"));
  const file = path.join(directory, "data", "requests.json");
  return {
    queue: new RequestQueue(file),
    file,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true })
  };
}

test("a listener cannot submit another request during the cooldown", () => {
  const fixture = createQueue();
  try {
    fixture.queue.add({ userId: "listener-1", username: "Listener", song: "Song One" });
    const result = fixture.queue.checkEligibility("listener-1", "Song Two", 60000);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "cooldown");
    assert.ok(result.remainingSeconds > 0 && result.remainingSeconds <= 60);
  } finally {
    fixture.cleanup();
  }
});

test("staff rejection does not reset the listener cooldown", () => {
  const fixture = createQueue();
  try {
    const request = fixture.queue.add({ userId: "listener-3", username: "Listener Three", song: "Song Three" });
    fixture.queue.reject(request.id);
    const result = fixture.queue.checkEligibility("listener-3", "Song Four", 60000);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "cooldown");
  } finally {
    fixture.cleanup();
  }
});

test("a duplicate pending request is blocked with its request ID", () => {
  const fixture = createQueue();
  try {
    const original = fixture.queue.add({ userId: "listener-1", username: "Listener", song: "Amazing Grace" });
    const result = fixture.queue.checkEligibility("listener-1", "Amazing Grace!", 0);
    assert.deepEqual(result, { allowed: false, reason: "duplicate", requestId: original.id });
  } finally {
    fixture.cleanup();
  }
});

test("request records persist to the configured data file", () => {
  const fixture = createQueue();
  try {
    const created = fixture.queue.add({ userId: "listener-2", username: "Listener Two", song: "Song Two" });
    const saved = JSON.parse(fs.readFileSync(fixture.file, "utf8"));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, created.id);
    assert.equal(saved[0].song, "Song Two");
  } finally {
    fixture.cleanup();
  }
});
