/*
 * JobPilot field matching. Plain script: used by the content script and the side panel.
 * classify(): decides what a form question is asking for.
 * matchOption(): picks the right option of a dropdown / radio group for a known answer.
 */
(function (root) {
  'use strict';

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[^a-z0-9+#.\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Order matters: first match wins. Keys refer to fields in profile.json.
  const RULES = [
    // Things JobPilot must never answer for you.
    { cat: 'eeo', re: /\b(gender|pronoun|race|ethnic|hispanic|latino|veteran|disabilit|sexual orientation|transgender|caste|religion|date of birth|\bdob\b|age\b)/ },
    { cat: 'consent', re: /(i agree|i consent|consent to|privacy (policy|notice)|terms (and|&) conditions|acknowledge|i certify|i confirm that|gdpr|data processing|background (check|verification) consent)/ },

    { cat: 'file', key: 'resume', re: /(resume|\bcv\b|curriculum vitae)/, kinds: ['file'] },
    { cat: 'file', key: 'coverLetterFile', re: /cover letter/, kinds: ['file'] },
    { cat: 'ai', key: 'coverLetter', re: /cover letter/ },

    { cat: 'profile', key: 'linkedin', re: /linked ?in/ },
    { cat: 'profile', key: 'github', re: /git ?hub/ },
    { cat: 'profile', key: 'portfolio', re: /(portfolio|personal (web)?site|website|blog)/ },
    { cat: 'profile', key: 'email', re: /e ?-?mail/ },
    { cat: 'profile', key: 'phone', re: /(phone|mobile|contact number|whatsapp)/ },

    { cat: 'profile', key: 'currentCompany', re: /(current|present|most recent) (company|employer|organi[sz]ation)|^company( name)?$|^employer$/ },
    { cat: 'profile', key: 'currentTitle', re: /(current|present|most recent) (job )?(title|role|designation|position)|^(job )?title$/ },

    { cat: 'profile', key: 'firstName', re: /^(legal )?(first|given) ?name|^forename/ },
    { cat: 'profile', key: 'lastName', re: /^(legal )?(last|family) ?name|^surname/ },
    { cat: 'profile', key: 'preferredName', re: /preferred (first )?name|nick ?name/ },
    { cat: 'profile', key: 'fullName', re: /^(your |legal |full )*name$|^full name|^candidate name/ },

    { cat: 'profile', key: 'expectedCTC', re: /(expected|desired|target) (ctc|salary|compensation|pay)|salary expectation|compensation expectation/ },
    { cat: 'profile', key: 'currentCTC', re: /(current|present|last drawn) (ctc|salary|compensation|fixed)/ },
    { cat: 'profile', key: 'noticePeriod', re: /(notice period|when can you (start|join)|earliest (start|joining)|joining date|available to (start|join)|availability to start|start date)/ },
    { cat: 'profile', key: 'yearsExperience', re: /(years of (professional |relevant |total |work |industry )?experience|total experience|how many years)/ },

    { cat: 'profile', key: 'needsSponsorshipIndia', re: /sponsor/ },
    { cat: 'profile', key: 'workAuthorizedIndia', re: /(authori[sz]ed to work|work authori[sz]ation|legally (eligible|authori[sz]ed|permitted)|right to work|eligible to work)/ },
    { cat: 'profile', key: 'willingToRelocate', re: /relocat/ },
    { cat: 'profile', key: 'preferredLocations', re: /preferred (work )?location|which (office|location)|location preference/ },
    { cat: 'profile', key: 'location', re: /(current (city|location)|^location|^city|where are you (based|located)|^address|city of residence)/ },
    { cat: 'profile', key: 'country', re: /^country/ },

    { cat: 'profile', key: 'university', re: /(school|university|college|institut)/ },
    { cat: 'profile', key: 'degree', re: /^degree|degree (type|level)|highest (level of )?(education|qualification)/ },
    { cat: 'profile', key: 'discipline', re: /(discipline|major|field of study|branch|speciali[sz]ation)/ },
    { cat: 'profile', key: 'graduationYear', re: /(graduation (year|date)|year of (graduation|passing)|passing year|end (date|year))/ },
    { cat: 'profile', key: 'educationStart', re: /start (date|year)/ },
    { cat: 'profile', key: 'howHeard', re: /(how did you (hear|find|learn)|where did you (hear|find)|source of application|referral source)/ }
  ];

  const LONG_TEXT_HINT = /(\?|why|describe|tell us|explain|share|what (excites|interests|motivates)|how would you|example|about yourself|anything else|additional information|summary)/;

  function classify(label, kind, opts) {
    const n = norm(label);
    opts = opts || {};
    for (const r of RULES) {
      if (r.kinds && r.kinds.indexOf(kind) === -1) continue;
      if (r.cat === 'file' && kind !== 'file') continue;
      if (r.re.test(n)) {
        // A long free-text box whose label only mentions a profile word (e.g. "Why do you want to
        // relocate?") is a real question, not a profile field.
        if (r.cat === 'profile' && kind === 'textarea' && LONG_TEXT_HINT.test(n) && n.length > 40) break;
        // "Years of experience with Kafka" is about one skill, not total experience: let the AI answer.
        if (r.key === 'yearsExperience' && /\b(with|in|using|of experience (with|in))\b/.test(n.replace(/years of (professional |relevant |total |work |industry )?experience/, ''))) {
          return { cat: (kind === 'select' || kind === 'radio' || kind === 'combobox') ? 'ai-choice' : 'ai', key: null };
        }
        return { cat: r.cat, key: r.key || null };
      }
    }
    if (kind === 'file') return { cat: 'file', key: 'other' };
    if (kind === 'checkbox-single') return { cat: 'consent', key: null };
    if (kind === 'textarea') return { cat: 'ai', key: null };
    if (kind === 'select' || kind === 'radio' || kind === 'combobox' || kind === 'checkbox-group') return { cat: 'ai-choice', key: null };
    if (n.length > 45 || LONG_TEXT_HINT.test(n)) return { cat: 'ai', key: null };
    return { cat: 'unknown', key: null };
  }

  function parseRange(text) {
    const t = norm(text);
    let m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1]), parseFloat(m[2])];
    m = t.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|at least|above|greater than)\s*(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1] || m[2]) + (m[2] && /more than|over|above|greater/.test(t) ? 0.01 : 0), Infinity];
    m = t.match(/(?:less than|under|below|fewer than|up to)\s*(\d+(?:\.\d+)?)/);
    if (m) return [0, parseFloat(m[1]) - (/up to/.test(t) ? 0 : 0.01)];
    m = t.match(/^(\d+(?:\.\d+)?)\s*(years?|yrs?)?$/);
    if (m) return [parseFloat(m[1]), parseFloat(m[1])];
    return null;
  }

  // Returns the index of the best option for `value`, or -1 when nothing fits well enough.
  function matchOption(options, value, key) {
    if (!options || !options.length || value == null || value === '') return -1;
    const v = norm(value);
    const labels = options.map(norm);
    const usable = (i) => labels[i] && !/^(select|choose|please select|--)/.test(labels[i]);

    // Yes / No questions.
    const yes = /^(yes|true|y)\b/.test(v);
    const no = /^(no|false|n)\b/.test(v);
    if (yes || no) {
      for (let i = 0; i < labels.length; i++) {
        if (!usable(i)) continue;
        if (yes && /^yes\b/.test(labels[i])) return i;
        if (no && /^no\b/.test(labels[i])) return i;
      }
    }
    // Exact, then contains.
    for (let i = 0; i < labels.length; i++) if (usable(i) && labels[i] === v) return i;
    const isNumber = /^\d+(\.\d+)?$/.test(v);
    if (!isNumber && v.length > 2) {
      for (let i = 0; i < labels.length; i++) if (usable(i) && labels[i].length > 2 && (v.indexOf(labels[i]) !== -1 || labels[i].indexOf(v) !== -1)) return i;
    }

    // Numbers against ranges ("3-5 years", "5+").
    const num = parseFloat(v);
    if (!isNaN(num)) {
      // Prefer the range that starts at or below the number and ends above it ("3" -> "3-5", not "1-3").
      for (let i = 0; i < labels.length; i++) {
        if (!usable(i)) continue;
        const r = parseRange(labels[i]);
        if (r && num >= r[0] && num < r[1]) return i;
      }
      for (let i = 0; i < labels.length; i++) {
        if (!usable(i)) continue;
        const r = parseRange(labels[i]);
        if (r && num >= r[0] && num <= r[1]) return i;
      }
    }
    // Degrees.
    if (key === 'degree') {
      const level = /bachelor|b\.?tech|b\.?e\b|undergrad/.test(v) ? /bachelor|b\.?tech|undergrad|b\.?e\b|b\.?s\b/
        : /master|m\.?tech|m\.?s\b/.test(v) ? /master|m\.?tech|m\.?s\b/ : null;
      if (level) for (let i = 0; i < labels.length; i++) if (usable(i) && level.test(labels[i])) return i;
    }
    // Notice period: "Immediate" style options.
    if (key === 'noticePeriod' && /immediate/.test(v)) {
      for (let i = 0; i < labels.length; i++) {
        if (usable(i) && /(immediate|0 ?days|less than (15|30)|within (15|30)|15 days|serving notice)/.test(labels[i])) return i;
      }
    }
    // Word overlap as a last resort (at least 2 shared meaningful words).
    const words = v.split(' ').filter((w) => w.length > 3);
    let best = -1, bestScore = 1;
    for (let i = 0; i < labels.length; i++) {
      if (!usable(i)) continue;
      const score = words.filter((w) => labels[i].indexOf(w) !== -1).length;
      if (score > bestScore) { best = i; bestScore = score; }
    }
    return best;
  }

  // Which CV fits a job description better.
  function recommendCv(title, jd) {
    const t = norm(title);
    if (/full ?-?stack|fullstack/.test(t)) return { variant: 'fullstack', reason: 'Job title says full-stack.' };
    if (/front ?-?end|frontend|ui engineer|react developer/.test(t)) return { variant: 'fullstack', reason: 'Front-end leaning title.' };
    if (/back ?-?end|backend|platform|infrastructure|data engineer|quant|api/.test(t)) return { variant: 'backend', reason: 'Backend leaning title.' };
    const text = norm(jd);
    const count = (re) => (text.match(re) || []).length;
    const fe = count(/\b(react|angular|vue|next\.?js|typescript|frontend|front-end|ui|ux|css|tailwind|full ?-?stack)\b/g);
    const be = count(/\b(backend|back-end|distributed|microservices?|kafka|database|postgres|sql|scalab\w*|latency|api|apis|go|golang|java|python|kubernetes)\b/g);
    if (fe >= be * 0.6 && fe >= 4) return { variant: 'fullstack', reason: `Front-end words: ${fe}, backend words: ${be}.` };
    return { variant: 'backend', reason: `Backend words: ${be}, front-end words: ${fe}.` };
  }

  const api = { norm, classify, matchOption, parseRange, recommendCv };
  root.JPMatch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
