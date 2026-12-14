// JobPilot AI providers. Every call goes straight from your browser to the provider you pick.

export const PROVIDERS = {
  gemini: { label: 'Google Gemini', defaultModel: 'gemini-flash-latest', needsKey: true },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', needsKey: true },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'meta-llama/llama-3.3-70b-instruct:free', needsKey: true },
  custom: { label: 'Other OpenAI-compatible API', baseUrl: '', defaultModel: '', needsKey: true },
  ollama: { label: 'Ollama on this computer', baseUrl: 'http://localhost:11434', defaultModel: 'llama3.1', needsKey: false },
  demo: { label: 'Demo (no AI, for trying the panel)', defaultModel: 'demo', needsKey: false }
};

async function postJson(url, body, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const msg = (data && (data.error?.message || data.error || data.message)) || text.slice(0, 300);
    const err = new Error(`${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// system: string, user: string. Returns the model's text.
export async function complete(settings, system, user, opts = {}) {
  const provider = settings.provider || 'demo';
  const p = PROVIDERS[provider] || PROVIDERS.demo;
  const model = settings.model || p.defaultModel;
  const maxTokens = opts.maxTokens || 900;
  const temperature = opts.temperature ?? 0.4;
  if (p.needsKey && !settings.apiKey) throw new Error(`Add your ${p.label} API key in JobPilot settings.`);

  if (provider === 'demo') {
    await new Promise((r) => setTimeout(r, 300));
    const q = (user.match(/QUESTION:\n([\s\S]*?)\n\n/) || [])[1] || 'this question';
    const opt = (user.match(/OPTIONS:\n([\s\S]*?)\n\n/) || [])[1];
    if (opt) return opt.split('\n')[0].replace(/^\d+\.\s*/, '');
    return `[Demo answer for: ${q.trim()}] Pick a real AI provider in settings to get a tailored draft.`;
  }

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const data = await postJson(url, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature, maxOutputTokens: maxTokens }
    }, { 'x-goog-api-key': settings.apiKey });
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((x) => x.text || '').join('').trim();
    if (!text) throw new Error('Gemini returned no text' + (data?.candidates?.[0]?.finishReason ? ` (${data.candidates[0].finishReason})` : '') + '.');
    return text;
  }

  if (provider === 'ollama') {
    const base = (settings.baseUrl || p.baseUrl).replace(/\/$/, '');
    const data = await postJson(`${base}/api/chat`, {
      model,
      stream: false,
      options: { temperature },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
    });
    return (data?.message?.content || '').trim();
  }

  // OpenAI-compatible: groq, openrouter, custom.
  const base = (settings.baseUrl || p.baseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('Set the API base URL in JobPilot settings.');
  const data = await postJson(`${base}/chat/completions`, {
    model,
    temperature,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  }, { Authorization: `Bearer ${settings.apiKey}` });
  return (data?.choices?.[0]?.message?.content || '').trim();
}
