import test from "node:test";
import assert from "node:assert/strict";
import { matchAnswerToOptions } from "../option-matcher.js";

const sampleOptions = [
  { index: 0, label: "A", text: "3", rect: { left: 10, top: 100, width: 200, height: 40 }, inputType: "radio", selected: false },
  { index: 1, label: "B", text: "4", rect: { left: 10, top: 150, width: 200, height: 40 }, inputType: "radio", selected: false },
  { index: 2, label: "C", text: "5", rect: { left: 10, top: 200, width: 200, height: 40 }, inputType: "radio", selected: false },
  { index: 3, label: "D", text: "6", rect: { left: 10, top: 250, width: 200, height: 40 }, inputType: "radio", selected: false }
];

test("matches single choice by letter, labeled text, and structured selectedOptions", () => {
  assert.deepEqual(matchAnswerToOptions({ answer: "B" }, sampleOptions).matchedIndices, [1]);
  assert.deepEqual(matchAnswerToOptions({ answer: "B. 4" }, sampleOptions).matchedIndices, [1]);
  assert.deepEqual(matchAnswerToOptions({ answer: "Đáp án đúng: C" }, sampleOptions).matchedIndices, [2]);
  assert.deepEqual(matchAnswerToOptions({ answer: "4", selectedOptions: ["B"] }, sampleOptions).matchedIndices, [1]);
});

test("matches multi-select answers from selectedOptions, comma/Vietnamese lists, and multiline labels", () => {
  const multiOpts = [
    { index: 0, label: "A", text: "2", inputType: "checkbox" },
    { index: 1, label: "B", text: "4", inputType: "checkbox" },
    { index: 2, label: "C", text: "5", inputType: "checkbox" },
    { index: 3, label: "D", text: "7", inputType: "checkbox" }
  ];
  assert.deepEqual(matchAnswerToOptions({ answer: "A, C và D", selectedOptions: ["A", "C", "D"] }, multiOpts, "multi").matchedIndices, [0, 2, 3]);
  assert.deepEqual(matchAnswerToOptions({ answer: "A, C" }, multiOpts, "multi").matchedIndices, [0, 2]);
  assert.deepEqual(matchAnswerToOptions({ answer: "A. 2\nD. 7" }, multiOpts, "multi").matchedIndices, [0, 3]);
});

test("matches by exact option text when AI omits option letters and avoids ambiguous matches", () => {
  const textOpts = [
    { index: 0, label: "A", text: "Hà Nội" },
    { index: 1, label: "B", text: "Đà Nẵng" },
    { index: 2, label: "C", text: "Cần Thơ" }
  ];
  assert.deepEqual(matchAnswerToOptions({ answer: "Hà Nội" }, textOpts).matchedIndices, [0]);
  assert.deepEqual(matchAnswerToOptions({ answer: "B. Hà Nội" }, textOpts).matchedIndices, [0]);
  assert.deepEqual(matchAnswerToOptions({ answer: "Không liên quan gì" }, textOpts).matchedIndices, []);
});

test("handles open-ended questions and needsMoreContext safely", () => {
  const open = matchAnswerToOptions({ answer: "Hà Nội", questionType: "open" }, [], "open");
  assert.equal(open.openAnswer, "Hà Nội");
  assert.deepEqual(open.matchedIndices, []);
  const missing = matchAnswerToOptions({ answer: "B", needsMoreContext: true }, sampleOptions);
  assert.deepEqual(missing.matchedIndices, []);
  assert.equal(missing.openAnswer, null);
});
