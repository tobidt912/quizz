import test from "node:test";
import assert from "node:assert/strict";
import { extractQuestionNumber, normalizeQuestionNumber } from "../question-number.js";
import { parseWebResult, buildWebPrompt, solveWithAI } from "../ai.js";

test("question numbers recognize labels and line-leading numbering without reading decimals as labels",()=>{
  for(const text of ["Câu 15: Đề", "Câu hỏi 15\nĐề", "Bài 15. Đề", "Question 15: test", "Q15 test", "15. Test", "15) Test"]) assert.equal(extractQuestionNumber(text),"15",text);
  for(const text of ["15.2 + 3", "Xác suất 1/6", "Kết quả là 15."]) assert.equal(extractQuestionNumber(text),null,text);
  assert.equal(normalizeQuestionNumber("0015"),"15");
  assert.equal(normalizeQuestionNumber("NONE"),null);
});

test("tagged AI responses preserve question numbers and support multiple questions",()=>{
  const actual=parseWebResult("QUESTION: 15\nANSWER: C\nEXPLANATION: Vì đáp án C đúng.");
  assert.equal(actual.questionNumber,"15");
  assert.equal(actual.answer,"C");
  const multiple=parseWebResult("QUESTION: 15\nANSWER: C\nEXPLANATION: Một.\n\nQUESTION: 16\nANSWER: A\nEXPLANATION: Hai.");
  assert.equal(multiple.answers.length,2);
  assert.deepEqual(multiple.answers.map(row=>row.questionNumber),["15","16"]);
  assert.equal(parseWebResult("QUESTION: NONE\nANSWER: B\nEXPLANATION: ").questionNumber,null);
  assert.throws(()=>parseWebResult("QUESTION: wrong\nANSWER: B\nEXPLANATION: test"),/số câu|QUESTION/i);
  assert.match(buildWebPrompt("test","request").prompt,/questionNumber.*NONE/);
});

test("tagged responses allow blank lines and indentation without merging questions",()=>{
  const actual=parseWebResult("QUESTION: 1\r\n\r\n  ANSWER: C\r\n\r\n  EXPLANATION: Một.\r\n\r\n  QUESTION: 2\r\n  ANSWER: NONE\r\n  EXPLANATION: Cần ảnh rõ hơn.");
  assert.equal(actual.answers.length,2);
  assert.deepEqual(actual.answers.map(item=>({number:item.questionNumber,answer:item.answer,missing:item.needsMoreContext})),[
    {number:"1",answer:"C",missing:false},{number:"2",answer:"",missing:true}
  ]);
  assert.equal(actual.answers[0].explanation,"Một.");
});

test("Markdown field labels retain answer content and question boundaries",()=>{
  const actual=parseWebResult("```text\n**QUESTION:** 15\n**ANSWER:** C\n**EXPLANATION:** Vì **2 + 2 = 4**.\n\n**QUESTION**: 16\n**ANSWER**: A\n**EXPLANATION**: Hai.\n```");
  assert.ok(Array.isArray(actual.answers));
  assert.equal(actual.answers.length,2);
  assert.deepEqual(actual.answers.map(item=>item.questionNumber),["15","16"]);
  assert.equal(actual.answers[0].answer,"C");
  assert.equal(actual.answers[0].explanation,"Vì **2 + 2 = 4**.");
});

test("tagged responses reject incomplete fields, invalid order and repeated question numbers",()=>{
  for(const text of [
    "QUESTION: 1\nANSWER: C",
    "QUESTION: 1\nEXPLANATION: Một.\nANSWER: C",
    "QUESTION: 1\nANSWER: C\nEXPLANATION: Một.\n\n  QUESTION: 1\nANSWER: A\nEXPLANATION: Hai."
  ]) assert.throws(()=>parseWebResult(text));
});

test("question number priority is AI, content then DOM and never an invented exam number",async()=>{
  const call=async(result,question,questionNumber)=>solveWithAI({question,questionNumber,settings:{}},{
    getProvider:()=>({ask:async()=>({result:{answer:"B",explanation:"",confidence:"low",needsMoreContext:false,...result}})})
  });
  assert.equal((await call({questionNumber:"17"},"Câu 15: test","14")).questionNumber,"17");
  assert.equal((await call({},"Câu 15: test","14")).questionNumber,"15");
  assert.equal((await call({},"test","14")).questionNumber,"14");
  assert.equal((await call({},"test",null)).questionNumber,null);
});
