/**
 * OAO Task Engine — Verification Engine (V1: rule validators only).
 * AI Judge / human review / external evidence plug in as extra validators later.
 */

const CJK = /[\u4e00-\u9fff]/;
const LATIN = /[A-Za-z]/;
const KANA = /[\u3040-\u30ff]/;
const HANGUL = /[\uac00-\ud7af]/;
const CYRILLIC = /[\u0400-\u04ff]/;

function scriptMatchesLang(text, lang) {
  const code = String(lang || '').toLowerCase();
  if (code.startsWith('zh')) return CJK.test(text);
  if (code.startsWith('ja')) return KANA.test(text) || CJK.test(text);
  if (code.startsWith('ko')) return HANGUL.test(text);
  if (code.startsWith('ru')) return CYRILLIC.test(text);
  if (code.startsWith('en') || code.startsWith('fr') || code.startsWith('de') || code.startsWith('es')) {
    return LATIN.test(text);
  }
  return true;
}

function validateTranslation(input, output) {
  const checks = [];
  const text = typeof output === 'string' ? output.trim() : '';

  checks.push({ name: 'result_exists', passed: output !== null && output !== undefined });
  checks.push({ name: 'result_non_empty', passed: text.length > 0 });
  checks.push({ name: 'result_is_text', passed: typeof output === 'string' });

  const source = String(input?.text || '').trim();
  checks.push({
    name: 'result_differs_from_source',
    passed: text.length > 0 && text !== source,
  });
  checks.push({
    name: 'target_language_script',
    passed: text.length > 0 && scriptMatchesLang(text, input?.targetLang),
    detail: `targetLang=${input?.targetLang || 'unknown'}`,
  });
  checks.push({
    name: 'length_plausible',
    passed: source.length === 0 || (text.length >= Math.max(1, Math.floor(source.length * 0.15)) && text.length <= source.length * 12),
  });

  return checks;
}

function validateGeneric(_input, output) {
  const text = typeof output === 'string' ? output.trim() : output;
  return [
    { name: 'result_exists', passed: output !== null && output !== undefined },
    {
      name: 'result_non_empty',
      passed: typeof text === 'string' ? text.length > 0 : !!text,
    },
  ];
}

/**
 * validateResult(capability, input, output) -> { passed, checks, failedChecks }
 */
export function validateResult(capability, input, output) {
  const checks = capability === 'text.translate'
    ? validateTranslation(input, output)
    : validateGeneric(input, output);
  const failed = checks.filter((c) => !c.passed).map((c) => c.name);
  return {
    passed: failed.length === 0,
    checks,
    failedChecks: failed,
    validator: capability === 'text.translate' ? 'rule:translation' : 'rule:generic',
  };
}
