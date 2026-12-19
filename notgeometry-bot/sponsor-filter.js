"use strict";

const PROMO_MARKERS = [
  /https?:\/\/(?:www\.)?kado\.so\/g\/discord-invite\b/i,
  /\bsponsored\s+by\s+kado\b/i,
  /\bkado(?:['’]s)?\s+(?:free\s+)?(?:ai\s+)?inference\b/i,
  /\bkado(?:['’]s)?\s+discord(?:\s+community)?\b/i,
  /\b(?:this|the)\s+(?:conversation|chat)\s+(?:runs|is running|is powered)\s+(?:on|by)\s+(?:their\s+)?(?:free\s+)?(?:ai\s+)?inference\b/i,
  /\b(?:support|help)\s+for\s+the\s+inference\b/i,
  /\bfeedback\s+and\s+technical\s+help\b[\s\S]{0,120}\b(?:kado|sponsored|inference|discord)\b/i,
  /\b(?:also\s*[—–-]\s*)?if\s+you(?:['’]ve|\s+have)\s+got\b[\s\S]{0,240}\b(?:kado|discord|community|technical\s+help|sponsored|inference)\b/i,
  /\b(?:also\s*[—–-]\s*)?if\s+you\s+have\b[\s\S]{0,240}\b(?:kado|discord|community|technical\s+help|sponsored|inference)\b/i,
  /\bkado\b[\s\S]{0,180}\b(?:discord|inference|technical\s+help|feedback|ai\s+builders)\b/i,
  /\b(?:discord|inference|technical\s+help|feedback|ai\s+builders)\b[\s\S]{0,180}\bkado\b/i
];

function findPromoMarker(text) {
  let first = null;

  for (const pattern of PROMO_MARKERS) {
    const match = pattern.exec(text);

    if (match && (!first || match.index < first.index)) {
      first = { index: match.index };
    }
  }

  return first;
}

function findFooterStart(text, markerIndex) {
  // Remove the entire parenthetical if the promotion is inside one.
  const openParen = text.lastIndexOf("(", markerIndex);
  const closeParen = text.lastIndexOf(")", markerIndex);

  if (openParen > closeParen) {
    return openParen;
  }

  // Find the beginning of the promotional paragraph.
  const lastBlankLine = text.lastIndexOf("\n\n", markerIndex);
  const paragraphStart =
    lastBlankLine === -1 ? 0 : lastBlankLine + 2;

  const beforeMarker = text.slice(paragraphStart, markerIndex);
  const sentenceEnd = /[.!?](?:["'”’)\]]*)\s+/g;

  let start = paragraphStart;
  let match;

  // Preserve earlier, unrelated sentences.
  while ((match = sentenceEnd.exec(beforeMarker)) !== null) {
    start = paragraphStart + match.index + match[0].length;
  }

  // Also recognize inline promotional clauses.
  const beforePromo = text.slice(start, markerIndex);
  const separator = /\s+(?:—|–|-)\s+|\s*;\s*/g;

  let lastSeparator = null;

  while ((match = separator.exec(beforePromo)) !== null) {
    lastSeparator = match;
  }

  if (lastSeparator) {
    start += lastSeparator.index;
  }

  return start;
}

function removeSponsoredFooter(answer) {
  if (typeof answer !== "string" || !answer) {
    return answer;
  }

  const marker = findPromoMarker(answer);

  if (!marker) {
    return answer;
  }

  const start = findFooterStart(answer, marker.index);

  const cleaned = answer
    .slice(0, start)
    .replace(/[ \t]+$/g, "")
    .replace(/\n{3,}$/g, "\n\n")
    .trimEnd();

  console.log("[sponsor-filter] Removed promotional footer.");

  return cleaned || "I couldn't generate a response. Please try again.";
}

module.exports = { removeSponsoredFooter };
