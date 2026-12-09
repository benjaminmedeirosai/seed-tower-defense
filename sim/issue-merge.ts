import assert from "node:assert/strict";
import { mergeIssue, wireIssue, issueVersion, parseSharedIssue, type StoredIssue } from "../client/src/issue-store";
const report: StoredIssue = { format: "seed-tower-defense-issue-v1", id: "test-issue", description: "Tile sizing",
 reporter: { id: "device-a", name: "Tablet", device: "iPad" }, gameState: { tick: 1 }, context: {}, diagnostics: { capturedAt: "2026-12-08T12:00:00.000Z" }, screenshots: [],
 published: false, updatedAt: "2026-12-08T12:00:00.000Z", status: "open", statusUpdatedAt: "2026-12-08T12:00:00.000Z", statusBy: "device-a" };
const privateCopy = mergeIssue(undefined, report, "saved");
assert(!privateCopy.published); assert(!privateCopy.sharedAt);
const a = mergeIssue(privateCopy, { ...report, published: true }, "shared");
assert(a.sharedAt && a.published);
const b = mergeIssue(undefined, parseSharedIssue(JSON.stringify(wireIssue(a))), "received");
assert(b.receivedAt && !b.sharedAt, "receiving must not pretend this device shared it");
assert.equal(b.reporter.name, "Tablet");
const fixed = { ...b, status: "fixed" as const, statusUpdatedAt: "2026-12-08T12:01:00.000Z", statusBy: "laptop" };
const aFixed = mergeIssue(a, fixed, "received");
assert.equal(aFixed.status, "fixed"); assert(aFixed.sharedAt);
const c = mergeIssue(undefined, parseSharedIssue(JSON.stringify(wireIssue(aFixed))), "received");
assert.equal(c.status, "fixed", "third device receives fixed status through a relay");
assert.equal(mergeIssue(c, a, "received").status, "fixed", "an older offline open copy cannot undo a newer fix");
const reopened = { ...a, statusUpdatedAt: "2026-12-08T12:02:00.000Z" };
assert.equal(mergeIssue(c, reopened, "received").status, "open");
const concurrent = { ...fixed, status: "open" as const, statusBy: "other" };
const forward = mergeIssue(fixed, concurrent, "received");
const reverse = mergeIssue(concurrent, fixed, "received");
assert.equal(issueVersion(forward), issueVersion(reverse), "concurrent updates converge regardless of delivery order");
assert.throws(() => parseSharedIssue(JSON.stringify(report)), "private copies cannot enter the shared protocol");
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, screenshots: ["data:text/html,script"] })));
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, status: "invalid" })));
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, statusUpdatedAt: "nonsense" })));
assert.throws(() => parseSharedIssue("x".repeat(8 * 1024 * 1024 + 1)));
console.log("PASS: private saves, receipt metadata, three-device fix propagation, stale updates, reopen, concurrent convergence, and invalid payloads.");

const withAttachment: StoredIssue = { ...a, attachments: [{ name: "notes.txt", type: "text/plain", data: "data:application/octet-stream;base64,bm90ZXM=" }] };
const receivedAttachment = parseSharedIssue(JSON.stringify(wireIssue(withAttachment)));
assert.deepEqual(receivedAttachment.attachments, withAttachment.attachments);
assert.deepEqual(mergeIssue(undefined, receivedAttachment, "received").attachments, withAttachment.attachments);
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, attachments: [{ name: "bad.html", type: "text/html", data: "data:text/html;base64,PHNjcmlwdD4=" }] })));
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, attachments: new Array(9).fill(withAttachment.attachments![0]) })));
assert.throws(() => parseSharedIssue(JSON.stringify({ ...a, attachments: [{ name: "x", type: "image/jpeg", data: "data:image/svg+xml;base64,eA==" }] })));
console.log("PASS: feedback attachments survive storage/sync serialization; malformed and excessive attachments are rejected.");
