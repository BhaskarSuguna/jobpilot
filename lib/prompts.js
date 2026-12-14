// Prompts that turn a form question into a tailored, truthful answer.

function profileFacts(profile) {
  const p = { ...profile };
  const learned = (p.learnedFacts || []).map((f) => `- ${f.q}: ${f.a}`).join('\n');
  delete p.learnedFacts;
  return JSON.stringify(p, null, 2) + (learned ? `\n\nOther facts the candidate gave earlier:\n${learned}` : '');
}

export function systemPrompt(profile) {
  const name = profile.fullName || 'the candidate';
  return [
    `You fill in job applications for ${name}. You write as the candidate, in the first person.`,
    'Rules:',
    '1. Use ONLY facts found in PROFILE, STORIES or CV. Never invent employers, titles, dates, numbers, tools, degrees or achievements.',
    '2. If the question needs a fact that is not there (for example salary, a skill the candidate has not listed, or a personal preference), reply with exactly one line: NEED_INFO: <the short question he must answer>.',
    '3. Pick the one or two stories that best fit the question and the job. Use their real numbers.',
    '4. Tie the answer to this job: mention something specific from the job description that matches the candidate’s real experience.',
    '5. Plain, confident, specific. No clichés (passionate, synergy, leverage, dynamic, fast-paced), no flattery, no emojis, no headings, no placeholders like [Company].',
    '6. Respect length limits strictly. Default: 60 to 120 words for short questions.',
    '7. Output only the answer text, nothing before or after it.'
  ].join('\n');
}

function context(job, profile, stories, cvText) {
  return [
    `JOB: ${job.title || 'Unknown title'} at ${job.company || 'unknown company'}${job.location ? ' (' + job.location + ')' : ''}`,
    `JOB DESCRIPTION:\n${(job.jdText || '(not available)').slice(0, 7000)}`,
    `PROFILE:\n${profileFacts(profile)}`,
    `STORIES:\n${stories}`,
    `CV:\n${cvText}`
  ].join('\n\n');
}

function limitText(field) {
  if (field.maxWords) return `Stay under ${field.maxWords} words.`;
  if (field.maxChars) return `Stay under ${Math.floor(field.maxChars * 0.95)} characters, spaces included.`;
  if (field.kind === 'text') return 'This is a one-line text box: answer in one short sentence or a short phrase.';
  return '';
}

export function answerPrompt({ field, job, profile, stories, cvText }) {
  const isCover = /cover letter/i.test(field.label);
  const guidance = isCover
    ? 'Write a cover letter of 180 to 250 words in 3 short paragraphs: why this role, the 2 most relevant stories with numbers, and a closing line about when the candidate can join, taken from noticePeriod and availableFrom in PROFILE. Start with "Dear Hiring Team,". End with the candidate’s name.'
    : limitText(field);
  return `${context(job, profile, stories, cvText)}\n\nQUESTION:\n${field.label}\n\n${guidance}\nAnswer now.`;
}

export function choicePrompt({ field, job, profile, stories, cvText }) {
  const opts = field.options.filter((o) => o && !/^(select|choose|please select|--)/i.test(o));
  return `${context(job, profile, stories, cvText)}\n\nQUESTION:\n${field.label}\n\nOPTIONS:\n${opts.map((o, i) => `${i + 1}. ${o}`).join('\n')}\n\n` +
    'Reply with the exact text of the one option that is true for the candidate. If none can be decided from the facts, reply NEED_INFO: <question>.';
}

export function needsInfo(text) {
  const m = String(text || '').match(/^\s*NEED_INFO:\s*(.+)$/im);
  return m ? m[1].trim() : null;
}

export function trimToLimit(text, field) {
  let t = String(text || '').trim().replace(/^["']|["']$/g, '');
  if (field.maxChars && t.length > field.maxChars) {
    t = t.slice(0, field.maxChars);
    const cut = Math.max(t.lastIndexOf('. '), t.lastIndexOf('.\n'));
    if (cut > field.maxChars * 0.6) t = t.slice(0, cut + 1);
  }
  return t;
}
