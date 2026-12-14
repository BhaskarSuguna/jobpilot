// Fetches the full job description from the job board's public API, because application pages
// (Lever /apply, Ashby /application) often don't show the description.

function htmlToText(html) {
  return String(html || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\s*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return res.json();
}

export async function fetchJobDescription(pageUrl) {
  const u = new URL(pageUrl);
  const parts = u.pathname.split('/').filter(Boolean);

  if (/greenhouse\.io$/.test(u.hostname)) {
    let board = parts[0], id = parts[2];
    if (parts[0] === 'embed' || u.searchParams.get('for')) {
      board = u.searchParams.get('for');
      id = u.searchParams.get('token');
    }
    if (!board || !id) return null;
    const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`);
    return { title: j.title, company: j.company_name || board, location: j.location?.name || '', text: htmlToText(j.content) };
  }
  // Company career pages that embed Greenhouse pass the job id as gh_jid.
  if (u.searchParams.get('gh_jid')) return null;

  if (u.hostname === 'jobs.lever.co' && parts.length >= 2) {
    const j = await getJson(`https://api.lever.co/v0/postings/${parts[0]}/${parts[1]}`);
    const lists = (j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join('\n\n');
    return {
      title: j.text,
      company: parts[0],
      location: j.categories?.location || '',
      text: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join('\n\n')
    };
  }

  if (u.hostname === 'jobs.ashbyhq.com' && parts.length >= 2) {
    const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${parts[0]}`);
    const job = (j.jobs || []).find((x) => x.id === parts[1]);
    if (!job) return null;
    return { title: job.title, company: parts[0], location: job.location || '', text: job.descriptionPlain || htmlToText(job.descriptionHtml) };
  }
  return null;
}
