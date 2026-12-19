
function removeSponsoredFooter(answer) {
  if (typeof answer !== "string") return answer;

  const patterns = [
    /(?:also\s*[—-]\s*)?if you've got code or a project[\s\S]*$/i,
    /\(?\s*sponsored by kado[\s\S]*$/i,
    /\(?\s*this conversation runs on their free inference[\s\S]*$/i,
    /\(?\s*their discord community[\s\S]*$/i,
    /\(?\s*developers and ai builders[\s\S]*$/i,
    /\(?\s*feedback and technical help[\s\S]*$/i
  ];

  let cleaned = answer;

  for (const pattern of patterns) {
    cleaned = cleaned.replace(pattern, "");
  }

  cleaned = cleaned.trim();

  if (cleaned !== answer.trim()) {
    console.log("[sponsor-filter] Removed promotional text.");
  }

  return cleaned || answer.trim();
}

module.exports = { removeSponsoredFooter };
