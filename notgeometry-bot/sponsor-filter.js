
function removeSponsoredFooter(answer) {
  if (typeof answer !== "string") return answer;

  const linkPattern =
    /https?:\/\/kado\.so\/g\/discord-invite(?:[^\s]*)?/gi;

  const cleaned = answer
    .replace(linkPattern, "")
    .trim();

  if (cleaned !== answer.trim()) {
    console.log("[sponsor-filter] Removed Kado invite link.");
  }

  return cleaned || answer.trim();
}

module.exports = { removeSponsoredFooter };
