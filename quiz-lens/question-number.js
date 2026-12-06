export function normalizeQuestionNumber(value) {
  if(typeof value==="number") value=String(value);
  if(typeof value!=="string"||!/^\d{1,5}$/u.test(value.trim())) return null;
  const number=Number(value.trim());
  return number>=1&&number<=99999?String(number):null;
}

export function extractQuestionNumber(value) {
  if(typeof value!=="string") return null;
  const text=value.slice(0,12000);
  const named=/(?:^|[\s(])(?:Câu(?:\s+hỏi)?|Bài|Question|Q)\s*[:#]?\s*(\d{1,5})(?=$|[\s:.)\-–])/iu.exec(text);
  const numbered=/(?:^|\n)\s*(\d{1,5})[.)](?=\s|$)/u.exec(text);
  return normalizeQuestionNumber(named?.[1]??numbered?.[1]);
}

function unwrapDecorations(value) {
  let text=String(value||"").trim();
  let previous;
  while(text!==previous) {
    previous=text;
    const wrapped=/^(\*\*|__|[*_`])([\s\S]+?)\1\.?$/u.exec(text);
    if(wrapped&&!wrapped[2].includes(wrapped[1])) {text=wrapped[2].trim();continue;}
    const bracketed=/^(?:<([^<>]+)>|\[([^\[\]]+)\]|\(([^()]+)\)|"([^"]+)"|'([^']+)')\.?$/u.exec(text);
    if(bracketed) {text=(bracketed[1]??bracketed[2]??bracketed[3]??bracketed[4]??bracketed[5]).trim();continue;}
  }
  return text;
}

const NONE_QUESTION=/^(?:NONE|NULL|N\/A|KHÔNG\s*CÓ|KHÔNG\s*RÕ|KHÔNG|CHƯA\s*RÕ)\.?$/iu;
const NONE_ANSWER=/^(?:NONE|NULL)\.?$/iu;
const QUESTION_HEADING=/^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6})[ \t]+)?(?:\*\*|__|[*_`])?(?:Câu(?:\s+(?:hỏi|số))?|Bài(?:\s+tập)?|Mục|Question|Q)[ \t]*[:#.]?[ \t]*(\d{1,5})(?:\*\*|__|[*_`])?(?:[ \t]*[:.)\-–—](?:\*\*|__|[*_`])?(?:[ \t]+.*)?)?$/iu;

export function parseQuestionField(rawValue) {
  const text=unwrapDecorations(rawValue);
  if(!text) return {ok:false,number:null};
  if(NONE_QUESTION.test(text)) return {ok:true,number:null};
  const direct=normalizeQuestionNumber(text);
  if(direct) return {ok:true,number:direct};
  const labeled=/^(?:\*\*|__|[*_`])?(?:(?:Câu(?:\s+(?:hỏi|số))?|Bài(?:\s+tập)?|Mục|Question|Q)\s*[:#.]?\s*|#\s*)(\d{1,5})(?=$|[\s:.)\-–—*_`])/iu.exec(text);
  if(labeled) {
    const number=normalizeQuestionNumber(labeled[1]);
    if(number) return {ok:true,number};
  }
  const numbered=/^(?:\*\*|__|[*_`])?(\d{1,5})(?:(?:\*\*|__|[*_`])?[.):]|[.):](?:\*\*|__|[*_`])?)(?=$|\s)/u.exec(text);
  if(numbered) {
    const number=normalizeQuestionNumber(numbered[1]);
    if(number) return {ok:true,number};
  }
  return {ok:false,number:null};
}

function normalizeFieldLabels(raw) {
  let text=raw.replace(/\r\n?/g,"\n").trim();
  // Normalize English field labels with optional bullets, headings, blockquotes, numbering, emphasis, or fullwidth colon.
  text=text.replace(
    /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6}|\d+[.)])[ \t]+)?(?:(\*\*|__|[*_`])(QUESTION|ANSWER|EXPLANATION)[ \t]*[:：]\1|(\*\*|__|[*_`])(QUESTION|ANSWER|EXPLANATION)\3[ \t]*[:：]|(QUESTION|ANSWER|EXPLANATION)[ \t]*[:：])[ \t]*/gimu,
    (_match,_w1,k1,_w2,k2,k3)=>`${(k1||k2||k3).toUpperCase()}: `
  );
  // Normalize "QUESTION 1:" / "**QUESTION 1:**" into "QUESTION: 1".
  text=text.replace(
    /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6})[ \t]+)?(?:(\*\*|__|[*_`])QUESTION[ \t]+(\d{1,5})[ \t]*[:：]\1|(\*\*|__|[*_`])QUESTION[ \t]+(\d{1,5})\3[ \t]*[:：]|QUESTION[ \t]+(\d{1,5})[ \t]*[:：])[^\n]*/gimu,
    (_match,_w1,n1,_w2,n2,n3)=>`QUESTION: ${n1||n2||n3}`
  );
  // Normalize Vietnamese field labels only when the corresponding English field label is absent.
  if(!/^QUESTION:/im.test(text)) {
    text=text.replace(
      /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6}|\d+[.)])[ \t]+)?(?:(\*\*|__|[*_`])(?:CÂU\s+HỎI|CÂU\s+SỐ)[ \t]*[:：]\1|(\*\*|__|[*_`])(?:CÂU\s+HỎI|CÂU\s+SỐ)\2[ \t]*[:：]|(?:CÂU\s+HỎI|CÂU\s+SỐ)[ \t]*[:：])[ \t]*/gimu,
      "QUESTION: "
    );
  }
  if(!/^ANSWER:/im.test(text)) {
    text=text.replace(
      /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6}|\d+[.)])[ \t]+)?(?:(\*\*|__|[*_`])(?:ĐÁP\s+ÁN(?:\s+(?:ĐÚNG(?:\s+LÀ)?|LÀ))?|(?:CÂU\s+)?TRẢ\s+LỜI|KẾT\s+QUẢ(?:\s+ĐÚNG)?)[ \t]*[:：]\1|(\*\*|__|[*_`])(?:ĐÁP\s+ÁN(?:\s+(?:ĐÚNG(?:\s+LÀ)?|LÀ))?|(?:CÂU\s+)?TRẢ\s+LỜI|KẾT\s+QUẢ(?:\s+ĐÚNG)?)\2[ \t]*[:：]|(?:ĐÁP\s+ÁN(?:\s+(?:ĐÚNG(?:\s+LÀ)?|LÀ))?|(?:CÂU\s+)?TRẢ\s+LỜI|KẾT\s+QUẢ(?:\s+ĐÚNG)?)[ \t]*[:：])[ \t]*/gimu,
      "ANSWER: "
    );
  }
  if(!/^EXPLANATION:/im.test(text)) {
    text=text.replace(
      /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6}|\d+[.)])[ \t]+)?(?:(\*\*|__|[*_`])(?:GIẢI\s+THÍCH|LỜI\s+GIẢI)[ \t]*[:：]\1|(\*\*|__|[*_`])(?:GIẢI\s+THÍCH|LỜI\s+GIẢI)\2[ \t]*[:：]|(?:GIẢI\s+THÍCH|LỜI\s+GIẢI)[ \t]*[:：])[ \t]*/gimu,
      "EXPLANATION: "
    );
  }
  if(!/^ANSWER:/im.test(text)&&/^EXPLANATION:/im.test(text)) {
    text=text.replace(
      /^[ \t]*(?:(?:[-*•+]|>{1,3}|#{1,6}|\d+[.)])[ \t]+)?(?:(\*\*|__)(?:ĐÁP\s+ÁN(?:\s+ĐÚNG)?\s+LÀ|CHỌN\s+ĐÁP\s+ÁN)[ \t]+([^\n]+?)\1|(?:ĐÁP\s+ÁN(?:\s+ĐÚNG)?\s+LÀ|CHỌN\s+ĐÁP\s+ÁN)[ \t]+([^\n]+))$/gimu,
      (_match,_wrap,wrappedValue,plainValue)=>`ANSWER: ${(wrappedValue||plainValue).trim()}`
    );
  }
  // If QUESTION: is still absent but ANSWER: is present, promote explicit "Câu N" headings preceding ANSWER:.
  if(!/^QUESTION:/im.test(text)&&/^ANSWER:/im.test(text)) {
    const lines=text.split("\n");
    const promoted=[];
    for(let i=0;i<lines.length;i+=1) {
      const line=lines[i];
      if(/^(?:ANSWER|EXPLANATION):/i.test(line)) {promoted.push(line);continue;}
      const heading=QUESTION_HEADING.exec(line);
      if(heading) {
        const number=normalizeQuestionNumber(heading[1]);
        if(number) {
          let answerIndex=-1;
          for(let j=i+1;j<lines.length;j+=1) {
            if(/^ANSWER:/i.test(lines[j])) {answerIndex=j;break;}
            if(/^EXPLANATION:/i.test(lines[j])||QUESTION_HEADING.test(lines[j])) break;
          }
          if(answerIndex!==-1) {
            promoted.push(`QUESTION: ${number}`);
            i=answerIndex-1;
            continue;
          }
        }
      }
      promoted.push(line);
    }
    text=promoted.join("\n");
  }
  return text;
}

function parseSingleBlock(block, allowMissingExplanation) {
  // Collapse "QUESTION:\n<value>" when value is placed on the next line.
  const collapsed=block.trim().replace(/^QUESTION:[ \t]*\n(?:[ \t]*\n)*[ \t]*(?!(?:ANSWER|EXPLANATION):)([^\n]+)/iu,"QUESTION: $1");
  // Match multiline block; allow optional transcribed question lines between QUESTION: and ANSWER:,
  // but reject EXPLANATION: appearing before ANSWER:.
  const fullMultiline=/^QUESTION:[ \t]*([^\n]*)\n(?:(?![ \t]*(?:ANSWER|EXPLANATION):)[^\n]*\n)*[ \t]*ANSWER:[ \t]*([\s\S]*?)\n[ \t]*EXPLANATION:[ \t]*([\s\S]*)$/iu.exec(collapsed);
  if(fullMultiline) return {rawQuestion:fullMultiline[1],rawAnswer:fullMultiline[2],rawExplanation:fullMultiline[3]};
  const fullInline=/^QUESTION:[ \t]*([^\n]+?)(?:[ \t]*[,;|][ \t]*|[ \t]+|\n(?:[ \t]*\n)*[ \t]*)(?:(\*\*|__)ANSWER[ \t]*[:：]\2|(\*\*|__)ANSWER\3[ \t]*[:：]|ANSWER[ \t]*[:：])[ \t]*([\s\S]+?)(?:[ \t]*[,;|][ \t]*|[ \t]+|\n[ \t]*)(?:(\*\*|__)EXPLANATION[ \t]*[:：]\5|(\*\*|__)EXPLANATION\6[ \t]*[:：]|EXPLANATION[ \t]*[:：])[ \t]*([\s\S]*)$/iu.exec(collapsed);
  if(fullInline&&!/\bEXPLANATION[ \t]*[:：]/iu.test(fullInline[1])) {
    return {rawQuestion:fullInline[1],rawAnswer:fullInline[4],rawExplanation:fullInline[7]};
  }
  if(allowMissingExplanation&&!/^EXPLANATION:/im.test(collapsed)&&!/\bEXPLANATION[ \t]*[:：]/iu.test(collapsed)) {
    const answerOnlyMultiline=/^QUESTION:[ \t]*([^\n]*)\n(?:(?![ \t]*(?:ANSWER|EXPLANATION):)[^\n]*\n)*[ \t]*ANSWER:[ \t]*([\s\S]+)$/iu.exec(collapsed);
    if(answerOnlyMultiline) return {rawQuestion:answerOnlyMultiline[1],rawAnswer:answerOnlyMultiline[2],rawExplanation:""};
    const answerOnlyInline=/^QUESTION:[ \t]*([^\n]+?)(?:[ \t]*[,;|][ \t]*|[ \t]+)(?:(\*\*|__)ANSWER[ \t]*[:：]\2|(\*\*|__)ANSWER\3[ \t]*[:：]|ANSWER[ \t]*[:：])[ \t]*([\s\S]+)$/iu.exec(collapsed);
    if(answerOnlyInline) return {rawQuestion:answerOnlyInline[1],rawAnswer:answerOnlyInline[4],rawExplanation:""};
  }
  return null;
}

export function parseTaggedAnswer(raw,{allowMissingExplanation=false}={}) {
  let text=normalizeFieldLabels(raw);
  const questionStart=/(?:^|\n)QUESTION:/iu.exec(text);
  if(questionStart) {
    const startIndex=questionStart.index+(questionStart[0].startsWith("\n")?1:0);
    if(startIndex>0) {
      const preamble=text.slice(0,startIndex);
      if(/^(?:ANSWER|EXPLANATION):/im.test(preamble)) {
        throw new Error("Phản hồi phải có đủ QUESTION, ANSWER, EXPLANATION theo đúng thứ tự.");
      }
      text=text.slice(startIndex);
    }
  } else {
    const answerStart=/(?:^|\n)ANSWER:/iu.exec(text);
    if(!answerStart) return null;
    const startIndex=answerStart.index+(answerStart[0].startsWith("\n")?1:0);
    const preamble=text.slice(0,startIndex);
    if(/^EXPLANATION:/im.test(preamble)) {
      throw new Error("Phản hồi phải có đủ QUESTION, ANSWER, EXPLANATION theo đúng thứ tự.");
    }
    const body=text.slice(startIndex);
    // Require EXPLANATION: unless answer-only mode allows omitting it.
    if(!/^EXPLANATION:/im.test(body)&&!/\bEXPLANATION[ \t]*[:：]/iu.test(body)&&!allowMissingExplanation) {
      return null;
    }
    text=body.replace(/(^|\n)(?=ANSWER:)/giu,"$1QUESTION: NONE\n");
  }
  const blocks=text.split(/\n(?=QUESTION:)/iu);
  if(blocks.length>10) throw new Error("Tối đa 10 câu hỏi trong một phản hồi.");
  const seenNumbers=new Set();
  const answers=blocks.map((block,index)=>{
    const parsed=parseSingleBlock(block,allowMissingExplanation);
    if(!parsed) throw new Error("Phản hồi phải có đủ QUESTION, ANSWER, EXPLANATION theo đúng thứ tự.");
    const question=parseQuestionField(parsed.rawQuestion);
    if(!question.ok) throw new Error("QUESTION phải là số câu hoặc NONE.");
    const questionNumber=question.number;
    if(questionNumber&&seenNumbers.has(questionNumber)) throw new Error("Số câu trong phản hồi bị trùng.");
    if(questionNumber) seenNumbers.add(questionNumber);
    const trimmedAnswer=parsed.rawAnswer.trim();
    const needsMoreContext=NONE_ANSWER.test(unwrapDecorations(trimmedAnswer));
    let answer=needsMoreContext?"":trimmedAnswer;
    let explanation=parsed.rawExplanation.replace(/(?:\n[ \t]*(?:[-*_]{3,})[ \t]*)+$/u,"").trim();
    if(!answer&&!needsMoreContext) throw new Error("Đáp án hoặc giải thích không hợp lệ.");
    if(answer.length>5000) throw new Error("Câu trả lời vượt giới hạn 5.000 ký tự.");
    if(explanation.length>3200) explanation=explanation.slice(0,3199).trimEnd()+"…";
    return {questionNumber,questionLabel:questionNumber?"Câu "+questionNumber:"Mục "+(index+1),answer,explanation,confidence:"low",needsMoreContext};
  });
  if(answers.length===1) {
    const {questionLabel,...single}=answers[0];
    return single;
  }
  return {questionNumber:answers[0].questionNumber,answer:answers.map(row=>row.questionLabel+": "+(row.needsMoreContext?"Chưa đủ dữ kiện":row.answer)).join("\n"),
    explanation:answers.filter(row=>row.explanation).map(row=>row.questionLabel+": "+row.explanation).join("\n"),confidence:"low",
    needsMoreContext:answers.every(row=>row.needsMoreContext),answers};
}
