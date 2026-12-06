const sensitiveNamePattern =
  /passw(or)?d|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|session|signature|authorization|^auth$|^otp$|^otc$|^code$|code[-_]?(verifier|challenge)$|saml(request|response)$|^sig$|(^|[-_.])sid$/i;

const nonSensitiveNamePattern = /^access-control-/i;

export const isSensitiveName = (name: string): boolean =>
  !nonSensitiveNamePattern.test(name) && sensitiveNamePattern.test(name);

export const secretValuePatterns: RegExp[] = [
  /eyJ[\w-]+(?:\.[\w-]*){2,4}/g,
  /(?<=\bBearer\s+)(?!_harmored_)[\w\-.~+/]{16,}=*/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bgithub_pat_\w{22,}\b/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}/g,
  /\bAIza[\w-]{35}/g,
];
