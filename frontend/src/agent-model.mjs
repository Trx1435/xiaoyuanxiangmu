let availability;

export function inferenceKind() {
  if (location.protocol==='file:') return Promise.resolve('basic');
  availability ??= fetch('/api/agent',{signal:AbortSignal.timeout(2500)})
    .then(res=>res.ok?res.json():null)
    .then(data=>data?.configured?'api':'basic').catch(()=>'basic');
  return availability;
}

export async function extractTurn(message) {
  const response=await fetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({message}),signal:AbortSignal.timeout(14000)});
  if (!response.ok) throw new Error('Campus model API did not respond.');
  return (await response.json()).turn;
}
