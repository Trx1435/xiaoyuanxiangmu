let availability;

let validUntil=0;

export function inferenceKind() {
  if (location.protocol==='file:') return Promise.resolve('basic');
  if (!availability||Date.now()>=validUntil) {
    validUntil=Date.now()+5000;
    availability=fetch('/api/agent',{signal:AbortSignal.timeout(5000)})
      .then(res=>res.ok?res.json():null)
      .then(data=>{
        validUntil=Date.now()+(data?.configured?60000:15000);
        return data?.configured?'api':'basic';
      }).catch(()=>'basic');
  }
  return availability;
}

export async function extractTurn(message,context) {
  const response=await fetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({message,context}),signal:AbortSignal.timeout(18500)});
  if (!response.ok) throw new Error('Campus model API did not respond.');
  return (await response.json()).turn;
}
