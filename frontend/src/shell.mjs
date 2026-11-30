const $=id=>document.getElementById(id);
const panels={index:'index-content',chat:'campus-chat',services:'services',schedule:'schedule',reference:'route-material',
  tracker:'lost-tracker',study:'study-panel',focus:'focus-panel',account:'campus-account',pickup:'pickup-points'};
const buttons=['show-index','show-chat','show-services','map-open-navigation','map-open-lost','show-schedule','show-tracker','show-study','show-focus','show-account','show-pickup-points'];
let lastPanel='home', lastButton;
const groups=()=>[$('learning-tools'),$('campus-services-tools')];

export function showPanel(name,button) {
  document.dispatchEvent(new CustomEvent('campus-panel-before',{detail:name}));
  if (name) {
    lastPanel=name;
    lastButton=button;
  }
  if (name) setMapMaximized(false);
  $('workspace').dataset.panel=name==='services'&&button==='map-open-lost'?'lost':name??'map';
  $('tool-panel').hidden=!panels[name];
  for (const [id,node] of Object.entries(panels)) $(node).hidden=id!==name;
  for (const id of buttons) $(id).setAttribute('aria-pressed',String(id===(button??'show-'+name)));
  for (const group of groups()) group.open=false;
  document.dispatchEvent(new CustomEvent('campus-panel',{detail:name}));
}

export function returnToWorkspace() {
  showPanel(lastPanel,lastButton);
}

export function setMapMaximized(value) {
  $('workspace').toggleAttribute('data-map-only',value);
  $('map-maximize').setAttribute('aria-pressed',String(value));
  $('map-maximize').setAttribute('aria-label',value?'收起地图':'放大地图界面');
  $('map-maximize').title=value?'收起地图':'放大地图界面';
  for (const group of groups()) group.open=false;
}

export function setupShell() {
  $('campus-services-tools').querySelector('.secondary-nav').append($('download'));
  $('show-home').addEventListener('click',()=>showPanel('home'));
  $('show-index').addEventListener('click',()=>showPanel('index'));
  $('panel-close').addEventListener('click',()=>{showPanel('home');$('show-home').focus({preventScroll:true});});
  $('map-maximize').addEventListener('click',()=>{
    if ($('workspace').dataset.panel==='map') returnToWorkspace();
    else setMapMaximized(!$('workspace').hasAttribute('data-map-only'));
  });
  for (const group of groups()) {
    group.addEventListener('toggle',()=>{
      if (group.open) for (const other of groups()) if (other!==group) other.open=false;
    });
  }
  document.addEventListener('click',event=>{
    for (const group of groups()) if (!group.contains(event.target)) group.open=false;
  });
  addEventListener('keydown',event=>{
    if (event.key==='Escape') for (const group of groups()) if (group.open) {
      group.open=false;
      group.querySelector('summary').focus();
    }
  });
}
