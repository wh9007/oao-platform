/**
 * Requirement Analyzer — maps user request → capability requirements
 */
(function (global) {
  'use strict';

  const TRANSLATION_PATTERNS = [
    /翻译/i,
    /translate/i,
    /译成/i,
    /转成英文/i,
    /转成中文/i,
    /to english/i,
    /to chinese/i,
    /into english/i,
    /into chinese/i
  ];

  const SUMMARY_PATTERNS = [/摘要/i, /总结/i, /summarize/i, /summary/i, /概括/i];
  const REASONING_PATTERNS = [/分析/i, /推理/i, /为什么/i, /explain/i, /analyze/i, /reason/i];

  function extractTextPayload(description) {
    const text = String(description || '').trim();
    const quoted = text.match(/[「"']([^」"']+)[」"']/);
    if (quoted && quoted[1]) return quoted[1].trim();
    const afterColon = text.split(/[:：]/).pop();
    if (afterColon && afterColon.trim().length >= 2 && afterColon.trim().length < text.length) {
      return afterColon.trim();
    }
    const helloWorld = text.match(/hello\s+world/i);
    if (helloWorld) return helloWorld[0];
    return text;
  }

  function detectTargetLang(description) {
    const d = String(description || '');
    if (/英文|英语|english|to english|into english/i.test(d)) return 'en';
    if (/中文|汉语|chinese|to chinese|into chinese/i.test(d)) return 'zh';
    if (/翻译/i.test(d) && /hello|world|english/i.test(d)) return 'en';
    return 'en';
  }

  function analyzeRequirement(description, opts) {
    const options = opts || {};
    const text = String(description || '').trim();
    const capabilities = [];
    const hints = [];

    if (TRANSLATION_PATTERNS.some((re) => re.test(text))) {
      capabilities.push('translation');
      hints.push('translation_intent');
    }
    if (SUMMARY_PATTERNS.some((re) => re.test(text))) {
      capabilities.push('summarization');
      hints.push('summarization_intent');
    }
    if (REASONING_PATTERNS.some((re) => re.test(text))) {
      capabilities.push('reasoning');
      hints.push('reasoning_intent');
    }
    if (!capabilities.length) {
      capabilities.push('text-generation');
      hints.push('default_text_generation');
    }

    const uniqueCaps = [...new Set(capabilities)];
    const payload = extractTextPayload(text);
    const targetLang = detectTargetLang(text);

    return {
      ok: true,
      raw: text,
      capabilities: uniqueCaps,
      primaryCapability: uniqueCaps[0],
      payload,
      targetLang,
      hints,
      executionMode: options.mode || 'AUTO',
      analyzedAt: new Date().toISOString()
    };
  }

  global.OAO_REQUIREMENT = {
    analyzeRequirement,
    extractTextPayload,
    detectTargetLang
  };
})(typeof window !== 'undefined' ? window : globalThis);
