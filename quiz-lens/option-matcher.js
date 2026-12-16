const LABELS = ["A", "B", "C", "D", "E", "F", "G", "H"];

const ANSWER_PREFIX = /^(?:đáp\s+án(?:\s+đúng(?:\s+là)?|\s+là)?|chọn(?:\s+đáp\s+án)?|kết\s+quả(?:\s+đúng)?)\s*[:：]?\s*/iu;

function normalizeText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff]/gu, "")
    .replace(ANSWER_PREFIX, "")
    .replace(/^[A-H]\s*[.):\-–—]\s*/iu, "")
    .replace(/[*_`~"'“”‘’]/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

function normalizeLabel(value) {
  const text = String(value || "")
    .replace(/[*_`]/gu, "")
    .replace(ANSWER_PREFIX, "")
    .trim()
    .toUpperCase();
  const match = /^([A-H])(?:\s*[.):\-–—]|$)/u.exec(text);
  return match ? match[1] : "";
}

function extractLeadingLabels(answer) {
  const cleaned = String(answer || "")
    .replace(/[*_`]/gu, "")
    .replace(/^(?:đáp\s+án(?:\s+đúng)?|chọn|kết\s+quả)\s*[:：]?\s*/iu, "")
    .trim();
  if (!cleaned) return [];

  // Multi-select letter list like "A, C", "A và B", "A; B; D", "A & C", "A, B và D"
  const multiList = /^([A-H](?:\s*(?:,|;|\/|&|\+|\bvà\b|\band\b)\s*[A-H])+)(?:\s*$|\s*[.)\-–—:])/iu.exec(cleaned);
  if (multiList) {
    const letters = multiList[1].toUpperCase().match(/[A-H]/gu) || [];
    return [...new Set(letters)];
  }

  // Lines starting with "A. ..." / "C. ..." (multi-select multiline)
  const lines = cleaned.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.length > 1) {
    const lineLetters = [];
    for (const line of lines) {
      const match = /^([A-H])(?:\s*[.):\-–—]\s*|\s*$)/u.exec(line);
      if (match) lineLetters.push(match[1].toUpperCase());
    }
    if (lineLetters.length === lines.length) return [...new Set(lineLetters)];
  }

  // Single leading label like "B" or "B. 4" or "B) Hà Nội"
  const single = /^([A-H])(?:\s*$|\s*[.):\-–—]\s*([\s\S]*)$)/u.exec(cleaned);
  if (single) {
    return [single[1].toUpperCase()];
  }
  return [];
}

function splitAnswerSegments(answer) {
  const raw = String(answer || "").replace(/[*_`]/gu, "").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/u).map(line => line.replace(/^[-*•+]\s*/u, "").trim()).filter(Boolean);
  if (lines.length > 1) return lines;
  return [raw];
}

function matchSingleToken(token, options) {
  const label = normalizeLabel(token);
  const stripped = normalizeText(token);
  if (label) {
    const byLabel = options.find(option => option.label === label);
    if (byLabel) {
      // Guard against "B. 4" where text clearly matches a different option verbatim while B does not.
      if (stripped && stripped.length >= 2) {
        const labelNorm = normalizeText(byLabel.text);
        if (labelNorm && !labelNorm.includes(stripped) && !stripped.includes(labelNorm)) {
          const exactOther = options.filter(option => normalizeText(option.text) === stripped);
          if (exactOther.length === 1) return exactOther[0].index;
        }
      }
      return byLabel.index;
    }
  }
  if (!stripped) return -1;
  const exact = options.filter(option => normalizeText(option.text) === stripped);
  if (exact.length === 1) return exact[0].index;
  if (stripped.length >= 3) {
    const contained = options.filter(option => {
      const optNorm = normalizeText(option.text);
      return optNorm.length >= 2 && (optNorm === stripped || optNorm.includes(stripped) || stripped.includes(optNorm));
    });
    if (contained.length === 1) return contained[0].index;
  }
  return -1;
}

export function matchAnswerToOptions(result, rawOptions = [], questionType = "single") {
  const options = Array.isArray(rawOptions)
    ? rawOptions
      .map((item, idx) => ({
        index: Number.isInteger(item?.index) ? item.index : idx,
        label: typeof item?.label === "string" && LABELS.includes(item.label.toUpperCase())
          ? item.label.toUpperCase()
          : LABELS[idx] || String(idx + 1),
        text: typeof item?.text === "string" ? item.text : "",
        rect: item?.rect || null,
        clickRect: item?.clickRect || null,
        inputType: item?.inputType || "button",
        selected: item?.selected === true
      }))
      .filter(item => item.index >= 0)
    : [];

  const answerText = typeof result?.answer === "string" ? result.answer.trim() : "";
  const effectiveType = result?.questionType === "multi" || result?.questionType === "open" || result?.questionType === "single"
    ? result.questionType
    : questionType;

  if (!answerText || result?.needsMoreContext === true) {
    return { matchedIndices: [], matchedOptions: [], isMulti: effectiveType === "multi", openAnswer: null };
  }
  if (!options.length || effectiveType === "open") {
    return {
      matchedIndices: [],
      matchedOptions: [],
      isMulti: false,
      openAnswer: effectiveType === "open" || !options.length ? answerText : null
    };
  }

  const matched = new Set();

  // 1. Explicit structured selectedOptions from AI JSON
  if (Array.isArray(result?.selectedOptions) && result.selectedOptions.length) {
    for (const token of result.selectedOptions) {
      const idx = matchSingleToken(token, options);
      if (idx !== -1) matched.add(idx);
    }
  }

  // 2. Parse label(s) from answer string if nothing matched yet
  if (!matched.size) {
    const labels = extractLeadingLabels(answerText);
    if (labels.length === 1) {
      const idx = matchSingleToken(answerText, options);
      if (idx !== -1) matched.add(idx);
    } else if (labels.length > 1) {
      for (const letter of labels) {
        const opt = options.find(item => item.label === letter);
        if (opt) matched.add(opt.index);
      }
    }
  }

  // 3. Fallback: match answer segments (lines or comma/semicolon lists for multi-select) against option texts
  if (!matched.size) {
    const segments = splitAnswerSegments(answerText);
    for (const segment of segments) {
      const idx = matchSingleToken(segment, options);
      if (idx !== -1) matched.add(idx);
    }
    if (!matched.size && effectiveType === "multi") {
      const parts = answerText.split(/\s*(?:;|,|\bvà\b|\band\b)\s*/iu).map(s => s.trim()).filter(Boolean);
      if (parts.length > 1) {
        for (const part of parts) {
          const idx = matchSingleToken(part, options);
          if (idx !== -1) matched.add(idx);
        }
      }
    }
  }

  const matchedIndices = [...matched].sort((a, b) => a - b);
  const matchedOptions = matchedIndices
    .map(index => options.find(item => item.index === index))
    .filter(Boolean);

  return {
    matchedIndices,
    matchedOptions,
    isMulti: effectiveType === "multi" || matchedIndices.length > 1,
    openAnswer: null
  };
}
