import { defaultPickupRules, pickupPoints } from './pickup-policy.mjs';

export const localPickupSettings={points:pickupPoints,policy:defaultPickupRules};
export const offlineCampus=()=>document.body.dataset.demo==='true'||location.protocol==='file:'||
  (['127.0.0.1','localhost'].includes(location.hostname)&&new URLSearchParams(location.search).has('local-scans'));

let pending;
export function readPickupSettings() {
  if (offlineCampus()) return Promise.resolve(localPickupSettings);
  pending??=fetch('/api/pickup-points',{cache:'no-store',signal:AbortSignal.timeout(6500)})
    .then(async response=>{
      const data=await response.json();
      if (!response.ok||!Array.isArray(data.points)) throw Error('暂时无法读取保管点，请重试。');
      return {...data,policy:data.policy??defaultPickupRules};
    })
    .finally(()=>{pending=null;});
  return pending;
}
