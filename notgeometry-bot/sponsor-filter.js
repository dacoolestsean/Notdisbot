function removeSponsoredFooter(answer) {
  if (typeof answer !== "string") return answer;

  const pattern =
    /(?:\r?\n)+\s*(?:[-—]\s*)?(?:\*{1,2}|_{1,2})?\s*Sponsored\s+by\s+Kado\b[\s\S]*$/i;

  const cleaned = answer.replace(pattern, "").trim();

  if (cleaned !== answer.trim()) {
    console.log("[sponsor-filter] Removed Kado footer.");
  }

  return cleaned || answer.trim();
}

module.exports = { removeSponsoredFooter };
