import { trackerItems } from './lost-tracker-features.mjs';

export function setupItemFields(form,{optional=false}={}) {
  const select=form.elements.itemKey;
  select.add(new Option(optional?'由物品名称识别':'选择物品类别',''));
  for (const [value,label] of Object.entries(trackerItems)) select.add(new Option(label,value));
  const custom=form.elements.customName;
  const sync=()=>{
    const shown=select.value==='custom'&&!select.disabled;
    custom.closest('[data-custom-item]').hidden=!shown;
    custom.disabled=!shown;
    custom.required=shown;
  };
  select.addEventListener('change',sync);
  form.addEventListener('reset',()=>queueMicrotask(sync));
  sync();
  return sync;
}
