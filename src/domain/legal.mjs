// Version and acceptance rules for the public legal pages.
//
// The version string is stored on the candidate row together with the exact
// acceptance time. Bump it whenever either document changes in a material way
// so future registrations can be tied to the text they actually accepted.
export const LEGAL_VERSION = "2026-12-04";
export const LEGAL_EFFECTIVE_DATE = "4 December 2026";
export const TERMS_PATH = "/terms.html";
export const PRIVACY_PATH = "/privacy.html";
export const CONTACT_PATH = "/contact.html";
export const LEGAL_ACCEPTANCE_ERROR =
  "Please read and accept the Terms & Conditions and Privacy Policy before registering.";

/** Registration must carry an explicit, unchecked-by-default acceptance. */
export const hasAcceptedLegalTerms = (value) => value === true;
