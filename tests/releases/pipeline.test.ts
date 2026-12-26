import assert from "node:assert/strict";
import { test } from "vitest";
import { dataChange, founderCheck, jobSuite, readSuite, ticketsIn } from "../../scripts/release.mjs";

test("tickets: every one mentioned, and only those it says it fixes", () => {
  assert.deepEqual(ticketsIn("Fixes ID-12, ID-13 and id-14.\nRefs ID-20. See PR-9 and SHA-256."), { tickets: ["id-12", "id-13", "id-14", "id-20"], fixes: ["id-12", "id-13", "id-14"] });
  assert.deepEqual(ticketsIn("Prefixes HOME-1 is not a fix"), { tickets: ["home-1"], fixes: [] });
});

test("founder check: its steps, and nothing when it says none", () => {
  assert.equal(founderCheck("## What\nx\n\nFounder check:\n1. Open /contact\n2. Send a message\n\nMore text"), "1. Open /contact\n2. Send a message");
  assert.equal(founderCheck("**Founder check:** look at the price"), "look at the price");
  for (const none of ["", "No heading", "Founder check: none", "Founder check:\n\nOther"]) assert.equal(founderCheck(none), "", none);
});

test("a migration that removes or changes stored data is found; comments and function bodies don't count", () => {
  assert.deepEqual(dataChange("create table a (id int);\n-- drop table b\ncreate function f() returns void as $$ begin delete from x; end $$ language plpgsql;"), []);
  assert.equal(dataChange("alter table a drop column b;").length, 1);
  assert.equal(dataChange("ALTER TABLE a ALTER COLUMN b TYPE bigint; truncate c;").length, 2);
});

test("reports: JUnit and Playwright are counted the same way, with the first failures", () => {
  const junit = readSuite("Unit", `<testsuites><testcase name="a &gt; b" time="1.2" classname="test"/><testcase name="bad &quot;x&quot;" time="0.9" classname="test"><failure type="t" message="1 !== 2">stack</failure></testcase><testcase name="s" time="0"><skipped/></testcase></testsuites>`);
  assert.deepEqual([junit.passed, junit.failed, junit.notRun, junit.seconds, junit.problems], [1, 1, 1, 2, [{ title: 'bad "x"', error: "1 !== 2" }]]);
  const spec = (title: string, status: string, message?: string) => ({ title, tests: [{ status, results: [{ status: "x", error: message && { message } }] }] });
  const pw = readSuite("Browser", JSON.stringify({ stats: { duration: 61_000 }, suites: [{ title: "a.spec.ts", specs: [spec("ok", "expected"), spec("late", "flaky"), spec("no", "unexpected", "\u001b[31mTimed\u001b[0m out"), spec("off", "skipped")] }] }));
  assert.deepEqual([pw.passed, pw.failed, pw.flaky, pw.notRun, pw.seconds], [2, 1, 1, 1, 61]);
  assert.deepEqual(pw.problems, [{ title: "a.spec.ts, no", error: "Timed out" }]);
});

test("a pull request's jobs become one suite, without the reporting jobs", () => {
  const s = jobSuite({ unit: { result: "success" }, lint: { result: "failure" }, "report-start": { result: "failure" }, x: { result: "skipped" } });
  assert.deepEqual([s.passed, s.failed, s.problems[0].title], [1, 1, "lint"]);
});
