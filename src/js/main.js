let queueBooted = false;
function bootQueueState(){
  if (queueBooted) return;
  queueBooted = true;
  let saved = null;
  if (typeof queueRestore === 'function'){
    try{saved = queueRestore()}catch(e){console.warn('Could not restore queue', e)}
  }
  render();
  if (saved && saved.pos >= 0 && typeof restoreQueuePlayback === 'function'){
    restoreQueuePlayback(saved).catch(e => console.warn('Could not restore playback state', e));
  }
}
if (Host.restore){
  Host.restore().then(ls => {
    ls.filter(l => l.all.length).forEach(addSrc);
    afterSources();
    bootQueueState();
  }).catch(e => {console.warn('Could not restore folders', e); bootQueueState()});
} else bootQueueState();
syncTg(); applyCard();
refreshRecents();
Host.allCovers().then(c => covers = c).catch(() => {});
render();
