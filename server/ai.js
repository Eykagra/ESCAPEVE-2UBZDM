export function createAI({ apiKey = process.env.OPENAI_API_KEY, model = process.env.OPENAI_MODEL || 'gpt-6-luna',
  embeddingModel = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
  transcriptionModel = process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-transcribe', fetchImpl = fetch } = {}) {
  async function request(path, body) {
    if (!apiKey) throw new Error('Configure OPENAI_API_KEY to use AI features.');
    const response = await fetchImpl('https://api.openai.com/v1/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(45000), body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`OpenAI request failed (${response.status}). Check model access, billing, and network, then retry.`);
    return response.json();
  }
  return {
    configured: Boolean(apiKey), model, embeddingModel, transcriptionModel,
    async transcribe(audio, type = 'audio/webm', filename = 'meeting.webm') {
      if (!apiKey) throw new Error('Configure OPENAI_API_KEY to use the accuracy pass.');
      if (audio.length > 25_000_000) throw new Error('Audio exceeds the transcription upload limit.');
      const form = new FormData();
      form.append('file', new Blob([audio], { type }), filename);
      form.append('model', transcriptionModel);
      const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + apiKey }, body: form,
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok) throw new Error(`The audio accuracy pass failed (${response.status}). Check OpenAI access and retry.`);
      const result = await response.json();
      if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 250000) throw new Error('The audio provider returned an empty or oversized transcript.');
      return result.text.trim();
    },
    async structured(name, schema, instructions, data) {
      const result = await request('responses', {
        model, store: false, instructions, input: JSON.stringify(data), max_output_tokens: 6000,
        text: { format: { type: 'json_schema', name, strict: true, schema } },
      });
      if (result.status === 'incomplete') throw new Error('The AI response was incomplete. Please retry with a narrower request.');
      const content = result.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text');
      if (!content?.text) throw new Error('No answer was returned by the AI provider.');
      return JSON.parse(content.text);
    },
    async embed(texts) {
      const result = await request('embeddings', { model: embeddingModel, input: texts, encoding_format: 'float' });
      const vectors = Array.isArray(result.data) ? [...result.data].sort((a, b) => a.index - b.index).map(item => item.embedding) : [];
      if (vectors.length !== texts.length || !vectors.every(vector => Array.isArray(vector) && vector.length > 0 && vector.every(Number.isFinite)) ||
          vectors.some(vector => vector.length !== vectors[0].length)) throw new Error('The embedding provider returned invalid vectors.');
      return vectors;
    },
  };
}
