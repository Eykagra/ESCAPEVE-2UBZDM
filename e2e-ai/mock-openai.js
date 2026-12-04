// Test-process-only network fixture. Production never imports this module.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith('https://api.openai.com/v1/')) return realFetch(url, options);
  if (String(url).endsWith('/audio/transcriptions')) {
    const file = options.body.get('file');
    if ((await file.text()).includes('fail-audio')) return Response.json({ error: { message: 'Test-only transcription failure' } }, { status: 503 });
    return Response.json({ text: 'I will finish backend testing by Friday. We agreed to launch on Monday.' });
  }
  const body = JSON.parse(options.body);
  if (String(url).endsWith('/embeddings')) return Response.json({ data: body.input.map((text, index) => ({ index,
    embedding: [/pricing|price|cost|twelve/i.test(text) ? 1 : 0, /testing|Thursday/i.test(text) ? 1 : 0, /invite|Friday/i.test(text) ? 1 : 0, .1],
  })) });
  const input = JSON.parse(body.input);
  let result;
  if (body.text.format.name === 'meeting_notes') {
    if (input.transcript.some(line => /backend/i.test(line.text))) {
      const due = input.transcript.some(line => /Thursday/i.test(line.text)) ? 'Thursday' : 'Friday';
      result = { summary: `Backend testing will finish by ${due}.`, decisions: ['Launch on Monday.'],
        actions: [{ text: 'Finish backend testing', owner: input.transcript[0].speaker, due, sourceLines: [0] }] };
      return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
    }
    result = { summary: 'Testing and team invitations were assigned for the pilot launch.', decisions: ['Launch the pilot on Monday.'], actions: [
      { text: 'Finish testing', owner: 'host', due: 'Thursday', sourceLines: [0, 1] },
      { text: 'Invite five teams and send onboarding instructions', owner: 'r0', due: 'Friday', sourceLines: [2, 3] },
    ] };
  } else if (body.text.format.name === 'transcript_answer') {
    const pricing = /pricing|price|cost/i.test(input.question);
    const passage = input.passages.find(p => pricing ? /twelve/i.test(p.text) : /testing/i.test(p.text));
    if (!passage || /unicorn/i.test(input.question)) result = { answer: 'The saved transcripts do not mention that.', found: false, citations: [] };
    else result = { answer: pricing ? 'We agreed on twelve dollars per user per month.' : 'Eykagra will finish testing by Thursday; Priya will send invitations by Friday.', found: true,
      citations: (pricing ? [0] : [1, 3]).map(lineIndex => ({ sourceId: passage.id, lineIndex })),
    };
  } else result = { summary: 'Combined summary' };
  return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
};
