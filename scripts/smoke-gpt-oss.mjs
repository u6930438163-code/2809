// A genuine inference check, not a canned response.
const response = await fetch('http://127.0.0.1:11434/api/chat', {
  method: 'POST',
  headers: {'Content-Type':'application/json'},
  body: JSON.stringify({ model:'gpt-oss:20b', stream:false, think:'low',
    messages:[{role:'user', content:'Odpowiedz krótko po polsku: ile jest 7 razy 9?'}],
    options:{num_ctx:4096, num_predict:512} }),
  redirect:'error', signal:AbortSignal.timeout(300000),
});
if (!response.ok) throw new Error('Ollama HTTP ' + response.status);
const data = await response.json();
if (data.model !== 'gpt-oss:20b' || data.done !== true || data.message?.role !== 'assistant' ||
    typeof data.message.content !== 'string' || !data.message.content.trim()) {
  throw new Error('Invalid GPT-OSS 20B reply');
}
console.log('GPT-OSS 20B:', data.message.content.trim());
if (!/\b63\b/.test(data.message.content)) throw new Error('Incorrect smoke-test answer (expected 63)');
