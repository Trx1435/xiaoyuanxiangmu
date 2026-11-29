const key='kewen-campus-record-scope';
let selected='demo';
try { if (localStorage.getItem(key)==='live') selected='live'; } catch {}

export const campusDataScope=()=>selected;

export function setCampusDataScope(value) {
  if (!['demo','live'].includes(value)||selected===value) return;
  selected=value;
  try {localStorage.setItem(key,value);} catch {}
  document.dispatchEvent(new CustomEvent('campus-data-scope',{detail:value}));
}

addEventListener('storage',event=>{
  if (event.key===key&&['demo','live'].includes(event.newValue)&&event.newValue!==selected) {
    selected=event.newValue;
    document.dispatchEvent(new CustomEvent('campus-data-scope',{detail:selected}));
  }
});
