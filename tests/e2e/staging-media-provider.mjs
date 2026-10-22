// Explicit acceptance-only HTTP fixture. Never included in application images.
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
let failTranscription = false;
createServer(async (request, response) => {
  try {
    const chunks = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > 15_000_000) throw new Error('Oversized fixture input'); chunks.push(chunk); }
    const text = Buffer.concat(chunks).toString();
    response.setHeader('content-type', 'application/json');
    if (request.url === '/health') return response.end('{"fixture":"deterministic-http-v1"}');
    if (request.url === '/control' && request.method === 'POST') {
      failTranscription = JSON.parse(text).failTranscription === true;
      return response.end('{"ok":true}');
    }
    if (request.url === '/transcribe') {
      if (failTranscription) { response.statusCode = 503; return response.end('{"error":"Controlled acceptance failure"}'); }
      const words = Array.from({ length: 90 }, (_, i) => ({ word: ['Here', 'is', 'a', 'clear', 'useful', 'lesson.'][i % 6], start: i * .6, end: i * .6 + .5 }));
      return response.end(JSON.stringify({ language: 'en', text: words.map(w => w.word).join(' '), segments: [{ id: 0, start: 0, end: 54, text: words.map(w => w.word).join(' ') }], words }));
    }
    if (request.url === '/chat') {
      const input = JSON.parse(text), schema = input.response_format.json_schema.schema;
      let result;
      if (schema.properties.candidateIds) result = { candidateIds: schema.properties.candidateIds.items.enum };
      else {
        const properties = schema.properties.results.items.properties;
        if (properties.rangeOptionId) {
          const prompt = input.messages.at(-1).content;
          const candidates = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
          result = { results: candidates.map(c => ({ candidateId: c.candidateId, rangeOptionId: c.options[0].optionId, reason: 'Deterministic acceptance boundary fixture.' })) };
        } else result = { results: properties.candidateId.enum.map(candidateId => ({ candidateId, hookScore: .8, standaloneScore: .8, coherenceScore: .8, payoffScore: .8, interestScore: .8, emotionalIntensityScore: .5, reason: 'Deterministic acceptance fixture; not AI quality evidence.' })) };
      }
      return response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }
    response.statusCode = 404; response.end('{}');
  } catch { response.statusCode = 400; response.end('{"error":"Invalid fixture request"}'); }
}).listen(8080, '0.0.0.0');
